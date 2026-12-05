import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fract, float, sin, cos, time, vec2, vec3, PI, texture, modelPosition } from 'three/tsl';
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
  createCarvedStoneMaterial,
  createWindowGlowMaterial,
  createRunnerRugMaterial,
} from './materials.js';

// Low-poly CC0 models (public/models/lab/) and original Blender models harmonized under
// our bright Peak-style toon shader (src/materials.js), plus bespoke architectural dressing
// (stone pilasters, arched timber roof trusses, sunlit clerestory windows, sconces, wall shelves).
// Gameplay code keeps building its primitives with the same positions, names and colliders.

/**
 * The cauldron model is drawn at 82 % (1.56 m wide, 1.09 m tall) to fit its collider
 * (shared/level.js CYLINDERS: radius 0.88, height 1.08) and let a player see the brew; the
 * brew's surface sits in its mouth, under the rim.
 */
const CAULDRON_SCALE = 0.82;
export const BREW_SURFACE = 1.24 * CAULDRON_SCALE;
export const BREW_RADIUS = 0.48 * CAULDRON_SCALE;

// Harmonized stylized material overrides bridging CC0 & Blender assets seamlessly
const cauldronBody = createCauldronIronMaterial(0x3a3542);
const cauldronRim = createCauldronIronMaterial(0x504858);
const portalRunes = toPeakToon(
  { color: new THREE.Color(0xf7c948), name: 'M_yellow' },
  { rim: 0.25, warmStone: false, emissive: 0xffc83b, emissiveIntensity: 0.7 }
);
const jelly = createSlimeJellyMaterial();
const jarGlass = createJarGlassMaterial();
const phoenixTip = toPeakToon(
  { color: new THREE.Color(0xffc038), name: 'M_yellow' },
  { rim: 0.28, warmStone: false, emissive: 0xff8c1a, emissiveIntensity: 0.4 }
);
const phoenixMid = toPeakToon(
  { color: new THREE.Color(0xeb5e20), name: 'M_orange' },
  { rim: 0.24, warmStone: false, emissive: 0xd94814, emissiveIntensity: 0.24 }
);
const blackSaltCrystal = toPeakToon(
  { color: new THREE.Color(0x332d4a), name: 'Atlas' },
  { rim: 0.36, warmStone: false, emissive: 0x453a6e, emissiveIntensity: 0.2 }
);
// Named glow materials of the Blender pass (26984b6): moon dust and the fire pit's embers
const moondustGlow = createWarmGlowMaterial(0xc6dcff, 1.15, 2.6);
const hearthEmbers = createEmberMaterial();
const moondustStyle = {
  rim: 0.34,
  warmStone: false,
  liftDark: 0.24,
  tint: 0xf0f6ff,
  emissive: 0xb8d4ff,
  emissiveIntensity: 0.2,
};

// Style presets: finely sculpted / fluted props skip receiveShadow to stay 100% free of shadow acne
const ARCH_STYLE = { rim: 0.08, warmStone: true, tint: 0xfbf3e6 };
const BLENDER_ARCH_STYLE = { rim: 0.09, warmStone: true, liftDark: 0.1, tint: 0xfff0da };
const PEDESTAL_STYLE = { rim: 0.16, warmStone: true, liftDark: 0.3, tint: 0xf8e9d0 };
const PROP_STYLE = { rim: 0.14, warmStone: true };
const ITEM_STYLE = { rim: 0.26, warmStone: false };

/**
 * Logical object -> model. `receiveShadow: false` prevents blocky self-shadowing acne on
 * fluted pedestals, small desk props, and ingredients while keeping crisp cast shadows on the floor.
 */
