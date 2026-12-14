import * as THREE from 'three/webgpu';
import { createBurrowState, NEUTRAL, stepBurrowBody } from '../shared/physics.js';

// Multiplayer client: sends the local player's state to the relay (server/index.js) and renders
// everyone else as an animated apprentice that eases toward the latest snapshot (and toward the
// size a potion gave them). Game messages are handed to `events.onMessage`.

const SEND_HZ = 20;
const RECONNECT_MS = 3000;

const hueDegrees = (hue) => Math.round(((((hue ?? 0) / (Math.PI * 2)) % 1) + 1) % 1 * 360);

/** Floating name tag in the player's colour (also used by the party lobby). */
export function nameTag(name, hue) {
  const hueDeg = hueDegrees(hue);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d');
  const accent = `hsl(${hueDeg}, 86%, 72%)`;
  ctx.fillStyle = 'rgba(4, 14, 20, 0.76)';
  ctx.beginPath();
  ctx.roundRect(2, 2, 252, 52, 16);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = accent;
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
  sprite.userData.hueDeg = hueDeg;
  return sprite;
}

class RemotePlayer {
  /**
   * @param {object} state first snapshot of this player
   * @param {(hue: number, skin?: string) => import('./apprentice.js').Apprentice} spawn
   * @param {THREE.Scene} scene
   */
  constructor(state, spawn, scene) {
    this.id = state.id;
    this.name = state.name;
    this.hue = state.hue ?? 0;
    this.body = spawn(this.hue, state.skin);
    this.root = new THREE.Group(); // game position, yaw and potion scale; the model sits inside
    this.root.add(this.body.model);
    this.pitch = state.pitch ?? 0;
    this.targetPitch = state.pitch ?? 0;
    this.root.position.fromArray(state.p);
    this.anim = 'idle';
    this.back = false;

    this.nameTag = null;
    this.setNameTag(state.name, this.hue);

    this.target = new THREE.Vector3().fromArray(state.p);
    this.targetYaw = state.yaw;
    this.fx = state.fx ?? null;
    this.burrow = createBurrowState();
    this.lastSnap = { p: this.target.clone(), t: performance.now() };
    this.speed = 0; // measured from snapshots, m/s
    this.apply(state);
    scene.add(this.root);
  }

  setNameTag(name, hue = this.hue) {
    const hueDeg = hueDegrees(hue);
    if (this.nameTag?.userData.name === name && this.nameTag?.userData.hueDeg === hueDeg) return;
    if (this.nameTag) {
      this.nameTag.removeFromParent();
      this.nameTag.material.map.dispose();
    }
    this.nameTag = nameTag(name, hue);
    this.root.add(this.nameTag);
  }

  apply(state) {
    this.name = state.name;
    if (state.hue !== undefined) this.hue = state.hue;
    if (state.skin !== undefined) this.body.setSkin(state.skin);
    this.setNameTag(state.name, this.hue);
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
    this.targetScale = stepBurrowBody(this.burrow, state.p, state.fx ?? NEUTRAL).fx.scale;
    this.fx = state.fx ?? null;
    // Upper body: replay a new action, hold what they carry in between
    if (this.actSeq !== undefined && state.actSeq !== this.actSeq && state.act) this.body.action(state.act);
    this.actSeq = state.actSeq;
    this.body.setPose(state.book ? 'book' : state.hand || state.stone != null ? 'ingredient' : state.potions ? 'potion' : null);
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
    this.pitch += (this.targetPitch - this.pitch) * k;
    // Pass pitch into Apprentice.update so Spine2/Head pitch applies BEFORE procedural 3P arm IK & levitation!
    this.body.update(this.anim, this.speed, this.back, this.root.scale.x, dt, this.pitch);
  }

  dispose() {
    if (this.nameTag) {
      this.nameTag.material.map?.dispose();
      this.nameTag.material.dispose();
    }
    this.root.removeFromParent();
    this.body.dispose();
  }
}

