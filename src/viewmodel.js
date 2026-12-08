import * as THREE from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { dress } from './assets.js';
import {
  MUSHY_ARMATURE_SCALE,
  MUSHY_SCALE,
  attachMushySockets,
  createMushyMaterial,
  filterArmsOnlyGeometry,
  normalizeMushyArmature,
  prepareMushyClip,
} from './mushy.js';

// First-person POV arms: real animated arms + hands from public/models/mushy_33anims.glb
// (14 authored game_* clips @ 30 fps, zero horizontal root motion, native hand_R_socket /
// grip_R / hand_L_socket bones, head/torso/legs triangles stripped via skin weights), paired
// with the Grimoire mesh & page animations from public/models/apprenti_fp.glb while Mushy's
// hands hold the lower corners with game_book_hold. Renders in its own scene after the world
// (depth cleared) with a fixed 75° V FOV (78° H floor), decoupled from Giant/Tiny/Speed surges.

/** Resting / looping clips mapped directly to the authored game_* clips in mushy_33anims.glb. */
export const REST_CLIPS = {
  game_idle: { src: 'game_idle' },
  game_walk: { src: 'game_walk' },
  game_run: { src: 'game_run' },
  game_jump: { src: 'game_jump', loopOnce: true },
  game_hold: { src: 'game_hold' },
  game_hold_potion: { src: 'game_hold' },
  game_hold_walk: { src: 'game_hold_walk' },
  game_book_hold: { src: 'game_book_hold' },
};

/** One-shot actions: internal clip key, authored game_* source clip (or fp_book_* on grimoire) & key moment. */
export const ACTIONS = {
  grab: { clip: 'game_grab', src: 'game_grab', timeScale: 1.0, at: 0.32 },
  pickup: { clip: 'game_pickup', src: 'game_pickup', timeScale: 1.0, at: 0.42 },
  throw: { clip: 'game_throw', src: 'game_throw', timeScale: 1.0, at: 0.35 },
  drink: { clip: 'game_drink', src: 'game_drink', timeScale: 1.0, at: 0.90 },
  stir: { clip: 'game_stir', src: 'game_stir', timeScale: 1.0, at: 0.75 },
  punch: { clip: 'game_punch_R', src: 'game_punch_R', timeScale: 1.0, at: 0.22 },
  punchLeft: { clip: 'game_punch_L', src: 'game_punch_L', timeScale: 1.0, at: 0.22 },
  bookOpen: { clip: 'fp_book_open', book: true, at: 1.1 },
  bookFlip: { clip: 'fp_book_flip', book: true, at: 1.0 },
  bookClose: { clip: 'fp_book_close', book: true, at: 1.33 },
};

// Unified Blender-authored POVCam baseline:
// In Blender, POVCam sits at (0, -0.0145, 0.0810) pitched down -atan(0.23) (-12.95 deg) at 75 deg VFOV.
// Mapping that exact camera offset into Three.js camera space gives one consistent transform across all
// 13 gameplay clips with zero jarring jumps between idle, walk, run, hold, drink, punch, and stir.
const POV_RIG_Y = 0.081 * MUSHY_SCALE;
const POV_RIG_Z = 0.0145 * MUSHY_SCALE;
const POV_BASE_ROTX = Math.atan(0.23);

const UNIFIED_POV = { pos: [0, 0, 0], rotX: POV_BASE_ROTX, scale: 1 };

/** Per-state camera-space framing for the Mushy POV arms pivot. */
const POV_FRAME = {
  game_idle: UNIFIED_POV,
  game_walk: UNIFIED_POV,
  game_run: UNIFIED_POV,
  game_jump: UNIFIED_POV,
  game_hold: UNIFIED_POV,
  game_hold_potion: UNIFIED_POV,
  game_hold_walk: UNIFIED_POV,
  game_grab: UNIFIED_POV,
  game_pickup: UNIFIED_POV,
  game_throw: UNIFIED_POV,
  game_drink: UNIFIED_POV,
  game_stir: { pos: [0.02, -0.06, -0.22], rotX: POV_BASE_ROTX + 0.62, scale: 1 },
  game_punch_R: UNIFIED_POV,
  game_punch_L: UNIFIED_POV,
  // Align Mushy's two hands onto the lower-left and lower-right corners of apprenti_fp.glb's Grimoire
  game_book_hold: { pos: [0.014, -0.028, -0.105], rotX: POV_BASE_ROTX, scale: 1.18 },
};

