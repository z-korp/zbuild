import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { groundElevation } from './forest.js';

// The giant spectre of the night. All night it drifts in from the far edge of the forest, high
// over the treeline at first, then lower and bigger as midnight nears; where it is follows the
// night clock alone (approach), so every player of a room sees it at the same place. At midnight
// it closes the last distance in front of each player's own camera and plays its one clip: the
// right hand grabs the camera, brings it to the mouth and bites. Every client plays that for its
// own camera at the same moment (the room broadcasts 'midnight' to all).
//
// Art: public/models/spectre-geant_grab_eat.glb (Blender agent, Mixamo rig, Y-up, ~0.92 m tall).
// One clip, 'grab_eat' (6.3 s). Its extra bone 'grab' sits in the right palm where the POV goes:
// the spectre is placed so that, when the hand closes, that bone lands exactly on the player's eye;
// from then on the camera rides the bone up to the mouth.

export const SPECTRE_URL = '/models/spectre-geant_grab_eat.glb';
const SCALE = 10; // ~9.2 m tall; at this size the grab point is at eye height with the feet on the ground

/**
 * The approach over the night (progress 0 at 22:00, 1 at midnight), feet on the ground all the
 * way: from APPROACH.far metres north of the cauldron, among the tall pines of the forest's edge,
 * to APPROACH.near metres, right behind the portal. Its size is set so that, seen from the
 * clearing, its upper body always clears the treeline between (measured on shared/level.js TREES:
 * ~28 m tall at 40 m, ~22 m at 30 m, the clearing is open from ~22 m), so it is farScale x the POV
 * size far away and nearScale x near. It sways across the north early on (sway, radians), then
 * comes straight down the portal's axis. On screen it only ever grows (size over distance rises
 * all night), and at midnight it rushes in to its POV size right in front of the camera.
 */
export const APPROACH = { far: 40, near: 15, sway: 0.35, farScale: 3, nearScale: 2 };
/** Seconds the spectre takes at midnight to close the last distance to each camera. */
const MERGE = 2.2;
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
/** Noé's eye material glows through its own emissive colour, pushed so the bloom catches it far away. */
const EYE_GLOW = 4;

const smooth = (x) => x * x * (3 - 2 * x);

