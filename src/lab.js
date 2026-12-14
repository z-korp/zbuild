import * as THREE from 'three/webgpu';
import { color, sin, time } from 'three/tsl';
import { CAULDRON, FORAGE_SPOTS, FORAGE_RANGE, CAULDRON_RANGE } from '../shared/level.js';
import { CARRY_SIZE } from '../shared/lab.js';
import { cauldronLiquid, createSubdividedDiscGeometry } from './liquids.js';
import { BREW_RADIUS, BREW_SURFACE, dress, dressIngredient } from './assets.js';
import { TOON_GRADIENT, rimLightNode } from './materials.js';
import { stoneMesh } from './portalQuest.js';
import { ingredientHandSlots, ownCarryResources, disposeCarriedMesh } from './carriedItems.js';

// Client view of the lab: ingredient shelves, the cauldron and its (public) contents, potions
// lying around, what each player holds, and the throw / splash / explosion effects. It only
// ever knows what the server shows everyone: potions are identical mystery flasks.

const PICK_RANGE = 2.4;
// Scratch vectors for the per-frame aim tests (no allocation per call)
const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _toItem = new THREE.Vector3();

/** Small mesh for an ingredient of the public catalogue. */
export function ingredientMesh(ing) {
  const mat = new THREE.MeshStandardNodeMaterial({ color: ing.color, roughness: 0.45, emissive: ing.color, emissiveIntensity: 0.15 });
  const g = new THREE.Group();
  const add = (geo, y = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = y;
    m.castShadow = true;
    g.add(m);
    return m;
  };
  switch (ing.shape) {
    case 'root':
      add(new THREE.ConeGeometry(0.07, 0.32, 7), 0.16).rotation.z = Math.PI;
      add(new THREE.SphereGeometry(0.09, 10, 8), 0.3);
      break;
    case 'orb':
      add(new THREE.SphereGeometry(0.12, 18, 12), 0.12);
      break;
    case 'dust':
      add(new THREE.CylinderGeometry(0.09, 0.11, 0.2, 12), 0.1);
      add(new THREE.SphereGeometry(0.08, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0.2);
      break;
    case 'cap':
      add(new THREE.CylinderGeometry(0.035, 0.045, 0.16, 8), 0.08);
      add(new THREE.SphereGeometry(0.13, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0.15);
      break;
    case 'feather':
      add(new THREE.ConeGeometry(0.06, 0.4, 4), 0.2).scale.set(1, 1, 0.25);
      break;
    case 'crystal':
      add(new THREE.OctahedronGeometry(0.13), 0.13).scale.set(0.7, 1.3, 0.7);
      break;
    case 'blob':
      add(new THREE.SphereGeometry(0.13, 16, 10), 0.07).scale.set(1.2, 0.55, 1);
      break;
    case 'fish':
      add(new THREE.SphereGeometry(0.12, 14, 10), 0.08).scale.set(1.5, 0.75, 0.4);
      break;
    default:
      add(new THREE.BoxGeometry(0.2, 0.2, 0.2), 0.1);
  }
  ownCarryResources(g, [mat]);
  return dressIngredient(g, ing.id);
}

// Every potion looks the same: what's inside is the secret
const flaskGlass = new THREE.MeshToonNodeMaterial({ transparent: true, opacity: 0.88, gradientMap: TOON_GRADIENT });
flaskGlass.colorNode = color(0xb388ff);
flaskGlass.emissiveNode = color(0x7c4dff).mul(sin(time.mul(3.6)).mul(0.22).add(0.45)).add(rimLightNode(0.38, 2.2, 0xffe8ff, 0x9c7cff));
const corkMat = new THREE.MeshToonNodeMaterial({ color: 0x8d6e63, gradientMap: TOON_GRADIENT });

export function potionMesh() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 14), flaskGlass);
  body.position.y = 0.13;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.12, 10), flaskGlass);
  neck.position.y = 0.29;
  const cork = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.05, 10), corkMat);
  cork.position.y = 0.37;
  for (const m of [body, neck, cork]) m.castShadow = true;
  g.add(body, neck, cork);
  ownCarryResources(g); // flaskGlass/corkMat are shared, never disposed per instance
  return dress(g, 'potion', { Glass: flaskGlass });
}

