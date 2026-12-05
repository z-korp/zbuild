import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fract, float, sin, cos, time, vec2, vec3, PI, texture, modelPosition } from 'three/tsl';
import { CAULDRON, PIT, LEDGE, EXIT } from '../shared/level.js';
import { acidMaterial, acidStreamMaterial } from './liquids.js';
import {
  toPeakToon,
  createCauldronIronMaterial,
  createFlameMaterial,
  createEmberMaterial,
  createWarmGlowMaterial,
  createSlimeJellyMaterial,
  createJarGlassMaterial,
  createPortalRingMaterial,
  createPortalVortexMaterial,
} from './materials.js';

// Blender dungeon hall (public/models/lab/dungeon_hall.glb) + interactive item GLBs (8 ingredients,
// mystery potion flask, ladle) harmonized under our Peak-style toon & TSL shader system.
// Gameplay code keeps all colliders and interaction ranges from shared/level.js.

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

const ITEM_STYLE = { rim: 0.26, warmStone: false };

/**
 * Interactive item models (potions, ladle, 8 ingredients). All static room architecture,
 * cauldron, hearth, pedestals, acid pit, ledge, tunnel and exit portal live in dungeon_hall.glb.
 */
const MODELS = {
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

/** Flickering toon flames tucked into the dungeon's FirePit under the cauldron (merged single draw call). */
function addHearthFlames(scene, [cx, , cz]) {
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
  flameMesh.position.set(cx, 0.04, cz);
  flameMesh.raycast = () => {};
  for (const g of flameGeos) g.dispose();
  scene.add(flameMesh);
}

/** Helper: check whether `obj` or any ancestor matches a predicate on `name`. */
function hasAncestorName(obj, test) {
  for (let cur = obj; cur; cur = cur.parent) {
    if (cur.name && test(cur.name)) return true;
  }
  return false;
}

const DUNGEON_HIDDEN_RE = /^(Dungeon_Carpet|Dungeon_Carpet_Round|Carpet_Round)$/;
const DUNGEON_CAST_RE = /^(Cauldron|Pedestal_\d|Dungeon_Pillars|Dungeon_Door|Obstacle_Ledge|Obstacle_Tunnel_Facade|Exit_Portal|Portal_Stones|Portal_Ring|Portal_Slab)/;
const DUNGEON_NO_RECV_RE = /^(Acid_Surface|Acid_Spout_Streams|Portal_Vortex|Portal_Ring|Portal_Crystals|Portal_Runes|Cauldron|FirePit|Dungeon_Windows|Dungeon_Banners|Dungeon_Beams|Dungeon_Arches)/;
const DUNGEON_LOW_RIM_RE = /^(Dungeon_Floor|Dungeon_Walls|Dungeon_WallStones|Cauldron_Sanctum|Exit_Sanctum|Acid_Pit_Walls)/;
const DUNGEON_GLOW_MATS = new Set(['M_Window_Glow', 'M_Window_GlowBlue', 'M_Rune_Glow', 'M_Tunnel_Glow']);

/**
 * Load the Blender V2 dungeon hall (`public/models/lab/dungeon_hall.glb`), apply Peak toon
 * shading while preserving its high-contrast V2 palette, bind animated TSL shaders to the acid
 * pool/spouts, portal ring/vortex, cauldron iron and hearth embers, and tune per-object shadows.
 */
function loadDungeonHall(scene) {
  const pitW = PIT.maxX - PIT.minX;
  const pitD = PIT.maxZ - PIT.minZ;
  const acidSurfaceMat = acidMaterial(pitW, pitD, { displaceY: true });
  const acidStreamMat = acidStreamMaterial();
  const portalRingMat = createPortalRingMaterial();
  const portalVortexMat = createPortalVortexMaterial();
  const matCache = new Map();

  loader.loadAsync('/models/lab/dungeon_hall.glb').then(
    ({ scene: hall }) => {
      hall.name = 'dungeon_hall';
      hall.traverse((o) => {
        if (!o.isMesh) return;
        o.raycast = () => {};

        // Remove all decorative red/purple carpets cleanly
        if (hasAncestorName(o, (n) => DUNGEON_HIDDEN_RE.test(n))) {
          o.visible = false;
          return;
        }

        const isAcidSurface = hasAncestorName(o, (n) => n === 'Acid_Surface');
        const isAcidStream = hasAncestorName(o, (n) => n === 'Acid_Spout_Streams');
        const isPortalVortex = hasAncestorName(o, (n) => n === 'Portal_Vortex');
        const isPortalRing = hasAncestorName(o, (n) => n === 'Portal_Ring');
        const isPortalAccent = hasAncestorName(o, (n) => n === 'Portal_Crystals' || n === 'Portal_Runes');
        const isCauldron = hasAncestorName(o, (n) => n === 'Cauldron');
        const isEmbers = hasAncestorName(o, (n) => n === 'FirePit_Embers');
        const isCauldronSanctum = hasAncestorName(o, (n) => n === 'Cauldron_Sanctum');

        if (isAcidSurface) {
          o.material = acidSurfaceMat;
        } else if (isAcidStream) {
          o.material = acidStreamMat;
        } else if (isPortalVortex) {
          o.material = portalVortexMat;
        } else if (isPortalRing) {
          o.material = portalRingMat;
        } else if (isPortalAccent) {
          o.material = portalRunes;
        } else if (isCauldron && o.material?.name === 'DarkMetal') {
          o.material = cauldronBody;
        } else if (isCauldron && o.material?.name === 'Stone') {
          o.material = cauldronRim;
        } else if (isEmbers || o.material?.name === 'M_embers') {
          o.material = hearthEmbers;
        } else {
          const rawName = o.material?.name ?? '';
          const normName = rawName.replace(/\.\d+$/, ''); // share Marble.001..007 on 1 shader/material
          const lowRim = hasAncestorName(o, (n) => DUNGEON_LOW_RIM_RE.test(n));
          const rim = DUNGEON_GLOW_MATS.has(normName) ? 0 : lowRim ? 0.05 : 0.13;
          // Separate Cauldron_Sanctum's coplanar layers (M_Sanctum_Dark & M_Sanctum_Stone share maxY=-0.004)
          let polyOffset = 0;
          if (isCauldronSanctum && normName === 'M_Sanctum_Stone') {
            o.position.y += 0.008;
            polyOffset = -1;
          } else if (isCauldronSanctum && normName === 'M_Sanctum_Brass') {
            o.position.y += 0.012;
            polyOffset = -2;
          }
          const cacheKey = `${normName}:${rim}:${polyOffset}:${o.material?.map?.uuid ?? ''}`;
          let mat = matCache.get(cacheKey);
          if (!mat) {
            mat = toPeakToon(o.material, {
              rim,
              warmStone: false,
              emissiveIntensity: DUNGEON_GLOW_MATS.has(normName) ? 1.12 : 0,
            });
            if (polyOffset) {
              mat.polygonOffset = true;
              mat.polygonOffsetFactor = polyOffset;
              mat.polygonOffsetUnits = polyOffset;
            }
            matCache.set(cacheKey, mat);
          }
          o.material = mat;
        }

        o.castShadow = hasAncestorName(o, (n) => DUNGEON_CAST_RE.test(n));
        o.receiveShadow = !hasAncestorName(o, (n) => DUNGEON_NO_RECV_RE.test(n));
      });

      scene.add(hall);
      onAssetAdded?.();
    },
    (err) => console.error('dungeon_hall.glb:', err)
  );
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
 * Mount the Blender V2 dungeon hall (`dungeon_hall.glb`), animated hearth flames, and portal
 * motes around the gameplay colliders of src/world.js.
 */
export function furnishLevel(scene, { grid, floor } = {}) {
  grid?.removeFromParent();
  floor?.removeFromParent();

  loadDungeonHall(scene);
  addHearthFlames(scene, CAULDRON);

  // Preload potion flask GLB so first brew never stalls on network
  load(MODELS.potion.file, MODELS.potion.style, MODELS.potion.receiveShadow);

  // Floating golden dust motes around the Exit Portal
  addPortalMotes(scene, (EXIT.minZ + EXIT.maxZ) / 2);
}
