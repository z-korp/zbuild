import * as THREE from 'three/webgpu';
import { dress } from './assets.js';

// First-person arms: public/models/apprenti_fp.glb (README in preview/characters/3d on the
// characters branch). The model is authored in camera space (origin at the eye, looking down
// -Z), so it sits on a group that copies the game camera. The player never steers the arms:
// a key or click starts an action and its clip plays by itself, with the reach turned toward
// the object being taken. The arms render in their own scene after the world (depth cleared),
// so they never clip into walls.

/** One-shot actions: clip, and the time (s) of the moment that matters in it. */
const ACTIONS = {
  grab: { clip: 'fp_grab', at: 0.43 }, // hand closes on the object
  pickup: { clip: 'fp_pickup_ground', at: 0.53 }, // hand closes on the ground
  throw: { clip: 'fp_throw', at: 0.47 }, // release
  drink: { clip: 'fp_drink', at: 1.1 }, // vial emptied
  stir: { clip: 'fp_stir', at: 0.8 },
  punch: { clip: 'fp_punch', at: 0.2 },
  punchLeft: { clip: 'fp_punch_left', at: 0.2 },
  bookOpen: { clip: 'fp_book_open', at: 1.1 }, // grimoire open
  bookFlip: { clip: 'fp_book_flip', at: 1.0 }, // frame 30: the turning page has landed
  bookClose: { clip: 'fp_book_close', at: 1.33 }, // frame 40: out of frame
};
const PAGES = ['Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack'];
const FADE = 0.18;
const PICKUP_PITCH = THREE.MathUtils.degToRad(25);
const MAX_AIM = THREE.MathUtils.degToRad(30);

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _inv = new THREE.Quaternion();
const _x = new THREE.Vector3(1, 0, 0);
const _eul = new THREE.Euler(0, 0, 0, 'YXZ');
const _swayQ = new THREE.Quaternion();

