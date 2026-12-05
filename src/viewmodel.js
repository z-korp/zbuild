import * as THREE from 'three/webgpu';
import { dress } from './assets.js';

// First-person arms: public/models/apprenti_fp.glb. The model is authored in camera space
// (origin at the eye, looking down -Z), so it sits on a group that copies the game camera.
// The player never steers the arms directly: a key or click starts a calibrated one-shot clip,
// blended with Peak-style procedural secondary motion (idle breathing, walk/run bob, strafe
// bank, spring-damped look sway, jump impulse & landing bounce, and action recoil/follow-through).
// The arms render in their own scene after the world (depth cleared), so they never clip walls.

/**
 * One-shot action definitions:
 * - clip: AnimationClip name in apprenti_fp.glb
 * - at: key gameplay moment (s) where the callback fires (grab close, release, gulp, page land)
 * - startAt: optional trim at start (s) to skip off-screen IK flips
 * - endAt: time (s) to begin fading back into the resting clip (always >= at)
 * - fadeIn / fadeOut: calibrated crossfade durations (s)
 */
export const ACTIONS = {
  grab:      { clip: 'fp_grab',          at: 0.43, startAt: 0,    endAt: 0.88, fadeIn: 0.08, fadeOut: 0.14 },
  pickup:    { clip: 'fp_pickup_ground', at: 0.53, startAt: 0,    endAt: 1.30, fadeIn: 0.09, fadeOut: 0.18 },
  throw:     { clip: 'fp_throw',         at: 0.47, startAt: 0,    endAt: 0.96, fadeIn: 0.06, fadeOut: 0.16 },
  drink:     { clip: 'fp_drink',         at: 1.05, startAt: 0,    endAt: 1.44, fadeIn: 0.12, fadeOut: 0.18 },
  stir:      { clip: 'fp_stir',          at: 0.80, startAt: 0,    endAt: 1.34, fadeIn: 0.12, fadeOut: 0.18 },
  punch:     { clip: 'fp_punch',         at: 0.20, startAt: 0,    endAt: 0.54, fadeIn: 0.05, fadeOut: 0.13 },
  punchLeft: { clip: 'fp_punch_left',    at: 0.20, startAt: 0,    endAt: 0.54, fadeIn: 0.05, fadeOut: 0.13 },
  // Skip frames 0..5 (t < 0.18s) where the off-screen IK pole flips 179 deg before rising into view
  bookOpen:  { clip: 'fp_book_open',     at: 1.10, startAt: 0.18, endAt: 1.42, fadeIn: 0.14, fadeOut: 0.16 },
  // Land the turning page flat on the left before the clip's f31..f32 reset back to the right
  bookFlip:  { clip: 'fp_book_flip',     at: 0.96, startAt: 0,    endAt: 0.99, fadeIn: 0.05, fadeOut: 0.06 },
  // End once the grimoire has exited below frame (t ~ 1.22s), before the off-screen f40 IK flip
  bookClose: { clip: 'fp_book_close',    at: 1.22, startAt: 0,    endAt: 1.24, fadeIn: 0.08, fadeOut: 0.16 },
};

// Resting clips: soft, except the take-off, which has to read at once
const REST_FADES = {
  fp_jump: 0.1,
  fp_run: 0.2,
  fp_walk: 0.22,
  fp_book_idle: 0.16,
  fp_hold: 0.24,
  fp_hold_potion: 0.24,
  fp_idle: 0.28,
};

const LOCOMOTION = new Set(['fp_walk', 'fp_run']);

const STATIC_PAGES =['Grimoire_PageL', 'Grimoire_PageR'];
const FLIP_PAGES = ['Grimoire_PageFlip', 'Grimoire_PageFlipBack'];
const PAGES = [...STATIC_PAGES, ...FLIP_PAGES];

/** Per-item socket tuning in upright screen space (scale, offset [x, y, z], euler [rx, ry, rz]). */
const HELD_TUNING = {
  potion:                { scale: 0.40, offset: [0.002, -0.048, 0.008], rot: [0, 0, 0] },
  'ingredient:default':  { scale: 0.45, offset: [0, -0.020, 0],         rot: [0, 0, 0] },
  'ingredient:newt':     { scale: 0.48, offset: [0, -0.014, 0.004],     rot: [0, 0, 0] },
  'ingredient:mandrake': { scale: 0.45, offset: [0, -0.024, 0.004],     rot: [0, 0, 0] },
  'ingredient:phoenix':  { scale: 0.40, offset: [0, -0.036, 0.004],     rot: [0, 0, -0.18] },
  'ingredient:emberroot':{ scale: 0.41, offset: [0, -0.032, 0.004],     rot: [0, 0, -0.08] },
  'ingredient:toadslime':{ scale: 0.48, offset: [0, -0.006, 0.004],     rot: [0, 0, 0] },
  'ingredient:bluecap':  { scale: 0.44, offset: [0, -0.018, 0.004],     rot: [0, 0, 0] },
  'ingredient:blacksalt':{ scale: 0.44, offset: [0, -0.020, 0.004],     rot: [0, 0, 0] },
  'ingredient:moondust': { scale: 0.46, offset: [0, -0.020, 0.004],     rot: [0, 0, 0] },
};

