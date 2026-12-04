import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CAULDRON, PIT, LEDGE, TUNNEL, EXIT } from '../shared/level.js';

// Low-poly CC0 models (public/models/lab/, sources and licences in assets-incoming/manifest.json)
// in place of the primitive meshes. Gameplay code keeps building its primitives, with the same
// positions, names and colliders; dress() swaps their look for the model once it has loaded, so
// the game runs (and the eight objects still waiting for Blender models keep their primitives)
// whether or not a model is there.
//
// The eight objects without a CC0 model (mandrake, newt eye, phoenix feather, toad slime, acid
// pit, ledge, tunnel, exit portal) are original Blender models (assets-incoming/blender/).

/**
 * The cauldron model is drawn at 82 % (1.56 m wide, 1.09 m tall) to fit its collider
 * (shared/level.js CYLINDERS: radius 0.88, height 1.08) and let a player see the brew; the
 * brew's surface sits in its mouth, under the rim.
 */
const CAULDRON_SCALE = 0.82;
export const BREW_SURFACE = 1.24 * CAULDRON_SCALE;
export const BREW_RADIUS = 0.48 * CAULDRON_SCALE;

// Materials the game draws itself: glowing runes, translucent slime
const glow = new THREE.MeshToonNodeMaterial({ color: 0xf0c850, emissive: 0xf0c850, emissiveIntensity: 0.9 });
const jelly = new THREE.MeshToonNodeMaterial({ color: 0x6fbf5a, transparent: true, opacity: 0.78 });
// Floor tiles keep the grey of the primitive floor they replace, not their orange palette texture
const flagstone = new THREE.MeshToonNodeMaterial({ color: 0x5b5068 });

/**
 * Logical object -> model. `at` is the model's offset from the primitive it replaces (models
 * have their origin at the bottom centre, the acid pit at floor level), `rot` its Euler
 * rotation, `scale` its uniform scale, `materials` material swaps by node or material name.
 */
const MODELS = {
  cauldron: { file: 'cauldron.glb', at: [0, -0.05, 0], scale: CAULDRON_SCALE }, // pot mesh sits at y = 0.05
  pedestal: { file: 'pedestal.glb', at: [0, -0.45, 0] }, // stand mesh is centred at y = 0.45
  potion: { file: 'potion_flask.glb' },
  ladle: { file: 'ladle.glb', at: [0, 0.13, 0], rot: [Math.PI, 0, 0] }, // bowl down, grip at the top
  'ingredient:moondust': { file: 'ing_moondust.glb' },
  'ingredient:bluecap': { file: 'ing_bluecap.glb' },
  'ingredient:blacksalt': { file: 'ing_blacksalt.glb' },
  'ingredient:emberroot': { file: 'ing_emberroot.glb' },
  'ingredient:mandrake': { file: 'ing_mandrake.glb' },
  'ingredient:newt': { file: 'ing_newt_eye.glb' },
  'ingredient:phoenix': { file: 'ing_phoenix_feather.glb' },
  'ingredient:toadslime': { file: 'ing_toad_slime.glb', materials: { M_green: jelly } },
  // Child of the pit plane (rotated -90° about X, 0.012 m above the floor)
  acid_pit: { file: 'obstacle_acid_pit.glb', at: [0, 0, -0.012], rot: [Math.PI / 2, 0, 0] },
  ledge: { file: 'obstacle_ledge.glb' },
  tunnel: { file: 'obstacle_tunnel.glb' },
  // The torus floats 1.9 m above EXIT.minY; the model stands on the platform
  portal: { file: 'exit_portal.glb', at: [0, LEDGE.max[1] - EXIT.minY - 1.9, 0], materials: { M_yellow: glow } },
  wall: { file: 'wall_stone.glb' },
  floor: { file: 'floor_stone.glb', materials: { colormap: flagstone } },
  door: { file: 'door_arch.glb' },
  fire: { file: 'fire_pit.glb' },
  sign: { file: 'sign_post.glb' },
  bookcase: { file: 'decor_bookcase.glb' },
  book: { file: 'decor_book.glb' },
  grimoire: { file: 'decor_grimoire_open.glb' },
  candles: { file: 'decor_candles.glb' },
  lantern: { file: 'decor_lantern.glb' },
  table: { file: 'decor_table.glb' },
  barrel: { file: 'decor_barrel.glb' },
  chest: { file: 'decor_chest.glb' },
  crate: { file: 'decor_crate.glb' },
  banner: { file: 'decor_banner.glb' },
  cobweb: { file: 'decor_cobweb.glb' },
  skull: { file: 'decor_skull.glb' },
  scroll: { file: 'decor_scroll.glb' },
  rug: { file: 'decor_rug.glb' },
};

const loader = new GLTFLoader();
const cache = new Map(); // file -> Promise<THREE.Object3D>

/** Matte toon look shared by every model. */
function toon(material) {
  const m = new THREE.MeshToonNodeMaterial({ color: material.color, map: material.map, vertexColors: material.vertexColors, side: material.side });
  m.name = material.name;
  return m;
}

