import * as THREE from 'three/webgpu';
import { uv } from 'three/tsl';

// Multiplayer client: sends the local player's state to the relay (server/index.js) and renders
// everyone else as an animated alien that eases toward the latest snapshot. Scans are relayed
// as events so everyone sees the effect on the scanned object.

const SEND_HZ = 20;
const RECONNECT_MS = 3000;
const BEAM_LENGTH = 4;

// Soft light cone so another player's flashlight reads even in daylight (where the spot can't).
const beamGeometry = new THREE.ConeGeometry(0.5, BEAM_LENGTH, 24, 1, true).translate(0, -BEAM_LENGTH / 2, 0);
const beamMaterial = new THREE.MeshBasicNodeMaterial({
  color: 0xfff2d0,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
});
beamMaterial.opacityNode = uv().y.pow(2).mul(0.16); // bright at the lens, fading out

// Look pitch is spread over the upper body (fractions of the camera pitch, cumulative down
// the chain) so the held item and the flashlight beam follow where the player looks.
const PITCH_BONES = [
  ['mixamorigSpine2', 0.35],
  ['mixamorigRightArm', 0.65],
  ['mixamorigHead', 0.4],
];

const _pos = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _rot = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();

class RemotePlayer {
  /**
   * @param {object} state first snapshot of this player
   * @param {(hue: number) => { root: THREE.Object3D, clips: THREE.AnimationClip[], items: Record<string, THREE.Object3D> }} spawn
   * @param {THREE.Scene} scene
   */
  constructor(state, spawn, scene) {
    this.id = state.id;
    this.name = state.name;
    const { root, clips, items } = spawn(state.hue);
    this.items = items;
    this.root = new THREE.Group();
    this.root.add(root);
    this.pitchBones = PITCH_BONES.map(([name, share]) => [root.getObjectByName(name), share]).filter(([b]) => b);
    this.pitch = state.pitch;
    this.targetPitch = state.pitch;
    this.root.position.fromArray(state.p);
    this.mixer = new THREE.AnimationMixer(root);
    this.actions = Object.fromEntries(clips.map((c) => [c.name, this.mixer.clipAction(c)]));
    this.current = null;
    this.hold = null; // right-arm pose for the held item, layered over locomotion

    // Flashlight: lens marker in the hand drives a world spot light, a visible beam and the glass glow.
    // Blender's -Z on the marker becomes local -Y after the glTF axis conversion.
    this.lens = items.flashlight?.getObjectByName('Flashlight_Light') ?? null;
    const glass = items.flashlight?.getObjectByName('Flashlight_Glass');
    if (glass) glass.material = glass.material.clone(); // per player, the asset's is shared
    this.glass = glass?.material ?? null;
    this.beam = new THREE.Mesh(beamGeometry, beamMaterial);
    this.beam.raycast = () => {};
    this.lens?.add(this.beam);
    this.light = new THREE.SpotLight(0xfff2d0, 60, 30, Math.PI / 7, 0.4, 1.5);
    this.scene = scene;
    scene.add(this.light, this.light.target);

    this.nameTag = null;
    this.setNameTag(state.name);

    this.target = new THREE.Vector3().fromArray(state.p);
    this.targetYaw = state.yaw;
    this.lastSnap = { p: this.target.clone(), t: performance.now() };
    this.speed = 0; // measured from snapshots, m/s
    this.apply(state);
    scene.add(this.root);
  }

  setNameTag(name) {
    if (this.nameTag?.userData.name === name) return;
    if (this.nameTag) {
      this.nameTag.removeFromParent();
      this.nameTag.material.map.dispose();
    }
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 56;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(4, 14, 20, 0.7)';
    ctx.beginPath();
    ctx.roundRect(0, 0, 256, 56, 16);
    ctx.fill();
    ctx.fillStyle = '#4ff7ff';
    ctx.font = '700 30px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(name.slice(0, 14), 128, 38);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteNodeMaterial({ map: texture, transparent: true, depthWrite: false }));
    sprite.scale.set(0.5, 0.11, 1);
    sprite.position.y = 1.95;
    sprite.raycast = () => {};
    sprite.userData.name = name;
    this.nameTag = sprite;
    this.root.add(sprite);
  }

  apply(state) {
    this.name = state.name;
    this.setNameTag(state.name);
    this.target.fromArray(state.p);

    // Trust measured motion over the reported clip: a backgrounded tab stops sending, which
    // would otherwise leave its last "walk" playing forever.
    const now = performance.now();
    const dt = (now - this.lastSnap.t) / 1000;
    if (dt > 0.02) {
      const measured = this.target.distanceTo(this.lastSnap.p) / dt;
      this.speed += (measured - this.speed) * 0.5;
      this.lastSnap.p.copy(this.target);
      this.lastSnap.t = now;
    }
    const anim = this.speed < 0.15 ? 'idle' : state.anim;
    this.targetYaw = state.yaw;
    this.targetPitch = state.pitch;
    for (const [key, o] of Object.entries(this.items)) o.visible = key === state.item;

    const lit = state.light && state.item === 'flashlight' && !!this.lens;
    this.light.visible = lit;
    this.beam.visible = lit;
    if (this.glass) this.glass.emissiveIntensity = lit ? 1 : 0;

    const next = this.actions[anim] ?? this.actions.idle;
    if (next && next !== this.current) {
      next.reset().play();
      if (this.current) next.crossFadeFrom(this.current, 0.2, true);
      this.current = next;
    }
    if (this.current) this.current.timeScale = state.back ? -1 : 1;

    const hold = this.actions[`hold_${state.item}`];
    if (hold && hold !== this.hold) {
      hold.reset().play();
      if (this.hold) hold.crossFadeFrom(this.hold, 0.25, true);
      this.hold = hold;
    }
  }

