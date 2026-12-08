import * as THREE from 'three/webgpu';

// Multiplayer client: sends the local player's state to the relay (server/index.js) and renders
// everyone else as an animated apprentice that eases toward the latest snapshot (and toward the
// size a potion gave them). Game messages are handed to `events.onMessage`.

const SEND_HZ = 20;
const RECONNECT_MS = 3000;

// Look pitch is spread over the upper body (fractions of the camera pitch, cumulative down
// the chain) so other players see where someone looks.
const PITCH_BONES = [
  ['mixamorigSpine2', 0.35],
  ['mixamorigHead', 0.5],
];

const _axis = new THREE.Vector3();
const _rot = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();

class RemotePlayer {
  /**
   * @param {object} state first snapshot of this player
   * @param {(hue: number) => import('./apprentice.js').Apprentice} spawn
   * @param {THREE.Scene} scene
   */
  constructor(state, spawn, scene) {
    this.id = state.id;
    this.name = state.name;
    this.body = spawn(state.hue);
    this.root = new THREE.Group(); // game position, yaw and potion scale; the model sits inside
    this.root.add(this.body.model);
    this.pitchBones = PITCH_BONES.map(([name, share]) => [this.body.model.getObjectByName(name), share]).filter(([b]) => b);
    this.pitch = state.pitch;
    this.targetPitch = state.pitch;
    this.root.position.fromArray(state.p);
    this.anim = 'idle';
    this.back = false;

    this.nameTag = null;
    this.setNameTag(state.name);

    this.target = new THREE.Vector3().fromArray(state.p);
    this.targetYaw = state.yaw;
    this.fx = state.fx ?? null;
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
    // Airborne beats the speed test: a standing jump still reads as a jump
    this.anim = state.anim === 'jump' ? 'jump' : this.speed < 0.15 ? 'idle' : state.anim;
    this.back = !!state.back;
    this.targetYaw = state.yaw;
    this.targetPitch = state.pitch;
    this.targetScale = state.fx?.scale ?? 1;
    this.fx = state.fx ?? null;
    // Upper body: replay a new action, hold what they carry in between
    if (this.actSeq !== undefined && state.actSeq !== this.actSeq && state.act) this.body.action(state.act);
    this.actSeq = state.actSeq;
    this.body.setPose(state.book ? 'book' : state.hand ? 'ingredient' : state.potions ? 'potion' : null);
  }

  update(dt) {
    // No snapshot for a while (sender throttled or lagging): settle to idle
    if (performance.now() - this.lastSnap.t > 300) {
      this.speed = 0;
      this.anim = 'idle';
    }
    const k = 1 - Math.exp(-12 * dt);
    this.root.position.lerp(this.target, k);
    let d = this.targetYaw - this.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.root.rotation.y += d * k;
    this.root.scale.setScalar(THREE.MathUtils.lerp(this.root.scale.x, this.targetScale, 1 - Math.exp(-6 * dt)));
    this.body.update(this.anim, this.speed, this.back, this.root.scale.x, dt);
    this.pitch += (this.targetPitch - this.pitch) * k;
    if (dt > 0) this.applyPitch();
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
  }
}

export class Net {
  /**
   * @param {string} url wss://host/room/<name>
   * @param {THREE.Scene} scene
   * @param {(hue: number) => import('./apprentice.js').Apprentice} spawn
   * @param {(status: string) => void} onStatus
   * @param {{ onJoin?: (r: RemotePlayer) => void, onLeave?: (r: RemotePlayer) => void,
   *   onState?: (r: RemotePlayer, state: object) => void, onMessage?: (msg: object) => void, name?: string }} [events]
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
    this.onStatus('connecting…');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', hue: this.hue, name: this.name }));
    ws.onmessage = (e) => this.receive(JSON.parse(e.data));
    ws.onclose = () => {
      this.id = null;
      for (const id of [...this.remotes.keys()]) this.remove(id);
      this.onStatus('offline');
      setTimeout(() => this.connect(), RECONNECT_MS);
    };
  }

  receive(msg) {
    if (msg.t === 'welcome') {
      this.id = msg.id;
      for (const p of msg.players) this.upsert(p);
    } else if (msg.t === 'join') {
      this.upsert(msg.player);
    } else if (msg.t === 'leave') {
      this.remove(msg.id);
    } else if (msg.t === 'snap') {
      for (const p of msg.players) if (p.id !== this.id) this.upsert(p);
    } else if (msg.t === 'full') {
      this.onStatus('room full');
      return;
    }
    if (['welcome', 'join', 'leave'].includes(msg.t)) this.onStatus(`${this.remotes.size + 1} player${this.remotes.size ? 's' : ''}`);
    if (msg.t !== 'snap' && msg.t !== 'join' && msg.t !== 'leave') this.events.onMessage?.(msg);
  }

  upsert(state) {
    const existing = this.remotes.get(state.id);
    if (existing) {
      existing.apply(state);
      this.events.onState?.(existing, state);
      return;
    }
    const remote = new RemotePlayer(state, this.spawn, this.scene);
    this.remotes.set(state.id, remote);
    this.events.onJoin?.(remote);
    this.events.onState?.(remote, state);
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