function load(file) {
  if (!cache.has(file))
    cache.set(
      file,
      loader.loadAsync(`/models/lab/${file}`).then(({ scene }) => {
        scene.traverse((o) => {
          if (!o.isMesh) return;
          o.material = toon(o.material);
          o.castShadow = o.receiveShadow = true;
        });
        return scene;
      })
    );
  return cache.get(file);
}

/** A placed copy of a model; `materials` swaps materials by name (e.g. the flask's glass). */
async function instance(name, swaps) {
  const { file, at = [0, 0, 0], rot = [0, 0, 0], scale = 1 } = MODELS[name];
  const materials = { ...MODELS[name].materials, ...swaps };
  const model = (await load(file)).clone();
  model.position.fromArray(at);
  model.rotation.fromArray(rot);
  model.scale.setScalar(scale);
  model.name = `asset:${name}`;
  model.traverse((o) => {
    if (o.isMesh) o.material = materials[o.name] ?? materials[o.material.name] ?? o.material;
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

/** Place a model in the level: position, yaw, uniform scale. */
function put(scene, name, [x, y, z], yaw = 0, scale = [1, 1, 1]) {
  instance(name).then((model) => {
    model.position.add(new THREE.Vector3(x, y, z));
    model.rotation.y = yaw;
    model.scale.fromArray(scale);
    scene.add(model);
  });
}

/**
 * Dress the level around the gameplay primitives of src/world.js: stone wall panels on the
 * inner faces of the outer walls, floor tiles, the lab's door, the fire under the cauldron,
 * obstacle sign posts and lab furniture. Decoration only: no collider changes.
 */
export function furnishLevel(scene, { primitives = [] } = {}) {
  // Floor: 4 m tiles (0.1 m thick, tops at y = 0) over the whole corridor, aligned on the acid
  // pit, which keeps its own hole. The primitive floor plane and grid go once they are in: the
  // plane would z-fight the tiles' tops and hide the acid, sunk 0.15 m in the pit model
  load(MODELS.floor.file).then(() => primitives.forEach((o) => o.removeFromParent()));
  const pitZ = (PIT.minZ + PIT.maxZ) / 2;
  for (let x = -4; x <= 4; x += 4) for (let z = pitZ - 20; z <= 14; z += 4) if (z !== pitZ) put(scene, 'floor', [x, -0.1, z]);

  // High ledge: five 2 m face modules on the platform's front face (a hair proud of the box)
  for (let x = -4; x <= 4; x += 2) put(scene, 'ledge', [x, 0, LEDGE.max[2] + 0.01]);

  // Low tunnel: the arched wall over the tunnel's boxes, stretched 1 % in depth to cover them
  put(scene, 'tunnel', [0, LEDGE.max[1], (TUNNEL.minZ + TUNNEL.maxZ) / 2], 0, [1, 1, 1.01]);

  // Walls: 4 m wide, 4.15 m high, 2 m deep modules centred 1 m behind the inner faces (just
  // proud of them), two rows; the gameplay boxes behind still show above 8.3 m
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

  // Cauldron: fire pit under it
  put(scene, 'fire', [CAULDRON[0], 0, CAULDRON[2]]);

  // Obstacle sign posts beside the path, under the floating labels
  put(scene, 'sign', [-4.3, 0, PIT.maxZ + 0.6], Math.PI / 2);
  put(scene, 'sign', [-4.3, 0, LEDGE.max[2] + 0.6], Math.PI / 2);
  put(scene, 'sign', [-4.3, LEDGE.max[1], TUNNEL.maxZ + 0.6], Math.PI / 2);
  put(scene, 'sign', [-4.3, LEDGE.max[1], EXIT.maxZ + 0.6], Math.PI / 2);

  // Lab furniture, against the walls, out of the walking lanes
  put(scene, 'bookcase', [-3.1, 0, 11.7], Math.PI);
  put(scene, 'bookcase', [3.1, 0, 11.7], Math.PI);
  put(scene, 'chest', [4.4, 0, 11.3], Math.PI);
  put(scene, 'barrel', [-4.4, 0, 11.3]);
  put(scene, 'rug', [0, 0.005, 10]);
  put(scene, 'table', [-3.4, 0, 0.75], Math.PI / 2);
  put(scene, 'grimoire', [-3.6, 0.8, 0.75], Math.PI / 2 + 0.2);
  put(scene, 'candles', [-4.4, 0.8, 0.6]);
  put(scene, 'skull', [-2.5, 0.8, 0.9], 2.5);
  put(scene, 'book', [-2.9, 0.8, 0.45], 0.3);
  put(scene, 'scroll', [-2.2, 0.8, 0.6], 0.8);
  put(scene, 'barrel', [4.4, 0, 0.7]);
  put(scene, 'crate', [3.4, 0, 0.5], 0.3);
  put(scene, 'lantern', [3.4, 0.6, 0.5]);
  put(scene, 'lantern', [4.4, 0.9, 0.7], 0.6);
  put(scene, 'banner', [-4.98, 3.2, CAULDRON[2]], Math.PI / 2);
  put(scene, 'banner', [4.98, 3.2, CAULDRON[2]], -Math.PI / 2);
  put(scene, 'cobweb', [-4.6, 7.6, 11.6], Math.PI * 0.75);
  put(scene, 'cobweb', [4.6, 7.6, 11.6], -Math.PI * 0.75);
}
