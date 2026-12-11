import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toPeakToon } from './materials.js';

// The midnight game over, in first person: a giant spectre rises in front of the player, its
// right hand grabs the camera, brings it to its mouth and bites. Every client plays it for its own
// camera at the same moment (the room broadcasts 'midnight' to all).
//
// Art: public/models/spectre-geant_grab_eat.glb (Blender agent, Mixamo rig, Y-up, ~0.92 m tall).
// One clip, 'grab_eat' (6.3 s). Its extra bone 'grab' sits in the right palm where the POV goes:
// the spectre is placed so that, when the hand closes, that bone lands exactly on the player's eye;
// from then on the camera rides the bone up to the mouth.

export const SPECTRE_URL = '/models/spectre-geant_grab_eat.glb';
const SCALE = 5; // ~4.6 m tall
const CLIP = 'grab_eat';

/** Beats of the clip (s), read from the animation (see the PR's notes). */
export const SPECTRE_BEATS = {
  grab: 3.35, // the hand closes on the camera (it stops moving at ~3.4 s)
  lift: 3.9, // the hand leaves the ground, towards the mouth
  mouth: 4.75, // the camera is at the mouth
  bite: 5.45, // the jaw snaps (the hand jerks at 5.5 s)
  end: 6.3,
};

const loader = new GLTFLoader();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

export class Spectre {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.root = new THREE.Group();
    this.root.name = 'spectre';
    this.root.visible = false;
    scene.add(this.root);
    this.mixer = null;
    this.action = null;
    this.grab = null;
    this.head = null;
    /** Where the 'grab' bone is, in the root's space, when the hand closes. */
    this.pov = new THREE.Vector3();
    this.t = -1;
    this.lookAt = new THREE.Vector3();
    this.ready = loader.loadAsync(SPECTRE_URL).then((gltf) => this._setup(gltf));
  }

  _setup(gltf) {
    const model = gltf.scene;
    model.scale.setScalar(SCALE);
    model.traverse((o) => {
      if (!o.isMesh) return;
      // Toon like the rest of the forest, with a cold violet rim so it reads out of the fog
      o.material = toPeakToon(o.material, { rim: 0.42, rimWarm: 0xc9b8ff, rimCool: 0x7a5cff, warmStone: false, moonRim: 1.5 });
      o.castShadow = true;
      o.frustumCulled = false; // bind-pose bounds do not follow the animation
    });
    this.root.add(model);
    this.mixer = new THREE.AnimationMixer(model);
    const clip = THREE.AnimationClip.findByName(gltf.animations, CLIP) ?? gltf.animations[0];
    this.action = this.mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1);
    this.action.clampWhenFinished = true;
    this.grab = model.getObjectByName('grab');
    this.head = model.getObjectByName('mixamorigHead');
    this.headTop = model.getObjectByName('mixamorigHeadTop_End') ?? this.head;
    // Read the POV point from the clip itself: where the palm bone is once the hand has closed
    this.action.play();
    this.mixer.setTime(SPECTRE_BEATS.grab + 0.1);
    this.root.updateMatrixWorld(true);
    this.pov.copy(this.root.worldToLocal(this.grab.getWorldPosition(_v)));
    this.mixer.setTime(0);
    this.action.stop();
    return this;
  }

  /** True while the sequence plays (and after, clamped on its last frame, until reset). */
  get active() {
    return this.t >= 0;
  }

  /** Midnight: rise in front of `camera`, facing it, so the hand closes right on the eye. */
  start(camera) {
    if (!this.action) return false;
    camera.getWorldDirection(_v).setY(0);
    if (_v.lengthSq() < 1e-6) _v.set(0, 0, -1);
    _v.normalize();
    // The model faces +Z: turn it to face the camera, then put its POV point on the eye
    this.root.rotation.set(0, Math.atan2(-_v.x, -_v.z), 0);
    this.root.position.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    const offset = this.pov.clone().applyQuaternion(this.root.quaternion);
    this.root.position.copy(camera.position).sub(offset);
    this.root.visible = true;
    this.action.reset().play();
    this.mixer.update(0);
    this.root.updateMatrixWorld(true);
    this.t = 0;
    this.lookAt.copy(this._headPoint());
    return true;
  }

  /** Where the camera should look: the face, between the neck joint and the top of the skull. */
  _headPoint() {
    this.headTop.getWorldPosition(_w);
    return this.head.getWorldPosition(_v).lerp(_w, 0.4);
  }

  /**
   * Advance the clip and drive the camera: still and turned towards the spectre until the hand
   * closes, then carried by the palm bone to the mouth, always looking at the face.
   * Returns the clip time (s), or -1 when idle.
   */
  update(dt, camera) {
    if (this.t < 0) return -1;
    this.t += dt;
    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);
    const B = SPECTRE_BEATS;
    const face = this._headPoint();
    // Before the grab the eye follows the face lazily; once held it locks on hard
    const held = this.t >= B.grab;
    this.lookAt.lerp(face, 1 - Math.exp(-(held ? 10 : 2.2) * dt));
    if (held) {
      // Ride the palm: ease in over a few frames so the hand's arrival does not snap
      const k = Math.min(1, (this.t - B.grab) / 0.18);
      this.grab.getWorldPosition(_v);
      camera.position.lerp(_v, k);
    }
    _m.lookAt(camera.position, this.lookAt, _up);
    _q.setFromRotationMatrix(_m);
    camera.quaternion.slerp(_q, 1 - Math.exp(-(held ? 12 : 3) * dt));
    return this.t;
  }

  reset() {
    this.t = -1;
    this.root.visible = false;
    this.action?.stop();
  }
}
