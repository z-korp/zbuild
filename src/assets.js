import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CAULDRON, PIT, LEDGE, TUNNEL, EXIT } from '../shared/level.js';
import {
  toPeakToon,
  createCauldronIronMaterial,
  createFlameMaterial,
  createEmberMaterial,
  createWarmGlowMaterial,
  createSlimeJellyMaterial,
  createJarGlassMaterial,
  createPortalRingMaterial,
  createTimberMaterial,
} from './materials.js';

// Low-poly CC0 models (public/models/lab/, sources and licences in assets-incoming/manifest.json)
// and original Blender models harmonized under the shared Peak-style toon shader (src/materials.js).
// Gameplay code keeps building its primitives, with the same positions, names and colliders;
// dress() swaps their look for the model once it has loaded.

/**
 * The cauldron model is drawn at 82 % (1.56 m wide, 1.09 m tall) to fit its collider
 * (shared/level.js CYLINDERS: radius 0.88, height 1.08) and let a player see the brew; the
 * brew's surface sits in its mouth, under the rim.
 */
const CAULDRON_SCALE = 0.82;
export const BREW_SURFACE = 1.24 * CAULDRON_SCALE;
export const BREW_RADIUS = 0.48 * CAULDRON_SCALE;

// Harmonized stylized material overrides bridging CC0 & Blender assets seamlessly
const cauldronBody = createCauldronIronMaterial(0x2d2838);
const cauldronRim = createCauldronIronMaterial(0x3f384d);
const portalRunes = toPeakToon(
  { color: new THREE.Color(0xf4c446), name: 'M_yellow' },
  { rim: 0.25, warmStone: false, emissive: 0xffc83b, emissiveIntensity: 0.72 }
);
const jelly = createSlimeJellyMaterial();
const jarGlass = createJarGlassMaterial();
const phoenixTip = toPeakToon(
  { color: new THREE.Color(0xffb830), name: 'M_yellow' },
  { rim: 0.28, warmStone: false, emissive: 0xff8c1a, emissiveIntensity: 0.42 }
);
const phoenixMid = toPeakToon(
  { color: new THREE.Color(0xe8581c), name: 'M_orange' },
  { rim: 0.24, warmStone: false, emissive: 0xd94814, emissiveIntensity: 0.25 }
);
const blackSaltCrystal = toPeakToon(
  { color: new THREE.Color(0x2b263d), name: 'Atlas' },
  { rim: 0.34, warmStone: false, emissive: 0x3a2f5c, emissiveIntensity: 0.16 }
);
const moondustGlow = { rim: 0.32, warmStone: false, tint: 0xeaf0ff, emissive: 0x9bb8ff, emissiveIntensity: 0.16 };

// Warm limestone tint for Kenney colormap stone architecture so it matches Blender stone cleanly
const ARCH_STYLE = { rim: 0.06, warmStone: true, tint: 0xf7eee2 };
const BLENDER_ARCH_STYLE = { rim: 0.08, warmStone: true };
const PROP_STYLE = { rim: 0.14, warmStone: true };
const ITEM_STYLE = { rim: 0.24, warmStone: false };

/**
 * Logical object -> model. `at` is the model's offset from the primitive it replaces (models
 * have their origin at the bottom centre, the acid pit at floor level), `rot` its Euler
 * rotation, `scale` its uniform scale, `materials` material swaps by node or material name,
 * `style` options forwarded to `toPeakToon`.
 */
