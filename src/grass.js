import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  attribute,
  uniform,
  uniformArray,
  varying,
  positionLocal,
  cameraPosition,
  cameraViewMatrix,
  time,
  texture,
  color,
  float,
  vec2,
  vec3,
  vec4,
  sin,
  cos,
  max,
  min,
  mix,
  length,
  dot,
  smoothstep,
} from 'three/tsl';
import {
  ACID,
  BLOCKS,
  CAULDRON,
  CYLINDERS,
  FOREST_RADIUS,
  FORAGE_SPOTS,
  POND,
  TREES,
  ZONE_PROPS,
} from '../shared/level.js';
import { TOON_GRADIENT } from './materials.js';
import { grassFootprintsFor, ROCK_MARGIN } from './grassFootprints.js';

// Night-forest grass field: one GPU-instanced blade tuft per jittered grid cell, laid out once
// and never touched per blade on the CPU again.
//
// - Placement: a deterministic jittered grid over the whole map (r <= FIELD_RADIUS). The density
//   of each cell comes from the same painted masks the ground shader uses (trail/clearing dirt,
//   pond bank, crag gravel, leaf carpet, baked tree AO), plus hard exclusions for every collider,
//   the pond and the forageable ingredients so grass never hides a pickup.
// - Chunks: tufts are bucketed into CHUNK x CHUNK metre chunks. Each chunk is one draw call with
//   an exact bounding sphere, so three.js frustum-culls whole chunks for free.
// - LOD: inside a chunk, tufts are shuffled and carry a rank in [0, 1). The CPU only sets each
//   chunk's instanceCount to the rank prefix that can be visible at its nearest distance; the
//   vertex shader shrinks the remaining tufts smoothly as their rank crosses the distance density,
//   and widens the survivors so the far field still reads as a full carpet. Chunks past lodDist
//   swap to a one-triangle-per-blade tuft.
// - Shading: TSL toon material with the ground's gradient (same moonlight response as the floor),
//   up-facing normals, dark roots to moonlit tips, per-tuft hue jitter, baked tree AO and the
//   campfire warmth all sampled once per vertex. Wind and the player push happen in the vertex
//   shader.

const CHUNK = 8;
const FIELD_RADIUS = 44;
const SPACING = 0.18; // metres between tuft cells at full density
const BLADE_HEIGHT = 0.4; // nominal blade height before per-tuft scale
const BLADES_PER_TUFT = 4;
const MAX_BENDERS = 16; // characters + footprints the vertex shader bends grass around
const BENDER_RADIUS = 0.75; // metres of grass a character bends
const TRAIL_STEP = 0.35; // metres between footprints left behind a moving character
const TRAIL_LENGTH = 4; // footprints kept per character
const RECOVER_S = 1.6; // seconds for pressed grass to stand back up

/** Quality presets. `density` is the share of tufts kept; distances are metres from the camera. */
export const GRASS_QUALITY = {
  off: null,
  low: { density: 0.4, fullDist: 7, maxDist: 30, lodDist: 6, segments: 2, shadows: false },
  high: { density: 1.0, fullDist: 12, maxDist: 44, lodDist: 14, segments: 4, shadows: true },
};
const QUALITY_ORDER = ['off', 'low', 'high'];

