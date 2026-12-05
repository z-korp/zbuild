import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fract, sin, cos, time, vec2, vec3, PI, texture } from 'three/tsl';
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
  fire: { file: 'fire_pit.glb', style: PROP_STYLE, receiveShadow: true, materials: { M_embers: hearthEmbers } },
  sign: { file: 'sign_post.glb', style: PROP_STYLE, receiveShadow: true },
  bookcase: { file: 'decor_bookcase.glb', style: PROP_STYLE, receiveShadow: true },
  book: { file: 'decor_book.glb', style: PROP_STYLE, receiveShadow: false },
  grimoire: { file: 'decor_grimoire_open.glb', style: PROP_STYLE, receiveShadow: false },
  candles: { file: 'decor_candles.glb', style: PROP_STYLE, receiveShadow: false },
  lantern: { file: 'decor_lantern.glb', style: PROP_STYLE, receiveShadow: false },
  table: { file: 'decor_table.glb', style: PROP_STYLE, receiveShadow: true },
  barrel: { file: 'decor_barrel.glb', style: PROP_STYLE, receiveShadow: true },
  chest: { file: 'decor_chest.glb', style: PROP_STYLE, receiveShadow: true },
  crate: { file: 'decor_crate.glb', style: PROP_STYLE, receiveShadow: true },
  banner: { file: 'decor_banner.glb', style: PROP_STYLE, receiveShadow: true },
  cobweb: { file: 'decor_cobweb.glb', style: { rim: 0.08, warmStone: false }, receiveShadow: false, castShadow: false },
  skull: { file: 'decor_skull.glb', style: PROP_STYLE, receiveShadow: false },
  scroll: { file: 'decor_scroll.glb', style: PROP_STYLE, receiveShadow: false },
  rug: { file: 'decor_rug.glb', style: { rim: 0.05, warmStone: false } },
};

const loader = new GLTFLoader();
const cache = new Map();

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
  });
}