const MODELS = {
  cauldron: {
    file: 'cauldron.glb',
    at: [0, -0.05, 0],
    scale: CAULDRON_SCALE,
    materials: { DarkMetal: cauldronBody, Stone: cauldronRim },
  },
  pedestal: { file: 'pedestal.glb', at: [0, -0.45, 0], style: PROP_STYLE },
  potion: { file: 'potion_flask.glb', style: ITEM_STYLE },
  ladle: { file: 'ladle.glb', at: [0, 0.13, 0], rot: [Math.PI, 0, 0], style: ITEM_STYLE },
  'ingredient:moondust': { file: 'ing_moondust.glb', style: moondustGlow },
  'ingredient:bluecap': { file: 'ing_bluecap.glb', style: ITEM_STYLE },
  'ingredient:blacksalt': { file: 'ing_blacksalt.glb', style: ITEM_STYLE, materials: { Atlas: blackSaltCrystal } },
  'ingredient:emberroot': { file: 'ing_emberroot.glb', style: { ...ITEM_STYLE, emissive: 0xb82e24, emissiveIntensity: 0.14 } },
  'ingredient:mandrake': { file: 'ing_mandrake.glb', style: ITEM_STYLE },
  'ingredient:newt': { file: 'ing_newt_eye.glb', style: ITEM_STYLE, materials: { M_glass: jarGlass } },
  'ingredient:phoenix': { file: 'ing_phoenix_feather.glb', style: ITEM_STYLE, materials: { M_yellow: phoenixTip, M_orange: phoenixMid } },
  'ingredient:toadslime': { file: 'ing_toad_slime.glb', style: ITEM_STYLE, materials: { M_green: jelly } },
  // Child of the pit plane (rotated -90° about X, 0.012 m above the floor)
  acid_pit: { file: 'obstacle_acid_pit.glb', at: [0, 0, -0.012], rot: [Math.PI / 2, 0, 0], style: BLENDER_ARCH_STYLE },
  ledge: { file: 'obstacle_ledge.glb', style: BLENDER_ARCH_STYLE },
  tunnel: { file: 'obstacle_tunnel.glb', style: BLENDER_ARCH_STYLE },
  // The torus floats 1.9 m above EXIT.minY; the model stands on the platform
  portal: {
    file: 'exit_portal.glb',
    at: [0, LEDGE.max[1] - EXIT.minY - 1.9, 0],
    style: BLENDER_ARCH_STYLE,
    materials: { M_yellow: portalRunes, Portal_Ring: createPortalRingMaterial() },
  },
  wall: { file: 'wall_stone.glb', style: ARCH_STYLE },
  floor: { file: 'floor_stone.glb', style: ARCH_STYLE },
  door: { file: 'door_arch.glb', style: ARCH_STYLE },
  fire: { file: 'fire_pit.glb', style: PROP_STYLE },
  sign: { file: 'sign_post.glb', style: PROP_STYLE },
  bookcase: { file: 'decor_bookcase.glb', style: PROP_STYLE },
  book: { file: 'decor_book.glb', style: PROP_STYLE },
  grimoire: { file: 'decor_grimoire_open.glb', style: PROP_STYLE },
  candles: { file: 'decor_candles.glb', style: PROP_STYLE },
  lantern: { file: 'decor_lantern.glb', style: PROP_STYLE },
  table: { file: 'decor_table.glb', style: PROP_STYLE },
  barrel: { file: 'decor_barrel.glb', style: PROP_STYLE },
  chest: { file: 'decor_chest.glb', style: PROP_STYLE },
  crate: { file: 'decor_crate.glb', style: PROP_STYLE },
  banner: { file: 'decor_banner.glb', style: PROP_STYLE },
  cobweb: { file: 'decor_cobweb.glb', style: { rim: 0.08, warmStone: false } },
  skull: { file: 'decor_skull.glb', style: PROP_STYLE },
  scroll: { file: 'decor_scroll.glb', style: PROP_STYLE },
  rug: { file: 'decor_rug.glb', style: { rim: 0.05, warmStone: false } },
};

const loader = new GLTFLoader();
const cache = new Map(); // cacheKey -> Promise<THREE.Object3D>

function load(file, style = PROP_STYLE) {
  const key = `${file}:${JSON.stringify(style)}`;
  if (!cache.has(key))
    cache.set(
      key,
      loader.loadAsync(`/models/lab/${file}`).then(({ scene }) => {
        scene.traverse((o) => {
          if (!o.isMesh) return;
          o.material = toPeakToon(o.material, style);
          o.castShadow = o.receiveShadow = true;
        });
        return scene;
      })
    );
  return cache.get(key);
}

/** A placed copy of a model; `materials` swaps materials by name (e.g. the flask's glass). */
async function instance(name, swaps) {
  const { file, at = [0, 0, 0], rot = [0, 0, 0], scale = 1, style = PROP_STYLE } = MODELS[name];
  const materials = { ...MODELS[name].materials, ...swaps };
  const model = (await load(file, style)).clone();
  model.position.fromArray(at);
  model.rotation.fromArray(rot);
  model.scale.setScalar(scale);
  model.name = `asset:${name}`;
  model.traverse((o) => {
    if (!o.isMesh) return;
    const swap = materials[o.name] ?? materials[o.material.name];
    if (swap) o.material = swap;
  });
  return model;
}

