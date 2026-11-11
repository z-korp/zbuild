import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Client side of the loot loop: renders the server's items (on the ground, carried, or in the
// ship), the ship cargo zone, and resolves what the crosshair is pointing at for pick-ups.

export const LOOT_LABELS = {
  desk_lamp: 'Lampe de bureau',
  portable_speaker: 'Enceinte',
  binoculars: 'Jumelles',
  electric_kettle: 'Bouilloire',
  desk_globe: 'Globe',
  watch_box: 'Coffret',
  claw_hammer: 'Marteau',
  corked_bottle: 'Flacon',
  multimeter: 'Multimètre',
  toaster: 'Grille-pain',
};

export const ATTRIBUTE_LABELS = { rarity: 'RARETÉ', condition: 'ÉTAT', age: 'ANCIENNETÉ', mass: 'MASSE' };

import { SHIP, SHIP_POSITION, SHIP_ROTATION_Y } from '../shared/level.js';

export { SHIP };
export const inShip = (p) => p.x > SHIP.minX && p.x < SHIP.maxX && p.z > SHIP.minZ && p.z < SHIP.maxZ;

const PICK_RANGE = 2.6;
const PALETTE = [0xe8b04b, 0x6fb7c9, 0xc96f6f, 0x8fbf6a, 0xb08fd1, 0xd9d2c3];

/** Stand-in shape until the sand3d model for this type exists. */
function placeholder(type) {
  const i = Object.keys(LOOT_LABELS).indexOf(type);
  const geo = [
    new THREE.BoxGeometry(0.32, 0.26, 0.24).translate(0, 0.13, 0),
    new THREE.CylinderGeometry(0.12, 0.14, 0.34, 20).translate(0, 0.17, 0),
    new THREE.SphereGeometry(0.16, 24, 16).translate(0, 0.16, 0),
  ][i % 3];
  return new THREE.Mesh(geo, new THREE.MeshStandardNodeMaterial({ color: PALETTE[i % PALETTE.length], roughness: 0.5 }));
}

// The sand3d scans come at true scale (a hammer is 10 cm tall): too small to spot or aim at in a
// dark corridor. Every item is scaled so its longest side is this, standing on the ground.
const ITEM_SIZE = 0.45;

function normalize(model) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const k = ITEM_SIZE / Math.max(size.x, size.y, size.z, 1e-3);
  const center = box.getCenter(new THREE.Vector3());
  model.scale.multiplyScalar(k);
  model.position.sub(new THREE.Vector3(center.x, box.min.y, center.z)).multiplyScalar(k);
  const wrapper = new THREE.Group();
  wrapper.add(model);
  return wrapper;
}

export class LootView {
  /**
   * @param {THREE.Scene} scene
   * @param {{ addTarget: Function, removeTarget: Function }} scanner
   */
  constructor(scene, scanner) {
    this.scene = scene;
    this.scanner = scanner;
    this.items = new Map(); // id -> { state, root }
    this.models = new Map(); // type -> Promise<Object3D | null>
    this.loader = new GLTFLoader();
    this.myId = null;
    this.carrySocket = null; // camera-space anchor for what the local player carries
    this.remoteOf = () => null; // id -> RemotePlayer root
    this.createShip();
  }

  /** The crew ship model; falls back to an outlined pad if the GLB is missing. */
  createShip() {
    this.loader
      .loadAsync('/models/ship.glb')
      .then((g) => {
        g.scene.position.fromArray(SHIP_POSITION);
        g.scene.rotation.y = SHIP_ROTATION_Y;
        g.scene.traverse((o) => {
          if (o.isMesh) o.castShadow = o.receiveShadow = true;
        });
        this.scene.add(g.scene);
      })
      .catch(() => this.createShipPad());
  }