export class LabView {
  /**
   * @param {THREE.Scene} scene
   * @param {import('./vfx.js').VfxSystem | null} [vfx]
   */
  constructor(scene, vfx = null) {
    this.scene = scene;
    this.vfx = vfx;
    this.ingredients = [];
    this.byId = new Map();
    this.potions = new Map(); // id -> { state, root }
    this.myId = null;
    this.carrySocket = null; // right palm of the first-person arms
    this.hand = null; // ingredient id in the local player's hand
    this.pouch = []; // ingredients carried behind it (shared/lab.js CARRY_SIZE in all)
    this.stone = null; // portal stone id carried by the local player
    this.belt = []; // potion ids in the local player's satchel
    this.selected = 0; // satchel slot used by drink / throw / drop
    this.held = null; // primary mesh in the local player's hands
    this.heldItems = [];
    this.leftCarrySocket = null;
    this.remoteOf = () => null; // player id -> remote root
    this.remoteHeld = new Map(); // player id -> { key, body }
    this.fx = []; // transient effects: { update(dt) -> alive }
    this._prevCauldronLen = 0;
    this._localPourUntil = 0;
    this.shelves = new THREE.Group();
    this.forageItems = [];
    this.picked = new Set();
    this.ground = new Map(); // dropped ingredient id -> { state, mesh }
    this.brewing = false; // a brew in progress locks the cauldron (server rule)
    this.deferHideForage = null; // forage spot index kept visible until reach contact `at`
    this.deferHidePotion = null; // potion id kept on floor until reach contact `at`
    this.deferHideGround = null; // dropped ingredient id kept on the ground until reach contact `at`
    scene.add(this.shelves);
    this.buildCauldron();
  }

  /** Keep a locally picked ground item visible until the POV reach hits its contact frame `at`. */
  deferPickup({ forage = null, potion = null, ground = null } = {}) {
    this.deferHideForage = forage;
    this.deferHidePotion = potion;
    this.deferHideGround = ground;
  }

  /** Hide the deferred ground item on the exact contact frame `at` when it enters Mushy's hand. */
  commitPickup() {
    const fi = this.deferHideForage;
    const pi = this.deferHidePotion;
    const gi = this.deferHideGround;
    this.deferHideForage = null;
    this.deferHidePotion = null;
    this.deferHideGround = null;
    if (gi !== null && this.ground.get(gi)?.gone) this._removeGroundMesh(gi);
    if (fi !== null && this.picked.has(fi)) {
      const entry = this.forageItems[fi];
      if (entry) {
        entry.curScale = 0;
        entry.mesh.visible = false;
      }
    }
    if (pi !== null) {
      const entry = this.potions.get(pi);
      if (entry && entry.state.holder !== null) entry.root.removeFromParent();
    }
  }

  /**
   * Public catalogue from the server: shelf labels and meshes.
   * @param {{ id: string, name: string, color: string, shape: string }[]} list
   */
  setIngredients(list) {
    this.ingredients = list;
    this.byId = new Map(list.map((i) => [i.id, i]));
    [...this.shelves.children].forEach(disposeCarriedMesh);
    this.forageItems = [];
    for (const spot of FORAGE_SPOTS) {
      const ing = this.byId.get(spot.id) ?? list[spot.ingredientIndex];
      if (!ing) continue;
      const [x, y, z] = spot.pos;
      const item = ingredientMesh(ing);
      item.position.set(x, y, z);
      item.rotation.y = spot.rotY;
      const baseScale = 1.08;
      item.scale.setScalar(this.picked.has(spot.index) ? 0.001 : baseScale);
      item.visible = !this.picked.has(spot.index);
      this.shelves.add(item);
      this.forageItems[spot.index] = {
        index: spot.index,
        spot,
        ing,
        mesh: item,
        baseScale,
        curScale: item.visible ? baseScale : 0,
      };
    }
  }

  buildCauldron() {
    const [x, , z] = CAULDRON;
    // Cauldron geometry & FirePit are mounted by src/assets.js (mouth at y = 1.017 = BREW_SURFACE).
    // Toon brew (src/liquids.js): colour and murk follow the contents, swirl follows the ladle
    const { material, uniforms } = cauldronLiquid(BREW_RADIUS);
    this.brew = uniforms;
    this.brewTarget = { colour: uniforms.colour.value.clone(), murk: 0, swirl: 0 };
    this.stirPoint = null; // world position of the ladle's bowl while the local player stirs
    const liquid = new THREE.Mesh(createSubdividedDiscGeometry(BREW_RADIUS, 48, 16), material);
    liquid.rotation.x = -Math.PI / 2;
    liquid.position.set(x, BREW_SURFACE, z);
    this.liquid = liquid;
    this.contents = new THREE.Group(); // floating icons of what's inside
    this.contents.position.set(x, 1.6, z);
    this.scene.add(liquid, this.contents);
  }

