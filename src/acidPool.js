import * as THREE from 'three/webgpu';
import {
  abs,
  cameraPosition,
  color,
  cos,
  dot,
  float,
  fract,
  hash,
  instanceIndex,
  length,
  min,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  normalView,
  normalWorld,
  normalize,
  PI,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  time,
  uv,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import { ACID, STONE_SPOTS } from '../shared/level.js';
import { MOON_DIR, TOON_GRADIENT } from './materials.js';
import { getDecorTexture } from './decorTextures.js';
import { voronoi2D } from './liquids.js';

// The acid pool of the portal quest, built in code: a toxic pool sunk in the forest floor (no
// rim, no plinth), its wet glowing shore, low mossy island, GPU-animated 3D bubbling surface, and
// drifting toxic vapor wisps. Its rocks, reeds and the dead tree on the island come from the
// forest kit (acidPoolDressing, mounted by src/forest.js). Gameplay numbers (pool radius, island
// radius and height) come from shared/level.js.

const ISLAND = STONE_SPOTS[0];
const SURFACE_Y = 0.048;

/** Shore radius at a point: the pool's edge wanders a little inside the deadly radius. */
const shoreRadius = (p) => float(ACID.radius - 0.05).sub(mx_noise_float(vec3(p.mul(0.45), 0)).mul(0.5).add(0.5).mul(0.35));
/** Island's waterline radius at a point (a little wider than its collider: the acid laps its foot). */
const islandRadius = (p) => float(ISLAND.radius + 0.05).add(mx_noise_float(vec3(p.mul(1.3), 3)).mul(0.12));

/**
 * Stylized WebGPU TSL toxic acid surface:
 * - Layered organic vertex swell tapered cleanly to zero at both banks (zero terrain clipping)
 * - Dual-layer domain-warped animated Voronoi caustic webs & glowing toxic veins
 * - SDF deep-to-shallow emerald/chartreuse/neon-lime color ramp
 * - Crisp animated scalloped shoreline foam rings hugging both the outer bank and the island
 * - Expanding surface bubble-pop rings, grazing Fresnel sheen, and moonlight specular glints
 */
function acidSurfaceMaterial() {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.fog = true;

  // The ring lies flat (rotated -90° about X): local xy = world (x, -z) from the pool centre
  const p = positionLocal.xy;
  const d = length(p);
  const t = time;

  // The dense wave mesh resolves these smooth fields well below their wavelength.
  // Interpolate them from vertices instead of evaluating 3D noise per screen pixel.
  const shore = varying(shoreRadius(p));
  const isle = varying(islandRadius(p));
  // Signed inward distance to the nearest bank (outer rim or island shore)
  const dShore = shore.sub(d);
  const dIsle = d.sub(isle);
  const bankDist = min(dShore, dIsle).max(0.0);

  // Layered vertex waves biased strictly upward (>= 0) and tapered at both banks so troughs
  // NEVER dip below the y = 0 forest floor or clip into the island mound.
  const waveMask = smoothstep(0.02, 0.85, bankDist);
  const w1 = sin(p.x.mul(1.15).add(p.y.mul(0.72)).add(t.mul(1.35))).mul(0.5).add(0.5).mul(0.024);
  const w2 = cos(p.x.mul(0.68).sub(p.y.mul(1.48)).sub(t.mul(1.05))).mul(0.5).add(0.5).mul(0.018);
  const w3 = mx_noise_float(vec3(p.mul(0.62), t.mul(0.36))).mul(0.5).add(0.5).mul(0.022);
  const swell = w1.add(w2).add(w3).mul(waveMask);
  m.positionNode = positionLocal.add(vec3(0, 0, swell));

  // Preserve the original organic flow, sampled on the existing 160x40 wave mesh.
  // Only the crisp cellular ridges and foam need full fragment resolution.
  const flowA = varying(mx_fractal_noise_float(vec3(p.mul(0.34).add(vec2(t.mul(0.055), t.mul(-0.042))), t.mul(0.08)), 2, 2.0, 0.5));
  const flowB = varying(mx_fractal_noise_float(vec3(p.mul(0.34).sub(vec2(t.mul(0.045), t.mul(0.052))).add(vec2(5.3, -3.1)), t.mul(0.08)), 2, 2.0, 0.5));
  const fineWarp = varying(mx_noise_float(vec3(p.mul(0.95).add(vec2(t.mul(-0.08), t.mul(0.06))), t.mul(0.14))));
  const pw = p.add(vec2(flowA, flowB).mul(0.92)).add(vec2(fineWarp, fineWarp.negate()).mul(0.22));

  // Two counter-drifting animated Voronoi layers for sinuous Wind-Waker toxic caustic veins
  const vorA = voronoi2D(pw.mul(0.68).add(vec2(t.mul(0.065), t.mul(-0.048))), t.mul(0.68));
  const vorB = voronoi2D(pw.mul(1.32).add(vec2(t.mul(-0.095), t.mul(0.072))).add(vec2(3.7, -2.4)), t.mul(1.05));
  const ridgeA = smoothstep(0.19, 0.02, vorA.y.sub(vorA.x));
  const ridgeB = smoothstep(0.17, 0.018, vorB.y.sub(vorB.x));
  const hotNodes = ridgeA.mul(ridgeB);

  // Subtle cellular depth pools inside the Voronoi cells (cel-banded painterly contrast)
  const cellPool = smoothstep(0.16, 0.74, vorA.x.mul(0.72).add(flowA.mul(0.28).add(0.22)));

  // High-contrast deep-to-shallow ramp: deep abyssal emerald-teal center -> saturated emerald-chartreuse
  // mid -> bright luminous neon-lime shallows so glowing caustic veins POP with studio depth!
  const shallow = smoothstep(1.9, 0.0, bankDist);
  const nearBank = smoothstep(0.75, 0.0, bankDist);
  const abyssDeep = color(0x02140d);
  const abyssMid = color(0x072c18);
  const toxicMid = color(0x16681c);
  const toxicBright = color(0x3eb820);
  const shallowLime = color(0x7ae230);

  let c = mix(abyssDeep, abyssMid, cellPool);
  c = mix(c, toxicMid, smoothstep(0.24, 0.8, cellPool.mul(0.45).add(shallow.mul(0.62))));
  c = mix(c, toxicBright, shallow.mul(0.58).add(smoothstep(0.42, 0.88, flowA.mul(0.5).add(0.5)).mul(0.24)).clamp(0, 0.85));
  c = mix(c, shallowLime, nearBank.mul(0.56));

  // Glowing toxic Voronoi caustic veins + luminous intersection crests (bloom catches hottest nodes only)
  const veinMask = ridgeA.mul(smoothstep(0.15, 0.75, flowB.mul(0.5).add(0.65)));
  const veinCol = mix(color(0x52db28), color(0xb4ff44), shallow.mul(0.5).add(0.25));
  c = mix(c, veinCol, veinMask.mul(0.74).clamp(0, 0.82));
  c = c.add(color(0x7be832).mul(ridgeB.mul(0.28)));
  c = c.add(color(0xd8ff68).mul(hotNodes.mul(0.85)));

  // Crisp animated shoreline foam rings hugging BOTH the outer shore and the island edge
  const foamNoise = mx_noise_float(vec3(p.mul(2.15), t.mul(0.35))).mul(0.5).add(0.5);
  const foamLace = ridgeB.mul(0.52).add(foamNoise.mul(0.66));
  // Primary scalloped toxic meniscus foam right at the waterline
  const collar = smoothstep(0.3, 0.04, bankDist.add(foamNoise.sub(0.5).mul(0.15))).mul(smoothstep(0.38, 0.64, foamLace));
  // Animated pulsing wave-lap foam ring marching cleanly along the banks
  const lapCycle = sin(bankDist.mul(7.6).sub(t.mul(2.15)).add(flowA.mul(2.4))).mul(0.5).add(0.5);
  const lapRing = smoothstep(0.78, 0.92, lapCycle)
    .mul(smoothstep(1.25, 0.18, bankDist))
    .mul(smoothstep(0.08, 0.24, bankDist))
    .mul(smoothstep(0.34, 0.6, foamLace));
  const shoreFoam = collar.max(lapRing.mul(0.82)).clamp(0, 1);
  // Crisp bright cel-foam tint right along the banks
  const foamCol = color(0xdcff72).mul(1.08);
  c = mix(c, foamCol, shoreFoam.mul(0.88));

  // Sparse, delicate expanding fizz rings (gated by per-cell hash so only ~30% pop at once)
  const vorPop = voronoi2D(p.mul(1.45).add(vec2(t.mul(0.03), t.mul(-0.025))), t.mul(0.68));
  const popActive = smoothstep(0.68, 0.74, vorPop.z);
  const popPhase = fract(t.mul(0.42).add(vorPop.z.mul(11.3)));
  const popRadius = popPhase.mul(0.26).add(0.025);
  const popRing = smoothstep(0.036, 0.01, abs(vorPop.x.sub(popRadius)))
    .mul(smoothstep(0.0, 0.14, popPhase))
    .mul(smoothstep(0.95, 0.45, popPhase))
    .mul(popActive)
    .mul(smoothstep(0.2, 0.65, bankDist));
  c = c.add(color(0xd8ff72).mul(popRing.mul(0.62)));

  // Perturbed wave + caustic normal for grazing Fresnel toxic sheen & moonlight specular sparkles
  const nx = cos(p.x.mul(1.15).add(p.y.mul(0.72)).add(t.mul(1.35)))
    .mul(0.11)
    .add(ridgeA.sub(0.5).mul(0.14))
    .add(ridgeB.sub(0.5).mul(0.08));
  const nz = sin(p.x.mul(0.68).sub(p.y.mul(1.48)).sub(t.mul(1.05)))
    .mul(0.11)
    .sub(ridgeA.sub(0.5).mul(0.12))
    .add(foamNoise.sub(0.5).mul(0.09));
  const acidN = normalize(vec3(nx, float(1.0), nz));

  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndotv = dot(acidN, viewDir).clamp(0.0, 1.0);
  const fresnel = pow(ndotv.oneMinus(), float(3.2));
  // Grazing-angle eerie oil-slick emerald-cyan sheen (adds depth without washing out dark core)
  c = mix(c, color(0x46b86a), fresnel.mul(0.28));

  // Crisp animated moonlight specular glints sparkling on wave & caustic crests
  const mDir = vec3(MOON_DIR.x, MOON_DIR.y, MOON_DIR.z);
  const halfVec = normalize(mDir.add(viewDir));
  const ndoth = dot(acidN, halfVec).clamp(0.0, 1.0);
  const glintWide = pow(ndoth, float(28.0)).mul(0.2);
  const glintCrisp = pow(ndoth, float(115.0)).mul(ridgeA.mul(0.8).add(0.35)).mul(1.05);
  c = c.add(color(0xe2ffba).mul(glintWide.add(glintCrisp)).mul(smoothstep(0.0, 0.35, bankDist)));

  m.colorNode = c;
  // Crisp organic feathered waterline on both banks (slightly translucent right at the shallow edge)
  const edgeAlpha = smoothstep(shore, shore.sub(0.16), d).mul(smoothstep(isle, isle.add(0.14), d));
  const depthAlpha = mix(float(0.96), float(0.84), smoothstep(0.55, 0.0, bankDist).mul(shoreFoam.oneMinus()));
  m.opacityNode = edgeAlpha.mul(depthAlpha);
  return m;
}

/** Wet obsidian-moss mud bank with a crisp shimmering toxic caustic bounce right along the waterline. */
function shoreMaterial(inner, outer, island = false) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const p = positionLocal.xy;
  const d = length(p);
  const waterline = island ? islandRadius(p) : shoreRadius(p);
  // 0 at the waterline, 1 where the damp shore fades cleanly into the forest floor
  const k = (island ? d.sub(waterline).div(outer - ISLAND.radius) : d.sub(waterline).div(outer - ACID.radius)).clamp(0, 1);
  const causticBounce = sin(p.x.mul(2.1).add(p.y.mul(1.7)).sub(time.mul(2.2))).mul(0.5).add(0.5);
  const dampTex = mx_noise_float(vec3(p.mul(2.6), 1.3)).mul(0.5).add(0.5);
  const glow = color(0x7be836).mul(smoothstep(0.18, 0.0, k).mul(causticBounce.mul(0.35).add(0.65)).mul(0.26));
  m.colorNode = mix(color(0x0a170c), color(0x182516), k).mul(dampTex.mul(0.25).add(0.85)).add(glow);
  m.opacityNode = smoothstep(1.0, 0.12, k).mul(0.86).mul(smoothstep(inner - 0.05, inner + 0.28, d));
  return m;
}

