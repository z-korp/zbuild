import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { color, float, length, mix, positionLocal, sin, smoothstep, time, uniform, vec2 } from 'three/tsl';
import { PORTAL, SOCKET_RANGE, STONE_SPOTS, STONE_RANGE, QUEST_PIECES } from '../shared/level.js';
import { TOON_GRADIENT, createQuaterniusBarkMaterial, createQuaterniusRockMaterial, rimLightNode, toPeakToon } from './materials.js';
import { buildAcidPool } from './acidPool.js';

// The portal quest, client side: the stone portal behind the cauldron, the three challenge
// spots (acid island, sheer ledge, narrow tunnel), the three portal stones, and the midnight
// monster. Everything here is drawn from public state (shared/level.js and the server's 'lab'
// message); which potion opens which stone stays in the server's grimoire.
//
// Art: the Blender bot's models in public/models/portal-quest/ (see CREDITS.md and README.md
// there). The challenge pieces are kitbashed from the forest's own CC0 models (Quaternius mossy
// rocks, Kenney stumps and logs); their materials keep the forest names ('Rocks', 'woodBark', ...)
// and get the forest's materials here, so they shade like the boulders around them. QUEST_MODELS is the one
// place to swap one. Colliders never depend on meshes: they are written from the models' numbers in
// shared/level.js.

/**
 * Model of each piece, under /models/portal-quest/. `height` (metres) rescales a model to that
 * height, feet on the ground; `tint` darkens or colours it in the game's toon style.
 */
export const QUEST_MODELS = {
  portal: { file: 'portal.glb' }, // gate 5.3 m wide, holes 1-3 carved in the arch, hidden `portal_active`
  stones: ['stone_1.glb', 'stone_2.glb', 'stone_3.glb'], // stone N fits socket N
  island: { file: 'acid_island.glb' },
  ledge: { file: 'high_ledge.glb' },
  tunnel: { file: 'narrow_tunnel.glb' },
  // Skull Devourer, Quaternius "Ultimate Monsters" (CC0 1.0), scaled up to a building
  monster: { file: 'monster_placeholder.glb', height: 60, tint: 0x3a2f52 },
};

const loader = new GLTFLoader();
const loads = new Map();

/** Kenney accent colours of the forest (src/forest.js KENNEY_ACCENT_PALETTE). */
const KENNEY_WOOD = { woodBark: 0x89644b, woodBarkDark: 0x7e5b45, woodInner: 0xb28b67 };
const forestMats = new Map();
/** The forest's own material for a forest-kit material name, or null. */
function forestMaterial(source) {
  const name = (source?.name ?? '').replace(/\.\d+$/, '');
  if (forestMats.has(name)) return forestMats.get(name);
  let mat = null;
  if (source?.map) source.map.colorSpace = THREE.SRGBColorSpace;
  // Matte boulders: a low rim and no top sheen, or their big flat faces read as glossy up close
  if (name === 'Rocks') mat = createQuaterniusRockMaterial(source?.map ?? null, { colorHex: 0xc8d8ea, rimStrength: 0.07, sheen: 0 });
  else if (name === 'NormalTree_Bark')
    mat = createQuaterniusBarkMaterial(source?.map ?? null, { colorHex: 0xc8b8aa, liftHex: 0x2a211c, liftStrength: 0.24, rimStrength: 0.17 });
  else if (KENNEY_WOOD[name])
    mat = createQuaterniusBarkMaterial(null, { colorHex: KENNEY_WOOD[name], liftHex: 0x2b2019, liftStrength: 0.22, rimStrength: 0.16, aoMaxY: 0.9 });
  else if (name === 'stone') mat = createQuaterniusRockMaterial(null, { colorHex: 0xa8b6c6, rimStrength: 0.07, sheen: 0 });
  forestMats.set(name, mat);
  return mat;
}
/** Load a model once (toon materials, shadows); resolves to its gltf. */
function loadModel(file, { tint = null } = {}) {
  if (!loads.has(file))
    loads.set(
      file,
      loader.loadAsync(`/models/portal-quest/${file}`).then((gltf) => {
        gltf.scene.traverse((o) => {
          if (!o.isMesh) return;
          // No Kenney square logs, beams or boxy stumps (woodBark / woodInner) in the forest
          if (/^wood/.test(o.material?.name ?? '')) {
            o.visible = false;
            return;
          }
          o.material = forestMaterial(o.material) ?? toPeakToon(o.material, { rim: 0.2, tint, warmStone: false });
          o.castShadow = o.receiveShadow = true;
          if (o.isSkinnedMesh) o.frustumCulled = false; // bind-pose bounds do not follow the animation
        });
        return gltf;
      })
    );
  return loads.get(file);
}