  /** Server's public lab state. */
  sync(msg) {
    // Cauldron: mix the contents' public colors into the liquid, float their icons above
    const prevLen = this._prevCauldronLen;
    this.cauldron = msg.cauldron;
    this._prevCauldronLen = msg.cauldron.length;
    if (msg.cauldron.length > prevLen && performance.now() > this._localPourUntil) {
      const added = this.byId.get(msg.cauldron[msg.cauldron.length - 1]);
      this.vfx?.cauldronSplash(added?.color ?? 0xb388ff);
    }
    const c = new THREE.Color(0x5e4b7a);
    if (msg.cauldron.length) {
      c.setRGB(0, 0, 0);
      for (const id of msg.cauldron) c.add(new THREE.Color(this.byId.get(id)?.color ?? '#888'));
      c.multiplyScalar(1 / msg.cauldron.length);
    }
    this.brewTarget.colour.copy(c);
    this.brewTarget.murk = Math.min(msg.cauldron.length / 3, 1);
    const contentsKey = msg.cauldron.join(',');
    if (contentsKey !== this._contentsKey) {
      this._contentsKey = contentsKey;
      [...this.contents.children].forEach(disposeCarriedMesh);
      msg.cauldron.forEach((id, i) => {
        const m = ingredientMesh(this.byId.get(id) ?? { color: '#888' });
        m.position.x = (i - (msg.cauldron.length - 1) / 2) * 0.4;
        m.userData.spin = true;
        this.contents.add(m);
      });
    }

    this.brewing = !!msg.brewing;

    // Ingredients dropped on the ground: everyone sees them, anyone can pick them up again
    const lying = new Set();
    for (const state of msg.ground ?? []) {
      lying.add(state.id);
      let entry = this.ground.get(state.id);
      if (!entry) {
        const ing = this.byId.get(state.ingredient);
        if (!ing) continue; // catalogue not there yet: next sync
        const mesh = ingredientMesh(ing);
        mesh.scale.setScalar(0.9);
        mesh.rotation.y = (state.id * 2.399) % (Math.PI * 2);
        this.scene.add(mesh);
        entry = { state, mesh };
        this.ground.set(state.id, entry);
      }
      entry.state = state;
      entry.mesh.position.fromArray(state.p);
    }
    for (const id of [...this.ground.keys()]) {
      if (lying.has(id)) continue;
      // Picked up by this player: it leaves the ground on the reach's contact frame (commitPickup)
      if (id === this.deferHideGround) {
        this.ground.get(id).gone = true;
        continue;
      }
      this._removeGroundMesh(id);
    }

    // Forage spots currently regrowing after being gathered
    this.picked = new Set(msg.picked ?? []);
    for (const entry of this.forageItems) {
      if (!entry) continue;
      if (this.picked.has(entry.index)) {
        if (entry.index === this.deferHideForage) continue;
        entry.curScale = 0;
        entry.mesh.visible = false;
      }
    }

    const seen = new Set();
    for (const state of msg.potions) {
      seen.add(state.id);
      let entry = this.potions.get(state.id);
      if (!entry) {
        entry = { state, root: potionMesh() };
        this.potions.set(state.id, entry);
      }
      entry.state = state;
      if (state.holder === null) {
        // A fresh brew is placed by src/brewLoader.js (over the cauldron, maybe in its clip group)
        if (!state.fresh) entry.root.position.fromArray(state.p);
        const home = entry.home ?? this.scene;
        if (entry.root.parent !== home) home.add(entry.root);
      } else if (state.id !== this.deferHidePotion || state.holder !== this.myId) {
        entry.root.removeFromParent();
      }
    }
    for (const [id, entry] of this.potions) {
      if (!seen.has(id)) {
        disposeCarriedMesh(entry.root);
        this.potions.delete(id);
      }
    }
  }

  _removeGroundMesh(id) {
    disposeCarriedMesh(this.ground.get(id)?.mesh);
    this.ground.delete(id);
  }