// Line the black handle grip up with the closed fist while keeping full downward reach into the brew
const LADLE_GRIP_SHIFT = 0.08;
const LADLE_SCALE_Y = 1.12;
const PICKUP_PITCH = THREE.MathUtils.degToRad(25);
const MAX_AIM = THREE.MathUtils.degToRad(30);
const BOOK_CLOSE_HIDE_AT = 1.22;
const BOOK_FLIP_HIDE_AT = 0.98;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _inv = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _x = new THREE.Vector3(1, 0, 0);
const _y = new THREE.Vector3(0, 1, 0);

/** 0 before `a`, 1 between `b` and `c`, 0 after `d`, smooth in between. */
export function envelope(t, a, b, c, d) {
  if (t <= a || t >= d) return 0;
  if (t < b) return THREE.MathUtils.smoothstep(t, a, b);
  if (t > c) return 1 - THREE.MathUtils.smoothstep(t, c, d);
  return 1;
}

/** Smooth single-lobe pulse peaking at 1 in the middle of [a, b]. */
function pulse(t, a, b) {
  if (t <= a || t >= b) return 0;
  return Math.sin(((t - a) / (b - a)) * Math.PI);
}

/**
 * Underdamped / critically-damped 2nd-order spring for organic Peak-style secondary motion.
 * Sub-steps when dt is large so it stays unconditionally stable even at low frame rates.
 */
export class Spring {
  constructor(stiffness = 140, damping = 18) {
    this.x = 0;
    this.v = 0;
    this.k = stiffness;
    this.d = damping;
  }

  impulse(dv) {
    this.v += dv;
  }