/** 0 before `a`, 1 between `b` and `c`, 0 after `d`, smooth in between. */
function envelope(t, a, b, c, d) {
  if (t <= a || t >= d) return 0;
  if (t < b) return THREE.MathUtils.smoothstep(t, a, b);
  if (t > c) return 1 - THREE.MathUtils.smoothstep(t, c, d);
  return 1;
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
    this.offset = new THREE.Group(); // bob, sway and reach aim, in camera space
    this.root.add(this.offset);

    const model = gltf.scene;
    // Flat toon skin, as in Blender: 3 constant light levels
    const steps = new Uint8Array([140, 200, 255]);
    const gradientMap = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
    gradientMap.minFilter = gradientMap.magFilter = THREE.NearestFilter;
    gradientMap.needsUpdate = true;
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = false;
      o.frustumCulled = false;
      // Toon for the skin and the grimoire; each page gets its own material for its canvas
      o.material = new THREE.MeshToonNodeMaterial({ color: o.material.color, gradientMap });
    });
    /** Grimoire page materials by mesh name; their `map` is a page canvas (see main.js). */
    this.pageMaterials = Object.fromEntries(PAGES.map((n) => [n, model.getObjectByName(n).material]));
    for (const m of Object.values(this.pageMaterials)) m.color.set(0xffffff);
    this.bookMeshes = ['Grimoire', 'Grimoire_PageL', 'Grimoire_PageR'].map((n) => model.getObjectByName(n));
    this.flipMeshes = ['Grimoire_PageFlip', 'Grimoire_PageFlipBack'].map((n) => model.getObjectByName(n));
    for (const m of [...this.bookMeshes, ...this.flipMeshes]) if (m) m.visible = false;
    this.bookOpen = false;
    this.zoom = 1; // arms camera zoom, < 1 while reading
    this.offset.add(model);
    this.model = model;

    /** Right palm: the held ingredient or potion hangs here. */
    this.socket = model.getObjectByName('hand_R_socket');

    // Own camera with the authored 78° horizontal field of view, so narrow windows don't crop the arms
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 10);
    this.authoredTanHalfH = Math.tan(THREE.MathUtils.degToRad(78) / 2);

    this.mixer = new THREE.AnimationMixer(model);
    this.actions = Object.fromEntries(gltf.animations.map((c) => [c.name, this.mixer.clipAction(c)]));
    for (const name of ['fp_jump', ...Object.values(ACTIONS).map((a) => a.clip)]) {
      this.actions[name].setLoop(THREE.LoopOnce, 1);
      this.actions[name].clampWhenFinished = true;
    }
    this.current = null;
    this.held = null; // null | 'ingredient' | 'potion'
    this.oneShot = null; // { name, def, action, aim: Quaternion | null, at: callback | null }
    this.punchLeft = false;
    this.wasGrounded = true;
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
    // Ladle, shown only while stirring: grip_R holds it in a hammer grip, handle along the
    // bone's Y axis (thumb side up), bowl down at the bottom of the cauldron
    this.ladle = new THREE.Group();
    const wood = new THREE.MeshStandardNodeMaterial({ color: 0x8d5a3b, roughness: 0.8 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.7, 8), wood);
    handle.position.y = -0.22;
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), wood);
    bowl.position.y = -0.57;
    this.ladle.add(handle, bowl);
    dress(this.ladle, 'ladle');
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

    this.bobPhase = 0;
    this.bobBlend = 0;
    this.idlePhase = 0;
    this.sway = new THREE.Vector2();
    this.rotSway = new THREE.Vector2(); // pitch/yaw rotational lag (rad)
    this.strafeTilt = 0; // subtle roll bank when strafing (rad)
    this.airOffset = 0; // vertical lag while jumping/falling
    this.landOffset = 0; // spring-damped landing dip
    this.landVel = 0;
    this.prevVerticalSpeed = 0;
    this.lookVelocity = new THREE.Vector2(); // filtered camera angular velocity (rad/s)
    this.prevYaw = 0;
    this.prevPitch = 0;
  }

  play(clip, fade = FADE) {
    const next = this.actions[clip];
    if (!next || next === this.current) return next;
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
   * @param {'grab' | 'pickup' | 'throw' | 'drink' | 'stir' | 'punch'} name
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
    const action = this.actions[def.clip];
    const prev = this.current;
    action.reset().play();
    if (prev && prev !== action) action.crossFadeFrom(prev, FADE * 0.6, true);
    this.current = action;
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
   * @param {{ verticalSpeed?: number, strafe?: number, bodyScale?: number }} [motion]
   */
  update(camera, dt, speed, grounded, running, motion = {}) {
    const verticalSpeed = motion.verticalSpeed ?? 0;
    const strafe = motion.strafe ?? 0;
    const bodyScale = motion.bodyScale ?? 1;

    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);
    this.camera.position.copy(camera.position);
    this.camera.quaternion.copy(camera.quaternion);
    // Lean in on the open grimoire so its handwriting reads at any window size; ease smoothly back on close
    this.zoom += ((this.bookOpen ? 0.62 : 1) - this.zoom) * (1 - Math.exp(-(this.bookOpen ? 6 : 7) * dt));
    const tanHalfV = Math.max(this.authoredTanHalfH / camera.aspect, Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) * this.zoom;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanHalfV));
    this.camera.aspect = camera.aspect;
    this.camera.updateProjectionMatrix();

    // One-shot: key moment, then fade back to the resting clip near its end
    const stirring = this.oneShot?.name === 'stir';
    this.ladle.visible = stirring;
    // The grimoire only shows while open, opening, flipping, or actively playing fp_book_close
    // (unplayed AnimationActions report getEffectiveWeight() === 1, so isRunning() is required).
    const closing = this.actions.fp_book_close;
    const closingActive = closing.isRunning() && closing.getEffectiveWeight() > 0.01 && closing.time < ACTIONS.bookClose.at;
    const book = this.bookOpen || !!this.oneShot?.def.clip.startsWith('fp_book') || closingActive;
    const flipping = this.oneShot?.name === 'bookFlip';
    for (const m of this.bookMeshes) if (m) m.visible = book;
    for (const m of this.flipMeshes) if (m) m.visible = book && flipping;
    this.socket.visible = !book && !stirring;
    if (this.socket.visible && this.socket.children.length) {
      // Ensure asynchronously dressed held props never frustum-cull or cast shadow artifacts in POV scene
      this.socket.traverse((o) => {
        if (o.isMesh && (o.frustumCulled || o.castShadow)) {
          o.frustumCulled = false;
          o.castShadow = o.receiveShadow = false;
        }
      });
    }
    let aimWeight = 0;
    this.cameraPitch = 0;
    const s = this.oneShot;
    if (s) {
      const t = s.action.time;
      if (s.at && t >= s.def.at) this.flush();
      if (s.aim) aimWeight = envelope(t, 0, s.def.at * 0.7, s.def.at, s.def.at + 0.35);
      if (s.name === 'pickup') this.cameraPitch = PICKUP_PITCH * envelope(t, 0.2, 0.67, 0.8, 1.35);
      if (t >= s.action.getClip().duration - FADE) {
        this.flush();
        this.oneShot = null;
      }
    }
    if (!this.oneShot) {
      const rest = this.restClip(speed, running, grounded);
      if (rest === 'fp_jump' && this.wasGrounded) this.current = null; // replay at each take-off
      this.play(rest);
    }

    // Jump take-off and landing spring impulses (Peak-style snappy weight)
    if (this.wasGrounded && !grounded && verticalSpeed > 0.8) {
      this.landVel += 0.26; // crisp upward pop at jump takeoff
    } else if (!this.wasGrounded && grounded) {
      const impact = THREE.MathUtils.clamp(-this.prevVerticalSpeed / 7.5, 0.2, 1.35) * Math.sqrt(Math.max(bodyScale, 0.5));
      this.landVel -= 0.55 * impact;
    }
    this.prevVerticalSpeed = verticalSpeed;
    this.wasGrounded = grounded;

    // Damped spring integration for landing dip
    const springAcc = -175 * this.landOffset - 18 * this.landVel;
    this.landVel += springAcc * dt;
    this.landOffset = THREE.MathUtils.clamp(this.landOffset + this.landVel * dt, -0.065, 0.045);

    // Smooth air vertical drift (hands float gently opposite vertical velocity)
    const targetAir = grounded ? 0 : THREE.MathUtils.clamp(-verticalSpeed * 0.008, -0.038, 0.042);
    this.airOffset += (targetAir - this.airOffset) * (1 - Math.exp(-9 * dt));

    // Steady hands while reading the grimoire or stirring the cauldron
    const stability = book ? 0.14 : stirring ? 0.12 : 1;

    // Idle breathing + walk/sprint figure-8 bob
    this.idlePhase += dt * 1.85;
    const moving = speed > 0.12 && grounded;
    this.bobBlend += ((moving ? 1 : 0) - this.bobBlend) * (1 - Math.exp(-10 * dt));
    if (this.bobBlend > 0.01) {
      this.bobPhase += dt * (running ? 6.8 + speed * 1.35 : 4.2 + speed * 1.85);
    }
    // Locomotion clips already bob empty hands; give held poses richer bob and empty hands subtle extra energy
    const baseBob = this.held ? Math.min(speed, 4.5) * 0.0068 : Math.min(speed, 4.5) * 0.0028;
    const bobAmp = baseBob * this.bobBlend * stability;
    const bobX = Math.cos(this.bobPhase) * bobAmp;
    const bobY = -Math.abs(Math.sin(this.bobPhase)) * bobAmp * 1.15;
    const breathY = Math.sin(this.idlePhase) * 0.0032 * (1 - this.bobBlend * 0.7) * stability;
    const breathX = Math.cos(this.idlePhase * 0.5) * 0.0016 * (1 - this.bobBlend * 0.7) * stability;

    // Camera rotation sway (positional + rotational lag) + strafe roll bank
    const dYaw = Math.atan2(Math.sin(camera.rotation.y - this.prevYaw), Math.cos(camera.rotation.y - this.prevYaw));
    const dPitch = camera.rotation.x - this.prevPitch;
    this.prevYaw = camera.rotation.y;
    this.prevPitch = camera.rotation.x;
    if (dt > 0) {
      const v = 1 - Math.exp(-dt / 0.075);
      this.lookVelocity.x += (dYaw / dt - this.lookVelocity.x) * v;
      this.lookVelocity.y += (-dPitch / dt - this.lookVelocity.y) * v;
    }
    const k = 1 - Math.exp(-9.5 * dt);
    const maxSway = 0.038 * stability;
    this.sway.x += (THREE.MathUtils.clamp(this.lookVelocity.x * 0.011 * stability, -maxSway, maxSway) - this.sway.x) * k;
    this.sway.y += (THREE.MathUtils.clamp(this.lookVelocity.y * 0.011 * stability, -maxSway, maxSway) - this.sway.y) * k;
    const maxRot = 0.055 * stability;
    this.rotSway.x += (THREE.MathUtils.clamp(-this.lookVelocity.y * 0.015 * stability, -maxRot, maxRot) - this.rotSway.x) * k;
    this.rotSway.y += (THREE.MathUtils.clamp(this.lookVelocity.x * 0.018 * stability, -maxRot, maxRot) - this.rotSway.y) * k;
    const targetTilt = -strafe * (running ? 0.038 : 0.022) * stability;
    this.strafeTilt += (targetTilt - this.strafeTilt) * (1 - Math.exp(-9 * dt));

    this.offset.position.set(
      bobX + breathX + this.sway.x,
      bobY + breathY + this.sway.y + (this.airOffset + this.landOffset) * stability,
      Math.sin(this.bobPhase * 2) * bobAmp * 0.25
    );
    _eul.set(
      this.rotSway.x + this.landOffset * 0.65 * stability,
      this.rotSway.y,
      this.strafeTilt - this.sway.x * 0.75
    );
    _swayQ.setFromEuler(_eul);
    this.offset.quaternion.copy(_swayQ);
    if (aimWeight > 0) this.offset.quaternion.slerp(s.aim, aimWeight);

    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);
    if (this.ladle.parent !== this.grip) {
      this.ladle.matrix.copy(this.grip.matrixWorld);
      this.ladle.matrixWorldNeedsUpdate = true;
    }
  }
}