  /**
   * What E picks up: the free potion or dropped ingredient the crosshair hits (the nearest along
   * the ray), else the closest one at the feet, all within reach. { potion: id } | { ground: state } | null.
   */
  aimedPickup(camera, feet) {
    const ray = new THREE.Ray();
    camera.getWorldPosition(ray.origin);
    camera.getWorldDirection(ray.direction);
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    let best = null;
    let bestScore = Infinity;
    const consider = (object, pick) => {
      const flat = Math.hypot(feet.x - object.position.x, feet.z - object.position.z);
      if (flat > PICK_RANGE) return;
      box.setFromObject(object).expandByScalar(0.25);
      // Any crosshair hit beats any item merely nearby
      const score = ray.intersectBox(box, hit) ? hit.distanceTo(ray.origin) : 1000 + flat;
      if (score < bestScore) {
        bestScore = score;
        best = pick;
      }
    };
    for (const { state, root, loading } of this.potions.values()) {
      if (state.holder !== null || loading) continue; // a brew still materializing cannot be taken
      consider(root, { potion: state.id });
    }
    for (const { state, mesh, gone } of this.ground.values()) if (!gone) consider(mesh, { ground: state });
    return best;
  }

  /** The local player's inventory (server 'inventory' message): ingredients, satchel potions. */
  setInventory(hand, belt, stone = null, pouch = []) {
    this.hand = hand;
    this.pouch = pouch;
    this.stone = stone;
    this.belt = belt;
    this.selected = Math.min(this.selected, Math.max(0, belt.length - 1));
  }

  /** Ingredients carried, in hand and pouch. */
  get carried() {
    return (this.hand ? 1 : 0) + this.pouch.length;
  }

  /** Room for one more ingredient (never while carrying a portal stone). */
  get canCarry() {
    return this.stone === null && this.carried < CARRY_SIZE;
  }

  /** What the right hand should show: 'ingredient' (an ingredient or a portal stone), 'potion' or null. */
  heldKind() {
    return this.hand || this.stone !== null ? 'ingredient' : this.belt.length ? 'potion' : null;
  }

  /** Synchronize both palms, reusing unchanged slots and releasing only owned resources. */
  showHeld() {
    const kind = this.heldKind();
    const slots = this.stone !== null ? [{ id: `stone:${this.stone}`, side: 'right', offset: [0, 0, 0], scale: 1 }]
      : this.hand ? ingredientHandSlots(this.hand, this.pouch)
      : kind === 'potion' ? [{ id: 'potion', side: 'right', offset: [0, 0, 0], scale: 1 }] : [];
    if (!this.carrySocket) return kind;
    const previous = [...this.heldItems];
    this.heldItems = slots.map((slot) => {
      const reuse = previous.findIndex((entry) => entry.id === slot.id);
      const entry = reuse < 0 ? { id: slot.id, mesh: this.stone !== null ? stoneMesh(this.stone)
        : kind === 'potion' ? potionMesh() : ingredientMesh(this.byId.get(slot.id)) } : previous.splice(reuse, 1)[0];
      const socket = slot.side === 'left' ? this.leftCarrySocket : this.carrySocket;
      const fitId = this.stone !== null ? 'stone' : slot.id;
      socket.userData.fitHeld(entry.mesh, kind, fitId, slot);
      socket.add(entry.mesh);
      return entry;
    });
    previous.forEach(({ mesh }) => disposeCarriedMesh(mesh));
    this.held = this.heldItems[0]?.mesh ?? null;
    return kind;
  }

  /** Public snapshots carry the whole recipe, including duplicate ingredients. */
  setRemoteHand(id, body, hand, potions, stone = null, pouch = []) {
    const carrying = stone !== null && stone !== undefined;
    const slots = carrying ? [] : ingredientHandSlots(hand, pouch);
    const key = carrying ? `s:${stone}` : hand ? `i:${slots.map((s) => s.id).join(',')}` : potions ? 'potion' : '';
    const previous = this.remoteHeld.get(id);
    if (previous?.key === key && previous.body === body) return;
    if (slots.some((slot) => !this.byId.has(slot.id))) return;
    let mesh = carrying ? stoneMesh(stone) : !hand && potions ? potionMesh() : null;
    let left = null;
    if (slots.length) {
      mesh = new THREE.Group();
      if (slots.length > 1) left = new THREE.Group();
      for (const slot of slots) {
        const item = ingredientMesh(this.byId.get(slot.id));
        item.name = `carried:${slot.id}`;
        item.scale.setScalar(slot.scale);
        item.position.fromArray(slot.offset).multiplyScalar(2.4);
        item.position.x *= -1; // Mushy faces +Z: its right palm is on model -X
        (slot.side === 'left' ? left : mesh).add(item);
      }
    }
    body.hold(mesh, carrying || hand ? 'ingredient' : 'potion', left);
    this.remoteHeld.set(id, { key, body });
  }

