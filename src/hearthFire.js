import * as THREE from 'three/webgpu';
import {
  float,
  vec2,
  vec3,
  sin,
  cos,
  pow,
  abs,
  length,
  mix,
  clamp,
  step,
  smoothstep,
  fract,
  max,
  hash,
  mx_noise_float,
  uv,
  time,
  instanceIndex,
  positionLocal,
  cameraPosition,
  varying,
  TWO_PI,
} from 'three/tsl';

// Stylized cartoon hearth fire under the cauldron, all in TSL and driven by `time` alone
// (no per-frame CPU work):
//   1. Flame sheets: camera-facing (around Y) instanced quads whose teardrop silhouette is torn by
//      upward-scrolling noise and cut into hard toon bands (white-hot core, yellow, orange,
//      dark-red tips). Alpha-tested so the bands stay crisp and overlapping sheets sort by depth.
//   2. Heat glow: one soft additive halo behind the flames so the fire reads as a light source.
//   3. Embers: stateless sprites spiralling up out of the pit, cooling from yellow to red.
//   4. Ground glow: a flickering warm pool on the clearing floor around the pit.

const FLAME_COUNT = 13;
const EMBER_COUNT = 26;

// Flames burst out from under the cauldron belly (body radius ~0.65 at y ~0.45, stone ring ~0.85)
// and lick up its sides
const FLAME_RING_MIN = 0.4;
const FLAME_RING_MAX = 0.74;

/** Organic, noise-torn toon flame sheet material (one instanced draw call). */
function flameSheetMaterial(origin) {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  mat.alphaTest = 0.5;

  const idx = float(instanceIndex);
  const h0 = hash(idx.mul(12.9).add(1.7));
  const h1 = hash(idx.mul(31.3).add(5.1));
  const h2 = hash(idx.mul(57.7).add(9.4));

  // Ring placement: the big flames sit in the middle, smaller ones lick out around the rim
  const angle = idx.mul(2.39996).add(h0.mul(0.6)); // golden angle spread
  const ringR = mix(float(FLAME_RING_MIN), float(FLAME_RING_MAX), pow(h1, float(0.7)));
  const centre = vec3(cos(angle).mul(ringR), float(0.06), sin(angle).mul(ringR));
  const outer = smoothstep(FLAME_RING_MIN, FLAME_RING_MAX, ringR);

  // Size + a soft breathing flicker of the height
  const t = time.mul(float(1.0).add(h2.mul(0.35)));
  const flicker = sin(t.mul(7.3).add(h0.mul(20.0))).mul(0.08).add(sin(t.mul(12.1).add(h1.mul(9.0))).mul(0.05)).add(1.0);
  const height = mix(float(0.55), float(0.82), outer).mul(float(0.8).add(h2.mul(0.35))).mul(flicker);
  const width = height.mul(float(0.46).add(h0.mul(0.12)));

  // Cylindrical billboard: rotate the quad about Y to face the camera
  const toCam = cameraPosition.xz.sub(centre.xz.add(vec2(origin[0], origin[2])));
  const dir = toCam.div(max(length(toCam), 1e-4));
  const right = vec3(dir.y, 0.0, dir.x.negate());
  const py = positionLocal.y; // 0..1 (quad translated so its base sits at 0)
  // Lean outward and sway, more toward the tip
  const sway = sin(t.mul(3.1).add(h1.mul(12.0)).sub(py.mul(2.4))).mul(0.06).mul(py.mul(py));
  const lean = vec3(cos(angle), 0.0, sin(angle)).mul(py.mul(py).mul(0.1).mul(outer));
  mat.positionNode = centre
    .add(right.mul(positionLocal.x.mul(width).add(sway)))
    .add(vec3(0.0, py.mul(height), 0.0))
    .add(lean);

  // --- Fragment: noise-torn teardrop with toon bands ---
  const vSeed = varying(h0.mul(17.0).add(h1.mul(5.0)), 'vFlameSeed');
  const q = uv();
  const y = q.y;
  const x = q.x.sub(0.5).mul(2.0); // -1..1
  const scroll = time.mul(2.3);
  const n1 = mx_noise_float(vec3(x.mul(1.4), y.mul(2.1).sub(scroll), vSeed));
  const n2 = mx_noise_float(vec3(x.mul(3.4), y.mul(4.6).sub(scroll.mul(1.6)), vSeed.add(7.3)));
  // Noise bends the flame sideways more toward the tip
  const xd = x.add(n1.mul(0.3).mul(y.add(0.15)));
  // Teardrop width: round belly near the base, pinching into a tongue at the tip
  const belly = smoothstep(0.0, 0.2, y).mul(0.35).add(0.65);
  const profile = pow(float(1.0).sub(y), float(1.1)).mul(belly).mul(0.85);
  const tear = n2.mul(0.22).add(n1.mul(0.12)).mul(y.add(0.2)); // ragged edges and licking tongues
  const field = profile.sub(abs(xd)).add(tear).sub(smoothstep(0.55, 1.0, y).mul(0.12));

  const inFlame = step(0.0, field);
  const bandOrange = step(0.08, field);
  const bandYellow = step(0.2, field.add(smoothstep(0.6, 0.0, y).mul(0.05)));
  const bandCore = step(0.36, field.add(smoothstep(0.5, 0.0, y).mul(0.08))).mul(step(y, 0.45));

  const tipRed = mix(vec3(0.85, 0.2, 0.06), vec3(0.55, 0.08, 0.05), smoothstep(0.35, 0.9, y));
  const orange = vec3(1.1, 0.42, 0.08);
  const yellow = vec3(1.2, 0.74, 0.2);
  const core = vec3(1.35, 1.15, 0.7); // above the bloom threshold: the core glows
  let col = tipRed;
  col = mix(col, orange, bandOrange);
  col = mix(col, yellow, bandYellow);
  col = mix(col, core, bandCore);
  // Gentle per-sheet brightness flicker
  col = col.mul(sin(time.mul(9.0).add(vSeed)).mul(0.06).add(1.0));

  mat.colorNode = col;
  mat.opacityNode = inFlame;
  return mat;
}