export function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** One tuft of BLADES_PER_TUFT curved blades, `segments` quads tall (1 = a single triangle per blade). */
function buildTuftGeometry(segments) {
  const rand = mulberry32(0x51f15e + segments);
  const positions = [];
  const bladeT = [];
  const indices = [];
  for (let b = 0; b < BLADES_PER_TUFT; b++) {
    const yaw = (b / BLADES_PER_TUFT) * Math.PI * 2 + (rand() - 0.5) * 0.7;
    const ox = (rand() - 0.5) * 0.1;
    const oz = (rand() - 0.5) * 0.1;
    const height = BLADE_HEIGHT * (b === 0 ? 1.0 : 0.7 + rand() * 0.25);
    const lean = height * (0.18 + rand() * 0.25);
    const width = 0.05 + rand() * 0.02;
    const wx = Math.cos(yaw);
    const wz = Math.sin(yaw);
    const fx = -wz;
    const fz = wx;
    const base = positions.length / 3;
    for (let s = 0; s < segments; s++) {
      const t = s / segments;
      const half = width * 0.5 * Math.pow(1 - t, 0.75);
      const cx = ox + fx * lean * t * t;
      const cz = oz + fz * lean * t * t;
      positions.push(cx - wx * half, t * height, cz - wz * half, cx + wx * half, t * height, cz + wz * half);
      bladeT.push(t, t);
    }
    positions.push(ox + fx * lean, height, oz + fz * lean);
    bladeT.push(1);
    for (let s = 0; s < segments - 1; s++) {
      const a = base + s * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const last = base + (segments - 1) * 2;
    indices.push(last, last + 1, last + 2);
  }
  return {
    position: new THREE.Float32BufferAttribute(positions, 3),
    bladeT: new THREE.Float32BufferAttribute(bladeT, 1),
    index: new THREE.Uint16BufferAttribute(indices, 1),
  };
}

// Reserve the complete horizontal animation envelope at scatter time. Short seam tufts
// can hug the stone rim; tall field blades also need room for LOD widening, wind and pushes.
const tuftRadius = Math.max(...[1, 2, 4].flatMap((segments) => {
  const p = buildTuftGeometry(segments).position;
  return Array.from({ length: p.count }, (_, i) => Math.hypot(p.getX(i), p.getZ(i)));
}));
export const grassClearance = (scale) => ROCK_MARGIN + tuftRadius * 2.6 + (0.11 * 1.1 + 0.32) * scale;

/** Read an RGBA canvas once so placement uses exactly the masks painted on the ground. */
export function canvasSampler(tex, worldSpan) {
  const img = tex.image;
  const data = img.getContext('2d').getImageData(0, 0, img.width, img.height).data;
  const size = img.width;
  return (x, z, ch) => {
    const px = Math.min(size - 1, Math.max(0, Math.floor((x / worldSpan + 0.5) * size)));
    const py = Math.min(size - 1, Math.max(0, Math.floor((z / worldSpan + 0.5) * size)));
    return data[(py * size + px) * 4 + ch] / 255;
  };
}

/** Hard no-grass areas: colliders, perimeter trunks, stones, pickups, the acid pool, quest walls. */
export function buildExclusions() {
  const discs = [
    ...CYLINDERS.map((c) => ({ x: c.x, z: c.z, r: c.radius + 0.12 })),
    ...TREES.filter((t) => t.perimeter).map((t) => ({ x: t.x, z: t.z, r: (t.trunkRadius ?? 0.4) + 0.12 })),
    ...ZONE_PROPS.flatStones.map((s) => ({ x: s.x, z: s.z, r: s.radius + 0.1 })),
    ...FORAGE_SPOTS.map((s) => ({ x: s.pos[0], z: s.pos[2], r: 0.55 })),
    { x: CAULDRON[0], z: CAULDRON[2], r: 1.6 },
  ];
  // Spatial hash so the ~100k candidate cells test only nearby discs.
  const cell = 4;
  const grid = new Map();
  for (const d of discs) {
    const r = Math.ceil(d.r / cell);
    const gx = Math.floor(d.x / cell);
    const gz = Math.floor(d.z / cell);
    for (let i = gx - r; i <= gx + r; i++) {
      for (let j = gz - r; j <= gz + r; j++) {
        const key = `${i},${j}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(d);
      }
    }
  }
  return (x, z) => {
    const list = grid.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`);
    if (list) for (const d of list) if ((x - d.x) ** 2 + (z - d.z) ** 2 < d.r * d.r) return true;
    // Portal quest: the acid pool with its shore, and the walls and ledges of the quest pieces
    if ((x - ACID.x) ** 2 + (z - ACID.z) ** 2 < (ACID.radius + 1.0) ** 2) return true;
    for (const b of BLOCKS) {
      if (x > b.min[0] - 0.15 && x < b.max[0] + 0.15 && z > b.min[2] - 0.15 && z < b.max[2] + 0.15) return true;
    }
    const nx = (x - POND.x) / (POND.rx + 0.15);
    const nz = (z - POND.z) / (POND.rz + 0.15);
    return nx * nx + nz * nz < 1;
  };
}

/** Lay out every tuft once, bucketed by chunk and shuffled so a prefix is a uniform thinning. */
export function placeTufts({ trailTex, detailTex, worldSpan, groundElevation, onSlab, rockExclusions = () => false }) {
  const trail = canvasSampler(trailTex, worldSpan);
  const detail = canvasSampler(detailTex, worldSpan);
  const excluded = buildExclusions();
  const rand = mulberry32(0x6a55e7);
  const chunks = new Map();
  const cells = Math.ceil((FIELD_RADIUS * 2) / SPACING);
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const x = -FIELD_RADIUS + (i + rand()) * SPACING;
      const z = -FIELD_RADIUS + (j + rand()) * SPACING;
      const keep = rand();
      const r = Math.hypot(x, z);
      if (r > FIELD_RADIUS) continue;
      const dirt = smooth(0.16, 0.5, trail(x, z, 0)); // trails + clearing heart
      const lush = trail(x, z, 1);
      const shore = smooth(0.25, 0.8, trail(x, z, 2));
      const ao = detail(x, z, 0);
      const leaves = smooth(0.15, 0.7, detail(x, z, 1));
      const gravel = smooth(0.15, 0.65, detail(x, z, 2));
      let density = (1 - dirt) * (1 - 0.55 * shore) * (1 - 0.5 * leaves) * (1 - 0.8 * gravel);
      density *= 0.5 + 0.5 * ao; // sparser in deep canopy shade
      if (r > FOREST_RADIUS + 2) density *= 1 - smooth(FOREST_RADIUS + 2, FIELD_RADIUS, r) * 0.6;
      if (keep >= density || excluded(x, z) || onSlab?.(x, z)) continue;
      const scale = (0.62 + 0.38 * density) * (0.8 + rand() * 0.45) * (1 + 0.2 * lush);
      const hue = rand();
      // Consume the same random values even when a newly recorded rock rejects this tuft:
      // grass outside the footprints keeps its original position, density, scale and hue.
      if (rockExclusions(x, z, grassClearance(scale))) continue;
      const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push([x, groundElevation(x, z) - 0.01, z, scale, hue]);
    }
  }
  for (const list of chunks.values()) {
    for (let i = list.length - 1; i > 0; i--) {
      const k = Math.floor(rand() * (i + 1));
      [list[i], list[k]] = [list[k], list[i]];
    }
  }
  return chunks;
}

