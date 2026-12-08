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
// (head/torso/legs triangles stripped via skin weights so nothing ever clips into the camera),
// paired with the Grimoire mesh & page animations from public/models/apprenti_fp.glb when
// reading recipes. Renders in its own scene after the world (depth cleared) with a fixed
// 75° V FOV (78° H floor), decoupled from Giant/Tiny/Speed world FOV surges.

/** Resting Mixamo clips mapped to mushy_33anims.glb. */
export const REST_CLIPS = {
  mushy_idle: { src: 'wheelbarrow idle' },
  mushy_walk: { src: 'Walking' },
  mushy_run: { src: 'Running' },
  mushy_jump: { src: 'Fast Run' },
  mushy_hold: { src: 'holding idle' },
  mushy_hold_potion: { src: 'holding idle' },
  mushy_hold_walk: { src: 'holding walk' },
};

/** One-shot actions: internal clip key, Mixamo source clip (or fp_book_* on grimoire), trim & key moment. */
export const ACTIONS = {
  grab: { clip: 'mushy_grab', src: 'Pick Fruit', startFrame: 66, endFrame: 96, timeScale: 1.35, at: 0.56 },
  pickup: { clip: 'mushy_pickup', src: 'pick fruit (2)', startFrame: 66, endFrame: 96, timeScale: 1.25, at: 0.56 },
  throw: { clip: 'mushy_throw', src: 'wheelbarrow dump', startFrame: 63, endFrame: 156, timeScale: 2.3, at: 1.5 },
  drink: { clip: 'mushy_drink', src: 'Drinking', startFrame: 54, endFrame: 150, timeScale: 1.8, at: 1.85 },
  stir: { clip: 'mushy_stir', src: 'watering', startFrame: 15, endFrame: 141, timeScale: 1.8, at: 1.5 },
  punch: { clip: 'mushy_punch', src: 'Punching', startFrame: null, endFrame: null, timeScale: 1.3, at: 0.62 },
  punchLeft: { clip: 'mushy_punch', src: 'Punching', startFrame: null, endFrame: null, timeScale: 1.3, at: 0.62 },
  bookOpen: { clip: 'fp_book_open', book: true, at: 1.1 },
  bookFlip: { clip: 'fp_book_flip', book: true, at: 1.0 },
  bookClose: { clip: 'fp_book_close', book: true, at: 1.33 },
};

/**
 * Per-state camera-space framing for the Mushy POV arms pivot (anchored at Mushy's shoulder
 * line y = 0.94 m so pitch rotates arms naturally up from off-screen shoulders).
 */
const POV_FRAME = {
  mushy_idle: { pos: [0.0, -0.1, 0.04], rotX: 1.06 },
  mushy_walk: { pos: [0.0, -0.1, 0.05], rotX: 0.88 },
  mushy_run: { pos: [0.0, -0.14, 0.06], rotX: 0.56 },
  mushy_jump: { pos: [0.0, -0.16, 0.08], rotX: 0.52 },
  mushy_hold: { pos: [-0.01, -0.05, 0.07], rotX: 1.24 },
  mushy_hold_potion: { pos: [-0.01, -0.05, 0.07], rotX: 1.24 },
  mushy_hold_walk: { pos: [-0.01, -0.08, 0.07], rotX: 1.08 },
  mushy_grab: { pos: [0.0, -0.1, 0.08], rotX: 0.42 },
  mushy_pickup: { pos: [0.0, -0.12, 0.11], rotX: 0.28 },
  mushy_drink: { pos: [0.06, -0.32, -0.2], rotX: 0.0 },
  mushy_punch: { pos: [-0.04, -0.18, 0.18], rotX: 0.28 },
  mushy_stir: { pos: [0.02, -0.14, 0.22], rotX: 0.46 },
  mushy_throw: { pos: [0.0, -0.18, 0.28], rotX: 0.22 },
};

/** Per-item POV palm fit so bulky ingredients & flasks sit cleanly in the curled right hand without clipping. */
const POV_HELD_FIT = {
  potion: { scale: 0.29, x: -0.008, y: -0.024, z: -0.006 },
  moonfin: { scale: 0.38, rotY: -0.35, rotZ: 0.08, x: -0.01, y: -0.004, z: -0.006 },
  marshfrog: { scale: 0.3, rotY: Math.PI * 0.82, x: -0.01, y: -0.002, z: -0.008 },
  skullcandle: { scale: 0.3, rotY: Math.PI * 0.85, x: -0.008, y: -0.012, z: -0.006 },
  amethyst: { scale: 0.27, rotY: 0.35, x: -0.012, y: -0.008, z: -0.008 },
  bluecap: { scale: 0.3, rotY: 0.1, x: -0.008, y: -0.01, z: -0.006 },
  crimsonroot: { scale: 0.36, rotY: 0.2, x: -0.006, y: -0.02, z: -0.004 },
  grovehoney: { scale: 0.29, rotY: 0.2, x: -0.01, y: -0.01, z: -0.008 },
  pumpkin: { scale: 0.29, rotY: 0.2, x: -0.01, y: -0.004, z: -0.008 },
};