const MODELS = {
  cauldron: {
    file: 'cauldron.glb',
    at: [0, -0.05, 0],
    scale: CAULDRON_SCALE,
    receiveShadow: false,
    materials: { DarkMetal: cauldronBody, Stone: cauldronRim },
  },
  pedestal: { file: 'pedestal.glb', at: [0, -0.45, 0], style: PEDESTAL_STYLE, receiveShadow: true },
  potion: { file: 'potion_flask.glb', style: ITEM_STYLE, receiveShadow: false },
  ladle: { file: 'ladle.glb', at: [0, 0.13, 0], rot: [Math.PI, 0, 0], style: ITEM_STYLE, receiveShadow: false },
  'ingredient:moondust': {
    file: 'ing_moondust.glb',
    style: moondustStyle,
    receiveShadow: false,
    materials: { M_moondust: moondustGlow, M_glass: jarGlass },
  },
  'ingredient:bluecap': { file: 'ing_bluecap.glb', style: ITEM_STYLE, receiveShadow: false },
  'ingredient:blacksalt': { file: 'ing_blacksalt.glb', style: ITEM_STYLE, receiveShadow: false, materials: { Atlas: blackSaltCrystal } },
  'ingredient:emberroot': {
    file: 'ing_emberroot.glb',
    style: { ...ITEM_STYLE, emissive: 0xc23426, emissiveIntensity: 0.16 },
    receiveShadow: false,
  },
  'ingredient:mandrake': { file: 'ing_mandrake.glb', style: ITEM_STYLE, receiveShadow: false },
  'ingredient:newt': { file: 'ing_newt_eye.glb', style: ITEM_STYLE, receiveShadow: false, materials: { M_glass: jarGlass } },
  'ingredient:phoenix': {
    file: 'ing_phoenix_feather.glb',
    style: ITEM_STYLE,
    receiveShadow: false,
    materials: { M_yellow: phoenixTip, M_orange: phoenixMid },
  },
  'ingredient:toadslime': { file: 'ing_toad_slime.glb', style: ITEM_STYLE, receiveShadow: false, materials: { M_green: jelly } },
  acid_pit: { file: 'obstacle_acid_pit.glb', at: [0, 0, -0.012], rot: [Math.PI / 2, 0, 0], style: BLENDER_ARCH_STYLE },
  ledge: { file: 'obstacle_ledge.glb', style: BLENDER_ARCH_STYLE, receiveShadow: true },
  tunnel: { file: 'obstacle_tunnel.glb', style: BLENDER_ARCH_STYLE, receiveShadow: false },
  portal: {
    file: 'exit_portal.glb',
    at: [0, LEDGE.max[1] - EXIT.minY - 1.9, 0],
    style: BLENDER_ARCH_STYLE,
    receiveShadow: false,
    materials: { M_yellow: portalRunes, Portal_Ring: createPortalRingMaterial() },
  },
  wall: { file: 'wall_stone.glb', style: ARCH_STYLE },
  floor: { file: 'floor_stone.glb', style: ARCH_STYLE },
  door: { file: 'door_arch.glb', style: { ...ARCH_STYLE, liftDark: 0.32, tint: 0xf6dcc0 }, receiveShadow: true },
  fire: { file: 'fire_pit.glb', style: PROP_STYLE, receiveShadow: true, castShadow: false, materials: { M_embers: hearthEmbers } },
  banner: { file: 'decor_banner.glb', style: PROP_STYLE, receiveShadow: false, castShadow: false },
  rug: { file: 'decor_rug.glb', style: { rim: 0.05, warmStone: false }, receiveShadow: true, castShadow: false },
};

const loader = new GLTFLoader();
const cache = new Map();
let onAssetAdded = null;

/** Register a callback fired whenever an async GLB mounts in the scene (for shader pre-compilation). */
export function setAssetCompileHook(fn) {
  onAssetAdded = fn;
}

function load(file, style = PROP_STYLE, receiveShadow = true, castShadow = true) {
  const key = `${file}:${receiveShadow}:${castShadow}:${JSON.stringify(style)}`;
  if (!cache.has(key))
    cache.set(
      key,
      loader.loadAsync(`/models/lab/${file}`).then(({ scene }) => {
        scene.traverse((o) => {
          if (!o.isMesh) return;
          o.material = toPeakToon(o.material, style);
          o.castShadow = castShadow;
          o.receiveShadow = receiveShadow;
        });
        return scene;
      })
    );
  return cache.get(key);
}

