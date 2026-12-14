import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  uv,
  vec2,
  vec3,
  float,
  int,
  sin,
  cos,
  pow,
  sqrt,
  fract,
  floor,
  dot,
  length,
  normalize,
  smoothstep,
  mix,
  time,
  uniform,
  positionLocal,
  positionWorld,
  cameraPosition,
  modelPosition,
  PI,
  texture,
} from 'three/tsl';

// Stylized WebGPU TSL liquids:
// - Shared animated 2D Voronoi cellular caustic primitive (`voronoi2D`) and subdivided radial
//   disc geometry helper (`createSubdividedDiscGeometry`) reused by pond, acid pool, and cauldron
// - Cauldron brew surface (ingredient-tinted arcane Voronoi swirls, subsurface hearth core glow,
//   Fresnel sheen, frothy stirring rim, and 3D simmering vortex displacement)
// - Shared `brewSimmer` / `brewSurfaceHeight` height function synced with `src/cauldronVfx.js`

const hash2 = Fn(([c]) => fract(sin(dot(c, vec2(127.1, 311.7))).mul(43758.5453)));

const hash22 = Fn(([p]) => {
  // Arithmetic hash: no transcendental functions for each candidate cell.
  const h = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  h.addAssign(dot(h, h.yzx.add(33.33)));
  return fract(h.xx.add(h.yz).mul(h.zy));
});