const hidden = new THREE.MeshBasicNodeMaterial({ visible: false });

/**
 * Show the model `name` instead of the primitive meshes of `obj` (a Mesh or a Group). The
 * primitives stay in place, invisible, so anything that tracks them (the ladle's bowl, pick-up
 * boxes) keeps working. Unknown names leave the primitive as it is.
 */
export function dress(obj, name, materials) {
  if (!MODELS[name]) return obj;
  instance(name, materials).then(
    (model) => {
      obj.traverse((o) => {
        if (o.isMesh) o.material = hidden;
      });
      obj.add(model);
    },
    (err) => console.warn(`asset ${name}:`, err)
  );
  return obj;
}

/** Ingredient of the public catalogue, by id. */
export const dressIngredient = (obj, id) => dress(obj, `ingredient:${id}`);

/** Place a model in the level: position, yaw (or [rx, ry, rz] Euler), scale. */
function put(scene, name, [x, y, z], rot = 0, scale = [1, 1, 1]) {
  instance(name).then((model) => {
    model.position.add(new THREE.Vector3(x, y, z));
    if (Array.isArray(rot)) model.rotation.set(rot[0], rot[1], rot[2]);
    else model.rotation.y = rot;
    model.scale.fromArray(scale);
    scene.add(model);
  });
}

/** Stylized glowing ember coals and flickering toon flames tucked under the cauldron. */
function addHearthFlames(scene, [cx, , cz]) {
  const group = new THREE.Group();
  group.position.set(cx, 0.04, cz);

  // Glowing ember mound inside the fire-pit stones
  const emberMat = createEmberMaterial();
  const embers = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 1), emberMat);
  embers.scale.set(1.15, 0.36, 1.15);
  embers.position.y = 0.06;
  group.add(embers);

  // Layered stylized toon flame tongues licking up around the cauldron base & visible from POV
  const flames = [
    { pos: [0, 0.1, 0], r: 0.2, h: 0.42, inner: 0xfff5b8, outer: 0xff7b1c, phase: 0.0 },
    { pos: [0.22, 0.08, 0.24], r: 0.13, h: 0.34, inner: 0xffe478, outer: 0xff5a12, phase: 1.7 },
    { pos: [-0.22, 0.08, 0.24], r: 0.13, h: 0.33, inner: 0xffe478, outer: 0xff6218, phase: 3.1 },
    { pos: [0.0, 0.09, 0.31], r: 0.11, h: 0.31, inner: 0xfff099, outer: 0xff6814, phase: 0.9 },
    { pos: [0.2, 0.08, -0.22], r: 0.12, h: 0.3, inner: 0xffdf7a, outer: 0xf54e12, phase: 4.5 },
    { pos: [-0.2, 0.08, -0.22], r: 0.12, h: 0.32, inner: 0xffe88c, outer: 0xff6b1a, phase: 2.3 },
  ];
  for (const f of flames) {
    const geo = new THREE.ConeGeometry(f.r, f.h, 6);
    geo.translate(0, f.h * 0.5, 0);
    const mesh = new THREE.Mesh(geo, createFlameMaterial(f.inner, f.outer, f.phase));
    mesh.position.set(...f.pos);
    group.add(mesh);
  }
  scene.add(group);
}

/** Add visible warm glowing cores to lanterns and candles so local lights feel grounded. */
function addLightSourceAccents(scene, lanternPositions, candlePos) {
  const lanternGlow = createWarmGlowMaterial(0xffd269, 1.35, 3.8);
  const lanternGeo = new THREE.OctahedronGeometry(0.068, 0);
  for (const [x, y, z] of lanternPositions) {
    const core = new THREE.Mesh(lanternGeo, lanternGlow);
    core.position.set(x, y + 0.21, z);
    scene.add(core);
  }

  // Stylized candle flame tips sitting above decor_candles.glb (height 0.22 m)
  const flameOffsets = [
    [-0.045, 0.235, -0.02, 0.032, 0.075, 0.0],
    [0.05, 0.195, 0.035, 0.026, 0.065, 2.1],
    [-0.005, 0.175, 0.055, 0.024, 0.058, 4.0],
  ];
  for (const [ox, oy, oz, r, h, phase] of flameOffsets) {
    const geo = new THREE.ConeGeometry(r, h, 5);
    geo.translate(0, h * 0.5, 0);
    const tip = new THREE.Mesh(geo, createFlameMaterial(0xfff6c4, 0xff9424, phase));
    tip.position.set(candlePos[0] + ox, candlePos[1] + oy, candlePos[2] + oz);
    scene.add(tip);
  }
}