/** A placed copy of a model; `materials` swaps materials by name (e.g. the flask's glass). */
async function instance(name, swaps) {
  const { file, at = [0, 0, 0], rot = [0, 0, 0], scale = 1, style = PROP_STYLE, receiveShadow = true, castShadow = true } = MODELS[name];
  const materials = { ...MODELS[name].materials, ...swaps };
  const model = (await load(file, style, receiveShadow, castShadow)).clone();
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
 * primitives stay in place, invisible, so anything that tracks them keeps working.
 */
export function dress(obj, name, materials, onReady) {
  if (!MODELS[name]) return obj;
  instance(name, materials).then(
    (model) => {
      obj.traverse((o) => {
        if (o.isMesh) o.material = hidden;
      });
      obj.add(model);
      onReady?.(model);
      onAssetAdded?.();
    },
    (err) => console.warn(`asset ${name}:`, err)
  );
  return obj;
}

/**
 * A group holding the model `name` scaled so its largest side is `size` metres and centred on
 * the group's origin (for props held in a hand, whatever the model's own scale).
 */
export function fitted(name, size) {
  const group = new THREE.Group();
  instance(name).then(
    (model) => {
      const box = new THREE.Box3().setFromObject(model);
      const dims = box.getSize(new THREE.Vector3());
      model.scale.multiplyScalar(size / Math.max(dims.x, dims.y, dims.z));
      box.setFromObject(model);
      model.position.sub(box.getCenter(new THREE.Vector3()));
      model.traverse((o) => {
        if (o.isMesh) o.castShadow = true;
      });
      group.add(model);
    },
    (err) => console.warn(`asset ${name}:`, err)
  );
  return group;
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
    onAssetAdded?.();
  });
}

/** Stylized glowing ember coals and flickering toon flames tucked under the cauldron (merged single draw call). */
function addHearthFlames(scene, [cx, , cz]) {
  const group = new THREE.Group();
  group.position.set(cx, 0.04, cz);

  const embers = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 1), hearthEmbers);
  embers.scale.set(1.15, 0.36, 1.15);
  embers.position.y = 0.06;
  embers.raycast = () => {};
  group.add(embers);

  const flames = [
    { pos: [0, 0.1, 0], r: 0.2, h: 0.44 },
    { pos: [0.22, 0.08, 0.24], r: 0.13, h: 0.35 },
    { pos: [-0.22, 0.08, 0.24], r: 0.13, h: 0.34 },
    { pos: [0.0, 0.09, 0.32], r: 0.11, h: 0.32 },
    { pos: [0.2, 0.08, -0.22], r: 0.12, h: 0.31 },
    { pos: [-0.2, 0.08, -0.22], r: 0.12, h: 0.33 },
  ];
  const flameGeos = flames.map((f) => {
    const geo = new THREE.ConeGeometry(f.r, f.h, 6);
    geo.translate(f.pos[0], f.pos[1] + f.h * 0.5, f.pos[2]);
    return geo;
  });
  const flameMesh = new THREE.Mesh(mergeGeometries(flameGeos), createFlameMaterial(0xfff0a0, 0xff6a18));
  flameMesh.raycast = () => {};
  for (const g of flameGeos) g.dispose();
  group.add(flameMesh);
  scene.add(group);
}

/**
 * Clean Peak-style medieval alchemy hall architecture (merged into 4 static draw calls):
 * - Carved limestone wall pilasters with stepped bases & capitals along both walls
 * - Arched honey-oak timber roof trusses (tie beams, knee braces, pitched rafters, ridge beam)
 * - Sunlit arched clerestory windows high along both walls
 * - Clean woven runner carpet leading toward the cauldron hearth
 */