/** Smooth value noise in [0, 1]. */
const noise = Fn(([p]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  const a = hash2(i);
  const b = hash2(i.add(vec2(1, 0)));
  const c = hash2(i.add(vec2(0, 1)));
  const d = hash2(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
});

/**
 * Animated Voronoi caustics with the original 3x3 neighbourhood and site motion.
 * Keep the irregular cell silhouettes; cache the warped input and use an arithmetic
 * hash and branchless nearest-distance reduction to reduce fragment work.
 * Returns `vec3(f1, f2, cellId)` where:
 *   - `f1` is Euclidean distance to the nearest cell center (great for bubbles/dots)
 *   - `f2 - f1` is distance to the nearest Voronoi ridge (razor-sharp Wind-Waker caustic webs)
 *   - `cellId` is a deterministic per-cell hash in [0, 1] (for staggered bubble popping)
 */
export const voronoi2D = Fn(([p, phase]) => {
  // MaterialX domain warps can contain several octaves of noise. Materialize the
  // inputs BEFORE the cell loops: otherwise TSL emits those expressions inside
  // every iteration (nine full domain evaluations per layer on Metal).
  const point = p.toVar();
  const animationPhase = phase.toVar();
  const n = floor(point).toVar();
  const f = fract(point).toVar();
  const f1 = float(8.0).toVar();
  const f2 = float(8.0).toVar();
  const id = float(0.0).toVar();

  Loop({ start: -1, end: int(1), name: 'y', condition: '<=' }, ({ y }) => {
    Loop({ start: -1, end: int(1), name: 'x', condition: '<=' }, ({ x }) => {
      const g = vec2(float(x), float(y));
      const o = hash22(n.add(g));
      const anim = vec2(
        sin(animationPhase.add(o.x.mul(6.2831))),
        cos(animationPhase.mul(0.91).add(o.y.mul(6.2831)))
      )
        .mul(0.36)
        .add(0.5);
      const r = g.add(anim).sub(f);
      const d = dot(r, r);
      // Keep the two smallest distances without divergent per-fragment branches.
      id.assign(d.lessThan(f1).select(o.x, id));
      f2.assign(f2.min(f1.max(d)));
      f1.assign(f1.min(d));
    });
  });

  return vec3(sqrt(f1), sqrt(f2), id);
});

/**
 * Closed planar disc in the XY plane (facing +Z, exact CircleGeometry UV layout) with concentric
 * radial ring subdivisions so TSL vertex waves deform smoothly across the entire interior.
 */
export function createSubdividedDiscGeometry(radius = 1, radialSegments = 64, ringSegments = 20) {
  const positions = [0, 0, 0];
  const normals = [0, 0, 1];
  const uvs = [0.5, 0.5];
  const indices = [];
  const stride = radialSegments + 1;

  for (let r = 1; r <= ringSegments; r++) {
    const frac = r / ringSegments;
    const rad = radius * frac;
    for (let s = 0; s <= radialSegments; s++) {
      const a = (s / radialSegments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      positions.push(ca * rad, sa * rad, 0);
      normals.push(0, 0, 1);
      uvs.push(ca * frac * 0.5 + 0.5, sa * frac * 0.5 + 0.5);
    }
  }

  // Center triangle fan (closed, zero pinhole)
  for (let s = 0; s < radialSegments; s++) {
    indices.push(0, 1 + s, 1 + s + 1);
  }
  // Concentric quad rings
  for (let r = 1; r < ringSegments; r++) {
    const rowA = 1 + (r - 1) * stride;
    const rowB = 1 + r * stride;
    for (let s = 0; s < radialSegments; s++) {
      const a = rowA + s;
      const b = rowB + s;
      const c = rowB + s + 1;
      const d = rowA + s + 1;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const rotate = (p, a) => vec2(p.x.mul(cos(a)).sub(p.y.mul(sin(a))), p.x.mul(sin(a)).add(p.y.mul(cos(a))));

/**
 * Idle simmer height of the brew, in disc units (multiply by 1 / radius for world units).
 * Shared with the cauldron VFX so surface bubbles and pop rings ride the same waves.
 * @param r distance from the disc centre (0-1), p swirled disc position
 */
export const brewSimmer = (r, p) => sin(r.mul(10.0).sub(time.mul(3.0))).mul(0.008).add(cos(p.x.mul(5.0).add(time.mul(2.1))).mul(0.005));

/**
 * World-space simmer height at a point of the brew given in the cauldron's local XZ plane
 * (the still-brew approximation: no ladle vortex).
 */
export function brewSurfaceHeight(x, z, radius) {
  const disc = vec2(x, z.negate()).div(radius); // the disc lies rotated -90 degrees about X
  return brewSimmer(length(disc), rotate(disc, time.mul(0.18))).div(radius);
}

/**
 * Cauldron surface: a disc of radius `radius` lying flat (local +Z is world +Y).
 * Drive it with the returned uniforms:
 * colour (mix of the ingredients' colours), murk (0 clear - 1 cloudy), swirl (0 still - 1 stirred)
 * and vortex (centre of the swirl in disc space, -1..1).
 */
export function cauldronLiquid(radius) {
  const u = {
    colour: uniform(new THREE.Color(0x6e53a8)),
    murk: uniform(0),
    swirl: uniform(0),
    vortex: uniform(new THREE.Vector2()),
  };
  const material = new THREE.MeshBasicNodeMaterial();
  const disc = uv().sub(0.5).mul(2); // -1..1
  const toVortex = disc.sub(u.vortex);
  const dv = length(toVortex);
  const r = length(disc);

  // Vortex: points closer to the ladle turn faster, the whole pot drifts round with the stir
  const angle = u.swirl.mul(time.mul(5.4).add(float(1.75).div(dv.add(0.24)))).add(time.mul(0.22));
  const p = rotate(toVortex, angle).add(u.vortex);

  // Gentle domain warp for organic boiling convection
  const warpX = noise(p.mul(2.6).add(vec2(time.mul(0.35), time.mul(-0.22)))).sub(0.5).mul(0.28);
  const warpY = noise(p.mul(2.6).add(vec2(time.mul(-0.27), time.mul(0.31))).add(vec2(4.7, 1.9))).sub(0.5).mul(0.28);
  const pw = p.add(vec2(warpX, warpY));

  // Dual-layer animated Voronoi arcane caustics: primary glowing alchemy web + fine secondary fizz
  const vorA = voronoi2D(pw.mul(3.1).add(vec2(time.mul(0.14), time.mul(-0.11))), time.mul(1.05));
  const vorB = voronoi2D(rotate(pw, float(0.8)).mul(5.4).sub(vec2(time.mul(0.2), time.mul(0.16))), time.mul(1.55));
  const ridgeA = smoothstep(0.26, 0.035, vorA.y.sub(vorA.x));
  const ridgeB = smoothstep(0.22, 0.03, vorB.y.sub(vorB.x));
  const webNodes = ridgeA.mul(ridgeB).mul(1.35);

  // Concentric simmering wave rings + active ladle spiral ribbon
  const rings = sin(r.mul(13.0).sub(time.mul(2.9))).mul(0.5).add(0.5);
  const spiral = sin(dv.mul(15.0).sub(angle.mul(2.0)).add(time.mul(1.8))).mul(0.5).add(0.5).mul(u.swirl);

  // Rich depth-layered ingredient palette (keeps clear read of ingredient colour mix)
  const base = vec3(u.colour);
  const cloudNoise = noise(pw.mul(2.2).add(vec2(time.mul(0.15), time.mul(-0.12))));
  const murky = mix(base, base.mul(0.76).add(vec3(0.16, 0.12, 0.14)), u.murk.mul(cloudNoise.mul(0.45).add(0.22)));
  const abyss = murky.mul(0.34);
  const mid = murky.mul(0.88);
  const luminous = murky.mul(1.36).add(vec3(0.12, 0.13, 0.14));
  const crest = murky.mul(1.62).add(vec3(0.28, 0.3, 0.28));

  // Stylized painterly cel-blended body (crisp anti-aliased transitions, never flat muddy noise)
  const bodyLevel = smoothstep(0.22, 0.62, cloudNoise.mul(0.55).add(rings.mul(0.25)).add(spiral.mul(0.45)));
  let c = mix(abyss, mid, bodyLevel);
  // Subtle deeper funnel in the vortex eye while stirring
  c = mix(c, abyss.mul(0.68), u.swirl.mul(smoothstep(0.48, 0.0, dv)).mul(0.55));

  // Luminous Voronoi alchemy veins + shimmering intersection nodes
  const veinMask = ridgeA.mul(0.68).add(ridgeB.mul(0.34)).add(spiral.mul(0.42)).clamp(0, 1);
  c = mix(c, luminous, smoothstep(0.28, 0.72, veinMask).mul(float(0.68).add(u.murk.mul(0.2))));
  c = c.add(crest.mul(webNodes.mul(float(0.32).add(u.swirl.mul(0.28)).add(u.murk.mul(0.16)))));

  // Sub-surface warm hearth core glow + potion radiance from beneath
  const coreWarmth = smoothstep(0.84, 0.0, r).mul(float(0.2).add(u.murk.mul(0.16)));
  c = c.add(mix(vec3(0.36, 0.17, 0.07), base.mul(0.52).add(vec3(0.12, 0.08, 0.05)), u.murk).mul(coreWarmth));

  // Grazing Fresnel liquid sheen + soft specular sparkle on the rippling brew
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const nX = cos(pw.x.mul(7.0).add(time.mul(2.2))).mul(0.08).add(ridgeA.sub(0.5).mul(0.06));
  const nZ = sin(pw.y.mul(7.0).sub(time.mul(1.9))).mul(0.08).add(ridgeB.sub(0.5).mul(0.06));
  const brewN = normalize(vec3(nX, float(1.0), nZ));
  const fresnel = pow(dot(brewN, viewDir).clamp(0, 1).oneMinus(), float(2.6));
  c = c.add(mix(luminous, vec3(0.95, 0.96, 1.0), float(0.45)).mul(fresnel.mul(0.24)));

  // Crisp scalloped Voronoi foam collar hugging the iron lip (intensifies when stirring or brewing)
  const rimZone = smoothstep(0.7, 0.9, r).mul(smoothstep(0.99, 0.91, r));
  const rimFoam = rimZone
    .mul(smoothstep(0.26, 0.62, ridgeB.mul(0.7).add(noise(pw.mul(8.5).add(time.mul(0.9))).mul(0.55))))
    .mul(float(0.42).add(u.swirl.mul(0.48)).add(u.murk.mul(0.15)))
    .clamp(0, 0.92);
  const foamTint = mix(vec3(0.98, 0.96, 0.9), luminous, float(0.35));
  c = mix(c, foamTint, rimFoam);
  // Crisp dark contact meniscus right against the cast-iron lip
  c = mix(c, abyss.mul(0.5), smoothstep(0.9, 0.995, r));

  // Reactive simmering breathing pulse (calibrated so only the brightest arcane crests kiss bloom)
  const glowPulse = sin(time.mul(2.6)).mul(0.05).add(1.04).add(u.murk.mul(0.08)).add(u.swirl.mul(0.1));
  // Surface bubbles are 3D meshes in src/cauldronVfx.js, riding brewSurfaceHeight
  material.colorNode = c.mul(glowPulse);

  // Smooth 3D idle simmer wave + ladle vortex funnel (in disc local Z = world Y)
  const simmer = brewSimmer(r, p);
  const dip = u.swirl.mul(smoothstep(0.76, 0, dv)).mul(0.085);
  material.positionNode = positionLocal.add(vec3(0, 0, simmer.sub(dip).div(radius)));
  return { material, uniforms: u };
}

/**
 * Stylized rising steam & alchemy wisps curling up from the cauldron brew (single shared TSL shader).
 * Tints dynamically with `brewUniforms.colour` and rises faster when stirring.
 */
export function cauldronSteam(scene, [cx, cy, cz], brewUniforms, count = 6) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  g.addColorStop(0.55, 'rgba(255, 255, 255, 0.42)');
  g.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const steamTexture = new THREE.CanvasTexture(canvas);
  steamTexture.colorSpace = THREE.SRGBColorSpace;

  const material = new THREE.SpriteNodeMaterial({ map: steamTexture, transparent: true, depthWrite: false });
  const seed = modelPosition.x.mul(13.7).add(modelPosition.z.mul(19.3));
  const speed = float(0.24).add(fract(seed.mul(0.27)).mul(0.11));
  const phase = fract(time.mul(speed).add(seed));
  const swirlWobble = float(0.12).add(brewUniforms.swirl.mul(0.08));
  material.positionNode = vec3(
    sin(time.mul(1.3).add(seed)).mul(swirlWobble),
    phase.mul(1.25),
    cos(time.mul(1.1).add(seed)).mul(swirlWobble)
  );
  // colorNode and opacityNode replace the map: sample it back in, or the wisp draws as a square
  const sprite = texture(steamTexture);
  material.colorNode = sprite.rgb.mul(mix(vec3(1.0, 0.98, 0.94), vec3(brewUniforms.colour), float(0.42).add(brewUniforms.murk.mul(0.25))));
  material.opacityNode = sprite.a.mul(sin(phase.mul(PI)).mul(float(0.18).add(brewUniforms.murk.mul(0.08)).add(brewUniforms.swirl.mul(0.1))));
  material.scaleNode = vec2(phase.mul(0.45).add(0.18));

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const rad = 0.08 + (i % 3) * 0.085;
    const wisp = new THREE.Sprite(material);
    wisp.position.set(cx + Math.cos(angle) * rad, cy + 0.06, cz + Math.sin(angle) * rad);
    wisp.raycast = () => {};
    scene.add(wisp);
  }
}