  step(target, dt) {
    if (dt <= 0) return this.x;
    const steps = dt > 0.02 ? 2 : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const a = (target - this.x) * this.k - this.v * this.d;
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** Smooth limit of `x` to ±`max`: linear near 0, never a hard plateau. */
export function softClamp(x, max) {
  return max * Math.tanh(x / max);
}

/**
 * Crossfade weights driven by the viewmodel itself instead of AnimationAction.fadeIn/fadeOut.
 * three.js restarts a fade from full weight (fadeOut schedules 1 -> 0 whatever the current
 * weight), so cutting an action short mid-fade made the arms snap. Here a new fade freezes the
 * weights on screen as they are and scales them down while the new layer eases in: every weight
 * is continuous through any interruption, and they always sum to 1 (no bind pose leaking in).
 */
export class WeightBlend {
  constructor() {
    /** @type {Map<any, number>} weights frozen when the current fade started */
    this.from = new Map();
    this.key = null;
    this.p = 1; // progress of the current fade
    this.rate = Infinity;
  }

  /** Current weight of `key`, between 0 and 1. */
  raw(key) {
    const e = THREE.MathUtils.smoothstep(this.p, 0, 1);
    return (this.from.get(key) ?? 0) * (1 - e) + (key === this.key ? e : 0);
  }

  /** Make `key` the only layer heading to full weight, over `fade` seconds. */
  to(key, fade) {
    const frozen = new Map();
    for (const [k, w] of this.weights()) if (w > 1e-4) frozen.set(k, w);
    this.from = fade > 0 ? frozen : new Map();
    this.key = key;
    this.p = fade > 0 && frozen.size ? 0 : 1;
    this.rate = fade > 0 ? 1 / fade : Infinity;
  }

  /** Advance the fade; returns the layers that just reached zero (to stop). */
  step(dt) {
    if (this.p >= 1) return [];
    this.p = Math.min(1, this.p + this.rate * dt);
    if (this.p < 1) return [];
    const done = [...this.from.keys()].filter((k) => k !== this.key);
    this.from.clear();
    return done;
  }

  /** Every layer on screen with its weight. */
  *weights() {
    for (const k of this.from.keys()) yield [k, this.raw(k)];
    if (this.key !== null && !this.from.has(this.key)) yield [this.key, this.raw(this.key)];
  }
}

/**
 * Fix quaternion hemisphere sign flips (dot < 0 between consecutive keys) in glTF clips
 * so Three.js interpolation and crossfading always travel along the shortest arc.
 */
export function sanitizeClips(clips) {
  for (const clip of clips) {
    for (const track of clip.tracks) {
      if (!(track instanceof THREE.QuaternionKeyframeTrack)) continue;
      const v = track.values;
      for (let i = 4; i < v.length; i += 4) {
        const dot = v[i - 4] * v[i] + v[i - 3] * v[i + 1] + v[i - 2] * v[i + 2] + v[i - 1] * v[i + 3];
        if (dot < 0) {
          v[i] = -v[i];
          v[i + 1] = -v[i + 1];
          v[i + 2] = -v[i + 2];
          v[i + 3] = -v[i + 3];
        }
      }
    }
  }
  return clips;
}

/**
 * Check whether the skinned arm mesh already has vertices weighted to `UpperArm_*`.
 * Current apprenti_fp.glb stops at ForeArm_*, exposing a severed elbow stump during fp_stir
 * and peak fp_punch; when missing, we attach a matching flat-toon upper-arm sleeve to the bone.
 */
function hasUpperArmVertices(model) {
  let found = false;
  model.traverse((o) => {
    if (!o.isSkinnedMesh || !o.skeleton || !o.geometry?.attributes?.skinIndex) return;
    const bones = o.skeleton.bones;
    const upperIdx = new Set();
    bones.forEach((b, i) => {
      if (b.name === 'UpperArm_L' || b.name === 'UpperArm_R') upperIdx.add(i);
    });
    if (!upperIdx.size) return;
    const idx = o.geometry.attributes.skinIndex;
    const w = o.geometry.attributes.skinWeight;
    for (let i = 0; i < idx.count; i++) {
      for (let k = 0; k < 4; k++) {
        if (upperIdx.has(idx.getComponent(i, k)) && w.getComponent(i, k) > 0.05) {
          found = true;
          return;
        }
      }
    }
  });
  return found;
}

/**
 * Build seamless flat-toon upper-arm bridges (L & R) when apprenti_fp.glb stops at ForeArm_*.
 * Each frame after the AnimationMixer updates, the bridge connects the exact open proximal rim
 * of ForeArm_* (local y = -0.052, radius 0.0404) down through UpperArm_* well off-screen so
 * punch, throw, drink and stir never show a floating severed forearm stump or elbow overhang.
 * Auto-skips if a future apprenti_fp.glb adds real skinned vertices to UpperArm_*.
 */
function createUpperArmBridges(model, container, skinMaterial) {
  if (!skinMaterial || hasUpperArmVertices(model)) return [];
  const shaftGeo = new THREE.CylinderGeometry(0.0404, 0.052, 1, 16, 1, false);
  const capGeo = new THREE.SphereGeometry(0.0406, 16, 12);
  const bridges = [];
  for (const side of ['L', 'R']) {
    const upper = model.getObjectByName(`UpperArm_${side}`);
    const fore = model.getObjectByName(`ForeArm_${side}`);
    if (!upper || !fore) continue;
    const shaft = new THREE.Mesh(shaftGeo, skinMaterial);
    shaft.name = `ProceduralUpperArm_${side}`;
    shaft.castShadow = shaft.receiveShadow = false;
    shaft.frustumCulled = false;
    const cap = new THREE.Mesh(capGeo, skinMaterial);
    cap.name = `ProceduralElbowCap_${side}`;
    cap.castShadow = cap.receiveShadow = false;
    cap.frustumCulled = false;
    container.add(shaft, cap);
    bridges.push({ upper, fore, shaft, cap });
  }
  return bridges;
}

/** Procedural Peak-style accent (camera space) for active one-shot actions. */
function actionAccent(oneShot, out) {
  out.dx = out.dy = out.dz = out.rx = out.ry = out.rz = 0;
  if (!oneShot) return out;
  const t = oneShot.action.time;
  switch (oneShot.name) {
    case 'punch':
    case 'punchLeft': {
      const sign = oneShot.name === 'punchLeft' ? -1 : 1;
      const wind = pulse(t, 0, 0.12);
      const hit = pulse(t, 0.10, 0.34);
      const recoil = pulse(t, 0.28, 0.52);
      out.dz = wind * 0.016 - hit * 0.040 + recoil * 0.012;
      out.dy = -wind * 0.006 + hit * 0.014 - recoil * 0.008;
      out.dx = sign * (wind * 0.010 - hit * 0.014);
      out.rz = sign * (-wind * 0.04 + hit * 0.085 - recoil * 0.025);
      out.ry = sign * (wind * 0.02 - hit * 0.055);
      out.rx = hit * 0.035 - recoil * 0.02;
      break;
    }
    case 'throw': {
      const cock = pulse(t, 0.04, 0.36);
      const whip = pulse(t, 0.34, 0.68);
      const settle = pulse(t, 0.62, 0.94);
      out.dz = cock * 0.024 - whip * 0.046 + settle * 0.010;
      out.dy = cock * 0.020 - whip * 0.024 + settle * 0.006;
      out.rx = cock * 0.075 - whip * 0.105 + settle * 0.020;
      out.rz = -cock * 0.035 + whip * 0.055;
      break;
    }
    case 'grab':
    case 'pickup': {
      const catchAt = oneShot.def.at;
      const tug = pulse(t, catchAt - 0.06, catchAt + 0.22);
      out.dy = -tug * 0.014;
      out.dz = tug * 0.012;
      out.rx = -tug * 0.035;
      break;
    }
    case 'drink': {
      // Bring the flask slightly more inward and tilted toward the mouth, with two soft gulps
      const lift = envelope(t, 0.22, 0.52, 1.08, 1.38);
      const gulp1 = pulse(t, 0.58, 0.84);
      const gulp2 = pulse(t, 0.86, 1.12);
      const gulps = gulp1 + gulp2 * 0.85;
      out.dx = -lift * 0.042;
      out.dy = lift * 0.038 + gulps * 0.009;
      out.dz = lift * 0.028;
      out.rx = lift * 0.055 + gulps * 0.045;
      out.rz = lift * 0.11 + gulps * 0.035;
      break;
    }
    case 'stir': {
      // fp_stir draws one circle with the fist (x = cos, z = -sin of the clip's phase, ~7 cm
      // radius). The shoulders follow it a beat behind, in the same direction, so the circle reads
      // rounder and heavier; the wrist rolls into each pass and the body dips on the far side
      const dur = oneShot.action.getClip().duration || 1.467;
      const phase = (t / dur) * Math.PI * 2 - 0.6;
      const w = envelope(t, 0, 0.18, 1.18, 1.34);
      out.dx = Math.cos(phase) * 0.012 * w;
      out.dz = -Math.sin(phase) * 0.012 * w;
      out.dy = -Math.max(0, Math.sin(phase)) * 0.006 * w;
      out.rz = -Math.cos(phase) * 0.026 * w;
      out.rx = -Math.sin(phase) * 0.012 * w;
      break;
    }
    case 'bookOpen': {
      const settle = pulse(t, 0.92, 1.34);
      out.dy = -settle * 0.007;
      out.rx = -settle * 0.015;
      break;
    }
    case 'bookFlip': {
      const flick = pulse(t, 0.18, 0.88);
      out.dx = -flick * 0.006;
      out.rz = flick * 0.022;
      break;
    }
  }
  return out;
}

export class Viewmodel {
  /** @param {{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }} gltf apprenti_fp.glb */
  constructor(gltf) {
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffeedd, 0x6a5a80, 1.8));
    const key = new THREE.DirectionalLight(0xfff0dd, 1.6);
    key.position.set(1, 2, 1);
    this.scene.add(key);

    this.root = new THREE.Group(); // follows the game camera
    this.scene.add(this.root);
    this.offset = new THREE.Group(); // bob, sway, springs, action accents & reach aim (camera space)
    this.root.add(this.offset);

    const model = gltf.scene;
    // Flat toon skin, as in Blender: 3 constant light levels
    const steps = new Uint8Array([140, 200, 255]);
    const gradientMap = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
    gradientMap.minFilter = gradientMap.magFilter = THREE.NearestFilter;
    gradientMap.needsUpdate = true;
    let skinMaterial = null;
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = false;
      o.frustumCulled = false;
      // Toon for the skin and the grimoire; each page gets its own material for its canvas.
      // Blender's Emission-based toon shader exports the skin hue in emissiveFactor with black baseColor.
      const srcColor = o.material.color;
      const color =
        srcColor && srcColor.r + srcColor.g + srcColor.b > 1e-4
          ? srcColor
          : o.material.emissive ?? srcColor;
      o.material = new THREE.MeshToonNodeMaterial({ color, gradientMap });
      if (o.name === 'Apprenti_FP_Mains') skinMaterial = o.material;
    });
    this.upperArmBridges = createUpperArmBridges(model, this.offset, skinMaterial);

    /** Grimoire page materials by mesh name; their `map` is a page canvas (see main.js). */
    this.pageMaterials = Object.fromEntries(PAGES.map((n) => [n, model.getObjectByName(n).material]));
    for (const m of Object.values(this.pageMaterials)) m.color.set(0xffffff);
    this.bookStaticMeshes = ['Grimoire', ...STATIC_PAGES].map((n) => model.getObjectByName(n)).filter(Boolean);
    this.bookFlipMeshes = FLIP_PAGES.map((n) => model.getObjectByName(n)).filter(Boolean);
    this.bookMeshes = [...this.bookStaticMeshes, ...this.bookFlipMeshes];
    this.bookOpen = false;
    this.zoom = 1; // arms camera zoom, < 1 while reading
    this.offset.add(model);
    this.model = model;

    /** Right palm: the held ingredient or potion hangs here. */
    this.socket = model.getObjectByName('hand_R_socket');

    // Own camera with the authored 78° horizontal field of view, so narrow windows don't crop the arms
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 10);
    this.authoredTanHalfH = Math.tan(THREE.MathUtils.degToRad(78) / 2);

    sanitizeClips(gltf.animations);
    this.mixer = new THREE.AnimationMixer(model);
    this.actions = Object.fromEntries(gltf.animations.map((c) => [c.name, this.mixer.clipAction(c)]));
    // Clips that restart on each use get a twin action on a copy of the clip: a punch thrown
    // while the previous one still fades out starts on the twin and blends from the pose on
    // screen, instead of yanking the same action back to frame 0
    this.twins = {};
    for (const name of ['fp_jump', ...Object.values(ACTIONS).map((a) => a.clip)]) {
      const first = this.actions[name];
      if (!first || this.twins[name]) continue;
      this.twins[name] = [first, this.mixer.clipAction(first.getClip().clone())];
      for (const a of this.twins[name]) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
    }
    this.blend = new WeightBlend();
    this.current = null;
    this.held = null; // null | 'ingredient' | 'potion'
    this.oneShot = null; // { name, def, action, aim: Quaternion | null, at: callback | null }
    this.punchLeft = false;
    this.wasGrounded = true;
    this.prevVerticalSpeed = 0;
    this.cameraPitch = 0; // extra downward pitch for the ground pick-up (radians)

    // Where the right palm is at each reach's closing frame, to aim it at the real object
    this.reachDir = {};
    for (const name of ['grab', 'pickup']) {
      const action = this.actions[ACTIONS[name].clip];
      action.reset().play();
      action.time = ACTIONS[name].at;
      this.mixer.update(0);
      model.updateMatrixWorld(true);
      this.reachDir[name] = this.socket.getWorldPosition(new THREE.Vector3()).normalize();
      action.stop();
    }
    // Socket rotation that keeps a held object upright on screen in each resting pose
    this.socket.userData.upright = {};
    for (const [kind, clip] of [['ingredient', 'fp_hold'], ['potion', 'fp_hold_potion']]) {
      const action = this.actions[clip];
      action.reset().play();
      this.mixer.update(0);
      model.updateMatrixWorld(true);
      this.socket.userData.upright[kind] = this.socket.getWorldQuaternion(new THREE.Quaternion()).invert();
      action.stop();
    }
    this.socket.userData.fitHeld = (mesh, kind, id) => this.fitHeld(mesh, kind, id);

    // Ladle, shown only while stirring: grip_R holds it in a hammer grip, handle along the
    // bone's Y axis (thumb side up), bowl down at the bottom of the cauldron
    this.ladle = new THREE.Group();
    const ladleBody = new THREE.Group();
    ladleBody.position.y = LADLE_GRIP_SHIFT; // line the black grip sleeve up with the closed fist
    ladleBody.scale.set(1, LADLE_SCALE_Y, 1); // preserve full downward reach into the cauldron brew
    const wood = new THREE.MeshStandardNodeMaterial({ color: 0x8d5a3b, roughness: 0.8 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.7, 8), wood);
    handle.position.y = -0.22;
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), wood);
    bowl.position.y = -0.57;
    ladleBody.add(handle, bowl);
    dress(ladleBody, 'ladle');
    this.ladle.add(ladleBody);
    this.ladle.visible = false;
    // The ladle lives in the world scene (call addLadleTo), so the brew hides the part that dips
    // under its surface; it copies grip_R's pose every frame (arms space equals world space)
    this.grip = model.getObjectByName('grip_R');
    this.grip.add(this.ladle); // until addLadleTo, for the measurements below
    this.ladleBowl = bowl;
    // Where the bowl sits in camera space mid-stir: the game lines the player up so it lands in the pot
    const stir = this.actions.fp_stir;
    stir.reset().play();
    stir.time = 0.8;
    this.mixer.update(0);
    model.updateMatrixWorld(true);
    this.stirBowl = bowl.getWorldPosition(new THREE.Vector3());
    stir.stop();

    this.play('fp_idle', 0);

    // Procedural secondary motion state
    this.elapsed = 0;
    this.bobPhase = 0;
    this.bobWeight = 0;
    this.lookVelocity = new THREE.Vector2(); // filtered camera angular velocity (rad/s)
    this.prevYaw = 0;
    this.prevPitch = 0;
    this.hasPrevLook = false;
    this.swayX = new Spring(135, 19);
    this.swayY = new Spring(135, 19);
    this.swayRoll = new Spring(120, 17);
    this.strafeBank = new Spring(90, 16);
    this.landSpring = new Spring(170, 18); // jump takeoff dip & landing bounce (Y)
    this.landPitch = new Spring(150, 18);  // subtle pitch dip on landing
    this._accent = { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 };
    this.heldChild = null;
    this.heldPop = new Spring(420, 26); // held object scale: shrink away / land with overshoot
    this.heldPop.x = 1;
  }

  /**
   * Align a held ingredient or potion cleanly in `hand_R_socket` with per-item scale,
   * palm seat offset, and upright orientation, keeping frustum culling disabled.
   */
  fitHeld(mesh, kind, id = null) {
    if (!mesh) return mesh;
    const key = kind === 'potion' ? 'potion' : `ingredient:${id}`;
    const tune = HELD_TUNING[key] ?? HELD_TUNING['ingredient:default'];
    const upright = this.socket.userData.upright?.[kind];
    if (upright) mesh.quaternion.copy(upright);
    else mesh.quaternion.identity();
    if (tune.rot[0] || tune.rot[1] || tune.rot[2]) {
      _q2.setFromEuler(_euler.set(tune.rot[0], tune.rot[1], tune.rot[2], 'YXZ'));
      mesh.quaternion.multiply(_q2);
    }
    mesh.scale.setScalar(tune.scale);
    mesh.position.fromArray(tune.offset).applyQuaternion(mesh.quaternion);
    mesh.traverse((o) => {
      if (o.isMesh) {
        o.frustumCulled = false;
        o.castShadow = o.receiveShadow = false;
      }
    });
    return mesh;
  }

  /**
   * Blend to `clip` over `fade` seconds. A resting clip already on screen keeps playing; one
   * still fading out comes back from its current time and weight. `restart` replays a one-shot
   * from `startAt`, on whichever twin weighs least.
   */
  play(clip, fade = REST_FADES[clip] ?? 0.18, { restart = false, startAt = 0 } = {}) {
    const twins = this.twins[clip];
    let next = this.actions[clip];
    if (!next) return null;
    if (twins) next = restart ? (this.blend.raw(twins[0]) <= this.blend.raw(twins[1]) ? twins[0] : twins[1]) : twins.includes(this.current) ? this.current : next;
    if (next === this.current && !restart) return next;
    const prev = this.current;
    if (restart || this.blend.raw(next) <= 0) {
      next.reset();
      next.time = startAt;
      // Walk <-> run: start in step with the stride being left, so the arms don't hitch
      const prevName = prev?.getClip().name;
      if (!restart && LOCOMOTION.has(clip) && LOCOMOTION.has(prevName) && prevName !== clip) {
        next.time = (prev.time / prev.getClip().duration) * next.getClip().duration;
      }
      next.setEffectiveTimeScale(1);
      next.play();
    }
    this.blend.to(next, prev ? fade : 0);
    this.current = next;
    return next;
  }

  /** Advance the crossfades and hand the weights to the mixer. */
  _applyWeights(dt) {
    for (const done of this.blend.step(dt)) done.stop();
    for (const [action, w] of this.blend.weights()) action.setEffectiveWeight(w);
  }

  /** Weight of `clip` on screen (both twins), between 0 and 1. */
  weightOf(clip) {
    return (this.twins[clip] ?? [this.actions[clip]]).reduce((sum, a) => sum + this.blend.raw(a), 0);
  }

  /** What the right hand holds between actions; sets the resting pose. */
  setHeld(kind) {
    this.held = kind;
  }

  /**
   * Play a one-shot action.
   * @param {'grab' | 'pickup' | 'throw' | 'drink' | 'stir' | 'punch' | 'bookOpen' | 'bookFlip' | 'bookClose'} name
   * @param {{ target?: THREE.Vector3, at?: () => void }} [opts] world point the hand reaches
   *   for; callback run at the clip's key moment (or right away if the action is cut short)
   */
  act(name, { target = null, at = null } = {}) {
    if (name === 'punch') {
      name = this.punchLeft ? 'punchLeft' : 'punch';
      this.punchLeft = !this.punchLeft;
    }
    this.flush(); // a pending callback of a cut-short action still runs
    this.onAct?.(name); // other players see it on the full body
    const def = ACTIONS[name];
    if (!def) return;
    const action = this.play(def.clip, def.fadeIn, { restart: true, startAt: def.startAt ?? 0 });
    if (!action) return;
    this.oneShot = { name, def, action, aim: target ? this.aimAt(name, target) : null, at };
  }

  /** Rotation of the arms (camera space) that moves the palm's closing point onto `target`. */
  aimAt(name, target) {
    const from = this.reachDir[name];
    if (!from) return null;
    _inv.copy(this.root.quaternion).invert();
    _v.copy(target).sub(this.root.position).applyQuaternion(_inv); // camera space
    // The ground pick-up pitches the camera down by the time the hand closes
    if (name === 'pickup') _v.applyAxisAngle(_x, PICKUP_PITCH);
    const aim = new THREE.Quaternion().setFromUnitVectors(from, _v.normalize());
    const angle = 2 * Math.acos(Math.min(1, Math.abs(aim.w)));
    if (angle > MAX_AIM) aim.slerp(_q.identity(), 1 - MAX_AIM / angle);
    return aim;
  }

  /** Run the pending key-moment callback now. */
  flush() {
    const s = this.oneShot;
    if (s?.at) {
      const fn = s.at;
      s.at = null;
      fn();
    }
  }

  /** Move the ladle into the world scene (see the constructor). */
  addLadleTo(scene) {
    scene.add(this.ladle);
    this.ladle.matrixAutoUpdate = false;
  }

  /** Take the grimoire out and open it. */
  openBook() {
    if (this.bookOpen) return;
    this.bookOpen = true;
    this.act('bookOpen');
  }

  /** Close the grimoire and put it away. */
  closeBook() {
    if (!this.bookOpen) return;
    this.bookOpen = false;
    // Zoom eases smoothly back to 1 in update() — no jarring 1-frame FOV pop
    this.act('bookClose');
  }

  /** Turn the right page over; `landed` runs on the frame the turning page settles. */
  flipPage(landed) {
    if (this.bookOpen) this.act('bookFlip', { at: landed });
  }

  /** Resting clip for the current state. */
  restClip(speed, running, grounded) {
    if (this.bookOpen) return 'fp_book_idle';
    if (this.held === 'ingredient') return 'fp_hold';
    if (this.held === 'potion') return 'fp_hold_potion';
    if (!grounded) return 'fp_jump';
    if (speed > 0.3) return running ? 'fp_run' : 'fp_walk';
    return 'fp_idle';
  }

  /**
   * @param {THREE.Camera} camera
   * @param {number} dt
   * @param {number} speed horizontal speed (m/s)
   * @param {boolean} grounded
   * @param {boolean} running
   * @param {{ verticalSpeed?: number, strafe?: number }} [motion]
   */
  update(camera, dt, speed, grounded, running, motion = null) {
    this.elapsed += dt;
    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);
    this.camera.position.copy(camera.position);
    this.camera.quaternion.copy(camera.quaternion);

    // Smoothly lean in on the open grimoire (faster ease-out when putting it away)
    const zoomTarget = this.bookOpen ? 0.62 : 1;
    const zoomRate = this.bookOpen ? 6.5 : 8.5;
    this.zoom += (zoomTarget - this.zoom) * (1 - Math.exp(-zoomRate * dt));
    const tanHalfV = Math.max(this.authoredTanHalfH / camera.aspect, Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) * this.zoom;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanHalfV));
    this.camera.aspect = camera.aspect;
    this.camera.updateProjectionMatrix();

    // Advance one-shot state: fire key callback, check trimmed endAt, fade cleanly to rest
    let aimWeight = 0;
    const lookTilt = this.cameraPitch; // what the game took off the camera this frame
    this.cameraPitch = 0;
    let exitFade = null;
    const s = this.oneShot;
    if (s) {
      const t = s.action.time;
      if (s.at && t >= s.def.at) this.flush();
      if (s.aim) aimWeight = envelope(t, 0, s.def.at * 0.7, s.def.at, s.def.at + 0.35);
      if (s.name === 'pickup') this.cameraPitch = PICKUP_PITCH * envelope(t, 0.2, 0.67, 0.8, 1.30);
      const endAt = s.def.endAt ?? s.action.getClip().duration - s.def.fadeOut;
      if (t >= endAt) {
        this.flush();
        exitFade = s.def.fadeOut;
        this.oneShot = null;
      }
    }

    // Visibility of held objects, ladle, and grimoire (including separate turning-page meshes)
    const activeShot = this.oneShot;
    this.ladle.visible = activeShot?.name === 'stir';
    // The close clip counts while it still shows the book, on either twin (a twin never played
    // has no layer, hence no weight)
    const closingBook = this.twins.fp_book_close.some((a) => this.blend.raw(a) > 0.01 && a.time < BOOK_CLOSE_HIDE_AT);
    const showBook = this.bookOpen || activeShot?.name === 'bookOpen' || activeShot?.name === 'bookFlip' || closingBook;
    const showFlipPage = activeShot?.name === 'bookFlip' && activeShot.action.time < BOOK_FLIP_HIDE_AT;
    for (const m of this.bookStaticMeshes) m.visible = showBook;
    for (const m of this.bookFlipMeshes) m.visible = showFlipPage;
    // Held ingredient or potion: tucked away (a quick shrink, not a pop) while both hands hold the
    // grimoire or the ladle; a new one lands in the palm with a small overshoot
    const heldChild = this.socket.children[0] ?? null;
    if (heldChild !== this.heldChild) {
      this.heldChild = heldChild;
      if (heldChild) {
        this.heldPop.x = 0.35;
        this.heldPop.v = 0;
        // Keep async-loaded dressed props un-culled and shadowless in the viewmodel scene
        heldChild.traverse((o) => {
          if (o.isMesh) {
            o.frustumCulled = false;
            o.castShadow = o.receiveShadow = false;
          }
        });
      }
    }
    const stowed = showBook || this.ladle.visible;
    this.heldPop.k = stowed ? 900 : 420;
    this.heldPop.d = stowed ? 60 : 26;
    this.heldPop.step(stowed ? 0 : 1, dt);
    if (this.heldPop.x < 0) this.heldPop.x = this.heldPop.v = 0;
    this.socket.visible = this.heldPop.x > 0.02;

    // Resting locomotion / hold clip selection (with clean jump takeoff crossfade)
    if (!this.oneShot) {
      const rest = this.restClip(speed, running, grounded);
      const jumpTakeoff = rest === 'fp_jump' && this.wasGrounded;
      const fade = exitFade ?? (jumpTakeoff ? REST_FADES.fp_jump : REST_FADES[rest] ?? 0.18);
      this.play(rest, fade, { restart: jumpTakeoff });
    }

    // --- Peak-style procedural secondary motion ---------------------------------
    const verticalSpeed = motion?.verticalSpeed ?? 0;
    const strafe = motion?.strafe ?? 0;
    const readingScale = showBook ? 0.2 : 1;
    const stirringScale = this.ladle.visible ? 0.25 : 1;
    const motionScale = readingScale * stirringScale;

    // 1. Jump takeoff impulse, airborne float, and landing bounce
    if (this.wasGrounded && !grounded && verticalSpeed > 1.0) {
      this.landSpring.impulse(-0.42 * motionScale);
      this.landPitch.impulse(-0.22 * motionScale);
    } else if (!this.wasGrounded && grounded) {
      const impact = THREE.MathUtils.clamp(-this.prevVerticalSpeed * 0.08, 0.18, 0.72);
      this.landSpring.impulse(-impact * motionScale);
      this.landPitch.impulse(impact * 0.55 * motionScale);
    }
    this.wasGrounded = grounded;
    this.prevVerticalSpeed = verticalSpeed;
    const airTarget = grounded ? 0 : THREE.MathUtils.clamp(-verticalSpeed * 0.0045, -0.026, 0.024) * motionScale;
    const jumpY = softClamp(this.landSpring.step(airTarget, dt), 0.045);
    const jumpPitch = softClamp(this.landPitch.step(0, dt), 0.08);

    // 2. Idle breathing (subtle organic dual-frequency float)
    const speedFactor = THREE.MathUtils.clamp(speed / 2.2, 0, 1);
    const breathAmp = THREE.MathUtils.lerp(1, 0.35, speedFactor) * readingScale;
    const breathY = (Math.sin(this.elapsed * 2.1) * 0.0042 + Math.sin(this.elapsed * 1.05 + 0.7) * 0.0016) * breathAmp;
    const breathX = Math.cos(this.elapsed * 1.05) * 0.0018 * breathAmp;
    const breathPitch = Math.sin(this.elapsed * 2.1 - 0.4) * 0.007 * breathAmp;

    // 3. Walk / run bob + strafe banking
    const moving = speed > 0.15 && grounded && !showBook && !this.ladle.visible;
    const bobTarget = moving ? THREE.MathUtils.clamp(speed / 3.2, 0.25, 1) : 0;
    this.bobWeight += (bobTarget - this.bobWeight) * (1 - Math.exp(-9 * dt));
    if (this.bobWeight > 0.001) {
      this.bobPhase += dt * (running ? 10.6 : 6.2 + speed * 1.4);
    }
    // Empty-handed walk/run clips already swing the arms, so layer a light Peak figure-8 on top;
    // holding poses are static so give them a richer rhythmic carry bob
    const carryMult = this.held ? 0.017 : 0.0065;
    const bobAmp = this.bobWeight * carryMult;
    const bobX = Math.cos(this.bobPhase) * bobAmp;
    const bobY = -Math.abs(Math.sin(this.bobPhase)) * bobAmp * 1.15;
    const bobRoll = Math.cos(this.bobPhase) * bobAmp * 1.4;
    const bank = this.strafeBank.step(grounded ? THREE.MathUtils.clamp(strafe, -1, 1) * motionScale : 0, dt);

    // 4. Spring-damped look sway (arms lag behind camera rotation with weight). The pick-up tilt
    // (`lookTilt`, already taken off the camera by the game) is the arms' own move, not a look:
    // put it back so it doesn't kick the sway
    const lookPitch = camera.rotation.x + lookTilt;
    if (!this.hasPrevLook) {
      this.prevYaw = camera.rotation.y;
      this.prevPitch = lookPitch;
      this.hasPrevLook = true;
    }
    const dYaw = Math.atan2(Math.sin(camera.rotation.y - this.prevYaw), Math.cos(camera.rotation.y - this.prevYaw));
    const dPitch = lookPitch - this.prevPitch;
    this.prevYaw = camera.rotation.y;
    this.prevPitch = lookPitch;
    if (dt > 0) {
      const v = 1 - Math.exp(-dt / 0.07);
      this.lookVelocity.x += (dYaw / dt - this.lookVelocity.x) * v;
      this.lookVelocity.y += (-dPitch / dt - this.lookVelocity.y) * v;
    }
    const maxSway = 0.036 * readingScale;
    const swayTargetX = THREE.MathUtils.clamp(this.lookVelocity.x * 0.012 * readingScale, -maxSway, maxSway);
    const swayTargetY = THREE.MathUtils.clamp(this.lookVelocity.y * 0.011 * readingScale, -maxSway, maxSway);
    const swayTargetRoll = THREE.MathUtils.clamp(-this.lookVelocity.x * 0.022 * readingScale, -0.055 * readingScale, 0.055 * readingScale);
    const sx = this.swayX.step(swayTargetX, dt);
    const sy = this.swayY.step(swayTargetY, dt);
    const sRoll = this.swayRoll.step(swayTargetRoll, dt);

    // 5. Action-specific procedural accent (anticipation, impact surge, drink tilt, stir rhythm)
    const acc = actionAccent(this.oneShot, this._accent);

    // Combine offsets with safe near-plane clamps
    const px = THREE.MathUtils.clamp(breathX + bobX + sx - bank * 0.012 + acc.dx, -0.085, 0.085);
    const py = THREE.MathUtils.clamp(breathY + bobY + sy + jumpY + acc.dy, -0.085, 0.075);
    const pz = THREE.MathUtils.clamp(acc.dz, -0.065, 0.045);
    this.offset.position.set(px, py, pz);

    const rx = THREE.MathUtils.clamp(breathPitch + jumpPitch - sy * 0.9 + acc.rx, -0.22, 0.22);
    const ry = THREE.MathUtils.clamp(-sx * 0.8 + acc.ry, -0.18, 0.18);
    const rz = THREE.MathUtils.clamp(sRoll + bobRoll - bank * 0.038 + acc.rz, -0.22, 0.22);
    this.offset.quaternion.setFromEuler(_euler.set(rx, ry, rz, 'YXZ'));
    if (aimWeight > 0 && s?.aim) {
      _q.copy(this.offset.quaternion).multiply(s.aim);
      this.offset.quaternion.slerp(_q, aimWeight);
    }

    this._applyWeights(dt);
    this.mixer.update(dt);
    this.socket.scale.setScalar(Math.max(this.heldPop.x, 0.001));
    this.root.updateMatrixWorld(true);
    this._updateUpperArmBridges();
    if (this.ladle.parent !== this.grip) {
      this.ladle.matrix.copy(this.grip.matrixWorld);
      this.ladle.matrixWorldNeedsUpdate = true;
    }
  }

  /** Connect each forearm's open proximal rim down through its shoulder bone off-screen. */
  _updateUpperArmBridges() {
    if (!this.upperArmBridges.length) return;
    for (const { upper, fore, shaft, cap } of this.upperArmBridges) {
      // Exact proximal open rim of the forearm mesh (0.052m behind ForeArm origin along -Y)
      _v.set(0, -0.052, 0).applyMatrix4(fore.matrixWorld);
      this.offset.worldToLocal(_v);
      // Anchor well past the shoulder joint off the bottom of the frame
      _v2.set(0, -0.34, 0).applyMatrix4(upper.matrixWorld);
      this.offset.worldToLocal(_v2);
      cap.position.copy(_v);
      _v3.subVectors(_v, _v2);
      const len = _v3.length();
      if (len > 1e-4) {
        shaft.position.copy(_v2).addScaledVector(_v3, 0.5);
        shaft.scale.set(1, len, 1);
        shaft.quaternion.setFromUnitVectors(_y, _v3.multiplyScalar(1 / len));
        shaft.visible = cap.visible = true;
      } else {
        shaft.visible = cap.visible = false;
      }
    }
  }
}