  /**
   * Forageable ingredient within reach AND directly aimed at by the camera crosshair, or null.
   * Ensures ingredients only show their name/prompt when close and genuinely targeted.
   * A wider `range` finds one aimed at from too far, to tell the player to walk closer.
   */
  aimedForage(camera, feet, range = FORAGE_RANGE) {
    const camPos = _camPos;
    const camDir = _camDir;
    const toItem = _toItem;
    camera.getWorldPosition(camPos);
    camera.getWorldDirection(camDir);

    let best = null;
    let bestScore = Infinity;
    for (const entry of this.forageItems) {
      if (!entry || this.picked.has(entry.index)) continue;
      const [x, y, z] = entry.spot.pos;
      const flat = Math.hypot(feet.x - x, feet.z - z);
      if (flat > range) continue;

      toItem.set(x - camPos.x, y + 0.18 - camPos.y, z - camPos.z);
      const dist = toItem.length();
      if (dist < 0.05) continue;
      const proj = toItem.dot(camDir);
      if (proj <= 0) continue;
      const cosAngle = proj / dist;
      const perpSq = Math.max(0, dist * dist - proj * proj);
      const perp = Math.sqrt(perpSq);
      if (cosAngle < 0.91 || perp > 0.44) continue;

      const score = perp + flat * 0.06;
      if (score < bestScore) {
        bestScore = score;
        best = entry;
      }
    }
    return best;
  }

  nearCauldron(p) {
    return Math.hypot(p.x - CAULDRON[0], p.z - CAULDRON[2]) <= CAULDRON_RANGE;
  }

  /** Toss an ingredient into the cauldron with a short colored trail and splash on landing. */
  pourIngredient(from, ingredientId) {
    const ing = this.byId.get(ingredientId);
    if (!ing || !this.vfx) return;
    this._localPourUntil = performance.now() + 900;
    const mesh = ingredientMesh(ing);
    mesh.scale.setScalar(0.85);
    const to = new THREE.Vector3(CAULDRON[0], BREW_SURFACE + 0.04, CAULDRON[2]);
    this.vfx.launchProjectile(mesh, from, to, {
      duration: 0.26,
      arc: 0.48,
      colorHex: ing.color ?? '#b388ff',
      spinSpeed: 9,
      trailScale: 0.72,
      onImpact: () => this.vfx.cauldronSplash(ing.color ?? 0xb388ff),
    });
  }

  /** Lob a potion flask forward to a floor spot with a glowing comet trail. */
  lobFlask(from, to) {
    if (!this.vfx) return;
    const mesh = potionMesh();
    const end = new THREE.Vector3(to[0], to[1] + 0.12, to[2]);
    this.vfx.launchProjectile(mesh, from, end, {
      duration: 0.42,
      arc: 1.15,
      colorHex: 0xb388ff,
      spinSpeed: 10,
      trailScale: 0.9,
      onImpact: () => this.vfx.landingDust(end, 0.75, 0.7),
    });
  }

  /** A flask flying from `from` to `to` (world positions), then a splash or explosion. */
  throwFlask(from, to, burstColor, effect = null, opts = {}) {
    const mesh = potionMesh();
    if (this.vfx) {
      this.vfx.launchProjectile(mesh, from, to, {
        duration: 0.45,
        arc: 1.2,
        colorHex: burstColor,
        spinSpeed: 12,
        trailScale: 1.05,
        onImpact: (end) => {
          if (opts.splash === false) this.vfx.flaskSplash(end, burstColor);
          else if (effect?.backfire) this.vfx.explosion(end, opts);
          else this.vfx.potionReaction(end, effect, opts);
        },
      });
      return;
    }
    this.scene.add(mesh);
    const start = from.clone();
    const end = to.clone();
    let t = 0;
    const duration = 0.45;
    this.fx.push({
      update: (dt) => {
        t += dt / duration;
        mesh.position.lerpVectors(start, end, Math.min(t, 1));
        mesh.position.y += Math.sin(Math.min(t, 1) * Math.PI) * 1.2;
        mesh.rotation.x += dt * 12;
        if (t < 1) return true;
        disposeCarriedMesh(mesh);
        this.burst(end, burstColor);
        return false;
      },
    });
  }

