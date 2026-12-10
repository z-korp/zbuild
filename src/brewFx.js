import * as THREE from 'three/webgpu';
import { uniform, dot, normalView, positionViewDirection } from 'three/tsl';
import { effectPalette } from './vfx.js';
import { collectBrewGlow, setBrewGlow } from './mushy.js';

// "The potion is taking effect": the build-up between a drink and its effect landing.
//
// Driven only by game events, never by chain code (main.js):
//   start(target, { by, delay })  a 'drinking' message: someone drank (or a flask is flying at
//                                 `target`, which starts after `delay` seconds)
//   resolve(target, effect, land) a 'drank' message: `land()` applies the real effect once the
//                                 build-up has run for at least MIN_BUILD, with a "pop"
//   cancel(target)                'faded' / 'fizzled' before the effect landed: fade out
//   setStep(name, step)           optional FHEVM progress ('sending' | 'mining' | 'kms' | 'proving')
// A local room answers at once, so the build-up still runs MIN_BUILD and then pops; on Sepolia
// the same build-up keeps growing for the ~15 s the drink takes, then pops.
//
// What it draws, all from shaders compiled at load (no new pass, no pipeline built mid-game):
//   POV       uniforms read by main.js's post chain (edge tint vignette, gentle edge swirl, pop
//             flash), a pulsing glow on the first-person hands, bubbles rising around the hands
//   character Mushy glows and pulses, shakes more and more, bubbles and sparkles rise around it,
//             a ring pulses at its feet on each beat; others see all of it on the drinker

/** Shortest build-up before the effect lands, seconds (a local room answers at once). */
export const MIN_BUILD = 0.9;
/** A build-up nobody resolved (lost message, fizzled for someone else) fades after this. */
const MAX_BUILD = 45;
const POP_TIME = 0.7;
const MYSTERY = 0xb388ff;
/** Intensity floor per FHEVM step, so the last seconds feel close to the pop. */
const STEP_FLOOR = { sending: 0.3, mining: 0.45, kms: 0.75, proving: 0.88 };
const BUBBLES = 40;
const TAU = Math.PI * 2;