/** Per-ingredient / potion calibration in native hand_R_socket (+Y straight out of palm, 1 m units). */
const HELD_CALIBRATION = {
  potion: { scale: 0.27, y: -0.014 },
  amethyst: { scale: 0.22, rotY: 0.35, y: -0.01 },
  bluecap: { scale: 0.3, rotY: 0.0, y: -0.01 },
  crimsonroot: { scale: 0.3, rotY: 0.2, y: -0.01 },
  grovehoney: { scale: 0.28, rotY: 0.2, y: -0.01 },
  pumpkin: { scale: 0.3, rotY: 0.2, y: -0.01 },
  skullcandle: { scale: 0.28, rotY: Math.PI * 0.85, y: -0.01 },
  marshfrog: { scale: 0.3, rotY: Math.PI * 0.82, y: -0.01 },
  moonfin: { scale: 0.38, rotY: -0.35, rotZ: 0.08, y: -0.008 },
};

const PAGES = ['Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack'];
const FADE = 0.16;
const PICKUP_PITCH = THREE.MathUtils.degToRad(22);
const MAX_AIM = THREE.MathUtils.degToRad(28);
const BASE_TAN_HALF_V = Math.tan(THREE.MathUtils.degToRad(75) / 2);
const AUTHORED_TAN_HALF_H = Math.tan(THREE.MathUtils.degToRad(78) / 2);