/** Stylized glowing ember coals and flickering toon flames tucked under the cauldron. */
function addHearthFlames(scene, [cx, , cz]) {
  const group = new THREE.Group();
  group.position.set(cx, 0.04, cz);

  const emberMat = createEmberMaterial();
  const embers = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 1), emberMat);
  embers.scale.set(1.15, 0.36, 1.15);
  embers.position.y = 0.06;
  group.add(embers);

  const flames = [
    { pos: [0, 0.1, 0], r: 0.2, h: 0.44, inner: 0xfff5b8, outer: 0xff7b1c, phase: 0.0 },
    { pos: [0.22, 0.08, 0.24], r: 0.13, h: 0.35, inner: 0xffe478, outer: 0xff5a12, phase: 1.7 },
    { pos: [-0.22, 0.08, 0.24], r: 0.13, h: 0.34, inner: 0xffe478, outer: 0xff6218, phase: 3.1 },
    { pos: [0.0, 0.09, 0.32], r: 0.11, h: 0.32, inner: 0xfff099, outer: 0xff6814, phase: 0.9 },
    { pos: [0.2, 0.08, -0.22], r: 0.12, h: 0.31, inner: 0xffdf7a, outer: 0xf54e12, phase: 4.5 },
    { pos: [-0.2, 0.08, -0.22], r: 0.12, h: 0.33, inner: 0xffe88c, outer: 0xff6b1a, phase: 2.3 },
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

/** Visible warm glowing cores inside lanterns and flame tips on candles. */
function addLightSourceAccents(scene, lanternPositions, candlePositions) {
  const lanternGlow = createWarmGlowMaterial(0xffd878, 1.3, 3.8);
  const lanternGeo = new THREE.OctahedronGeometry(0.068, 0);
  for (const [x, y, z] of lanternPositions) {
    const core = new THREE.Mesh(lanternGeo, lanternGlow);
    core.position.set(x, y + 0.21, z);
    scene.add(core);
  }

  const flameOffsets = [
    [-0.045, 0.235, -0.02, 0.032, 0.075, 0.0],
    [0.05, 0.195, 0.035, 0.026, 0.065, 2.1],
    [-0.005, 0.175, 0.055, 0.024, 0.058, 4.0],
  ];
  for (const cPos of candlePositions) {
    for (const [ox, oy, oz, r, h, phase] of flameOffsets) {
      const geo = new THREE.ConeGeometry(r, h, 5);
      geo.translate(0, h * 0.5, 0);
      const tip = new THREE.Mesh(geo, createFlameMaterial(0xfff6c4, 0xff9424, phase + cPos[2]));
      tip.position.set(cPos[0] + ox, cPos[1] + oy, cPos[2] + oz);
      scene.add(tip);
    }
  }
}

/**
 * Peak-style medieval alchemy hall architecture:
 * - Carved limestone wall pilasters with stepped bases & capitals along both walls
 * - Arched honey-oak timber roof trusses (tie beams, knee braces, pitched rafters, ridge beam)
 * - Sunlit arched clerestory windows high along both walls
 * - Wrought-iron wall sconce brackets holding glowing lanterns
 * - Cozy oak wall shelves populated with books, scrolls and candles
 */
function addWorkshopArchitecture(scene, lanternPositions, candlePositions) {
  const stone = createCarvedStoneMaterial(0xd8cebd);
  const stoneLight = createCarvedStoneMaterial(0xe6dfd0);
  const timber = createTimberMaterial(0x7c5032);
  const darkIron = createCauldronIronMaterial(0x3d3532);
  const windowMat = createWindowGlowMaterial();

  const bayZ = [11.4, 7.6, 3.6, -0.4, -4.4, -8.4, -12.4, -17.4, -21.4];

  // Shared geometries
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
      const shaft = new THREE.Mesh(shaftGeo, stone);
      shaft.scale.y = h / 7.8;
      shaft.position.set(side * 4.86, baseY + h / 2, z);
      shaft.castShadow = false; // walls let the sun through (no cast), so pilasters must not stripe the floor either
      shaft.receiveShadow = false;
      scene.add(shaft);

      const plinth = new THREE.Mesh(plinthGeo, stoneLight);
      plinth.position.set(side * 4.84, baseY + 0.275, z);
      plinth.receiveShadow = false;
      scene.add(plinth);

      const cap = new THREE.Mesh(capGeo, stoneLight);
      cap.position.set(side * 4.84, 7.85, z);
      cap.receiveShadow = false;
      scene.add(cap);
    }

    // Arched timber roof truss framing the bright sky overhead
    const tie = new THREE.Mesh(tieBeamGeo, timber);
    tie.position.set(0, 7.95, z);
    // Roof timbers cast no sun shadow: the open truss lattice would stripe the whole floor
    tie.castShadow = false;
    tie.receiveShadow = false;
    scene.add(tie);

    const king = new THREE.Mesh(kingPostGeo, timber);
    king.position.set(0, 8.75, z);
    scene.add(king);

    for (const side of [-1, 1]) {
      const brace = new THREE.Mesh(braceGeo, timber);
      brace.position.set(side * 4.25, 7.35, z);
      brace.rotation.z = side * 0.72;
      brace.castShadow = false;
      scene.add(brace);

      const rafter = new THREE.Mesh(rafterGeo, timber);
      rafter.position.set(side * 2.55, 8.75, z);
      rafter.rotation.z = -side * 0.28;
      scene.add(rafter);
    }
  }

  // Continuous timber ridge beam & upper wall cornice plates connecting all trusses
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 34.4), timber);
  ridge.position.set(0, 9.5, -5.0);
  scene.add(ridge);

  const wallPlateGeo = new THREE.BoxGeometry(0.32, 0.28, 34.4);
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(wallPlateGeo, timber);
    plate.position.set(side * 4.88, 7.92, -5.0);
    scene.add(plate);
  }

  // Sunlit arched clerestory windows along both upper side walls (cleanly above banners & shelves)
  const windowZ = [9.5, 5.6, 1.6, -2.4, -6.4, -10.4, -19.4];
  const paneGeo = new THREE.PlaneGeometry(1.1, 1.75);
  const frameSideGeo = new THREE.BoxGeometry(0.18, 1.9, 0.16);
  const sillGeo = new THREE.BoxGeometry(0.28, 0.18, 1.44);
  const archTopGeo = new THREE.TorusGeometry(0.55, 0.1, 8, 16, Math.PI);

  for (const z of windowZ) {
    for (const side of [-1, 1]) {
      const wx = side * 4.95;
      const wy = 5.75;

      const pane = new THREE.Mesh(paneGeo, windowMat);
      pane.position.set(wx, wy, z);
      pane.rotation.y = side * -Math.PI / 2;
      scene.add(pane);

      const sill = new THREE.Mesh(sillGeo, stoneLight);
      sill.position.set(wx - side * 0.08, wy - 0.92, z);
      scene.add(sill);

      for (const dz of [-0.58, 0.58]) {
        const jamb = new THREE.Mesh(frameSideGeo, stoneLight);
        jamb.position.set(wx - side * 0.04, wy, z + dz);
        scene.add(jamb);
      }

      const arch = new THREE.Mesh(archTopGeo, stoneLight);
      arch.position.set(wx - side * 0.04, wy + 0.86, z);
      arch.rotation.y = Math.PI / 2;
      scene.add(arch);
    }
  }

  // Wall-mounted iron sconce brackets + glowing lanterns anchored cleanly onto the stone pilasters
  const sconceZ = [7.6, 3.6, -4.4, -12.4, -17.4];
  const bracketGeo = new THREE.BoxGeometry(0.46, 0.08, 0.1);
  const plateGeo = new THREE.BoxGeometry(0.08, 0.34, 0.2);

  for (const z of sconceZ) {
    const baseY = z < LEDGE.max[2] ? LEDGE.max[1] : 0;
    const sy = baseY + 2.65;
    for (const side of [-1, 1]) {
      const mount = new THREE.Mesh(plateGeo, darkIron);
      mount.position.set(side * 4.67, sy, z);
      scene.add(mount);

      const arm = new THREE.Mesh(bracketGeo, darkIron);
      arm.position.set(side * 4.48, sy + 0.08, z);
      scene.add(arm);

      const lPos = [side * 4.38, sy + 0.12, z];
      put(scene, 'lantern', lPos, side > 0 ? -0.4 : 0.4, [0.9, 0.9, 0.9]);
      lanternPositions.push(lPos);
    }
  }

  // Warm oak wall shelves between the lab pedestals holding books, scrolls & candles
  const shelfGeo = new THREE.BoxGeometry(0.42, 0.08, 1.5);
  const shelfBracketGeo = new THREE.BoxGeometry(0.32, 0.24, 0.1);
  const shelfZ = [5.75, 8.25];

  for (const z of shelfZ) {
    for (const side of [-1, 1]) {
      const sy = 2.08;
      const sx = side * 4.77;
      const plank = new THREE.Mesh(shelfGeo, timber);
      plank.position.set(sx, sy, z);
      plank.castShadow = true;
      scene.add(plank);

      for (const dz of [-0.55, 0.55]) {
        const b = new THREE.Mesh(shelfBracketGeo, timber);
        b.position.set(side * 4.82, sy - 0.15, z + dz);
        scene.add(b);
      }

      // Cozy shelf props (books, scrolls, candles)
      put(scene, 'book', [sx - side * 0.02, sy + 0.04, z - 0.42], side > 0 ? -Math.PI / 2 : Math.PI / 2);
      put(scene, 'book', [sx - side * 0.02, sy + 0.04, z - 0.28], side > 0 ? -Math.PI / 2 + 0.12 : Math.PI / 2 - 0.12);
      put(scene, 'scroll', [sx - side * 0.02, sy + 0.04, z + 0.1], Math.PI / 2 + 0.2, [0.85, 0.85, 0.85]);
      const scPos = [sx - side * 0.02, sy + 0.04, z + 0.46];
      put(scene, 'candles', scPos, 0, [0.85, 0.85, 0.85]);
      candlePositions.push(scPos);
    }
  }

  // Cozy woven runner carpet seated cleanly between the entry rug (z=9.0..11.2) and cauldron hearth
  const runner = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.1), createRunnerRugMaterial());
  runner.rotation.x = -Math.PI / 2;
  runner.position.set(0, 0.005, 7.82);
  runner.receiveShadow = true;
  scene.add(runner);
}

