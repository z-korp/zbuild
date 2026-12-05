import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAULDRON } from '../shared/level.js';
import {
  toPeakToon,
  createCauldronIronMaterial,
  createFlameMaterial,
  createEmberMaterial,
  createWarmGlowMaterial,
  createSlimeJellyMaterial,
  createJarGlassMaterial,
} from './materials.js';

// Standalone CC0 sanctuary models (cauldron.glb in dark forged iron, fire_pit.glb) + interactive
// item GLBs (8 ingredients, mystery potion flask, ladle, books) harmonized under our Peak-style
// toon & TSL shader system. All forest vegetation/rocks/stumps are mounted via InstancedMesh in
// src/forest.js from public/models/forest/ (Kenney CC0).

/**
 * The cauldron model is drawn at 82 % (1.56 m wide, 1.09 m tall) to fit its collider
 * (shared/level.js CYLINDERS: radius 0.88, height 1.08) and let a player see the brew; the
 * brew's surface sits in its mouth, under the rim.
 */
const CAULDRON_SCALE = 0.82;
export const BREW_SURFACE = 1.24 * CAULDRON_SCALE;
export const BREW_RADIUS = 0.48 * CAULDRON_SCALE;

// Harmonized stylized material overrides bridging CC0 & Blender assets seamlessly
const cauldronBody = createCauldronIronMaterial(0x1b1d28);
const cauldronRim = createCauldronIronMaterial(0x262a38);
const jelly = createSlimeJellyMaterial();
const jarGlass = createJarGlassMaterial();
const phoenixTip = toPeakToon(
  { color: new THREE.Color(0xffc038), name: 'M_yellow' },
  { rim: 0.22, warmStone: false, emissive: 0xff8c1a, emissiveIntensity: 0.14 }
);
const phoenixMid = toPeakToon(
  { color: new THREE.Color(0xeb5e20), name: 'M_orange' },
  { rim: 0.2, warmStone: false, emissive: 0xd94814, emissiveIntensity: 0.08 }
);
const blackSaltCrystal = toPeakToon(
  { color: new THREE.Color(0x4b436e), name: 'Atlas' },
  { rim: 0.3, warmStone: false, emissive: 0x453a72, emissiveIntensity: 0.08 }
);
const moondustGlow = createWarmGlowMaterial(0xd2e4ff, 0.98, 2.2);
const hearthEmbers = createEmberMaterial();
const moondustStyle = {
  rim: 0.28,
  warmStone: false,
  liftDark: 0.24,
  tint: 0xf0f6ff,
  emissive: 0xb8d4ff,
  emissiveIntensity: 0.08,
};

const ITEM_STYLE = { rim: 0.24, warmStone: false };

/** Interactive item models (potions, ladle, books, 8 ingredients). */
const MODELS = {
  potion: { file: 'potion_flask.glb', style: ITEM_STYLE, receiveShadow: false },
  ladle: { file: 'ladle.glb', at: [0, 0.13, 0], rot: [Math.PI, 0, 0], style: ITEM_STYLE, receiveShadow: false },
  book: { file: 'decor_book.glb', style: ITEM_STYLE, receiveShadow: false },
  grimoire: { file: 'decor_grimoire_open.glb', style: ITEM_STYLE, receiveShadow: false },
  'ingredient:moondust': {
    file: 'ing_moondust.glb',
    style: moondustStyle,
    receiveShadow: false,
    materials: { M_moondust: moondustGlow, M_glass: jarGlass },
  },
  'ingredient:bluecap': {
    file: 'ing_bluecap.glb',
    style: { ...ITEM_STYLE, emissive: 0x1e66b8, emissiveIntensity: 0.06 },
    receiveShadow: false,
  },
  'ingredient:blacksalt': {
    file: 'ing_blacksalt.glb',
    style: ITEM_STYLE,
    receiveShadow: false,
    materials: { Atlas: blackSaltCrystal },
  },
  'ingredient:emberroot': {
    file: 'ing_emberroot.glb',
    style: { ...ITEM_STYLE, emissive: 0xa82a45, emissiveIntensity: 0.08 },
    receiveShadow: false,
  },
  'ingredient:mandrake': {
    file: 'ing_mandrake.glb',
    style: ITEM_STYLE,
    receiveShadow: false,
  },
  'ingredient:newt': {
    file: 'ing_newt_eye.glb',
    style: ITEM_STYLE,
    receiveShadow: false,
    materials: { M_glass: jarGlass },
  },
  'ingredient:phoenix': {
    file: 'ing_phoenix_feather.glb',
    style: ITEM_STYLE,
    receiveShadow: false,
    materials: { M_yellow: phoenixTip, M_orange: phoenixMid },
  },
  'ingredient:toadslime': {
    file: 'ing_toad_slime.glb',
    style: ITEM_STYLE,
    receiveShadow: false,
    materials: { M_green: jelly },
  },
};