export class Net {
  /**
   * @param {string} url wss://host/room/<name>
   * @param {THREE.Scene} scene
   * @param {(hue: number, skin?: string) => import('./apprentice.js').Apprentice} spawn
   * @param {(status: string) => void} onStatus
   * @param {{ onJoin?: (r: RemotePlayer) => void, onLeave?: (r: RemotePlayer) => void,
   *   onState?: (r: RemotePlayer, state: object) => void, onMessage?: (msg: object) => void, onSnap?: (msg: object) => void, name?: string }} [events]
   */
  constructor(url, scene, spawn, onStatus, events = {}) {
    this.url = url;
    this.scene = scene;
    this.spawn = spawn;
    this.onStatus = onStatus;
    this.events = events;
    this.socketFactory = events.socketFactory ?? ((u) => new WebSocket(u));
    this.localMode = !!events.localMode;
    /** Seat token (src/seat.js): the relay puts this player back in their seat on every reconnect. */
    this.seat = events.seat ?? null;
    /** A welcome was already received: the next one follows a reconnect. */
    this.welcomed = false;
    this.closed = false;
    this._reconnectTimer = null;
    this.remotes = new Map();
    this.id = null;
    this.sendTimer = 0;
    this.hue = Math.random() * Math.PI * 2;
    /** Skin id (shared/skins.js); null lets the room give a free one. */
    this.skin = null;
    this.name = events.name ?? '';
    /** Signed session handshake (shared/session.js), set by the lobby. */
    this.session = null;
    this.connect();
  }

  _statusText() {
    if (this.localMode) return this.remotes.size ? `local · ${this.remotes.size + 1} players` : 'local · solo';
    return `${this.remotes.size + 1} player${this.remotes.size ? 's' : ''}`;
  }

  connect() {
    if (this.closed) return;
    this.onStatus(this.localMode ? 'local · solo' : 'connecting…');
    const ws = this.socketFactory(this.seat ? `${this.url}?seat=${encodeURIComponent(this.seat)}` : this.url);
    this.ws = ws;
    ws.onopen = () => this.hello(ws);
    ws.onmessage = (e) => this.receive(JSON.parse(e.data));
    ws.onclose = (e) => {
      this.id = null;
      for (const id of [...this.remotes.keys()]) this.remove(id);
      if (this.closed) return;
      if (e?.code === 4000) {
        // Another tab took this seat: it plays now, this one stops
        this.closed = true;
        this.onStatus('playing in another tab');
        return;
      }
      this.onStatus('offline');
      if (!this.localMode) this._reconnectTimer = setTimeout(() => this.connect(), RECONNECT_MS);
    };
  }

  close() {
    this.closed = true;
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
    for (const id of [...this.remotes.keys()]) this.remove(id);
    this.ws?.close();
    this.ws = null;
    this.id = null;
  }

  /** Introduce the player: name, colour, skin and, once the lobby signed it, the session wallet. */
  hello(ws = this.ws) {
    if (ws?.readyState !== 1) return;
    ws.send(JSON.stringify({ t: 'hello', hue: this.hue, name: this.name, ...(this.skin ? { skin: this.skin } : {}), ...(this.session ? { session: this.session } : {}) }));
  }

  receive(msg) {
    if (msg.t === 'welcome') {
      this.id = msg.id;
      msg.reconnect = this.welcomed;
      this.welcomed = true;
      // Deliver welcome BEFORE upserting existing players so lab.setIngredients populates byId first!
      this.events.onMessage?.(msg);
      for (const p of msg.players) this.upsert(p);
      this.onStatus(this._statusText());
      return;
    }
    if (msg.t === 'join') {
      this.upsert(msg.player);
    } else if (msg.t === 'leave') {
      this.remove(msg.id);
    } else if (msg.t === 'snap') {
      for (const p of msg.players) if (p.id !== this.id) this.upsert(p);
      this.events.onSnap?.(msg);
    } else if (msg.t === 'full') {
      this.onStatus('room full');
      return;
    }
    if (['join', 'leave'].includes(msg.t)) this.onStatus(this._statusText());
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
    if (this.id === null || this.ws?.readyState !== 1) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /**
   * @param {number} dt
   * @param {() => object} getState local player's state, read only when a packet goes out
   */
  update(dt, getState) {
    for (const r of this.remotes.values()) r.update(dt);
    this.sendTimer -= dt;
    if (this.sendTimer > 0 || this.id === null || this.ws?.readyState !== 1) return;
    this.sendTimer = 1 / SEND_HZ;
    this.ws.send(JSON.stringify({ t: 'state', ...getState() }));
  }
}