/** Group placed like `piece` (shared/level.js) holding the model `def`; `onModel(gltf)` once loaded. */
function mount(def, piece = null, onModel = null) {
  const g = new THREE.Group();
  g.name = def.file;
  if (piece) {
    g.position.set(piece.x, 0, piece.z);
    g.rotation.y = piece.rotY;
  }
  loadModel(def.file, def).then(
    (gltf) => {
      const model = gltf.scene;
      if (def.height) {
        const box = new THREE.Box3().setFromObject(model);
        model.scale.multiplyScalar(def.height / (box.max.y - box.min.y));
        box.setFromObject(model);
        const c = box.getCenter(new THREE.Vector3());
        model.position.set(-c.x, -box.min.y, -c.z);
      }
      g.add(model);
      onModel?.(gltf);
    },
    (err) => console.warn(`portal-quest model ${def.file}:`, err)
  );
  return g;
}

/** A portal stone (centre at the origin), for the ground, a socket or a hand. */
export function stoneMesh(id) {
  const g = new THREE.Group();
  g.name = `portal-stone-${id}`;
  loadModel(QUEST_MODELS.stones[id]).then(
    (gltf) => g.add(gltf.scene.clone()),
    (err) => console.warn(`portal stone ${id}:`, err)
  );
  return g;
}

/** The open portal's veil: a slow moonlit swirl around the middle of the gate. */
function veilMaterial(open) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const c = positionLocal.xy.sub(vec2(0, 3.4));
  const swirl = sin(length(c).mul(3.2).sub(time.mul(3.2)).add(c.x.mul(1.1))).mul(0.5).add(0.5);
  m.colorNode = mix(color(0x4a2aa8), color(0x9ff3ff), swirl).mul(1.4);
  m.opacityNode = open.mul(float(0.6).add(swirl.mul(0.35))).mul(smoothstep(6.5, 2.0, length(c)));
  return m;
}

// --- Quest view -----------------------------------------------------------------------

export class QuestView {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.openness = uniform(0);
    this.active = null; // the portal model's `portal_active` node, shown once open
    this.portal = mount(QUEST_MODELS.portal, QUEST_PIECES.portal, ({ scene: model }) => {
      this.active = model.getObjectByName('portal_active');
      if (this.active) {
        this.active.traverse((o) => {
          if (o.isMesh) o.material = veilMaterial(this.openness);
        });
        this.active.visible = this.open;
      }
    });
    this.light = new THREE.PointLight(0x9ff3ff, 0, 16, 1.6);
    this.light.position.set(0, 3.4, 1.4);
    this.portal.add(this.light);
    // Acid pool: built in code (src/acidPool.js); the model only keeps its shore rocks
    const island = mount(QUEST_MODELS.island, QUEST_PIECES.island, ({ scene: model }) => {
      for (const name of ['acid_island_basin', 'acid_island_acid_surface', 'acid_island_rock', 'acid_island_stone_spot']) {
        const part = model.getObjectByName(name);
        if (part) part.visible = false;
      }
    });
    scene.add(buildAcidPool(), this.portal, island, mount(QUEST_MODELS.ledge, QUEST_PIECES.ledge), mount(QUEST_MODELS.tunnel, QUEST_PIECES.tunnel));