  createShipPad() {
    const w = SHIP.maxX - SHIP.minX;
    const d = SHIP.maxZ - SHIP.minZ;
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.06, d),
      new THREE.MeshStandardNodeMaterial({ color: 0x2b3440, roughness: 0.6, metalness: 0.3 })
    );
    pad.position.set((SHIP.minX + SHIP.maxX) / 2, 0.03, (SHIP.minZ + SHIP.maxZ) / 2);
    pad.receiveShadow = true;
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 2.4, d)),
      new THREE.LineBasicNodeMaterial({ color: 0x4ff7ff })
    );
    edge.position.set(pad.position.x, 1.2, pad.position.z);
    this.scene.add(pad, edge);
  }

  model(type) {
    if (!this.models.has(type)) {
      this.models.set(
        type,
        this.loader
          .loadAsync(`/models/loot/${type}.glb`)
          .then((g) => normalize(g.scene))
          .catch(() => null)
      );
    }
    return this.models.get(type);
  }

  /** Apply the server's full item list. */
  sync(list) {
    const seen = new Set();
    for (const state of list) {
      seen.add(state.id);
      let entry = this.items.get(state.id);
      if (!entry || entry.state.type !== state.type) {
        if (entry) this.remove(state.id);
        entry = this.create(state);
      }
      const tagsChanged = JSON.stringify(entry.state.tags) !== JSON.stringify(state.tags);
      entry.state = state;
      if (tagsChanged || !entry.label) this.updateLabel(entry);
      this.place(entry);
    }
    for (const id of [...this.items.keys()]) if (!seen.has(id)) this.remove(id);
  }

  create(state) {
    const root = new THREE.Group();
    root.add(placeholder(state.type));
    this.model(state.type).then((m) => {
      if (!m || this.items.get(state.id)?.root !== root) return; // no model yet, or item gone
      root.clear();
      const clone = m.clone(true);
      clone.traverse((o) => {
        if (o.isMesh) o.castShadow = o.receiveShadow = true;
      });
      root.add(clone);
    });
    root.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    const entry = { state, root };
    this.items.set(state.id, entry);
    const box = new THREE.Box3();
    this.scanner.addTarget(root, LOOT_LABELS[state.type] ?? state.type, `item:${state.id}`, () => box.setFromObject(root));
    return entry;
  }

  place(entry) {
    const { state, root } = entry;
    root.removeFromParent();
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    if (state.holder === null) {
      root.position.fromArray(state.p);
      this.scene.add(root);
    } else if (state.holder === this.myId) {
      this.carrySocket?.add(root); // camera space, in front of the player
    } else {
      const remote = this.remoteOf(state.holder);
      if (remote) {
        root.position.set(0, 0.85, 0.42); // carried against the chest
        remote.add(root);
      }
    }
  }

  /** Floating card above the item listing the clues teammates chose to share. */
  updateLabel(entry) {
    const tags = entry.state.tags ?? [];
    if (entry.label) {
      entry.label.removeFromParent();
      entry.label.material.map.dispose();
      entry.label = null;
    }
    if (!tags.length) return;
    const lines = tags.map((t) => `${ATTRIBUTE_LABELS[t.attr] ?? t.attr} ${t.lo}–${t.hi}`);
    const authors = [...new Set(tags.map((t) => t.by))].join(', ');
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 64 + lines.length * 52;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(4, 14, 20, 0.85)';
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(79, 247, 255, 0.7)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#4ff7ff';
    ctx.textAlign = 'center';
    ctx.font = '700 40px ui-monospace, Menlo, monospace';
    lines.forEach((l, i) => ctx.fillText(l, 256, 58 + i * 52));
    ctx.font = '500 24px ui-monospace, Menlo, monospace';
    ctx.globalAlpha = 0.7;
    ctx.fillText(authors.slice(0, 32), 256, canvas.height - 18);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteNodeMaterial({ map: texture, transparent: true, depthWrite: false }));
    const w = 0.55;
    const h = w * (canvas.height / canvas.width);
    sprite.scale.set(w, h, 1);
    sprite.position.y = new THREE.Box3().setFromObject(entry.root).max.y - entry.root.position.y + 0.12 + h / 2;
    sprite.raycast = () => {};
    entry.label = sprite;
    entry.root.add(sprite);
  }

  remove(id) {
    const entry = this.items.get(id);
    if (!entry) return;
    this.scanner.removeTarget(entry.root);
    entry.root.removeFromParent();
    this.items.delete(id);
  }

  /** Item id the local player carries, or null. */
  carried() {
    for (const { state } of this.items.values()) if (state.holder === this.myId && this.myId !== null) return state.id;
    return null;
  }

  /** Free item under the crosshair within reach, or null. */
  aimed(camera) {
    const ray = new THREE.Ray();
    camera.getWorldPosition(ray.origin);
    camera.getWorldDirection(ray.direction);
    const hit = new THREE.Vector3();
    const box = new THREE.Box3();
    let best = null;
    let bestD = PICK_RANGE;
    for (const { state, root } of this.items.values()) {
      if (state.holder !== null) continue;
      box.setFromObject(root).expandByScalar(0.1);
      if (!ray.intersectBox(box, hit)) continue;
      const d = hit.distanceTo(ray.origin);
      if (d < bestD) {
        bestD = d;
        best = state.id;
      }
    }
    return best;
  }

  /** Items currently sitting in the ship. */
  shipCount() {
    let n = 0;
    for (const { state } of this.items.values()) if (state.deposited && state.holder === null) n += 1;
    return n;
  }
}