/** Floating golden arcane dust motes drifting gently around the Exit Portal. */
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

  for (let i = 0; i < 14; i++) {
    const seed = i * 1.91 + 0.2;
    const angle = (i / 14) * Math.PI * 2;
    const radius = 0.7 + (i % 4) * 0.38;
    const speed = 0.18 + (i % 5) * 0.03;
    const mat = new THREE.SpriteNodeMaterial({ map: moteTexture, transparent: true, depthWrite: false });
    const phase = fract(time.mul(speed).add(seed));
    mat.positionNode = vec3(sin(time.mul(1.1).add(seed)).mul(0.22), phase.mul(1.9), cos(time.mul(0.9).add(seed)).mul(0.18));
    // opacityNode replaces the map's alpha: multiply it back in, or the mote draws as a square
    mat.opacityNode = texture(moteTexture).a.mul(sin(phase.mul(PI)).mul(0.85));
    mat.scaleNode = vec2(sin(phase.mul(PI)).mul(0.12).add(0.06));
    const mote = new THREE.Sprite(mat);
    mote.position.set(Math.cos(angle) * radius, LEDGE.max[1] + 0.8 + (i % 3) * 0.55, exitZ + Math.sin(angle) * 0.45);
    mote.raycast = () => {};
    scene.add(mote);
  }
}

/**
 * Dress the level around the gameplay primitives of src/world.js: architectural stone pilasters,
 * arched timber roof trusses, clerestory windows, wall sconces, shelves, door, hearth fire,
 * obstacle modules and lab furniture. Decoration only: no collider changes.
 */