/** Where the spectre stands at night `progress` (0..1): { x, y, z, yaw, scale, distance }. */
export function approachPose(progress, out = {}) {
  const p = Math.min(Math.max(progress, 0), 1);
  const A = APPROACH;
  // Slow at first, then ever faster as midnight comes
  const k = Math.pow(p, 1.35);
  const distance = A.far + (A.near - A.far) * k;
  const angle = Math.sin(p * Math.PI * 2.5) * A.sway * (1 - k); // radians off north
  out.x = Math.sin(angle) * distance;
  out.z = -Math.cos(angle) * distance;
  out.y = groundElevation(out.x, out.z);
  out.yaw = Math.atan2(-out.x, -out.z); // the model faces +Z: towards the clearing
  out.scale = A.farScale + (A.nearScale - A.farScale) * k;
  out.distance = distance;
  return out;
}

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
    this.meshes = [];
    this.shadows = false;
    this.pose = {};
    this.time = 0; // for the sway
    /** Root transform when midnight struck, blended into the POV placement over MERGE s. */
    this.from = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: 1 };
    this.to = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
    this.ready = loader.loadAsync(SPECTRE_URL).then((gltf) => this._setup(gltf));
  }

  _setup(gltf) {
    const model = gltf.scene;
    model.scale.setScalar(SCALE);
    model.traverse((o) => {
      if (!o.isMesh) return;
      // Noé's own materials (black body, yellow emissive eyes), as authored in Blender
      for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
        mat.fog = false; // a black silhouette that stays readable through the haze
        if (mat.name === 'spectre_eyes') mat.emissiveIntensity = EYE_GLOW;
      }
      o.castShadow = false; // on once it is near (approach)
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
    // Its pose all night: the first frame of the clip, hand on the chest
    this.mixer.setTime(0);
    this.root.updateMatrixWorld(true);
    this.meshes = [];
    model.traverse((o) => o.isMesh && this.meshes.push(o));
    return this;
  }

  /** True while the sequence plays (and after, clamped on its last frame, until reset). */
  get active() {
    return this.t >= 0;
  }

  /**
   * All night: stand where the night clock says (approachPose), breathing and swaying in place.
   * `visible` false hides it (lobby, title).
   */
  approach(progress, dt, visible = true) {
    if (!this.action || this.t >= 0) return;
    this.root.visible = visible;
    if (!visible) return;
    this.time += dt;
    const pose = approachPose(progress, this.pose);
    const s = pose.scale;
    this.root.position.set(pose.x, pose.y, pose.z);
    // Feet planted; the body leans and turns a little, slowly, as if breathing and looking around
    this.root.rotation.set(Math.sin(this.time * 0.43) * 0.025, pose.yaw + Math.sin(this.time * 0.29) * 0.08, Math.sin(this.time * 0.37) * 0.02);
    this.root.scale.setScalar(s);
    // Shadows only once it is in the woods: far, it is out of the moon's shadow map anyway
    const shadows = pose.distance < 30;
    if (shadows !== this.shadows) {
      this.shadows = shadows;
      for (const m of this.meshes) m.castShadow = shadows;
    }
  }

  /**
   * Midnight: close in on `camera`, facing it, so the hand closes right on the eye. From where the
   * approach left it, it glides there during the clip's first MERGE seconds.
   */
  start(camera) {
    if (!this.action) return false;
    const wasThere = this.root.visible;
    this.from.p.copy(this.root.position);
    this.from.q.copy(this.root.quaternion);
    this.from.s = this.root.scale.x;
    this.root.scale.setScalar(1);
    // It comes from where it stands: straight at the player along that line (the camera turns to
    // it), never through them. Without an approach (model just loaded), in front of the camera.
    if (wasThere) _v.subVectors(this.from.p, camera.position).setY(0);
    else camera.getWorldDirection(_v).setY(0);
    if (_v.lengthSq() < 1e-6) _v.set(0, 0, -1);
    _v.normalize();
    // The model faces +Z: turn it to face the camera, then put its POV point on the eye
    this.root.rotation.set(0, Math.atan2(-_v.x, -_v.z), 0);
    this.root.position.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    const offset = this.pov.clone().applyQuaternion(this.root.quaternion);
    this.root.position.copy(camera.position).sub(offset);
    this.to.p.copy(this.root.position);
    this.to.q.copy(this.root.quaternion);
    if (!wasThere) this.from = { p: this.to.p.clone(), q: this.to.q.clone(), s: 1 };
    for (const m of this.meshes) m.castShadow = true;
    this.shadows = true;
    this.root.visible = true;
    this.action.reset().play();
    this.mixer.update(0);
    this.root.updateMatrixWorld(true);
    this.t = 0;
    this._merge();
    this.lookAt.copy(this._headPoint());
    return true;
  }

  /** Glide from the approach pose to the POV placement during the clip's first MERGE seconds. */
  _merge() {
    const k = smooth(Math.min(Math.max(this.t, 0) / MERGE, 1));
    this.root.position.lerpVectors(this.from.p, this.to.p, k);
    this.root.quaternion.slerpQuaternions(this.from.q, this.to.q, k);
    this.root.scale.setScalar(this.from.s + (1 - this.from.s) * k);
    this.root.updateMatrixWorld(true);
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
    if (this.t <= MERGE + dt) this._merge();
    else this.root.updateMatrixWorld(true);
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

  /** A new night: back to the far edge, in its night pose. */
  reset() {
    this.t = -1;
    this.root.visible = false;
    this.root.scale.setScalar(1);
    if (!this.action) return;
    this.action.reset().play();
    this.mixer.setTime(0);
  }
}