  /** Stylized reaction or explosion at `at` (delegates to VfxSystem when available). */
  burst(at, hex, big = false, effect = null, opts = {}) {
    if (this.vfx) {
      if (big || effect?.backfire) this.vfx.explosion(at, opts);
      else if (effect) this.vfx.potionReaction(at, effect, opts);
      else this.vfx.cauldronBrewComplete(hex);
      return;
    }
    const mat = new THREE.MeshBasicNodeMaterial({ color: hex, transparent: true, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), mat);
    mesh.position.copy(at);
    const light = new THREE.PointLight(hex, big ? 40 : 12, big ? 10 : 5);
    light.position.copy(at);
    this.scene.add(mesh, light);
    let t = 0;
    const duration = big ? 0.8 : 0.5;
    const size = big ? 3.2 : 1.1;
    this.fx.push({
      update: (dt) => {
        t += dt / duration;
        mesh.scale.setScalar(0.1 + size * Math.sqrt(t));
        mat.opacity = Math.max(0, 0.8 * (1 - t));
        light.intensity *= 0.9;
        if (t < 1) return true;
        mesh.removeFromParent();
        light.removeFromParent();
        mesh.geometry.dispose();
        return false;
      },
    });
  }

  /**
   * Currently interactable target under/near the player for the 3D highlight ring.
   * @param {THREE.Camera} camera
   * @param {THREE.Vector3} feet
   * @param {THREE.Object3D | null} aimedTeammateRoot
   */
  focusedTarget(camera, feet, aimedTeammateRoot = null) {
    // Never draw floating highlight rings/circles over the cauldron (only ground potions & teammates)
    if (this.hand || this.stone !== null) return null;
    const potionId = this.aimedPickup(camera, feet)?.potion ?? null;
    if (potionId !== null) {
      const entry = this.potions.get(potionId);
      if (entry) {
        return {
          position: entry.root.position.clone().add(new THREE.Vector3(0, 0.04, 0)),
          radius: 0.28,
          color: 0xc59dff,
          haloOffsetY: 0.22,
        };
      }
    }
    if (this.belt.length && aimedTeammateRoot) {
      const s = aimedTeammateRoot.scale.y;
      return {
        position: aimedTeammateRoot.position.clone().add(new THREE.Vector3(0, 0.06, 0)),
        radius: 0.62 * s,
        color: 0x64ffda,
        haloOffsetY: 0.95 * s,
      };
    }
    return null;
  }

  update(dt) {
    const nowSec = performance.now() / 1000;
    const spin = (o) => {
      if (o.userData.spin) o.rotation.y += dt * 1.2;
    };
    this.contents.children.forEach(spin);
    // Smooth organic regrowth animation when a gathered forest spot respawns
    const growK = 1 - Math.exp(-6.5 * dt);
    for (const entry of this.forageItems) {
      if (!entry || this.picked.has(entry.index)) continue;
      if (entry.curScale < entry.baseScale - 0.005) {
        entry.mesh.visible = true;
        entry.curScale += (entry.baseScale - entry.curScale) * growK;
        entry.mesh.scale.setScalar(Math.max(0.01, entry.curScale));
      } else if (!entry.mesh.visible) {
        entry.curScale = entry.baseScale;
        entry.mesh.scale.setScalar(entry.baseScale);
        entry.mesh.visible = true;
      }
    }
    this.contents.position.y = 1.6 + Math.sin(nowSec * 2.5) * 0.06;
    // Brew eases toward its contents; the vortex follows the ladle while stirring
    const k = 1 - Math.exp(-2.5 * dt);
    const stirring = this.stirPoint !== null;
    // The brew keeps its colour while it is stirred, then fades back to the empty pot's
    if (!stirring && this.brew.swirl.value < 0.3) {
      this.brew.colour.value.lerp(this.brewTarget.colour, k);
      this.brew.murk.value += (this.brewTarget.murk - this.brew.murk.value) * k;
    }
    this.brew.swirl.value += ((stirring ? 1 : 0) - this.brew.swirl.value) * (1 - Math.exp(-(stirring ? 6 : 1.2) * dt));
    if (stirring) {
      // Disc space: x east, y = -z (the circle lies rotated -90° about X)
      const v = this.brew.vortex.value;
      v.set((this.stirPoint.x - CAULDRON[0]) / BREW_RADIUS, -(this.stirPoint.z - CAULDRON[2]) / BREW_RADIUS);
      if (v.length() > 0.8) v.setLength(0.8);
    }
    this.vfx?.updateCauldron(dt, this.brew.colour.value, this.brew.murk.value, this.brew.swirl.value, this.stirPoint);
    this.fx = this.fx.filter((f) => f.update(dt));
  }
}