function createGrassMaterial({ trailTex, detailTex, worldSpan, uniforms }) {
  const mat = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT, side: THREE.DoubleSide });
  const blade = attribute('aBlade', 'vec4'); // x, y, z, height scale
  const meta = attribute('aMeta', 'vec2'); // LOD rank, hue seed
  const t = attribute('bladeT', 'float');
  const root = blade.xyz;

  // Distance LOD: keep the tufts whose rank is under the density at this distance, fade the rest.
  const dist = length(root.xz.sub(cameraPosition.xz));
  const keep = float(1).sub(smoothstep(uniforms.fullDist, uniforms.maxDist, dist)).mul(uniforms.density);
  const vis = smoothstep(meta.x, meta.x.add(0.06), keep);
  const widen = min(float(1).div(max(keep, 0.12).sqrt()), 2.6);

  // Per-tuft yaw from the seed, then scale (height by tuft scale, footprint by the LOD widening).
  const yaw = meta.y.mul(Math.PI * 2);
  const c = cos(yaw);
  const s = sin(yaw);
  const p = positionLocal;
  const lx = p.x.mul(c).sub(p.z.mul(s)).mul(widen);
  const lz = p.x.mul(s).add(p.z.mul(c)).mul(widen);
  const ly = p.y.mul(blade.w).mul(vis);

  // Wind: a slow travelling wave plus a faster per-tuft flutter, weighted by height squared.
  const phase = time.mul(1.5).add(root.x.mul(0.21)).add(root.z.mul(0.29));
  const gust = sin(phase)
    .mul(0.5)
    .add(sin(phase.mul(2.6).add(meta.y.mul(9.0))).mul(0.18))
    .add(sin(time.mul(0.42).add(root.x.mul(0.05)).sub(root.z.mul(0.035))).mul(0.42));
  const bend = t.mul(t).mul(blade.w).mul(vis);
  const wind = vec2(0.82, 0.57).mul(gust.mul(uniforms.wind).mul(bend));

  // Characters (local player, remote players, bots) and their fading footprints: blades splay
  // away from each one and are pressed down under it; `w` fades on the CPU so grass recovers.
  const interaction = Fn(() => {
    const splay = vec2(0, 0).toVar();
    const press = float(0).toVar();
    // The active prefix is uniform across the draw. Idle solo play needs one
    // bender, not sixteen square roots/divides for every vertex in the meadow.
    Loop({ start: 0, end: uniforms.benderCount, type: 'int', condition: '<' }, ({ i }) => {
      const b = uniforms.benders.element(i);
      const away = root.xz.sub(b.xz);
      const d2 = dot(away, away);
      // Outside this radius the original smoothstep is exactly zero. Most
      // blades are nowhere near a character, even with all 16 slots occupied.
      If(d2.lessThan(BENDER_RADIUS * BENDER_RADIUS), () => {
        const d = d2.sqrt();
        const airborne = float(1).sub(smoothstep(0.4, 1.3, b.y.sub(root.y)));
        const w = float(1).sub(smoothstep(0.2, BENDER_RADIUS, d)).mul(b.w).mul(airborne);
        splay.addAssign(away.div(d.add(0.04)).mul(w));
        press.assign(max(press, w));
      });
    });
    return vec3(splay.x, press, splay.y);
  })();
  const splay = interaction.xz;
  const press = interaction.y;
  const push = splay.mul(float(0.32).div(max(length(splay), 1.0))).mul(bend);

  mat.positionNode = vec3(
    root.x.add(lx).add(wind.x).add(push.x),
    root.y.add(ly.mul(float(1).sub(press.mul(0.6)))),
    root.z.add(lz).add(wind.y).add(push.y)
  );
  // Up-facing normals (no back-face flip): grass takes the same moonlight as the ground under it.
  mat.normalNode = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();

  // Colour, evaluated per vertex: dark roots, mossy body, moonlit tips, matching the floor palette.
  const uv = root.xz.div(worldSpan).add(0.5);
  const trailMask = texture(trailTex, uv).level(0);
  const detailMask = texture(detailTex, uv).level(0);
  const hue = meta.y;
  const root0 = color(0x0d1d17);
  const body = mix(color(0x24493a), color(0x2f5a3f), hue);
  const tip = mix(color(0x528c66), color(0x76a06e), smoothstep(0.55, 1.0, hue));
  let col = mix(root0, body, smoothstep(0.0, 0.45, t));
  col = mix(col, tip, smoothstep(0.4, 1.0, t));
  col = col.mul(float(1).add(trailMask.g.mul(0.14))); // lush glades
  col = mix(col, color(0x6b5236), detailMask.g.mul(0.4).mul(t)); // russet tips under the oak grove
  col = mix(col, color(0x4e6274), detailMask.b.mul(0.35)); // cool crag
  col = col.mul(mix(float(0.5), float(1.0), detailMask.r)); // baked canopy AO
  const hearth = smoothstep(8.2, 1.4, length(root.xz));
  col = mix(col, col.mul(vec3(1.25, 1.05, 0.84)), hearth.mul(0.7));
  mat.colorNode = varying(col);
  mat.emissiveNode = varying(color(0x9cc4ff).mul(t.pow(3).mul(0.035)).add(color(0xff7d2a).mul(hearth.mul(t).mul(0.05))));
  return mat;
}