  update(dt) {
    // No snapshot for a while (sender throttled or lagging): settle to idle
    if (performance.now() - this.lastSnap.t > 300 && this.current !== this.actions.idle) {
      this.speed = 0;
      const idle = this.actions.idle;
      idle.reset().play();
      if (this.current) idle.crossFadeFrom(this.current, 0.2, true);
      this.current = idle;
    }
    const k = 1 - Math.exp(-12 * dt);
    this.root.position.lerp(this.target, k);
    let d = this.targetYaw - this.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.root.rotation.y += d * k;
    this.mixer.update(dt);
    this.pitch += (this.targetPitch - this.pitch) * k;
    this.applyPitch();

    if (this.light.visible) {
      this.lens.getWorldPosition(_pos);
      _dir.set(0, -1, 0).applyQuaternion(this.lens.getWorldQuaternion(_q));
      this.light.position.copy(_pos);
      this.light.target.position.copy(_pos).addScaledVector(_dir, 10);
    }
  }

  /** Tilt the upper body around the character's lateral axis (camera pitch > 0 looks up). */
  applyPitch() {
    this.root.updateMatrixWorld(true);
    _axis.set(1, 0, 0).applyQuaternion(this.root.quaternion);
    for (const [bone, share] of this.pitchBones) {
      _rot.setFromAxisAngle(_axis, -this.pitch * share);
      bone.getWorldQuaternion(_wq).premultiply(_rot);
      bone.parent.getWorldQuaternion(_pq).invert();
      bone.quaternion.copy(_pq.multiply(_wq));
      bone.updateMatrixWorld(true);
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.light.removeFromParent();
    this.light.target.removeFromParent();
  }
}

export class Net {
  /**
   * @param {string} url wss://host/room/<name>
   * @param {THREE.Scene} scene
   * @param {(hue: number) => { root: THREE.Object3D, clips: THREE.AnimationClip[], items: Record<string, THREE.Object3D> }} spawn
   * @param {(status: string) => void} onStatus
   * @param {{ onJoin?: (r: RemotePlayer) => void, onLeave?: (r: RemotePlayer) => void, onScan?: (key: string) => void,
   *   onWelcome?: (msg: object) => void, onLoot?: (msg: object) => void, onScanResult?: (msg: object) => void,
   *   onSold?: (msg: object) => void }} [events]
   */
  constructor(url, scene, spawn, onStatus, events = {}) {
    this.url = url;
    this.scene = scene;
    this.spawn = spawn;
    this.onStatus = onStatus;
    this.events = events;
    this.remotes = new Map();
    this.id = null;
    this.sendTimer = 0;
    this.hue = Math.random() * Math.PI * 2;
    this.name = events.name ?? '';
    this.connect();
  }

  connect() {
    this.onStatus('connexion…');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', hue: this.hue, name: this.name }));
    ws.onmessage = (e) => this.receive(JSON.parse(e.data));
    ws.onclose = () => {
      this.id = null;
      for (const id of [...this.remotes.keys()]) this.remove(id);
      this.onStatus('hors ligne');
      setTimeout(() => this.connect(), RECONNECT_MS);
    };
  }

  receive(msg) {
    if (msg.t === 'welcome') {
      this.id = msg.id;
      this.role = msg.role;
      for (const p of msg.players) this.upsert(p);
      this.events.onWelcome?.(msg);
    } else if (msg.t === 'join') {
      this.upsert(msg.player);
    } else if (msg.t === 'leave') {
      this.remove(msg.id);
    } else if (msg.t === 'snap') {
      for (const p of msg.players) if (p.id !== this.id) this.upsert(p);
      this.events.onMonster?.(msg.monster);
    } else if (msg.t === 'scan') {
      if (msg.from !== this.id) this.events.onScan?.(msg.target);
      return;
    } else if (msg.t === 'scanResult') {
      this.events.onScanResult?.(msg);
      return;
    } else if (msg.t === 'loot') {
      this.events.onLoot?.(msg);
      return;
    } else if (msg.t === 'sold') {
      this.events.onSold?.(msg);
      return;
    } else if (msg.t === 'caught' || msg.t === 'caughtNews') {
      this.events.onCaught?.(msg);
      return;
    } else if (msg.t === 'chat') {
      this.events.onChat?.(msg);
      return;
    } else if (msg.t === 'you') {
      return;
    } else if (msg.t === 'quota') {
      this.events.onQuota?.(msg);
      return;
    } else if (msg.t === 'full') {
      this.onStatus('salle pleine');
      return;
    }
    this.onStatus(`${this.remotes.size + 1} joueur${this.remotes.size ? 's' : ''}`);
  }

  upsert(state) {
    const existing = this.remotes.get(state.id);
    if (existing) return existing.apply(state);
    const remote = new RemotePlayer(state, this.spawn, this.scene);
    this.remotes.set(state.id, remote);
    this.events.onJoin?.(remote);
  }

  remove(id) {
    const remote = this.remotes.get(id);
    if (!remote) return;
    this.events.onLeave?.(remote);
    remote.dispose();
    this.remotes.delete(id);
  }

  send(msg) {
    if (this.id !== null && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Tell the room this player scanned `key` (see Scanner.addTarget). */
  sendScan(key) {
    if (this.id !== null && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'scan', target: key }));
  }

  /**
   * @param {number} dt
   * @param {() => object} getState local player's state, read only when a packet goes out
   */
  update(dt, getState) {
    for (const r of this.remotes.values()) r.update(dt);
    this.sendTimer -= dt;
    if (this.sendTimer > 0 || this.id === null || this.ws.readyState !== WebSocket.OPEN) return;
    this.sendTimer = 1 / SEND_HZ;
    this.ws.send(JSON.stringify({ t: 'state', ...getState() }));
  }
}