function addWorkshopArchitecture(scene) {
  const stone = createCarvedStoneMaterial(0xd8cebd);
  const stoneLight = createCarvedStoneMaterial(0xe6dfd0);
  const timber = createTimberMaterial(0x7c5032);
  const windowMat = createWindowGlowMaterial();

  const stoneGeos = [];
  const stoneLightGeos = [];
  const timberGeos = [];
  const windowGeos = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  const pushGeo = (list, baseGeo, pos, rot = [0, 0, 0], scale = [1, 1, 1]) => {
    const g = baseGeo.clone();
    p.fromArray(pos);
    e.set(rot[0], rot[1], rot[2]);
    q.setFromEuler(e);
    s.fromArray(scale);
    m.compose(p, q, s);
    g.applyMatrix4(m);
    list.push(g);
  };

  const bayZ = [11.4, 7.6, 3.6, -0.4, -4.4, -8.4, -12.4, -17.4, -21.4];

  const shaftGeo = new THREE.BoxGeometry(0.38, 7.8, 0.48);
  const plinthGeo = new THREE.BoxGeometry(0.5, 0.55, 0.62);
  const capGeo = new THREE.BoxGeometry(0.52, 0.32, 0.64);
  const tieBeamGeo = new THREE.BoxGeometry(10.1, 0.34, 0.3);
  const braceGeo = new THREE.BoxGeometry(1.55, 0.24, 0.24);
  const rafterGeo = new THREE.BoxGeometry(5.55, 0.26, 0.26);
  const kingPostGeo = new THREE.BoxGeometry(0.28, 1.55, 0.28);

  for (const z of bayZ) {
    const baseY = z < LEDGE.max[2] ? LEDGE.max[1] : 0;
    const h = 7.9 - baseY;

    // Stone wall pilasters (both sides)
    for (const side of [-1, 1]) {
      pushGeo(stoneGeos, shaftGeo, [side * 4.86, baseY + h / 2, z], [0, 0, 0], [1, h / 7.8, 1]);
      pushGeo(stoneLightGeos, plinthGeo, [side * 4.84, baseY + 0.275, z]);
      pushGeo(stoneLightGeos, capGeo, [side * 4.84, 7.85, z]);
    }

    // Arched timber roof truss framing the bright sky overhead
    pushGeo(timberGeos, tieBeamGeo, [0, 7.95, z]);
    pushGeo(timberGeos, kingPostGeo, [0, 8.75, z]);
    for (const side of [-1, 1]) {
      pushGeo(timberGeos, braceGeo, [side * 4.25, 7.35, z], [0, 0, side * 0.72]);
      pushGeo(timberGeos, rafterGeo, [side * 2.55, 8.75, z], [0, 0, -side * 0.28]);
    }
  }

  // Continuous timber ridge beam & upper wall cornice plates connecting all trusses
  const ridgeGeo = new THREE.BoxGeometry(0.32, 0.34, 34.4);
  const wallPlateGeo = new THREE.BoxGeometry(0.32, 0.28, 34.4);
  pushGeo(timberGeos, ridgeGeo, [0, 9.5, -5.0]);
  for (const side of [-1, 1]) pushGeo(timberGeos, wallPlateGeo, [side * 4.88, 7.92, -5.0]);

  // Sunlit arched clerestory windows along both upper side walls
  const windowZ = [9.5, 5.6, 1.6, -2.4, -6.4, -10.4, -19.4];
  const paneGeo = new THREE.PlaneGeometry(1.1, 1.75);
  const frameSideGeo = new THREE.BoxGeometry(0.18, 1.9, 0.16);
  const sillGeo = new THREE.BoxGeometry(0.28, 0.18, 1.44);
  const archTopGeo = new THREE.TorusGeometry(0.55, 0.1, 8, 14, Math.PI);

  for (const z of windowZ) {
    for (const side of [-1, 1]) {
      const wx = side * 4.95;
      const wy = 5.75;
      pushGeo(windowGeos, paneGeo, [wx, wy, z], [0, (side * -Math.PI) / 2, 0]);
      pushGeo(stoneLightGeos, sillGeo, [wx - side * 0.08, wy - 0.92, z]);
      for (const dz of [-0.58, 0.58]) pushGeo(stoneLightGeos, frameSideGeo, [wx - side * 0.04, wy, z + dz]);
      pushGeo(stoneLightGeos, archTopGeo, [wx - side * 0.04, wy + 0.86, z], [0, Math.PI / 2, 0]);
    }
  }

  const addMerged = (geos, mat, name) => {
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.raycast = () => {};
    scene.add(mesh);
    for (const g of geos) g.dispose();
  };
  addMerged(stoneGeos, stone, 'arch:pilasters');
  addMerged(stoneLightGeos, stoneLight, 'arch:stone-trim');
  addMerged(timberGeos, timber, 'arch:roof-trusses');
  addMerged(windowGeos, windowMat, 'arch:clerestory-windows');

  for (const g of [shaftGeo, plinthGeo, capGeo, tieBeamGeo, braceGeo, rafterGeo, kingPostGeo, ridgeGeo, wallPlateGeo, paneGeo, frameSideGeo, sillGeo, archTopGeo]) {
    g.dispose();
  }

  // Clean woven runner carpet seated between the entry rug and cauldron hearth
  const runner = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.1), createRunnerRugMaterial());
  runner.name = 'arch:runner-rug';
  runner.rotation.x = -Math.PI / 2;
  runner.position.set(0, 0.005, 7.82);
  runner.receiveShadow = true;
  runner.castShadow = false;
  runner.raycast = () => {};
  scene.add(runner);
}