const PAGES = ['Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack'];
const FADE = 0.2;
const PICKUP_PITCH = THREE.MathUtils.degToRad(8);
const MAX_AIM = THREE.MathUtils.degToRad(18);
const BASE_TAN_HALF_V = Math.tan(THREE.MathUtils.degToRad(75) / 2);
const AUTHORED_TAN_HALF_H = Math.tan(THREE.MathUtils.degToRad(78) / 2);
const SHOULDER_Y = 0.94;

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
    rig.position.set(0, -SHOULDER_Y, 0); // anchor shoulder height at armsPivot origin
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

    // Sockets pre-scaled to 1 m world units so lab.js props & ladle work 1:1 in metres
    const unitScale = 1 / (MUSHY_ARMATURE_SCALE * MUSHY_SCALE);
    const sockets = attachMushySockets(rig, { unitScale });
    this.rightHandSocket = sockets.handSocket;
    this.leftHandSocket = sockets.leftHandSocket;
    this.grip = sockets.gripSocket;

    /** Right palm carrier: held ingredient or potion mounts here (swaps to left hand during Drinking). */
    this.socket = new THREE.Object3D();
    this.socket.name = 'hand_R_socket_carrier';
    this.rightHandSocket.add(this.socket);

    // --- Grimoire rig from apprenti_fp.glb (only book + pages, old hands permanently hidden) ---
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
      if (key === 'mushy_jump') action.timeScale = 0.65;
      this.actions[key] = action;
    }

    const seenClips = new Set();
    for (const def of Object.values(ACTIONS)) {
      if (def.book || seenClips.has(def.clip)) continue;
      seenClips.add(def.clip);
      const src = mushyByName.get(def.src);
      if (!src) continue;
      const clip = prepareMushyClip(src, {
        name: def.clip,
        startFrame: def.startFrame,
        endFrame: def.endFrame,
      });
      const action = this.mixer.clipAction(clip);
      action.timeScale = def.timeScale ?? 1;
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
      const f = POV_FRAME[clipName] ?? POV_FRAME.mushy_idle;
      this.armsPivot.position.fromArray(f.pos);
      this.armsPivot.rotation.set(f.rotX, 0, 0);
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

    // Socket rotation that keeps a held object upright on screen in each resting pose
    this.socket.userData.upright = {};
    for (const [kind, clip] of [
      ['ingredient', 'mushy_hold'],
      ['potion', 'mushy_hold_potion'],
    ]) {
      const action = this.actions[clip];
      if (!action) continue;
      setFrame(clip);
      action.reset().play();
      action.time = 0.4;
      this.mixer.update(0);
      this.root.updateMatrixWorld(true);
      this.socket.userData.upright[kind] = this.rightHandSocket.getWorldQuaternion(new THREE.Quaternion()).invert();
      action.stop();
    }

    // Fit held ingredients and potions cleanly inside Mushy's curled palm (called by lab.js showHeld)
    this.socket.userData.fitHeld = (mesh, kind, id) => {
      const fit =
        kind === 'potion'
          ? POV_HELD_FIT.potion
          : (POV_HELD_FIT[id] ?? { scale: 0.3, x: -0.01, y: -0.01, z: -0.006 });
      const upright = this.socket.userData.upright?.[kind];
      if (upright) mesh.quaternion.copy(upright);
      mesh.position.set(fit.x ?? 0, fit.y ?? -0.01, fit.z ?? 0);
      if (upright) mesh.position.applyQuaternion(upright);
      if (fit.rotY || fit.rotZ) {
        mesh.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, fit.rotY ?? 0, fit.rotZ ?? 0)));
      }
      mesh.scale.setScalar(fit.scale);
    };

    // Left-hand upright offset for Drinking so the flask stays upright while lifted to the mouth
    this.drinkSocketRot = new THREE.Quaternion();
    if (this.actions.mushy_drink) {
      setFrame('mushy_drink');
      const dAct = this.actions.mushy_drink;
      dAct.reset().play();
      dAct.time = 1.2;
      this.mixer.update(0);
      this.root.updateMatrixWorld(true);
      const rightUpright = this.socket.userData.upright.potion ?? new THREE.Quaternion();
      const leftUpright = this.leftHandSocket.getWorldQuaternion(new THREE.Quaternion()).invert();
      // socket.quaternion * rightUpright ≈ leftUpright -> socket.quaternion = leftUpright * rightUpright^-1
      this.drinkSocketRot.copy(leftUpright).multiply(rightUpright.clone().invert());
      dAct.stop();
    }

    // Ladle, shown only while stirring: grip_R holds it in a hammer grip, bowl down in the cauldron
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
    if (this.actions.mushy_stir) {
      setFrame('mushy_stir');
      const stir = this.actions.mushy_stir;
      stir.reset().play();
      stir.time = ACTIONS.stir.at;
      this.mixer.update(0);
      this.root.updateMatrixWorld(true);
      this.stirBowl.copy(bowl.getWorldPosition(new THREE.Vector3()));
      stir.stop();
    }

    // Initialize into idle
    setFrame('mushy_idle');
    this.play('mushy_idle', 0);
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
    const prev = this.current;
    // Preserve exact timeScale when blending out of one-shots into long resting loops (no time warp)
    const warp = prev?.loop === THREE.LoopRepeat && next.loop === THREE.LoopRepeat;
    next.reset().play();
    if (prev) next.crossFadeFrom(prev, fade, warp);
    this.current = next;
    return next;
  }

  /** What the right hand holds between actions; sets the resting pose. */
  setHeld(kind) {
    this.held = kind;
  }

  /**
   * Play a one-shot action.
   * @param {'grab' | 'pickup' | 'throw' | 'drink' | 'stir' | 'punch' | 'bookOpen' | 'bookFlip' | 'bookClose'} name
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
      if (prev && prev !== action) action.crossFadeFrom(prev, FADE * 0.6, false);
      this.currentBook = action;
    } else {
      const prev = this.current;
      action.reset().play();
      if (prev && prev !== action) action.crossFadeFrom(prev, FADE * 0.6, false);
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
    if (this.held === 'ingredient') return speed > 0.3 ? 'mushy_hold_walk' : 'mushy_hold';
    if (this.held === 'potion') return speed > 0.3 ? 'mushy_hold_walk' : 'mushy_hold_potion';
    if (!grounded) return 'mushy_jump';
    if (speed > 0.3) return running ? 'mushy_run' : 'mushy_walk';
    return 'mushy_idle';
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

    // One-shot & Grimoire visibility
    this.ladle.visible = this.oneShot?.name === 'stir';
    const isBookOneShot = !!this.oneShot?.def.clip.startsWith('fp_book');
    const isBookRest = !this.oneShot && this.bookOpen;
    const closing = this.actions.fp_book_close;
    const isBookClosing = !this.oneShot && closing?.isRunning() && closing.getEffectiveWeight() > 0 && closing.time < 1.33;
    const book = isBookOneShot || isBookRest || isBookClosing;
    for (const m of this.bookMeshes) m.visible = book;
    this.model.visible = !book;
    this.socket.visible = !book && this.oneShot?.name !== 'stir';

    // Swap held potion smoothly onto the left hand while Drinking plays (left-handed Mixamo clip)
    const drinking = this.oneShot?.name === 'drink';
    const wantParent = drinking ? this.leftHandSocket : this.rightHandSocket;
    if (this.socket.parent !== wantParent) {
      wantParent.add(this.socket);
      if (drinking) this.socket.quaternion.copy(this.drinkSocketRot);
      else this.socket.quaternion.identity();
    }

    let aimWeight = 0;
    this.cameraPitch = 0;
    const s = this.oneShot;
    if (s) {
      const t = s.action.time;
      const dur = s.action.getClip().duration;
      const ts = Math.max(s.action.timeScale, 0.1);
      if (s.at && t >= s.def.at) this.flush();
      if (s.aim) {
        aimWeight = envelope(t, 0, s.def.at * 0.65, s.def.at, Math.min(dur * 0.92, s.def.at + 0.42));
      }
      if (s.name === 'pickup') {
        this.cameraPitch = PICKUP_PITCH * envelope(t, 0, s.def.at * 0.7, s.def.at * 1.1, dur * 0.92);
      }
      if (t >= dur - Math.min(FADE * ts, dur * 0.22)) {
        this.flush();
        this.oneShot = null;
      }
    }

    let activeClip = this.oneShot ? this.oneShot.def.clip : null;
    if (!this.oneShot) {
      const rest = this.restClip(speed, running, grounded);
      if (rest === 'mushy_jump' && this.wasGrounded) this.current = null;
      this.play(rest);
      activeClip = rest;
    }
    this.wasGrounded = grounded;

    // Smoothly interpolate camera-space POV framing for the active Mixamo state (never snap)
    const frame = POV_FRAME[activeClip] ?? POV_FRAME.mushy_idle;
    const fk = 1 - Math.exp(-7.5 * Math.max(dt, 0));
    _targetPos.fromArray(frame.pos);
    this.armsPivot.position.lerp(_targetPos, fk);
    this.armsPivot.rotation.x += (frame.rotX - this.armsPivot.rotation.x) * fk;

    // Subtle walk bob + look sway (arms lag behind mouse motion)
    this.bobPhase += dt * (speed > 0.1 && grounded ? 3 + speed * 2.2 : 0);
    const bobAmp = this.held ? Math.min(speed, 4) * 0.005 : 0;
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
    const maxSway = 0.038;
    this.sway.x += (THREE.MathUtils.clamp(this.lookVelocity.x * 0.012, -maxSway, maxSway) - this.sway.x) * k;
    this.sway.y += (THREE.MathUtils.clamp(this.lookVelocity.y * 0.012, -maxSway, maxSway) - this.sway.y) * k;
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