    this.stones = STONE_SPOTS.map((spot, id) => {
      const root = stoneMesh(id);
      root.position.fromArray(spot.stone);
      scene.add(root);
      return { id, root, state: { id, at: 'home', p: spot.stone, holder: null } };
    });
    this.sockets = PORTAL.sockets.map(() => null);
    this.open = false;
  }

  /** Public quest state from the server's 'lab' message. */
  sync(msg) {
    if (!msg.stones) return;
    for (const s of msg.stones) {
      const entry = this.stones[s.id];
      if (!entry) continue;
      entry.state = s;
      entry.root.visible = s.at !== 'held';
      entry.root.position.fromArray(s.p);
    }
    this.sockets = msg.sockets;
    this.open = !!msg.portalOpen;
    if (this.active) this.active.visible = this.open;
  }

  get placed() {
    return this.sockets.filter((s) => s !== null).length;
  }

  /** Feet `p` stand close enough to the hole in the arch that fits stone `id`. */
  nearSocket(p, id) {
    const a = PORTAL.sockets[id];
    return !!a && this.sockets[id] === null && Math.hypot(p.x - a[0], p.z - a[2]) <= SOCKET_RANGE - 0.2;
  }

  /** Close enough, and the crosshair is on the hole that fits stone `id`. */
  aimedSocket(camera, feet, id) {
    if (!this.nearSocket(feet, id)) return false;
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const dir = camera.getWorldDirection(new THREE.Vector3());
    return new THREE.Vector3(...PORTAL.sockets[id]).sub(eye).normalize().dot(dir) > 0.94;
  }

  /** Free stone within reach and roughly under the crosshair, or null. */
  aimedStone(camera, feet) {
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const dir = camera.getWorldDirection(new THREE.Vector3());
    let best = null;
    let bestDot = 0.8;
    for (const { id, root, state } of this.stones) {
      if (state.at === 'held' || state.at === 'socket') continue;
      const p = root.position;
      if (Math.hypot(p.x - feet.x, p.z - feet.z) > STONE_RANGE || Math.abs(state.p[1] - feet.y) > 1.2) continue;
      const d = p.clone().sub(eye).normalize().dot(dir);
      if (d > bestDot) {
        bestDot = d;
        best = id;
      }
    }
    return best;
  }

  update(dt) {
    const t = performance.now() / 1000;
    for (const { id, root, state } of this.stones) {
      if (state.at === 'socket') {
        root.rotation.y = 0; // sits in its stone-shaped hole, facing out like the hole
        continue;
      }
      root.rotation.y += dt * 0.8;
      // Hovers above its spot (a dropped stone a little above the ground): easy to spot
      root.position.y = state.p[1] + (state.at === 'ground' ? 0.35 : 0.08) + Math.sin(t * 2 + id) * 0.06;
    }
    const u = this.openness;
    u.value += ((this.open ? 1 : 0) - u.value) * (1 - Math.exp(-1.5 * dt));
    this.light.intensity = 9 * u.value;
  }
}

// --- Midnight monster ---------------------------------------------------------

const MONSTER_HEIGHT = 62;