/**
 * Build the grass field. Returns a controller: `update(camera, playerPos)` each frame (per-chunk
 * work only), `setQuality('off' | 'low' | 'high')`, `cycle()`, and `stats()`.
 */
export function createGrassField(scene, { trailTex, detailTex, worldSpan, groundElevation, onSlab, quality = 'high', onQuality }) {
  const group = new THREE.Group();
  group.name = 'grass_field';
  scene.add(group);

  const uniforms = {
    density: uniform(1.0),
    fullDist: uniform(12.0),
    maxDist: uniform(44.0),
    wind: uniform(0.11),
    benderCount: uniform(0, 'int'),
    benders: uniformArray(
      Array.from({ length: MAX_BENDERS }, () => new THREE.Vector4(0, -100, 0, 0)),
      'vec4'
    ),
  };
  const trails = new Map(); // character id -> { last: Vector3, prints: [{ x, y, z, t }] }
  const material = createGrassMaterial({ trailTex, detailTex, worldSpan, uniforms });
  const tufts = { 1: buildTuftGeometry(1), 2: buildTuftGeometry(2), 4: buildTuftGeometry(4) };

  const chunks = [];
  let totalTufts = 0;
  const footprints = grassFootprintsFor(scene);
  const ready = footprints.ready().then(() => {
    for (const list of placeTufts({ trailTex, detailTex, worldSpan, groundElevation, onSlab, rockExclusions: footprints.excludes }).values()) {
      const n = list.length;
      const blade = new Float32Array(n * 4);
      const meta = new Float32Array(n * 2);
      const box = new THREE.Box3();
      const v = new THREE.Vector3();
      list.forEach(([x, y, z, scale, hue], i) => {
        blade.set([x, y, z, scale], i * 4);
        meta.set([i / n, hue], i * 2);
        box.expandByPoint(v.set(x, y, z));
      });
      box.expandByScalar(0.6);
      box.max.y += BLADE_HEIGHT * 1.6;
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const bladeAttr = new THREE.InstancedBufferAttribute(blade, 4);
      const metaAttr = new THREE.InstancedBufferAttribute(meta, 2);
      const meshes = {};
      for (const [segments, tuft] of Object.entries(tufts)) {
        const geo = new THREE.InstancedBufferGeometry();
        geo.setIndex(tuft.index);
        geo.setAttribute('position', tuft.position);
        geo.setAttribute('bladeT', tuft.bladeT);
        geo.setAttribute('aBlade', bladeAttr);
        geo.setAttribute('aMeta', metaAttr);
        geo.instanceCount = n;
        geo.boundingBox = box;
        geo.boundingSphere = sphere;
        const mesh = new THREE.Mesh(geo, material);
        mesh.name = `grass_chunk_${segments}`;
        mesh.castShadow = false;
        mesh.visible = false;
        mesh.raycast = () => {};
        group.add(mesh);
        meshes[segments] = mesh;
      }
      // [segments, mesh] pairs: the per-frame LOD loop walks them without allocating
      chunks.push({ box, n, meshes, lods: Object.entries(meshes).map(([seg, mesh]) => [Number(seg), mesh]) });
      totalTufts += n;
    }
    setQuality(level);
  });

  let preset = null;
  let level = 'off';
  const flat = new THREE.Vector3();

  function setQuality(name) {
    level = GRASS_QUALITY[name] !== undefined ? name : 'high';
    preset = GRASS_QUALITY[level];
    group.visible = !!preset;
    onQuality?.(level);
    if (!preset) return level;
    uniforms.density.value = preset.density;
    uniforms.fullDist.value = preset.fullDist;
    uniforms.maxDist.value = preset.maxDist;
    for (const c of chunks) for (const m of Object.values(c.meshes)) m.receiveShadow = preset.shadows;
    return level;
  }

  /** Feed current character positions plus their fading footprints into the uniform array. */
  function updateBenders(characters) {
    const now = performance.now() / 1000;
    const live = [];
    const seen = new Set();
    for (const { id, position } of characters) {
      seen.add(id);
      let trail = trails.get(id);
      if (!trail) trails.set(id, (trail = { last: position.clone(), prints: [] }));
      if (trail.last.distanceTo(position) > TRAIL_STEP) {
        trail.prints.push({ x: trail.last.x, y: trail.last.y, z: trail.last.z, t: now });
        if (trail.prints.length > TRAIL_LENGTH) trail.prints.shift();
        trail.last.copy(position);
      }
      live.push([position.x, position.y, position.z, 1]);
    }
    for (const [id, trail] of trails) {
      trail.prints = trail.prints.filter((p) => now - p.t < RECOVER_S);
      if (!seen.has(id) && !trail.prints.length) trails.delete(id);
      for (const p of trail.prints) live.push([p.x, p.y, p.z, 1 - smooth(0, RECOVER_S, now - p.t)]);
    }
    live.sort((a, b) => b[3] - a[3]);
    uniforms.benderCount.value = Math.min(live.length, MAX_BENDERS);
    uniforms.benders.array.forEach((v, i) => (live[i] ? v.set(...live[i]) : v.set(0, -100, 0, 0)));
  }

  /** Per frame: per-chunk LOD/count only (no per-blade CPU work), plus the character benders. */
  function update(camera, characters = []) {
    if (!preset) return;
    updateBenders(characters);
    const { fullDist, maxDist, density, lodDist, segments } = preset;
    for (const c of chunks) {
      flat.set(camera.position.x, (c.box.min.y + c.box.max.y) * 0.5, camera.position.z);
      const d = c.box.distanceToPoint(flat);
      const keep = (1 - smooth(fullDist, maxDist, d)) * density;
      const count = Math.min(c.n, Math.ceil(c.n * keep));
      const lod = d > lodDist ? 1 : segments;
      for (const [seg, mesh] of c.lods) {
        const on = count > 0 && seg === lod;
        mesh.visible = on;
        if (on) mesh.geometry.instanceCount = count;
      }
    }
  }

  setQuality(quality);
  return {
    group,
    ready,
    update,
    setQuality,
    cycle: () => setQuality(QUALITY_ORDER[(QUALITY_ORDER.indexOf(level) + 1) % QUALITY_ORDER.length]),
    get quality() {
      return level;
    },
    stats: () => ({ quality: level, chunks: chunks.length, totalTufts }),
  };
}
