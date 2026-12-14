import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { grassFootprintsFor } from './grassFootprints.js';
import { CAULDRON } from '../shared/level.js';
import {
  toPeakToon,
  createCauldronIronMaterial,
  createEmberMaterial,
  createQuaterniusBarkMaterial,
  createQuaterniusRockMaterial,
} from './materials.js';
import { addHearthFire } from './hearthFire.js';

// Standalone CC0 sanctuary models (cauldron.glb in dark forged iron, fire_pit.glb) + interactive
// item GLBs (8 ingredients, mystery potion flask, ladle, books) harmonized under our Peak-style
// toon & TSL shader system. All forest vegetation/rocks are mounted via InstancedMesh in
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
const hearthEmbers = createEmberMaterial();
const firePitStoneLight = createQuaterniusRockMaterial(null, {
  colorHex: 0xb6c2d6,
  decorBlend: 0.88,
  triplanarScale: 1.25,
  triplanarSpace: 'local',
});
const firePitStoneDark = createQuaterniusRockMaterial(null, {
  colorHex: 0x7c8aa2,
  decorBlend: 0.88,
  triplanarScale: 1.25,
  triplanarSpace: 'local',
});
const firePitLogs = createQuaterniusBarkMaterial(null, {
  colorHex: 0xa4826a,
  liftHex: 0x332218,
  liftStrength: 0.24,
  aoMaxY: 0.6,
  decorBlend: 0.85,
  barkScale: 1.65,
  triplanarSpace: 'local',
});

const ITEM_STYLE = { rim: 0.24, warmStone: false };

/** Interactive item models (potions, ladle, books, and 8 verified CC0 1.0 ingredients). */
const MODELS = {
  potion: { file: 'potion_flask.glb', style: ITEM_STYLE, receiveShadow: false },
  ladle: { file: 'ladle.glb', at: [0, 0.13, 0], rot: [Math.PI, 0, 0], style: ITEM_STYLE, receiveShadow: false },
  book: { file: 'decor_book.glb', style: ITEM_STYLE, receiveShadow: false },
  grimoire: { file: 'decor_grimoire_open.glb', style: ITEM_STYLE, receiveShadow: false },
  'ingredient:bluecap': {
    file: 'ing_bluecap.glb',
    style: { ...ITEM_STYLE, emissive: 0x1e66b8, emissiveIntensity: 0.06 },
    receiveShadow: false,
  },
  'ingredient:crimsonroot': {
    file: 'ing_emberroot.glb',
    style: { ...ITEM_STYLE, emissive: 0xa82a45, emissiveIntensity: 0.08 },
    receiveShadow: false,
  },
  'ingredient:marshfrog': {
    file: 'ing_marsh_frog.glb',
    style: { ...ITEM_STYLE, rimWarm: 0xc2ffcf, rimCool: 0x3b7a5a },
    receiveShadow: false,
  },
  'ingredient:moonfin': {
    file: 'ing_moonfin_fish.glb',
    style: {
      rim: 0.3,
      rimWarm: 0xc4faff,
      rimCool: 0x2c6e8e,
      warmStone: false,
      emissive: 0x246b82,
      emissiveIntensity: 0.08,
    },
    receiveShadow: false,
  },
  'ingredient:amethyst': {
    file: 'ing_amethyst_shard.glb',
    style: {
      rim: 0.34,
      rimWarm: 0xe6c8ff,
      rimCool: 0x6236a8,
      warmStone: false,
      emissive: 0x6630b8,
      emissiveIntensity: 0.14,
    },
    receiveShadow: false,
  },
  'ingredient:skullcandle': {
    file: 'ing_skull_candle.glb',
    style: {
      rim: 0.26,
      rimWarm: 0xffe4a8,
      rimCool: 0x6c7288,
      warmStone: false,
      emissive: 0xd99c38,
      emissiveIntensity: 0.1,
    },
    receiveShadow: false,
  },
  'ingredient:grovehoney': {
    file: 'ing_grove_honey.glb',
    style: {
      rim: 0.26,
      rimWarm: 0xffe6a6,
      rimCool: 0x7a5c32,
      warmStone: false,
      emissive: 0xb87614,
      emissiveIntensity: 0.08,
    },
    receiveShadow: false,
  },
  'ingredient:pumpkin': {
    file: 'ing_forest_pumpkin.glb',
    style: {
      rim: 0.25,
      rimWarm: 0xffd29e,
      rimCool: 0x6e4426,
      warmStone: false,
    },
    receiveShadow: false,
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
  if (!MODELS[name] || typeof window === 'undefined') return obj;
  instance(name, materials).then(
    (model) => {
      if (obj.userData.disposed) return;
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
  if (typeof window === 'undefined') return group;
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

/** Load the central sanctuary dark forged-iron cauldron.glb + fire_pit.glb at CAULDRON. */
function loadSanctuaryCauldron(scene, [cx, , cz]) {
  const footprints = grassFootprintsFor(scene);
  footprints.waitFor(loader.loadAsync('/models/lab/cauldron.glb').then(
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
      footprints.addObject(cauldron);
      onAssetAdded?.();
    },
    (err) => console.error('cauldron.glb:', err)
  ));

  footprints.waitFor(loader.loadAsync('/models/lab/fire_pit.glb').then(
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
        } else if (o.name === 'FirePit_Stones' || o.material?.name === 'Stone_Light') {
          o.material = firePitStoneLight;
          o.castShadow = true;
          o.receiveShadow = true;
        } else if (o.name === 'FirePit_StonesDark' || o.material?.name === 'Stone_Dark') {
          o.material = firePitStoneDark;
          o.castShadow = true;
          o.receiveShadow = true;
        } else if (o.name === 'FirePit_Logs' || o.material?.name === 'Wood') {
          o.material = firePitLogs;
          o.castShadow = true;
          o.receiveShadow = true;
        } else {
          o.material = toPeakToon(o.material, { rim: 0.15, rimWarm: 0xb8d8ff, rimCool: 0x3b4860, warmStone: false });
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      scene.add(firePit);
      footprints.addObject(firePit);
      onAssetAdded?.();
    },
    (err) => console.error('fire_pit.glb:', err)
  ));
}

/**
 * Mount the Night Forest central sanctuary cauldron + campfire hearth and preload
 * the mystery potion flask GLB so the first brew never stalls.
 */
export function furnishLevel(scene, { grid, floor } = {}) {
  grid?.removeFromParent();
  floor?.removeFromParent();

  loadSanctuaryCauldron(scene, CAULDRON);
  addHearthFire(scene, CAULDRON);

  // Preload potion flask GLB so first brew never stalls on network
  load(MODELS.potion.file, MODELS.potion.style, MODELS.potion.receiveShadow);
}