/** A building-sized monster; arrives from the north, its giant hand grabs each player. */
export class Monster {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    const g = new THREE.Group();
    g.name = 'monster';
    const skin = new THREE.MeshToonNodeMaterial({ color: 0x120d1c, gradientMap: TOON_GRADIENT });
    skin.emissiveNode = rimLightNode(0.25, 2.5, 0x6d4bff, 0x2a1050);
    const H = MONSTER_HEIGHT;
    // One long arm: a stretched limb from the shoulder to a giant hand that does the grabbing
    this.shoulder = new THREE.Vector3(H * 0.17, H * 0.74, 0);
    this.arm = mesh(new THREE.CylinderGeometry(H * 0.035, H * 0.05, 1, 10), skin);
    this.hand = new THREE.Group();
    const palm = mesh(new THREE.SphereGeometry(H * 0.05, 14, 10), skin);
    palm.scale.set(1.2, 0.6, 1);
    this.hand.add(palm);
    for (let i = 0; i < 4; i++) {
      const f = mesh(new THREE.CapsuleGeometry(H * 0.009, H * 0.04, 4, 6), skin, (i - 1.5) * H * 0.022, -H * 0.03, H * 0.03);
      f.rotation.x = 0.6;
      this.hand.add(f);
    }
    scene.add(this.arm, this.hand);
    this.arm.visible = this.hand.visible = false;
    g.visible = false;
    this.mixer = null;
    this.clips = new Map();
    this.group = g;
    g.add(mount(QUEST_MODELS.monster, null, (gltf) => {
      this.mixer = new THREE.AnimationMixer(gltf.scene);
      for (const clip of gltf.animations) this.clips.set(clip.name.split('|').pop(), this.mixer.clipAction(clip));
      this.play('Flying_Idle');
    }));
    scene.add(this.group);
    this.state = null;
  }

  /** Loop the model's clip `name` (when the final model has one), cross-fading from the last. */
  play(name, once = false) {
    const next = this.clips.get(name);
    if (!next || next === this.current) return;
    next.reset().setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity).fadeIn(0.3).play();
    next.clampWhenFinished = once;
    this.current?.fadeOut(0.3);
    this.current = next;
  }

  /** Far in the north, slowly walking in during the last minute of the night. */
  approach(fraction) {
    const g = this.group;
    g.visible = true;
    g.position.set(0, 0, -150 + 60 * fraction);
    g.rotation.set(0, 0, 0);
  }

  /** Midnight: stride into the clearing, then grab each `target` (THREE.Object3D or getter) in turn. */
  attack(targets, onGrab) {
    this.state = { t: 0, targets, onGrab, next: 0 };
    this.group.visible = true;
  }

  /** Returns camera shake strength (0..1) for this frame. */
  update(dt) {
    if (this.group.visible) this.mixer?.update(dt);
    const s = this.state;
    if (!s) return 0;
    s.t += dt;
    this.play(s.t < 4.5 ? 'Fast_Flying' : 'Punch');
    const WALK = 4.5;
    const g = this.group;
    const walk = Math.min(s.t / WALK, 1);
    g.position.z = THREE.MathUtils.lerp(-90, -32, walk);
    g.position.y = Math.abs(Math.sin(s.t * 3)) * 1.5 * (1 - walk);
    let shake = walk < 1 ? 0.5 + 0.5 * Math.abs(Math.sin(s.t * 3)) : 0.25;
    const shoulder = g.localToWorld(this.shoulder.clone());
    const rest = shoulder.clone().add(new THREE.Vector3(6, -20, 8));
    let handAt = rest;
    // After the walk: one grab every 1.6 s, the hand swoops down on the target and lifts it away
    if (walk >= 1) {
      const k = (s.t - WALK) / 1.6;
      const i = Math.floor(k);
      const phase = k - i;
      const target = s.targets[i];
      if (target) {
        const pos = typeof target === 'function' ? target() : target;
        const down = Math.min(phase / 0.5, 1);
        const up = Math.max((phase - 0.6) / 0.4, 0);
        handAt = rest.clone().lerp(pos.clone().setY(pos.y + 1.2), Math.sin(down * Math.PI * 0.5)).lerp(rest, up);
        if (phase >= 0.5 && s.next === i) {
          s.next += 1;
          s.onGrab?.(i);
          shake = 1;
        }
      }
    }
    this.hand.visible = this.arm.visible = true;
    this.hand.position.copy(handAt);
    this.hand.lookAt(shoulder);
    this.arm.position.copy(shoulder).add(handAt).multiplyScalar(0.5);
    this.arm.scale.set(1, shoulder.distanceTo(handAt), 1);
    this.arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), shoulder.clone().sub(handAt).normalize());
    return shake;
  }

  /** Where the hand is (a grabbed player rides in it). */
  get handPosition() {
    return this.hand.position;
  }

  reset() {
    this.state = null;
    this.group.visible = this.arm.visible = this.hand.visible = false;
  }
}

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}
