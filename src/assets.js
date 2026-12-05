import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { POND } from '../shared/level.js';
import {
  toPeakToon,
  createCauldronIronMaterial,
  createFlameMaterial,
  createEmberMaterial,
  createWarmGlowMaterial,
  createSlimeJellyMaterial,
  createJarGlassMaterial,
  createNightPondWaterMaterial,
} from './materials.js';

// Blender V2 Night Forest (`public/models/lab/night_forest.glb`) + interactive item GLBs
// (8 ingredients, mystery potion flask, ladle, books) harmonized under our Peak-style toon &
// TSL shader system. All gameplay colliders and foraging zones live in shared/level.js.

/**
 * The cauldron model is drawn at 82 % (1.56 m wide, 1.09 m tall) to fit its collider
 * (shared/level.js CYLINDERS: radius 0.88, height 1.08) and let a player see the brew; the
 * brew's surface sits in its mouth at Cauldron_Anchor (y = 1.017).
 */
const CAULDRON_SCALE = 0.82;
export const BREW_SURFACE = 1.24 * CAULDRON_SCALE;
export const BREW_RADIUS = 0.48 * CAULDRON_SCALE;

// Harmonized stylized material overrides bridging CC0 & Blender V2 Night Forest assets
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
const flameOuterMat = createFlameMaterial(0xffc454, 0xff5a12);
const flameCoreMat = createFlameMaterial(0xfff7c8, 0xffb228);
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

/** Helper: check whether `obj` or any ancestor matches a predicate on `name`. */
function hasAncestorName(obj, test) {
  for (let cur = obj; cur; cur = cur.parent) {
    if (cur.name && test(cur.name)) return true;
  }
  return false;
}

const RENDER_ONLY_RE = /Render_Only/i;
const FOREST_CAST_RE = /^(Forest_Pines|Forest_Oaks|Forest_Boulders|Forest_Standing_Stones|Forest_Stumps_Logs|Cauldron_Mesh|FirePit_Logs|FirePit_LogEnds|FirePit_Stones|FirePit_StonesDark)/;
const FOREST_NO_RECV_RE = /^(Forest_Pond_Water|Forest_Reeds_Ferns|Cauldron|FirePit_Flames|FirePit_Embers)/;
const FOREST_LOW_RIM_RE = /^(Forest_Ground|Forest_Trails)/;
const FOREST_FOLIAGE_MAT_RE = /^M_(Pine|Oak)_/;
const FOREST_SOFT_EMISSIVE = {
  M_Moonstone_Rune: 0.78,
  M_Moonstone_Lichen: 0.52,
  M_Lily_Flower: 0.35,
  M_Cauldron_Rim: 0.55,
};

/**
 * Load the Blender V2 Night Forest (`public/models/lab/night_forest.glb`), preserving its
 * V2 palette and vertex-color AO under Peak night toon shading, binding animated TSL water
 * to `Forest_Pond_Water`, animated flames/embers to `FirePit`, dark forged iron to `Cauldron`,
 * hiding any `Render_Only` meshes, and tuning per-object shadows for 60 FPS with zero acne.
 */
function loadNightForest(scene) {
  const pondWaterMat = createNightPondWaterMaterial(POND);
  const matCache = new Map();

  loader.loadAsync('/models/lab/night_forest.glb').then(
    ({ scene: forest }) => {
      forest.name = 'night_forest';
      forest.traverse((o) => {
        if (o.name && RENDER_ONLY_RE.test(o.name)) {
          o.visible = false;
          return;
        }
        if (!o.isMesh) return;
        if (hasAncestorName(o, (n) => RENDER_ONLY_RE.test(n))) {
          o.visible = false;
          return;
        }
        o.raycast = () => {};

        const rawMatName = o.material?.name ?? '';
        const normMatName = rawMatName.replace(/\.\d+$/, '');
        const isPondWater = hasAncestorName(o, (n) => n === 'Forest_Pond_Water') || normMatName === 'M_Pond_Water';
        const isCauldronMesh = hasAncestorName(o, (n) => n === 'Cauldron_Mesh');
        const isFlameOuter = normMatName === 'M_Flame_Outer';
        const isFlameCore = normMatName === 'M_Flame_Core';
        const isEmbers = hasAncestorName(o, (n) => n === 'FirePit_Embers') || normMatName === 'M_embers' || normMatName === 'M_Ember_Glow';

        if (isPondWater) {
          o.material = pondWaterMat;
        } else if (isCauldronMesh && normMatName === 'DarkMetal') {
          o.material = cauldronBody;
        } else if (isCauldronMesh && normMatName === 'Stone') {
          o.material = cauldronRim;
        } else if (isFlameOuter) {
          o.material = flameOuterMat;
        } else if (isFlameCore) {
          o.material = flameCoreMat;
        } else if (isEmbers) {
          o.material = hearthEmbers;
        } else {
          const lowRim = hasAncestorName(o, (n) => FOREST_LOW_RIM_RE.test(n)) || normMatName === 'M_Pond_Bed';
          const rim = lowRim ? 0.03 : 0.13;
          const emissiveIntensity = FOREST_SOFT_EMISSIVE[normMatName] ?? 0;
          const hasVC = !!o.material?.vertexColors;
          const cacheKey = `${normMatName}:${rim}:${emissiveIntensity}:${hasVC}:${o.material?.side ?? 0}`;
          let mat = matCache.get(cacheKey);
          if (!mat) {
            mat = toPeakToon(o.material, {
              rim,
              rimWarm: 0xb4d8ff,
              rimCool: 0x2c4e5e,
              warmStone: false,
              emissiveIntensity,
            });
            matCache.set(cacheKey, mat);
          }
          o.material = mat;
        }

        const isFoliageMat = FOREST_FOLIAGE_MAT_RE.test(normMatName);
        o.castShadow = hasAncestorName(o, (n) => FOREST_CAST_RE.test(n));
        o.receiveShadow = !isFoliageMat && !hasAncestorName(o, (n) => FOREST_NO_RECV_RE.test(n));
      });

      scene.add(forest);
      onAssetAdded?.();
    },
    (err) => console.error('night_forest.glb:', err)
  );
}

/**
 * Mount the Blender V2 Night Forest (`night_forest.glb`, which includes terrain, trails,
 * pines, oaks, boulders, standing stones, pond, cauldron & fire pit) and preload the mystery
 * potion flask GLB so the first brew never stalls.
 */
export function furnishLevel(scene, { grid, floor } = {}) {
  grid?.removeFromParent();
  floor?.removeFromParent();

  loadNightForest(scene);

  // Preload potion flask GLB so first brew never stalls on network
  load(MODELS.potion.file, MODELS.potion.style, MODELS.potion.receiveShadow);
}
