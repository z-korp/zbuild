import * as THREE from 'three/webgpu';

// Multiplayer client: sends the local player's state to the relay (server/index.js) and renders
// everyone else as an animated alien that eases toward the latest snapshot.

const SEND_HZ = 20;
const RECONNECT_MS = 3000;

class RemotePlayer {
  /**
   * @param {object} state first snapshot of this player
    * @param {(hue: number) => { root: THREE.Object3D, clips: THREE.AnimationClip[], items: Record<string, THREE.Object3D> }} spawn
   * @param {THREE.Scene} scene
   */
  constructor(state, spawn, scene) {
    this.id = state.id;
    const { root, clips, items } = spawn(state.hue);
    this.items = items;
    this.root = new THREE.Group();
    this.root.add(root);
    this.root.position.fromArray(state.p);
    this.mixer = new THREE.AnimationMixer(root);
    this.actions = Object.fromEntries(clips.map((c) => [c.name, this.mixer.clipAction(c)]));
    this.current = null;
    this.hold = null; // right-arm pose for the held item, layered over locomotion

    this.light = new THREE.SpotLight(0xfff2d0, 60, 30, Math.PI / 7, 0.4, 1.5);
    this.light.position.set(0.1, 1.45, 0.15);
    this.light.target.position.set(0.1, 1.45, 10);
    this.root.add(this.light, this.light.target);

    this.target = new THREE.Vector3().fromArray(state.p);
    this.targetYaw = state.yaw;
    this.apply(state);
    scene.add(this.root);
  }

  apply(state) {
    this.target.fromArray(state.p);
    this.targetYaw = state.yaw;
    this.light.visible = state.light && state.item === 'flashlight';
    for (const [key, o] of Object.entries(this.items)) o.visible = key === state.item;
    this.light.target.position.y = 1.45 - Math.tan(state.pitch) * 10;
    const next = this.actions[state.anim] ?? this.actions.idle;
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
    const k = 1 - Math.exp(-12 * dt);
    this.root.position.lerp(this.target, k);
    let d = this.targetYaw - this.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.root.rotation.y += d * k;
    this.mixer.update(dt);
  }

  dispose() {
    this.root.removeFromParent();
  }
}

export class Net {
  /**
   * @param {string} url wss://host/room/<name>
   * @param {THREE.Scene} scene
   * @param {(hue: number) => { root: THREE.Object3D, clips: THREE.AnimationClip[] }} spawn
   * @param {(status: string) => void} onStatus
   */
  constructor(url, scene, spawn, onStatus) {
    this.url = url;
    this.scene = scene;
    this.spawn = spawn;
    this.onStatus = onStatus;
    this.remotes = new Map();
    this.id = null;
    this.sendTimer = 0;
    this.hue = Math.random() * Math.PI * 2;
    this.connect();
  }

  connect() {
    this.onStatus('connexion…');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', hue: this.hue }));
    ws.onmessage = (e) => this.receive(JSON.parse(e.data));
    ws.onclose = () => {
      this.id = null;
      for (const r of this.remotes.values()) r.dispose();
      this.remotes.clear();
      this.onStatus('hors ligne');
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
      this.remotes.get(msg.id)?.dispose();
      this.remotes.delete(msg.id);
    } else if (msg.t === 'snap') {
      for (const p of msg.players) if (p.id !== this.id) this.upsert(p);
    } else if (msg.t === 'full') {
      this.onStatus('salle pleine');
      return;
    }
    this.onStatus(`${this.remotes.size + 1} joueur${this.remotes.size ? 's' : ''}`);
  }

  upsert(state) {
    const existing = this.remotes.get(state.id);
    if (existing) existing.apply(state);
    else this.remotes.set(state.id, new RemotePlayer(state, this.spawn, this.scene));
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