/** Earth and moss blended by slope, broken up by noise, with animated acid bounce lapping the foot. */
function islandMaterial() {
  const m = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT });
  const n = mx_noise_float(positionWorld.mul(2.2)).mul(0.5).add(0.5);
  const mossy = smoothstep(0.35, 0.8, normalWorld.y.add(n.mul(0.35).sub(0.15)));
  const soilPaint = texture(getDecorTexture('forestSoil'), positionWorld.xz.mul(0.34)).rgb;
  const baseCol = mix(color(0x3a2f25), color(0x3c6a33), mossy).mul(n.mul(0.3).add(0.82));
  m.colorNode = mix(baseCol, baseCol.mul(soilPaint.mul(2.1).add(0.25)), float(0.52));
  const lapShimmer = sin(positionWorld.x.mul(2.4).add(positionWorld.z.mul(2.0)).sub(time.mul(2.1))).mul(0.2).add(0.85);
  const acidBounce = color(0x9dff4a).mul(smoothstep(0.18, 0.0, positionWorld.y).mul(lapShimmer).mul(0.2));
  m.emissiveNode = acidBounce;
  return m;
}

/**
 * GPU-animated 3D rising & popping acid bubbles (single InstancedMesh draw call, zero CPU tick).
 * Distributed across the acid ring strictly outside the island and inside the outer bank.
 */