/** Soft additive heat halo behind the flames. */
function heatGlowMaterial() {
  const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const d = length(uv().sub(0.5).mul(2.0));
  const flicker = sin(time.mul(6.7)).mul(0.08).add(sin(time.mul(11.3)).mul(0.05)).add(1.0);
  mat.colorNode = vec3(1.0, 0.42, 0.12);
  mat.opacityNode = pow(clamp(float(1.0).sub(d), 0.0, 1.0), float(2.2)).mul(0.32).mul(flicker);
  return mat;
}

/** Stateless embers spiralling up out of the pit, cooling from yellow to dark red. */
function emberMaterial() {
  const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const idx = float(instanceIndex);
  const h0 = hash(idx.mul(11.3).add(2.1));
  const h1 = hash(idx.mul(23.9).add(6.7));
  const h2 = hash(idx.mul(41.1).add(3.3));
  const life = fract(time.mul(float(0.28).add(h0.mul(0.22))).add(h1));
  const a0 = h2.mul(TWO_PI);
  const r0 = float(0.25).add(h1.mul(0.4));
  // Hot air hugs the cauldron belly, then embers drift free above the rim
  const rise = life.mul(float(1.5).add(h0.mul(0.8)));
  const spiral = a0.add(life.mul(float(2.2).add(h2.mul(1.5))));
  const flare = smoothstep(0.25, 1.0, rise).mul(0.45);
  const radius = r0.add(smoothstep(0.0, 0.5, rise).mul(0.42)).add(flare.mul(h0));
  const wobble = sin(life.mul(19.0).add(h1.mul(30.0))).mul(0.04);
  mat.positionNode = vec3(cos(spiral).mul(radius).add(wobble), float(0.12).add(rise), sin(spiral).mul(radius));

  const env = smoothstep(0.0, 0.08, life).mul(smoothstep(1.0, 0.55, life));
  const twinkle = sin(time.mul(14.0).add(h2.mul(40.0))).mul(0.3).add(0.85);
  const sz = float(0.022).add(h0.mul(0.02)).mul(env);
  mat.scaleNode = vec2(sz.mul(0.7), sz.mul(1.35)); // a little streaked by the updraft

  const vLife = varying(life, 'vEmberLife');
  const vAlpha = varying(env.mul(twinkle), 'vEmberAlpha');
  const q = uv().sub(0.5).mul(2.0);
  const d = length(q);
  const shape = smoothstep(1.0, 0.35, d);
  const hot = smoothstep(0.55, 0.0, d);
  const ember = mix(vec3(1.4, 0.9, 0.35), vec3(0.95, 0.22, 0.06), smoothstep(0.15, 0.85, vLife));
  mat.colorNode = mix(ember, vec3(1.5, 1.3, 0.9), hot.mul(0.5).mul(float(1.0).sub(vLife)));
  mat.opacityNode = shape.mul(vAlpha);
  return mat;
}

/** Flickering warm light pool on the clearing floor around the pit. */
function groundGlowMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const p = uv().sub(0.5).mul(2.0);
  const d = length(p);
  const n = mx_noise_float(vec3(p.mul(2.2), time.mul(1.3))).mul(0.12);
  const flicker = sin(time.mul(7.1)).mul(0.07).add(sin(time.mul(12.9)).mul(0.05)).add(1.0);
  const pool = smoothstep(1.0, 0.25, d.add(n));
  mat.colorNode = vec3(1.0, 0.45, 0.14);
  mat.opacityNode = pool.mul(pool).mul(0.14).mul(flicker);
  return mat;
}

/**
 * Mount the stylized hearth fire under the cauldron.
 * @param {THREE.Scene} scene
 * @param {[number, number, number]} origin pit centre on the ground
 * @returns {THREE.Group}
 */
export function addHearthFire(scene, origin) {
  const root = new THREE.Group();
  root.name = 'hearth_fire';
  root.position.set(origin[0], 0, origin[2]);

  const sheet = new THREE.PlaneGeometry(1, 1);
  sheet.translate(0, 0.5, 0);
  const flames = new THREE.InstancedMesh(sheet, flameSheetMaterial(origin), FLAME_COUNT);
  flames.name = 'hearth_flames';

  const glow = new THREE.Sprite(heatGlowMaterial());
  glow.name = 'hearth_heat_glow';
  glow.position.set(0, 0.32, 0);
  glow.scale.set(1.9, 1.3, 1);

  const embers = new THREE.Sprite(emberMaterial());
  embers.name = 'hearth_embers';
  embers.count = EMBER_COUNT;

  const groundGeo = new THREE.PlaneGeometry(3.2, 3.2);
  groundGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(groundGeo, groundGlowMaterial());
  ground.name = 'hearth_ground_glow';
  ground.position.y = 0.015;

  for (const o of [flames, glow, embers, ground]) {
    o.frustumCulled = false;
    o.raycast = () => {};
    root.add(o);
  }
  scene.add(root);
  return root;
}

export { FLAME_COUNT, EMBER_COUNT };