/** Fixed POV vertical FOV (deg): 75° base with 78° horizontal floor, independent of world FOV surges. */
export function viewmodelFov(aspect, zoom = 1) {
  const tanHalfV = Math.max(AUTHORED_TAN_HALF_H / Math.max(aspect, 0.1), BASE_TAN_HALF_V) * zoom;
  return THREE.MathUtils.radToDeg(2 * Math.atan(tanHalfV));
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _inv = new THREE.Quaternion();
const _x = new THREE.Vector3(1, 0, 0);
const _targetPos = new THREE.Vector3();
const _targetScale = new THREE.Vector3();

/** 0 before `a`, 1 between `b` and `c`, 0 after `d`, smooth in between. */
export function envelope(t, a, b, c, d) {
  if (t <= a || t >= d) return 0;
  if (t < b) return THREE.MathUtils.smoothstep(t, a, b);
  if (t > c) return 1 - THREE.MathUtils.smoothstep(t, c, d);
  return 1;
}

export class Viewmodel {
  /**
   * @param {{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }} mushyGltf mushy_33anims.glb
   * @param {{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }} bookGltf apprenti_fp.glb (Grimoire & pages)
   */
  constructor(mushyGltf, bookGltf) {
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffeedd, 0x6a5a80, 1.8));
    const key = new THREE.DirectionalLight(0xfff0dd, 1.6);
    key.position.set(1, 2, 1);
    this.scene.add(key);

    this.root = new THREE.Group(); // follows the game camera
    this.scene.add(this.root);
    this.offset = new THREE.Group(); // bob, sway and reach aim, in camera space
    this.root.add(this.offset);

    // --- Mushy POV arms rig (arms + hands + fingers only, zero head/torso/legs) ---
    this.armsPivot = new THREE.Group();
    this.offset.add(this.armsPivot);

    const rig = cloneSkinned(mushyGltf.scene);
    normalizeMushyArmature(rig);
    rig.scale.setScalar(MUSHY_SCALE);
    rig.rotation.y = Math.PI; // Mushy faces +Z; turn to face -Z (FPS camera look dir)
    rig.position.set(0, -POV_RIG_Y, POV_RIG_Z); // exact Blender POVCam anchor
    rig.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = false;
      o.frustumCulled = false;
      if (o.isSkinnedMesh) {
        o.geometry = filterArmsOnlyGeometry(o, 0.85);
      }
      o.material = createMushyMaterial(o.material, { pov: true });
    });
    this.armsPivot.add(rig);
    this.model = rig;

    // Native GLB socket bones (hand_R_socket, hand_L_socket, grip_R) with 1 m child mounts
    const unitScale = 1 / (MUSHY_ARMATURE_SCALE * MUSHY_SCALE);
    const sockets = attachMushySockets(rig, { unitScale });
    this.rightHandSocket = sockets.handSocket;
    this.leftHandSocket = sockets.leftHandSocket;
    this.gripSocket = sockets.gripSocket;
    this.rightHandMount = sockets.handMount;
    this.grip = sockets.gripMount;

    /** Right palm carrier: held ingredients and potions stay on hand_R_socket even during game_drink. */
    this.socket = new THREE.Object3D();
    this.socket.name = 'hand_R_socket_carrier';
    this.rightHandMount.add(this.socket);

    // Native hand_R_socket already points +Y straight out of the palm cradle: keep identity upright
    // and calibrate per-item scale & palm seating so crystals and flasks never clip Mushy's fingers.
    this.socket.userData.upright = {
      ingredient: new THREE.Quaternion(),
      potion: new THREE.Quaternion(),
    };
    this.socket.userData.fitHeld = (mesh, kind, id) => {
      const cal = kind === 'potion' ? HELD_CALIBRATION.potion : HELD_CALIBRATION[id] ?? { scale: 0.34, y: 0.004 };
      mesh.quaternion.identity();
      if (cal.rotY || cal.rotZ) {
        mesh.quaternion.setFromEuler(new THREE.Euler(0, cal.rotY ?? 0, cal.rotZ ?? 0));
      }
      mesh.scale.setScalar(cal.scale);
      mesh.position.set(0, cal.y ?? 0.004, 0);
    };

    // --- Grimoire rig from apprenti_fp.glb (only book + pages, legacy hands permanently hidden) ---
    const steps = new Uint8Array([140, 200, 255]);
    const gradientMap = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
    gradientMap.minFilter = gradientMap.magFilter = THREE.NearestFilter;
    gradientMap.needsUpdate = true;

    this.bookModel = bookGltf.scene;
    this.bookModel.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = false;
      o.frustumCulled = false;
      o.material = new THREE.MeshToonNodeMaterial({ color: o.material.color, gradientMap });
      if (o.name === 'Apprenti_FP_Mains') o.visible = false;
    });
    /** Grimoire page materials by mesh name; their `map` is a page canvas (see main.js). */
    this.pageMaterials = Object.fromEntries(PAGES.map((n) => [n, this.bookModel.getObjectByName(n).material]));
    for (const m of Object.values(this.pageMaterials)) m.color.set(0xffffff);
    this.bookMeshes = ['Grimoire', ...PAGES].map((n) => this.bookModel.getObjectByName(n)).filter(Boolean);
    for (const m of this.bookMeshes) m.visible = false;
    this.offset.add(this.bookModel);

    this.bookOpen = false;
    this.zoom = 1; // arms camera zoom, < 1 while reading

    // Own camera with a fixed base FOV (75° V, 78° H floor), decoupled from dynamic world FOV
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 10);

    // --- Mixers & clips ---
    this.mixer = new THREE.AnimationMixer(rig);
    this.bookMixer = new THREE.AnimationMixer(this.bookModel);
    const mushyByName = new Map(mushyGltf.animations.map((c) => [c.name, c]));
    this.actions = {};

    for (const [key, def] of Object.entries(REST_CLIPS)) {
      const src = mushyByName.get(def.src);
      if (!src) continue;
      const clip = prepareMushyClip(src, { name: key });
      const action = this.mixer.clipAction(clip);
      action.timeScale = 1.0;
      if (def.loopOnce) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions[key] = action;
    }

    const seenClips = new Set();
    for (const def of Object.values(ACTIONS)) {
      if (def.book || seenClips.has(def.clip)) continue;
      seenClips.add(def.clip);
      const src = mushyByName.get(def.src);
      if (!src) continue;
      const clip = prepareMushyClip(src, { name: def.clip });
      const action = this.mixer.clipAction(clip);
      action.timeScale = def.timeScale ?? 1.0;
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      this.actions[def.clip] = action;
    }

    for (const c of bookGltf.animations) {
      if (!c.name.startsWith('fp_book')) continue;
      const action = this.bookMixer.clipAction(c);
      if (c.name !== 'fp_book_idle') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions[c.name] = action;
    }

    this.current = null;
    this.currentBook = null;
    this.held = null; // null | 'ingredient' | 'potion'
    this.oneShot = null; // { name, def, action, aim: Quaternion | null, at: callback | null }
    this.punchLeft = false;
    this.wasGrounded = true;
    this.cameraPitch = 0;

    // Helper to apply a state's POV framing immediately during startup measurements
    const setFrame = (clipName) => {
      const f = POV_FRAME[clipName] ?? UNIFIED_POV;
      this.armsPivot.position.fromArray(f.pos);
      this.armsPivot.rotation.set(f.rotX, 0, 0);
      this.armsPivot.scale.setScalar(f.scale ?? 1);
    };

    // Where the right palm is at each reach's closing frame, to aim it at the real object
    this.reachDir = {};
    for (const name of ['grab', 'pickup']) {
      const def = ACTIONS[name];
      const action = this.actions[def.clip];
      if (!action) continue;
      setFrame(def.clip);
      action.reset().play();
      action.time = def.at;
      this.mixer.update(0);
      this.root.updateMatrixWorld(true);
      const p = this.socket.getWorldPosition(new THREE.Vector3());
      if (p.lengthSq() > 1e-6) this.reachDir[name] = p.normalize();
      action.stop();
    }

    // Ladle, shown only while stirring: native grip_R holds it in a hammer grip (+Y thumb up, -Y down)
    this.ladle = new THREE.Group();
    const wood = new THREE.MeshStandardNodeMaterial({ color: 0x8d5a3b, roughness: 0.8 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.7, 8), wood);
    handle.position.y = -0.22;
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), wood);
    bowl.position.y = -0.57;
    this.ladle.add(handle, bowl);
    dress(this.ladle, 'ladle');
    this.ladle.visible = false;
    this.grip.add(this.ladle); // until addLadleTo, for the stirBowl measurement below
    this.ladleBowl = bowl;

    // Where the bowl sits in camera space mid-stir so main.js lines the player up with the cauldron
    this.stirBowl = new THREE.Vector3(0, -0.55, -0.6);
    if (this.actions.game_stir) {
      setFrame('game_stir');
      const stir = this.actions.game_stir;
      stir.reset().play();
      stir.time = ACTIONS.stir.at;
      this.mixer.update(0);
      this.root.updateMatrixWorld(true);
      this.stirBowl.copy(bowl.getWorldPosition(new THREE.Vector3()));
      stir.stop();
    }

    // Initialize into idle
    setFrame('game_idle');
    this.play('game_idle', 0);
    this.mixer.update(0);

    this.bobPhase = 0;
    this.sway = new THREE.Vector2();
    this.lookVelocity = new THREE.Vector2();
    this.prevYaw = 0;
    this.prevPitch = 0;
  }

  play(clip, fade = FADE) {
    const next = this.actions[clip];
    if (!next) return null;
    if (clip.startsWith('fp_book')) {
      if (next === this.currentBook) return next;
      next.reset().play();
      if (this.currentBook) next.crossFadeFrom(this.currentBook, fade, true);
      this.currentBook = next;
      return next;
    }
    if (next === this.current) return next;
    next.reset().play();
    if (this.current) next.crossFadeFrom(this.current, fade, true);
    this.current = next;
    return next;
  }

  /** What the right hand holds between actions; sets the resting pose. */
  setHeld(kind) {
    this.held = kind;
  }

  /**
   * Play a one-shot action.
   * @param {'grab' | 'pickup' | 'throw' | 'drink' | 'stir' | 'punch' | 'punchLeft' | 'bookOpen' | 'bookFlip' | 'bookClose'} name
   * @param {{ target?: THREE.Vector3, at?: () => void }} [opts]
   */
  act(name, { target = null, at = null } = {}) {
    if (name === 'punch') {
      name = this.punchLeft ? 'punchLeft' : 'punch';
      this.punchLeft = !this.punchLeft;
    }
    this.flush(); // a pending callback of a cut-short action still runs
    this.onAct?.(name); // other players see it on the full body
    const def = ACTIONS[name];
    const isBook = !!def.clip.startsWith('fp_book');
    if (!isBook) {
      // Any non-book action cleanly exits reading mode and stops any lingering close clip
      if (this.bookOpen) {
        this.bookOpen = false;
        this.zoom = 1;
      }
      this.actions.fp_book_close?.stop();
    }
    const action = this.actions[def.clip];
    if (!action) return;
    if (isBook) {
      const prev = this.currentBook;
      action.reset().play();
      if (prev && prev !== action) action.crossFadeFrom(prev, FADE * 0.6, true);
      this.currentBook = action;
    } else {
      const prev = this.current;
      action.reset().play();
      if (prev && prev !== action) action.crossFadeFrom(prev, FADE * 0.6, true);
      this.current = action;
    }
    this.oneShot = { name, def, action, aim: target ? this.aimAt(name, target) : null, at };
  }

  /** Rotation of the arms (camera space) that moves the palm's closing point onto `target`. */
  aimAt(name, target) {
    const from = this.reachDir[name];
    if (!from) return null;
    _inv.copy(this.root.quaternion).invert();
    _v.copy(target).sub(this.root.position).applyQuaternion(_inv);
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

  /** Move the ladle into the world scene (see constructor). */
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
    this.zoom = 1;
    this.act('bookClose');
  }

  /** Turn the right page over; `landed` runs on the frame the turning page settles. */
  flipPage(landed) {
    if (this.bookOpen) this.act('bookFlip', { at: landed });
  }

  /** Resting clip for the current state. */
  restClip(speed, running, grounded) {
    if (this.bookOpen) return 'fp_book_idle';
    if (this.held === 'ingredient') return speed > 0.3 ? 'game_hold_walk' : 'game_hold';
    if (this.held === 'potion') return speed > 0.3 ? 'game_hold_walk' : 'game_hold_potion';
    if (!grounded) return 'game_jump';
    if (speed > 0.3) return running ? 'game_run' : 'game_walk';
    return 'game_idle';
  }

  /**
   * @param {THREE.Camera} camera
   * @param {number} dt
   * @param {number} speed horizontal speed (m/s)
   * @param {boolean} grounded
   * @param {boolean} running
   */
  update(camera, dt, speed, grounded, running) {
    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);
    this.camera.position.copy(camera.position);
    this.camera.quaternion.copy(camera.quaternion);

    // Lean in on the open grimoire; keep FOV independent of world camera.fov surges
    this.zoom += ((this.bookOpen ? 0.62 : 1) - this.zoom) * (1 - Math.exp(-6 * dt));
    this.camera.fov = viewmodelFov(camera.aspect, this.zoom);
    this.camera.aspect = camera.aspect;
    this.camera.updateProjectionMatrix();

    // One-shot & Grimoire visibility (Mushy's POV arms stay visible and hold the open Grimoire!)
    this.ladle.visible = this.oneShot?.name === 'stir';
    const isBookOneShot = !!this.oneShot?.def.clip.startsWith('fp_book');
    const isBookRest = !this.oneShot && this.bookOpen;
    const closing = this.actions.fp_book_close;
    const isBookClosing = !this.oneShot && closing?.isRunning() && closing.getEffectiveWeight() > 0 && closing.time < 1.33;
    const book = isBookOneShot || isBookRest || isBookClosing;
    for (const m of this.bookMeshes) m.visible = book;
    this.model.visible = true;
    this.socket.visible = !book && this.oneShot?.name !== 'stir';

    let aimWeight = 0;
    this.cameraPitch = 0;
    const s = this.oneShot;
    if (s) {
      const t = s.action.time;
      if (s.at && t >= s.def.at) this.flush();
      if (s.aim) aimWeight = envelope(t, 0, s.def.at * 0.7, s.def.at, s.def.at + 0.32);
      if (s.name === 'pickup') this.cameraPitch = PICKUP_PITCH * envelope(t, 0.08, 0.32, 0.56, 0.84);
      const dur = s.action.getClip().duration;
      const ts = Math.max(s.action.timeScale, 0.1);
      if (t >= dur - Math.min(FADE * ts, dur * 0.2)) {
        this.flush();
        this.oneShot = null;
      }
    }

    let activeClip = this.oneShot ? this.oneShot.def.clip : null;
    if (!this.oneShot) {
      const rest = this.restClip(speed, running, grounded);
      if (rest === 'game_jump' && this.wasGrounded) this.current = null;
      this.play(rest);
      activeClip = rest;
    }
    // Keep Mushy's POV arms holding the open/flipping/closing Grimoire via game_book_hold
    if (book) {
      this.play('game_book_hold');
      activeClip = 'game_book_hold';
    }
    this.wasGrounded = grounded;

    // Smoothly interpolate camera-space POV framing (unified across gameplay, aligned for Grimoire)
    const frame = POV_FRAME[activeClip] ?? UNIFIED_POV;
    const fk = dt > 0 ? 1 - Math.exp(-10 * dt) : 1;
    _targetPos.fromArray(frame.pos);
    this.armsPivot.position.lerp(_targetPos, fk);
    this.armsPivot.rotation.x += (frame.rotX - this.armsPivot.rotation.x) * fk;
    const fs = frame.scale ?? 1;
    _targetScale.set(fs, fs, fs);
    this.armsPivot.scale.lerp(_targetScale, fk);

    // Subtle walk bob + look sway (arms lag behind mouse motion)
    this.bobPhase += dt * (speed > 0.1 && grounded ? 3 + speed * 2.2 : 0);
    const bobAmp = this.held && !book ? Math.min(speed, 4) * 0.004 : 0;
    const dYaw = Math.atan2(Math.sin(camera.rotation.y - this.prevYaw), Math.cos(camera.rotation.y - this.prevYaw));
    const dPitch = camera.rotation.x - this.prevPitch;
    this.prevYaw = camera.rotation.y;
    this.prevPitch = camera.rotation.x;
    if (dt > 0) {
      const v = 1 - Math.exp(-dt / 0.08);
      this.lookVelocity.x += (dYaw / dt - this.lookVelocity.x) * v;
      this.lookVelocity.y += (-dPitch / dt - this.lookVelocity.y) * v;
    }
    const k = 1 - Math.exp(-8 * dt);
    const maxSway = book ? 0.018 : 0.032;
    this.sway.x += (THREE.MathUtils.clamp(this.lookVelocity.x * 0.01, -maxSway, maxSway) - this.sway.x) * k;
    this.sway.y += (THREE.MathUtils.clamp(this.lookVelocity.y * 0.01, -maxSway, maxSway) - this.sway.y) * k;
    this.offset.position.set(
      Math.cos(this.bobPhase) * bobAmp + this.sway.x,
      -Math.abs(Math.sin(this.bobPhase)) * bobAmp + this.sway.y,
      0
    );
    this.offset.quaternion.identity();
    if (aimWeight > 0) this.offset.quaternion.slerp(s.aim, aimWeight);

    this.mixer.update(dt);
    this.bookMixer.update(dt);
    this.root.updateMatrixWorld(true);
    if (this.ladle.parent !== this.grip) {
      this.ladle.matrix.copy(this.grip.matrixWorld);
      this.ladle.matrixWorldNeedsUpdate = true;
    }
  }
}