function buildAcidBubbles() {
  const COUNT = 34;
  const geo = new THREE.SphereGeometry(1, 10, 8);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });

  const idx = float(instanceIndex);
  const h0 = hash(idx.mul(13.71).add(2.19));
  const h1 = hash(idx.mul(27.31).add(7.43));
  const h2 = hash(idx.mul(41.17).add(5.83));
  const speed = float(0.28).add(h0.mul(0.26));
  const phase = fract(time.mul(speed).add(h1.mul(11.3)));

  // Swell smoothly out of the acid, wobble slightly before snapping pop at phase ~0.82
  const swell = smoothstep(0.0, 0.32, phase).mul(smoothstep(0.84, 0.78, phase));
  const wobble = sin(phase.mul(22.0).add(h2.mul(6.28))).mul(0.09).add(1.0);
  const baseR = float(0.055).add(h2.mul(h2).mul(0.085));
  const scaleXZ = baseR.mul(swell).mul(wobble);
  const scaleY = baseR.mul(swell).mul(float(1.12).sub(wobble.sub(1.0).mul(0.6)));
  const liftY = swell.mul(baseR).mul(0.55);

  mat.positionNode = vec3(
    positionLocal.x.mul(scaleXZ),
    positionLocal.y.mul(scaleY).add(liftY),
    positionLocal.z.mul(scaleXZ)
  );

  // Stylized translucent toxic-dome bubble with bright Fresnel rim & crisp specular highlight
  const ndotv = dot(normalView, positionViewDirection).clamp(0, 1);
  const fresnel = pow(ndotv.oneMinus(), float(2.2));
  const topHighlight = smoothstep(0.55, 0.92, normalWorld.y).mul(0.65);
  const popFlash = smoothstep(0.68, 0.8, phase).mul(0.45);
  const col = mix(color(0x36a820), color(0xd8ff6a), fresnel.mul(0.85).add(topHighlight).clamp(0, 1))
    .add(color(0xefff98).mul(popFlash));
  mat.colorNode = col;
  mat.opacityNode = swell.mul(fresnel.mul(0.55).add(0.38));

  const inst = new THREE.InstancedMesh(geo, mat, COUNT);
  inst.name = 'acid_bubbles';
  inst.renderOrder = 3;
  inst.raycast = () => {};

  let seed = 0x9b31a7;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const dummy = new THREE.Object3D();
  const rMin = ISLAND.radius + 0.55;
  const rMax = ACID.radius - 0.55;
  for (let i = 0; i < COUNT; i++) {
    const a = (i / COUNT) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const r = Math.sqrt(rMin * rMin + rand() * (rMax * rMax - rMin * rMin));
    dummy.position.set(Math.cos(a) * r, SURFACE_Y - 0.01, Math.sin(a) * r);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  return inst;
}