/** Decorative timber rafters spanning the top of the tall workshop walls to frame the sky. */
function addCeilingBeams(scene) {
  const timber = createTimberMaterial();
  const beamGeo = new THREE.BoxGeometry(10.2, 0.36, 0.32);
  const bracketGeo = new THREE.BoxGeometry(0.55, 0.55, 0.28);
  const zPositions = [10, 6, 2, -2, -6, -10, -14, -18];
  for (const z of zPositions) {
    const beam = new THREE.Mesh(beamGeo, timber);
    beam.position.set(0, 8.05, z);
    beam.castShadow = true;
    beam.receiveShadow = true;
    scene.add(beam);

    for (const side of [-1, 1]) {
      const corbel = new THREE.Mesh(bracketGeo, timber);
      corbel.position.set(side * 4.75, 7.68, z);
      corbel.rotation.z = side * 0.45;
      scene.add(corbel);
    }
  }
}

/**
 * Dress the level around the gameplay primitives of src/world.js: stone wall panels on the
 * inner faces of the outer walls, floor tiles (removing the flat fallback floor so the
 * recessed acid pit basin is revealed), the lab's door, the hearth fire under the cauldron,
 * obstacle sign posts, timber rafters, and lab furniture. Decoration only: no collider changes.
 */
export function furnishLevel(scene, { grid, floor } = {}) {
  // Floor: 4 m tiles flattened slightly in Y so the main surface sits flush with y = 0
  // (every pedestal, table leg, barrel and apprentice foot lands with zero gap), aligned on
  // the acid pit which keeps its own recessed basin.
  load(MODELS.floor.file, MODELS.floor.style).then(() => {
    grid?.removeFromParent();
    floor?.removeFromParent();
  });
  const pitZ = (PIT.minZ + PIT.maxZ) / 2;
  for (let x = -4; x <= 4; x += 4) for (let z = pitZ - 20; z <= 14; z += 4) if (z !== pitZ) put(scene, 'floor', [x, -0.024, z], 0, [1, 0.45, 1]);

  // Ledge top & exit platform floor tiles (flat surface sits ~3.5 mm above LEDGE.max[1] = 1.7)
  const ledgeTileZ = [-19.833, -15.5, -11.167];
  const ledgeScaleZ = 13.02 / 12;
  for (let x = -4; x <= 4; x += 4)
    for (const z of ledgeTileZ) put(scene, 'floor', [x, LEDGE.max[1] - 0.019, z], 0, [1, 0.45, ledgeScaleZ]);

  // High ledge: five 2 m face modules on the platform's front face (clear of box crevices)
  for (let x = -4; x <= 4; x += 2) put(scene, 'ledge', [x, 0, LEDGE.max[2] + 0.05]);

  // Low tunnel: arched wall over the tunnel's boxes + stone panels cleanly tucked above the arch
  put(scene, 'tunnel', [0, LEDGE.max[1], (TUNNEL.minZ + TUNNEL.maxZ) / 2], 0, [1, 1, 1.02]);
  for (const x of [-4, 0, 4]) {
    put(scene, 'wall', [x, LEDGE.max[1] + 2.35, TUNNEL.maxZ - 1.06], 0);
    put(scene, 'wall', [x, LEDGE.max[1] + 2.35, TUNNEL.minZ + 1.06], Math.PI);
  }

  // Walls: 4 m wide, 4.15 m high, 2 m deep modules centred 1 m behind the inner faces, two rows
  const rows = (base) => [base, base + 4.15];
  for (let z = -21; z <= 11; z += 4)
    for (const y of rows(0)) {
      put(scene, 'wall', [-5.98, y, z], Math.PI / 2);
      put(scene, 'wall', [5.98, y, z], -Math.PI / 2);
    }
  for (const x of [-4, 4]) for (const y of rows(0)) put(scene, 'wall', [x, y, 12.98], Math.PI);
  for (const x of [-4, 0, 4]) for (const y of rows(LEDGE.max[1])) put(scene, 'wall', [x, y, -22.98]);

  // Lab end: arched door in the back wall, wall above it
  put(scene, 'door', [0, 0, 11.35], Math.PI);
  put(scene, 'wall', [0, 4.15, 12.98], Math.PI);

  // Overhead timber rafters framing the dusk sky
  addCeilingBeams(scene);

  // Cauldron: fire pit + glowing embers & animated toon flames under it
  put(scene, 'fire', [CAULDRON[0], 0, CAULDRON[2]]);
  addHearthFlames(scene, CAULDRON);

  // Obstacle sign posts: neatly scaled, facing approaching players, completely clear of furniture
  const signScale = [0.64, 0.72, 0.64];
  put(scene, 'sign', [-4.55, 0, PIT.maxZ - 0.05], 0.35, signScale);
  put(scene, 'sign', [-4.35, 0, LEDGE.max[2] + 0.55], 0.2, signScale);
  put(scene, 'sign', [-4.35, LEDGE.max[1], TUNNEL.maxZ + 0.55], 0.2, signScale);
  put(scene, 'sign', [-4.35, LEDGE.max[1], EXIT.maxZ + 0.55], 0.2, signScale);

  // Lab furniture: grounded cleanly against walls, clear of walking lanes, pedestals & pit rim
  put(scene, 'bookcase', [-3.1, 0, 11.72], Math.PI);
  put(scene, 'bookcase', [3.1, 0, 11.72], Math.PI);
  put(scene, 'chest', [4.4, 0, 11.35], Math.PI);
  put(scene, 'barrel', [-4.4, 0, 11.35]);
  put(scene, 'rug', [0, 0.025, 9.8]);

  // West alchemy worktable (scaled cleanly to sit between pit rim z=0.34 and pedestal z=1.58)
  const tableY = 0.76;
  put(scene, 'table', [-3.22, 0, 1.04], Math.PI / 2, [0.76, 0.95, 0.82]);
  put(scene, 'grimoire', [-3.48, tableY, 1.04], Math.PI / 2 + 0.15);
  const candlePos = [-4.05, tableY, 0.98];
  put(scene, 'candles', candlePos);
  put(scene, 'skull', [-2.82, tableY, 1.12], 2.4);
  // Lay the closed book flat on the table surface (half-thickness 0.054 m)
  put(scene, 'book', [-3.04, tableY + 0.054, 0.82], [0, 0.35, Math.PI / 2]);
  put(scene, 'scroll', [-2.52, tableY, 0.96], 0.7);

  // East storage cluster (shifted back cleanly from the acid pit stone rim)
  const cratePos = [3.5, 0, 0.92];
  const barrelPos = [4.42, 0, 1.02];
  put(scene, 'crate', cratePos, 0.26);
  put(scene, 'barrel', barrelPos, 0, [0.92, 0.94, 0.92]);
  const lantern1 = [cratePos[0], 0.6, cratePos[2]];
  const lantern2 = [barrelPos[0], 0.9 * 0.94, barrelPos[2]];
  put(scene, 'lantern', lantern1, 0.2);
  put(scene, 'lantern', lantern2, 0.7);
  addLightSourceAccents(scene, [lantern1, lantern2], candlePos);

  // Banners & cobwebs adding vertical rhythm along the workshop walls
  put(scene, 'banner', [-4.98, 3.2, CAULDRON[2]], Math.PI / 2);
  put(scene, 'banner', [4.98, 3.2, CAULDRON[2]], -Math.PI / 2);
  put(scene, 'banner', [-4.98, 3.2, 9.5], Math.PI / 2);
  put(scene, 'banner', [4.98, 3.2, 9.5], -Math.PI / 2);
  put(scene, 'banner', [-4.98, 3.4, -6.5], Math.PI / 2);
  put(scene, 'banner', [4.98, 3.4, -6.5], -Math.PI / 2);
  put(scene, 'cobweb', [-4.6, 7.6, 11.6], Math.PI * 0.75);
  put(scene, 'cobweb', [4.6, 7.6, 11.6], -Math.PI * 0.75);
}