/** Floating golden arcane dust motes drifting gently around the Exit Portal (single shared TSL shader). */
function addPortalMotes(scene, exitZ) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0, 'rgba(255, 245, 190, 1)');
  g.addColorStop(0.5, 'rgba(255, 205, 80, 0.65)');
  g.addColorStop(1, 'rgba(255, 205, 80, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const moteTexture = new THREE.CanvasTexture(canvas);
  moteTexture.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.SpriteNodeMaterial({ map: moteTexture, transparent: true, depthWrite: false });
  const seed = modelPosition.x.mul(3.11).add(modelPosition.z.mul(5.17)).add(modelPosition.y.mul(2.43));
  const speed = float(0.18).add(fract(seed.mul(0.29)).mul(0.12));
  const phase = fract(time.mul(speed).add(seed));
  mat.positionNode = vec3(sin(time.mul(1.1).add(seed)).mul(0.22), phase.mul(1.9), cos(time.mul(0.9).add(seed)).mul(0.18));
  // opacityNode replaces the map's alpha: multiply it back in, or the mote draws as a square
  mat.opacityNode = texture(moteTexture).a.mul(sin(phase.mul(PI)).mul(0.85));
  mat.scaleNode = vec2(sin(phase.mul(PI)).mul(0.12).add(0.06));

  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const radius = 0.7 + (i % 4) * 0.38;
    const mote = new THREE.Sprite(mat);
    mote.position.set(Math.cos(angle) * radius, LEDGE.max[1] + 0.8 + (i % 3) * 0.55, exitZ + Math.sin(angle) * 0.45);
    mote.raycast = () => {};
    scene.add(mote);
  }
}

/**
 * Dress the level around the gameplay primitives of src/world.js: clean architectural pilasters,
 * arched timber roof trusses, clerestory windows, back door, hearth fire, obstacle modules, and
 * minimal banners/rugs. Spacious and clutter-free: no decorative furniture blocking sightlines.
 */
export function furnishLevel(scene, { grid, floor } = {}) {
  // Remove the fallback flat floor plane & dev grid immediately (world.js provides Peak flagstones)
  grid?.removeFromParent();
  floor?.removeFromParent();

  // High ledge: five 2 m sculpted stone face modules on the platform's front face
  for (let x = -4; x <= 4; x += 2) put(scene, 'ledge', [x, 0, LEDGE.max[2] + 0.05]);

  // Low tunnel: arched stone wall over the tunnel's boxes
  put(scene, 'tunnel', [0, LEDGE.max[1], (TUNNEL.minZ + TUNNEL.maxZ) / 2], 0, [1, 1, 1.02]);

  // Lab end: grand arched wooden door centred in the back wall + entry rug
  put(scene, 'door', [0, 0, 11.42], Math.PI);
  put(scene, 'rug', [0, 0.008, 10.1]);

  // Cauldron: fire pit + glowing embers & animated toon flames under it
  put(scene, 'fire', [CAULDRON[0], 0, CAULDRON[2]]);
  addHearthFlames(scene, CAULDRON);

  // Merged hall architecture (pilasters, arched timber roof trusses, clerestory windows, runner rug)
  addWorkshopArchitecture(scene);

  // Minimal wall banners framing the hall (zero shadow cost, keeps the Peak colour accent)
  put(scene, 'banner', [-4.95, 2.9, CAULDRON[2]], Math.PI / 2);
  put(scene, 'banner', [4.95, 2.9, CAULDRON[2]], -Math.PI / 2);
  put(scene, 'banner', [-4.95, 2.9, 9.5], Math.PI / 2);
  put(scene, 'banner', [4.95, 2.9, 9.5], -Math.PI / 2);

  // Preload potion flask GLB so first brew never stalls on network
  load(MODELS.potion.file, MODELS.potion.style, MODELS.potion.receiveShadow);

  // Floating golden dust motes around the Exit Portal
  addPortalMotes(scene, (EXIT.minZ + EXIT.maxZ) / 2);
}