/**
 * Subtle rising toxic vapor wisps curling lazily off the acid surface (single InstancedMesh,
 * zero texture dependency, kept low & wispy so the island and portal stone stay crystal clear).
 */
function buildAcidVapor() {
  const COUNT = 14;
  // Crossed vertical planes per wisp so they read smoothly from any viewing angle without billboarding jitter
  const p1 = new THREE.PlaneGeometry(1, 1);
  const p2 = new THREE.PlaneGeometry(1, 1);
  p2.rotateY(Math.PI / 2);
  const mergedPos = new Float32Array(p1.attributes.position.array.length * 2);
  mergedPos.set(p1.attributes.position.array, 0);
  mergedPos.set(p2.attributes.position.array, p1.attributes.position.array.length);
  const mergedUv = new Float32Array(p1.attributes.uv.array.length * 2);
  mergedUv.set(p1.attributes.uv.array, 0);
  mergedUv.set(p2.attributes.uv.array, p1.attributes.uv.array.length);
  const vCount = p1.attributes.position.count;
  const idxA = Array.from(p1.index.array);
  const idxB = Array.from(p2.index.array).map((k) => k + vCount);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
  geo.setIndex([...idxA, ...idxB]);
  geo.computeVertexNormals();

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  });

  const i = float(instanceIndex);
  const h0 = hash(i.mul(19.3).add(4.1));
  const h1 = hash(i.mul(31.7).add(9.2));
  const speed = float(0.11).add(h0.mul(0.06));
  const phase = fract(time.mul(speed).add(h1.mul(7.3)));

  // Gentle rising curl + expansion as each wisp dissipates
  const wScale = float(0.75).add(phase.mul(0.85));
  const hScale = float(0.55).add(phase.mul(0.75));
  const driftX = sin(time.mul(0.7).add(i.mul(1.9)).add(positionLocal.y.mul(2.4))).mul(0.22);
  const driftZ = cos(time.mul(0.62).add(i.mul(2.3)).add(positionLocal.y.mul(2.1))).mul(0.22);
  const riseY = phase.mul(0.95);
  mat.positionNode = vec3(
    positionLocal.x.mul(wScale).add(driftX),
    positionLocal.y.add(0.5).mul(hScale).add(riseY),
    positionLocal.z.mul(wScale).add(driftZ)
  );

  // Soft eroded stylized wisp silhouette
  const u = uv();
  const horiz = smoothstep(0.0, 0.42, u.x).mul(smoothstep(1.0, 0.58, u.x));
  const vert = smoothstep(0.0, 0.25, u.y).mul(smoothstep(1.0, 0.18, u.y));
  const curl = mx_noise_float(vec3(u.mul(vec2(2.6, 2.0)).add(vec2(i.mul(1.7), time.mul(-0.45))), i.mul(0.37))).mul(0.5).add(0.5);
  const mask = horiz.mul(vert).mul(smoothstep(0.28, 0.78, curl));
  const lifeFade = sin(phase.mul(PI));

  mat.colorNode = mix(color(0x5ae03a), color(0xc6ff7a), u.y.mul(0.6).add(0.2));
  mat.opacityNode = mask.mul(lifeFade).mul(0.16);

  const inst = new THREE.InstancedMesh(geo, mat, COUNT);
  inst.name = 'acid_vapor';
  inst.renderOrder = 4;
  inst.raycast = () => {};

  let seed = 0x3f29c1;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const dummy = new THREE.Object3D();
  const rMin = ISLAND.radius + 1.05;
  const rMax = ACID.radius - 0.85;
  for (let k = 0; k < COUNT; k++) {
    const a = (k / COUNT) * Math.PI * 2 + (rand() - 0.5) * 0.2;
    const r = rMin + rand() * (rMax - rMin);
    dummy.position.set(Math.cos(a) * r, SURFACE_Y + 0.02, Math.sin(a) * r);
    dummy.rotation.set(0, rand() * Math.PI, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    inst.setMatrixAt(k, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  return inst;
}

/** A low, uneven mound: a squashed half-sphere with a wandering outline and lumps. */
function islandGeometry() {
  const geo = new THREE.SphereGeometry(1, 48, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const a = Math.atan2(v.z, v.x);
    const r = ISLAND.radius + 0.22 + 0.16 * Math.sin(a * 3 + 0.7) + 0.08 * Math.sin(a * 7 + 2.1);
    const lump = 1 + 0.25 * Math.sin(v.x * 4.1 + 1.3) * Math.cos(v.z * 3.7);
    pos.setXYZ(i, v.x * r, v.y * (ISLAND.height + 0.1) * lump - 0.08, v.z * r);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * The pool's forest-kit dressing, in world space: the same rocks, ferns, grass, dead tree and
 * glowing mushrooms as the woods around it (src/forest.js mounts them with the forest's own
 * instances, so they cost no extra draw call). Rocks sit in clusters of uneven size, sunk into
 * the bank, with tufts and reeds at their feet; the east bank, where the footpath arrives and
 * players take their run-up, stays clear. The island gets a gnarled dead tree on its far (west)
 * side, two low rocks and ferns. Visual only: no colliders, so the challenge plays the same.
 * @returns {{ props: { file: string, item: object, cast: boolean }[], glow: { x: number, y?: number, z: number }[] }}
 */
export function acidPoolDressing() {
  let seed = 0x5eed1a;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const props = [];
  const glow = [];
  const at = (a, r) => [ACID.x + Math.cos(a) * r, ACID.z + Math.sin(a) * r];
  const rock = (x, z, size, height, sink = 0.12) =>
    props.push({
      file: `q_rock_${1 + Math.floor(rand() * 3)}.glb`,
      item: { x, y: -sink, z, ry: rand() * Math.PI * 2, sx: size, sy: height, sz: size * (0.8 + rand() * 0.3), stoneColor: rand() < 0.5 ? 0xb8cae0 : 0xa4b6cc },
      cast: true,
    });
  const tuft = (x, z, fern, tall = 1) => {
    const s = fern ? 0.55 + rand() * 0.35 : 0.75 + rand() * 0.45;
    props.push({
      file: fern ? 'q_fern.glb' : 'q_grass.glb',
      item: { x, y: -0.02, z, ry: rand() * Math.PI * 2, sx: s, sy: s * (fern ? 1 : tall), sz: s },
      cast: false,
    });
  };

  // Shore clusters [angle, distance from the waterline, size]: big ones back on the bank, small
  // ones down at the acid's edge, none in the east (angle 0) take-off strip
  const clusters = [
    [0.95, 0.35, 0.8],
    [1.7, 1.4, 1.45],
    [2.4, 0.1, 0.55],
    [3.05, 0.9, 1.35],
    [3.75, 0.15, 0.7],
    [4.45, 1.6, 1.15],
    [5.1, 0.2, 0.6],
    [5.7, 1.0, 0.95],
  ];
  for (const [a, out, size] of clusters) {
    const r = ACID.radius + out;
    const [x, z] = at(a, r);
    rock(x, z, size, size * 0.62, 0.12 + size * 0.16);
    // One or two smaller companions leaning on it, then pebbles and tufts at its feet
    const companions = size > 0.7 ? 2 : 1;
    for (let i = 0; i < companions; i++) {
      const side = i === 0 ? 1 : -1;
      const [cx, cz] = at(a + side * (0.1 + rand() * 0.06) * (1 + size * 0.2), r + (rand() - 0.6) * 0.5);
      rock(cx, cz, size * (0.38 + rand() * 0.15), size * (0.3 + rand() * 0.12), 0.08);
    }
    for (let i = 0; i < 3 + Math.round(size * 3); i++) {
      const [tx, tz] = at(a + (rand() - 0.5) * 0.32, r + (rand() - 0.2) * 0.9);
      tuft(tx, tz, rand() < 0.45);
    }
    if (size > 0.85) {
      const [gx, gz] = at(a + 0.12, r + 0.55);
      glow.push({ x: gx, z: gz });
    }
  }

  // Reeds in clumps along the waterline, and a few lone pebbles half in the mud
  for (let i = 0; i < 9; i++) {
    const a = 0.75 + (i / 9) * (Math.PI * 2 - 1.5) + (rand() - 0.5) * 0.25;
    for (let k = 0; k < 2 + Math.floor(rand() * 3); k++) {
      const [x, z] = at(a + (rand() - 0.5) * 0.12, ACID.radius - 0.05 + rand() * 0.5);
      tuft(x, z, false, 1.7 + rand() * 0.8);
    }
    const [px, pz] = at(a + 0.2 + rand() * 0.15, ACID.radius + 0.2 + rand() * 1.4);
    rock(px, pz, 0.14 + rand() * 0.12, 0.1 + rand() * 0.06, 0.03);
  }
  const [gx, gz] = at(2.45, ACID.radius + 0.5);
  glow.push({ x: gx, z: gz });

  // The island: a gnarled dead tree on its west side (the stone stays clear in the middle), two
  // low rocks half buried in the mound, ferns and moss tufts round the trunk
  const I = { x: ISLAND.x, z: ISLAND.z };
  props.push({ file: 'q_dead_tree.glb', item: { x: I.x - 0.62, y: 0.04, z: I.z + 0.6, ry: 2.2, rz: 0.1, sx: 0.62, sy: 0.56, sz: 0.62 }, cast: true });
  rock(I.x - 1.05, I.z - 0.35, 0.34, 0.3, 0.02);
  rock(I.x - 0.3, I.z - 0.95, 0.4, 0.26, 0.06);
  rock(I.x + 0.12, I.z - 1.08, 0.17, 0.12, 0.02);
  rock(I.x - 0.55, I.z + 0.9, 0.3, 0.22, 0.04);
  for (const [dx, dz, fern] of [
    [-1.05, -0.2, true],
    [-0.45, 0.5, true],
    [-0.95, 0.65, false],
    [-0.6, -0.5, false],
    [0.05, 0.95, true],
    [-0.1, -0.75, false],
  ])
    tuft(I.x + dx, I.z + dz, fern);
  glow.push({ x: I.x - 0.8, y: 0.12, z: I.z + 0.2 }); // on the mound
  return { props, glow };
}

/** The whole pool, centred on ACID (world space). */
export function buildAcidPool() {
  const g = new THREE.Group();
  g.name = 'acid-pool';
  g.position.set(ACID.x, 0, ACID.z);

  const flat = (mesh, y) => {
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    return mesh;
  };
  const surface = flat(new THREE.Mesh(new THREE.RingGeometry(ISLAND.radius - 0.12, ACID.radius + 0.12, 160, 40), acidSurfaceMaterial()), SURFACE_Y);
  surface.renderOrder = 2;
  const shore = flat(new THREE.Mesh(new THREE.RingGeometry(ACID.radius - 0.6, ACID.bank, 160, 4), shoreMaterial(ACID.radius - 0.6, ACID.bank)), 0.018);
  const islandShore = flat(new THREE.Mesh(new THREE.RingGeometry(0.2, ISLAND.radius + 0.9, 96, 4), shoreMaterial(0.2, ISLAND.radius + 0.9, true)), 0.016);
  shore.renderOrder = islandShore.renderOrder = 1;

  const mound = new THREE.Mesh(islandGeometry(), islandMaterial());
  mound.castShadow = mound.receiveShadow = true;

  const bubbles = buildAcidBubbles();
  const vapor = buildAcidVapor();

  const glow = new THREE.PointLight(0x9dff5a, 1.05, 13, 1.75);
  glow.position.y = 0.75;
  g.add(shore, islandShore, surface, mound, bubbles, vapor, glow);
  return g;
}