/** Post-chain uniforms for the local player's view (main.js builds the nodes once). */
export const brewView = {
  amount: uniform(0), // 0..1 build-up
  phase: uniform(0), // heartbeat phase, radians
  pop: uniform(0), // 0..1 flash when the effect lands
  color: uniform(new THREE.Color(MYSTERY)),
  popColor: uniform(new THREE.Color(MYSTERY)),
};

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class BrewFx {
  /** @param {THREE.Scene} scene  @param {import('./vfx.js').VfxSystem} vfx */
  constructor(scene, vfx, { onBeat = null } = {}) {
    this.vfx = vfx;
    this.onBeat = onBeat; // (level) => void, each heartbeat of the local player's build-up
    this.clock = 0;
    /** target id -> build-up state */
    this.entries = new Map();
    this.glows = new WeakMap(); // Apprentice or Viewmodel -> brew-glow uniforms
    this.lit = new Set(); // bodies whose glow or shake is not at rest
    this._buildBubbles(scene);
  }

  /** Someone started drinking (or a flask flies at `target`). */
  start(target, { by = target, delay = 0, name = null } = {}) {
    const prev = this.entries.get(target);
    if (prev && prev.state === 'build') return;
    this.entries.set(target, {
      by,
      name,
      wait: delay,
      t: 0,
      level: 0,
      floor: 0,
      phase: prev?.phase ?? 0,
      state: 'build',
      land: null,
      popHex: MYSTERY,
      popT: 0,
      spawn: 0,
      beat: 0,
      beatNow: false,
    });
  }

  /** Is a build-up running on `target` (not popped yet)? */
  pending(target) {
    return this.entries.get(target)?.state === 'build';
  }

  /** The effect is known: `land()` runs when the build-up has had its minimum time, with a pop. */
  resolve(target, effect, land) {
    const e = this.entries.get(target);
    if (!e || e.state !== 'build') return land();
    e.land = land;
    e.popHex = effectPalette(effect).primary;
  }

  /** The drink was taken back or could not decrypt: fade out without a pop. */
  cancel(target) {
    const e = this.entries.get(target);
    if (e && e.state === 'build') e.state = 'fade';
  }

  /** Cancel every build-up `by` started (the relay's 'fizzled' only reaches the drinker). */
  cancelBy(by) {
    for (const [target, e] of this.entries) if (e.by === by) this.cancel(target);
  }

  /** FHEVM progress of a drink by player `name` (telemetry carries names, not ids). */
  setStep(name, step) {
    const floor = STEP_FLOOR[step];
    if (floor === undefined) return;
    for (const e of this.entries.values()) if (e.state === 'build' && (e.name === name || e.name === null)) e.floor = Math.max(e.floor, floor);
  }

  clear() {
    this.entries.clear();
  }

  /**
   * @param {number} dt
   * @param {{ localId: number | null, camera: THREE.Camera, feet: THREE.Vector3, scale: number,
   *   viewmodel: { model: THREE.Object3D } | null,
   *   remote: (id: number) => { root: THREE.Object3D, body: { model: THREE.Object3D } } | undefined }} ctx
   */
  update(dt, ctx) {
    this.clock += dt;
    let view = null;
    const touched = new Set();
    for (const [id, e] of this.entries) {
      if (e.wait > 0) {
        e.wait -= dt;
        continue;
      }
      if (!this._step(e, dt)) {
        this.entries.delete(id);
        continue;
      }
      const isLocal = id === ctx.localId;
      if (isLocal) {
        view = e;
        if (e.beatNow && e.state === 'build') this.onBeat?.(e.level);
      }
      const remote = isLocal ? null : ctx.remote(id);
      const body = isLocal ? ctx.viewmodel : remote?.body;
      if (body?.model) {
        this._glow(body, e, isLocal ? 1.6 : 1.1);
        touched.add(body);
      }
      if (remote) this._character(remote, e, dt);
      else if (isLocal) this._povBubbles(e, ctx.camera, dt);
    }
    // Bodies no longer driven go back to rest
    for (const body of this.lit) {
      if (touched.has(body)) continue;
      setBrewGlow(this._glowsOf(body), 0, 0);
      if (body.model.userData.brewRest) {
        body.model.position.copy(body.model.userData.brewRest.p);
        body.model.scale.copy(body.model.userData.brewRest.s);
      }
      this.lit.delete(body);
    }
    for (const body of touched) this.lit.add(body);

    // Local view uniforms
    if (view) {
      const fade = view.state === 'pop' ? Math.max(0, 1 - view.popT / 0.25) : 1;
      brewView.amount.value = view.level * fade;
      brewView.phase.value = view.phase;
      brewView.pop.value = view.state === 'pop' ? popFlash(view.popT) : 0;
      brewView.popColor.value.setHex(view.popHex);
    } else {
      brewView.amount.value = 0;
      brewView.pop.value = 0;
    }
    this._updateBubbles(dt, ctx.camera);
  }

  /** Advance one build-up; false when it is over. */
  _step(e, dt) {
    if (e.state === 'build') {
      e.t += dt;
      // Quick attack so even a short build-up reads, then a slow climb over ~15 s
      const curve = 0.38 * (1 - Math.exp(-e.t / 0.3)) + 0.62 * (1 - Math.exp(-e.t / 6));
      e.level = Math.max(curve, e.level + (e.floor - e.level) * (1 - Math.exp(-2 * dt)));
      if (e.land && e.t >= MIN_BUILD) {
        e.state = 'pop';
        e.popT = 0;
        const land = e.land;
        e.land = null;
        land();
      } else if (e.t > MAX_BUILD) e.state = 'fade';
    } else if (e.state === 'pop') {
      e.popT += dt;
      if (e.popT > POP_TIME) return false;
    } else {
      e.level *= Math.exp(-4 * dt);
      if (e.level < 0.02) return false;
    }
    // Heartbeat speeds up as it builds
    e.phase += dt * TAU * (1.0 + 1.7 * e.level);
    const beat = Math.floor(e.phase / TAU);
    e.beatNow = beat !== e.beat;
    e.beat = beat;
    return true;
  }

  _glowsOf(body) {
    let g = this.glows.get(body);
    if (!g) this.glows.set(body, (g = collectBrewGlow(body.model)));
    return g;
  }

  _glow(body, e, strength) {
    const pulse = 0.5 + 0.5 * Math.sin(e.phase);
    if (e.state === 'pop') setBrewGlow(this._glowsOf(body), e.popHex, 0.9 * popFlash(e.popT));
    else setBrewGlow(this._glowsOf(body), MYSTERY, e.level * (0.3 + 0.7 * pulse) * strength);
  }

  /** Third-person: shake, squash on the beat, bubbles, sparkles and a feet ring per beat. */
  _character(remote, e, dt) {
    const model = remote.body.model;
    const rest = (model.userData.brewRest ??= { p: model.position.clone(), s: model.scale.clone() });
    const scale = remote.root.scale.x;
    const k = e.level;
    if (e.state === 'pop') {
      // Boing: a squash and stretch that settles in POP_TIME
      const u = e.popT / POP_TIME;
      const s = Math.sin(u * Math.PI * 3) * (1 - u) * 0.16;
      model.position.copy(rest.p);
      model.scale.set(rest.s.x * (1 - s * 0.6), rest.s.y * (1 + s), rest.s.z * (1 - s * 0.6));
    } else {
      const c = this.clock;
      const shake = 0.035 * k * k;
      model.position.set(
        rest.p.x + (Math.sin(c * 37) + Math.sin(c * 53) * 0.5) * shake,
        rest.p.y,
        rest.p.z + (Math.cos(c * 41) + Math.sin(c * 61) * 0.5) * shake
      );
      const beat = Math.pow(Math.max(0, Math.sin(e.phase)), 6) * 0.05 * k;
      model.scale.set(rest.s.x * (1 + beat), rest.s.y * (1 - beat * 0.5), rest.s.z * (1 + beat));
    }
    if (e.state !== 'build') return;

    const feet = remote.root.position;
    // One ring at the feet per heartbeat
    if (e.beatNow) {
      _v.set(feet.x, feet.y + 0.05, feet.z);
      this.vfx._spawnRing(_v, MYSTERY, 0.25 * scale, (0.6 + 0.5 * k) * scale, 0.6, 0.35 + 0.4 * k, true);
    }
    // Bubbles and sparkles rising around the body, denser as it builds
    e.spawn -= dt;
    if (e.spawn <= 0) {
      e.spawn = 0.12 - 0.085 * k;
      const a = Math.random() * TAU;
      const r = (0.22 + Math.random() * 0.2) * scale;
      _v.set(feet.x + Math.cos(a) * r, feet.y + (0.3 + Math.random() * 1.1) * scale, feet.z + Math.sin(a) * r);
      if (Math.random() < 0.7) {
        this._emit('world', _v, -Math.sin(a) * 0.25, 0.45 + Math.random() * 0.4, Math.cos(a) * 0.25, (0.05 + 0.045 * Math.random()) * scale, 1.3);
      } else {
        const vel = new THREE.Vector3(-Math.sin(a) * 0.5, 0.5 + Math.random() * 0.5, Math.cos(a) * 0.5);
        this.vfx._spawnStar(_v.clone(), vel, Math.random() < 0.5 ? MYSTERY : 0xe1c6ff, 0.12 + 0.06 * k, 0.6);
      }
    }
  }

  /** First person: bubbles rising from below the view around the hands, held in view space. */
  _povBubbles(e, camera, dt) {
    if (e.state !== 'build') return;
    e.spawn -= dt;
    if (e.spawn > 0) return;
    e.spawn = 0.2 - 0.13 * e.level;
    const side = Math.random() < 0.5 ? -1 : 1;
    // View space: x right, y up, -z forward; spawn low and to the sides so the crosshair stays clear
    _v.set(side * (0.12 + Math.random() * 0.22), -0.3 - Math.random() * 0.06, -0.5 - Math.random() * 0.15);
    this._emit('view', _v, side * -0.015, 0.12 + Math.random() * 0.1, 0, 0.008 + Math.random() * 0.01, 1.6);
  }

  // --- Bubbles: one pool, fresnel soap-bubble material compiled at load --------------------

  _buildBubbles(scene) {
    this.bubbleColor = uniform(new THREE.Color(MYSTERY));
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const edge = dot(normalView, positionViewDirection).clamp(0, 1).oneMinus();
    mat.colorNode = this.bubbleColor;
    mat.opacityNode = edge.mul(edge).mul(0.95).add(0.12);
    const geo = new THREE.IcosahedronGeometry(1, 2);
    this.bubbles = [];
    for (let i = 0; i < BUBBLES; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.raycast = () => {};
      mesh.frustumCulled = false; // drawn once at load (warm), then hidden until used
      mesh.scale.setScalar(1e-4);
      mesh.position.set(0, -50, 0);
      scene.add(mesh);
      this.bubbles.push({ mesh, mode: null, p: new THREE.Vector3(), v: new THREE.Vector3(), size: 0, t: 0, life: 1 });
    }
    this._warm = 3;
  }

  _emit(mode, pos, vx, vy, vz, size, life) {
    const b = this.bubbles.find((x) => x.mode === null);
    if (!b) return;
    b.mode = mode;
    b.p.copy(pos);
    b.v.set(vx, vy, vz);
    b.size = size;
    b.t = 0;
    b.life = life * (0.8 + Math.random() * 0.4);
    b.mesh.visible = true;
    b.mesh.frustumCulled = true;
  }

  _updateBubbles(dt, camera) {
    if (this._warm > 0 && --this._warm === 0) for (const b of this.bubbles) if (!b.mode) b.mesh.visible = false;
    _q.copy(camera.quaternion); // the camera has no parent
    for (const b of this.bubbles) {
      if (!b.mode) continue;
      b.t += dt;
      const u = b.t / b.life;
      if (u >= 1) {
        b.mode = null;
        b.mesh.visible = false;
        continue;
      }
      // Wobbling rise
      b.p.addScaledVector(b.v, dt);
      b.p.x += Math.sin(b.t * 6 + b.size * 900) * dt * (b.mode === 'view' ? 0.02 : 0.12);
      const grow = u < 0.2 ? u / 0.2 : u > 0.85 ? 1 + (u - 0.85) * 2.5 : 1; // swell, then pop bigger
      const s = b.size * grow * (u > 0.85 ? Math.max(0, 1 - (u - 0.85) / 0.15) : 1);
      b.mesh.scale.setScalar(Math.max(s, 1e-4));
      if (b.mode === 'view') b.mesh.position.copy(b.p).applyQuaternion(_q).add(camera.position);
      else b.mesh.position.copy(b.p);
    }
  }
}

/** Pop flash envelope: sharp rise, quick decay. */
function popFlash(t) {
  return t < 0.06 ? t / 0.06 : Math.exp(-(t - 0.06) * 6);
}