export function furnishLevel(scene, { grid, floor } = {}) {
  // Remove the fallback flat floor plane & dev grid immediately (world.js provides Peak flagstones)
  grid?.removeFromParent();
  floor?.removeFromParent();

  // High ledge: five 2 m sculpted stone face modules on the platform's front face
  for (let x = -4; x <= 4; x += 2) put(scene, 'ledge', [x, 0, LEDGE.max[2] + 0.05]);

  // Low tunnel: arched stone wall over the tunnel's boxes
  put(scene, 'tunnel', [0, LEDGE.max[1], (TUNNEL.minZ + TUNNEL.maxZ) / 2], 0, [1, 1, 1.02]);

  // Lab end: grand arched wooden door centred in the back wall
  put(scene, 'door', [0, 0, 11.42], Math.PI);

  // Cauldron: fire pit + glowing embers & animated toon flames under it
  put(scene, 'fire', [CAULDRON[0], 0, CAULDRON[2]]);
  addHearthFlames(scene, CAULDRON);

  // Obstacle sign posts: neatly scaled, facing approaching players, completely clear of furniture
  const signScale = [0.64, 0.72, 0.64];
  put(scene, 'sign', [-4.55, 0, PIT.maxZ - 0.05], 0.35, signScale);
  put(scene, 'sign', [-4.35, 0, LEDGE.max[2] + 0.55], 0.2, signScale);
  put(scene, 'sign', [-4.35, LEDGE.max[1], TUNNEL.maxZ + 0.55], 0.2, signScale);
  put(scene, 'sign', [-4.35, LEDGE.max[1], EXIT.maxZ + 0.55], 0.2, signScale);

  // Lab furniture: grounded flush on y = 0 flagstones, clear of walking lanes, pedestals & pit rim
  put(scene, 'bookcase', [-3.1, 0, 11.72], Math.PI);
  put(scene, 'bookcase', [3.1, 0, 11.72], Math.PI);
  put(scene, 'chest', [4.35, 0, 11.35], Math.PI);
  put(scene, 'barrel', [-4.35, 0, 11.35]);
  put(scene, 'rug', [0, 0.008, 10.1]);

  // West alchemy worktable (cleanly placed between pit rim z=0.34 and Mandrake pedestal z=1.58)
  const tableY = 0.76;
  put(scene, 'table', [-3.22, 0, 1.04], Math.PI / 2, [0.76, 0.95, 0.82]);
  put(scene, 'grimoire', [-3.48, tableY, 1.04], Math.PI / 2 + 0.15);
  const candlePositions = [[-4.05, tableY, 0.98]];
  put(scene, 'candles', candlePositions[0]);
  put(scene, 'skull', [-2.82, tableY, 1.12], 2.4);
  put(scene, 'book', [-3.04, tableY + 0.054, 0.82], [0, 0.35, Math.PI / 2]);
  put(scene, 'scroll', [-2.52, tableY, 0.96], 0.7);

  // East storage cluster (clear of the acid pit stone rim)
  const cratePos = [3.5, 0, 0.92];
  const barrelPos = [4.42, 0, 1.02];
  put(scene, 'crate', cratePos, 0.26);
  put(scene, 'barrel', barrelPos, 0, [0.92, 0.94, 0.92]);
  const lanternPositions = [
    [cratePos[0], 0.6, cratePos[2]],
    [barrelPos[0], 0.9 * 0.94, barrelPos[2]],
  ];
  put(scene, 'lantern', lanternPositions[0], 0.2);
  put(scene, 'lantern', lanternPositions[1], 0.7);

  // Architectural pilasters, arched timber roof trusses, clerestory windows, sconces & wall shelves
  addWorkshopArchitecture(scene, lanternPositions, candlePositions);
  addLightSourceAccents(scene, lanternPositions, candlePositions);

  // Banners & cobwebs adding warm colour and height rhythm
  put(scene, 'banner', [-4.95, 2.9, CAULDRON[2]], Math.PI / 2);
  put(scene, 'banner', [4.95, 2.9, CAULDRON[2]], -Math.PI / 2);
  put(scene, 'banner', [-4.95, 2.9, 9.5], Math.PI / 2);
  put(scene, 'banner', [4.95, 2.9, 9.5], -Math.PI / 2);
  put(scene, 'banner', [-4.95, 3.0, -6.5], Math.PI / 2);
  put(scene, 'banner', [4.95, 3.0, -6.5], -Math.PI / 2);
  put(scene, 'cobweb', [-4.6, 7.3, 11.6], Math.PI * 0.75);
  put(scene, 'cobweb', [4.6, 7.3, 11.6], -Math.PI * 0.75);

  // Floating golden dust motes around the Exit Portal
  addPortalMotes(scene, (EXIT.minZ + EXIT.maxZ) / 2);
}