const loader = new GLTFLoader();
const cache = new Map();
let onAssetAdded = null;

/** Register a callback fired whenever an async GLB mounts in the scene (for shader pre-compilation). */
export function setAssetCompileHook(fn) {
  onAssetAdded = fn;
}

function load(file, style = ITEM_STYLE, receiveShadow = true, castShadow = true) {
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
  const { file, at = [0, 0, 0], rot = [0, 0, 0], scale = 1, style = ITEM_STYLE, receiveShadow = true, castShadow = true } = MODELS[name];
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
      model.traverse((o) => {
        o.layers.mask = obj.layers.mask;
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
        o.layers.mask = group.layers.mask;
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

/** Flickering toon flames tucked into the campfire hearth under the cauldron (merged single draw call). */
function addHearthFlames(scene, [cx, , cz]) {
  const flames = [
    { pos: [0, 0.08, 0], r: 0.24, h: 0.5 },
    { pos: [0.28, 0.06, 0.28], r: 0.16, h: 0.42 },
    { pos: [-0.28, 0.06, 0.28], r: 0.16, h: 0.4 },
    { pos: [0.0, 0.07, 0.38], r: 0.14, h: 0.38 },
    { pos: [0.26, 0.06, -0.26], r: 0.15, h: 0.38 },
    { pos: [-0.26, 0.06, -0.26], r: 0.15, h: 0.39 },
    { pos: [0.36, 0.06, 0.0], r: 0.13, h: 0.35 },
    { pos: [-0.36, 0.06, 0.0], r: 0.13, h: 0.35 },
  ];
  const flameGeos = flames.map((f) => {
    const geo = new THREE.ConeGeometry(f.r, f.h, 6);
    geo.translate(f.pos[0], f.pos[1] + f.h * 0.5, f.pos[2]);
    return geo;
  });
  const flameMesh = new THREE.Mesh(mergeGeometries(flameGeos), createFlameMaterial(0xfff4b0, 0xff6a14));
  flameMesh.position.set(cx, 0.05, cz);
  flameMesh.raycast = () => {};
  for (const g of flameGeos) g.dispose();
  scene.add(flameMesh);
}

/** Load the central sanctuary dark forged-iron cauldron.glb + fire_pit.glb at CAULDRON. */
function loadSanctuaryCauldron(scene, [cx, , cz]) {
  loader.loadAsync('/models/lab/cauldron.glb').then(
    ({ scene: cauldron }) => {
      cauldron.name = 'forest_cauldron';
      cauldron.position.set(cx, 0, cz);
      cauldron.scale.setScalar(CAULDRON_SCALE);
      cauldron.traverse((o) => {
        if (!o.isMesh) return;
        o.raycast = () => {};
        if (o.material?.name === 'DarkMetal') o.material = cauldronBody;
        else if (o.material?.name === 'Stone') o.material = cauldronRim;
        else o.material = toPeakToon(o.material, { rim: 0.18, rimWarm: 0xb8d8ff, rimCool: 0x3b4860, warmStone: false });
        o.castShadow = true;
        o.receiveShadow = false;
      });
      scene.add(cauldron);
      onAssetAdded?.();
    },
    (err) => console.error('cauldron.glb:', err)
  );

  loader.loadAsync('/models/lab/fire_pit.glb').then(
    ({ scene: firePit }) => {
      firePit.name = 'forest_fire_pit';
      firePit.position.set(cx, 0, cz);
      firePit.scale.setScalar(1.42);
      firePit.traverse((o) => {
        if (!o.isMesh) return;
        o.raycast = () => {};
        if (o.name === 'FirePit_Embers' || o.material?.name === 'M_embers') {
          o.material = hearthEmbers;
          o.castShadow = false;
          o.receiveShadow = false;
        } else {
          o.material = toPeakToon(o.material, { rim: 0.15, rimWarm: 0xb8d8ff, rimCool: 0x3b4860, warmStone: false });
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      scene.add(firePit);
      onAssetAdded?.();
    },
    (err) => console.error('fire_pit.glb:', err)
  );
}

/**
 * Mount the Night Forest central sanctuary cauldron + campfire hearth and preload
 * the mystery potion flask GLB so the first brew never stalls.
 */
export function furnishLevel(scene, { grid, floor } = {}) {
  grid?.removeFromParent();
  floor?.removeFromParent();

  loadSanctuaryCauldron(scene, CAULDRON);
  addHearthFlames(scene, CAULDRON);

  // Preload potion flask GLB so first brew never stalls on network
  load(MODELS.potion.file, MODELS.potion.style, MODELS.potion.receiveShadow);
}
