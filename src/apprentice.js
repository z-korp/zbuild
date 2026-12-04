import * as THREE from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { dress, fitted } from './assets.js';

// Full-body apprentice (public/models/apprenti.glb, see the README of
// preview/characters/3d on the characters branch): 10 colourable parts on one Mixamo
// skeleton, 12 clips. The game drives position, so the clips' root motion is removed.
// Used for other players and for the local player's shadow.

const MODEL_HEIGHT = 1.49;
export const MODEL_SCALE = 1.6 / MODEL_HEIGHT; // the game's body is 1.6 m tall

/** Ground speed of each looping clip at MODEL_SCALE (m/s), from the README's cycle lengths. */
const CLIP_SPEED = {
  walk: (0.9 / 1.03) * MODEL_SCALE,
  run: (1.6 / 0.7) * MODEL_SCALE,
  strafe_walk_left: (0.94 / 1.03) * MODEL_SCALE,
  strafe_walk_right: (0.94 / 1.03) * MODEL_SCALE,
  strafe_left: (1.58 / 0.67) * MODEL_SCALE,
  strafe_right: (1.51 / 0.67) * MODEL_SCALE,
};

/** Game animation names (sent over the network) to apprentice clips. */
const CLIP_OF = {
  idle: 'idle',
  walk: 'walk',
  run: 'run',
  jump: 'jump',
  strafeLeftWalk: 'strafe_walk_left',
  strafeRightWalk: 'strafe_walk_right',
  strafeLeft: 'strafe_left',
  strafeRight: 'strafe_right',
};

/**
 * Upper-body actions over the network (see main.js `localAct`) to tp_* clips of apprenti.glb.
 * One-shots play once over the locomotion; poses loop while their state lasts. A clip the asset
 * does not have yet is skipped, so the body just keeps its locomotion.
 */
const TP_ACTION = {
  grab: 'tp_grab',
  pickup: 'tp_pickup_ground',
  throw: 'tp_throw',
  drink: 'tp_drink',
  stir: 'tp_stir',
  punch: 'tp_punch',
  punchLeft: 'tp_punch_left',
  bookOpen: 'tp_book_open',
  bookFlip: 'tp_book_flip',
  bookClose: 'tp_book_close',
};
const TP_POSE = { ingredient: 'tp_hold', potion: 'tp_hold_potion', book: 'tp_book_idle' };

/** Bones driven by the upper-body layer: spine, neck, head, shoulders, arms, hands, fingers. */
const UPPER = /^mixamorig(Spine\d?|Neck|Head|HeadTop_End|(Left|Right)(Shoulder|Arm|ForeArm|Hand\w*))$/;
const trackBone = (t) => t.name.slice(0, t.name.lastIndexOf('.'));
/** Split a clip into the tracks of the masked bones and the rest. */
function split(clip) {
  const upper = clip.tracks.filter((t) => UPPER.test(trackBone(t)));
  const lower = clip.tracks.filter((t) => !UPPER.test(trackBone(t)));
  return [new THREE.AnimationClip(clip.name, clip.duration, lower), new THREE.AnimationClip(`${clip.name}__upper`, clip.duration, upper)];
}

/**
 * Pin the Hips bone in place: X/Z (ground plane in the Hips' parent space) keep their first
 * key; in `jump` the rise is cut too (the game moves the body) while the crouch stays.
 */
function inPlace(clip) {
  const clone = clip.clone();
  const track = clone.tracks.find((t) => t.name === 'mixamorigHips.position');
  if (!track) return clone;
  const v = track.values;
  const [x0, y0, z0] = [v[0], v[1], v[2]];
  for (let i = 0; i < v.length; i += 3) {
    v[i] = x0;
    v[i + 2] = z0;
    if (clip.name === 'jump') v[i + 1] = Math.min(v[i + 1], y0);
  }
  return clone;
}

/** Hat and cape colours for a player's hue (radians, as the relay hands it out). */
function colours(hue) {
  const h = (((hue / (Math.PI * 2)) % 1) + 1) % 1;
  return { hat: new THREE.Color().setHSL(h, 0.62, 0.45), cape: new THREE.Color().setHSL(h, 0.62, 0.33) };
}

export class ApprenticeKit {
  /** @param {{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }} gltf apprenti.glb */
  constructor(gltf) {
    this.source = gltf.scene;
    // Locomotion in two halves, so the upper half can give way to an action
    this.clips = gltf.animations.filter((c) => Object.values(CLIP_OF).includes(c.name)).map(inPlace).map(split);
    const tp = new Set([...Object.values(TP_ACTION), ...Object.values(TP_POSE)]);
    // tp_* clips only key the upper body and the book socket, except tp_pickup_ground (crouch)
    this.upperClips = gltf.animations.filter((c) => tp.has(c.name));
    for (const c of this.upperClips) c.userData = { full: c.tracks.some((t) => /UpLeg|Leg\./.test(t.name)) };
  }

  /** A new apprentice wearing `hue`'s colours. */
  create(hue) {
    return new Apprentice(this, hue);
  }
}

export class Apprentice {
  constructor(kit, hue) {
    this.model = cloneSkinned(kit.source);
    this.model.scale.setScalar(MODEL_SCALE);
    const { hat, cape } = colours(hue);
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false;
      if (o.name === 'Apprenti_Chapeau' || o.name === 'Apprenti_Cape') {
        o.material = o.material.clone(); // clones share the asset's materials
        o.material.color.copy(o.name === 'Apprenti_Chapeau' ? hat : cape);
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    // Each locomotion clip plays as a pair: lower body, and upper body weighted by 1 - upperWeight
    this.actions = Object.fromEntries(
      kit.clips.map(([lower, upper]) => [lower.name, { lower: this.mixer.clipAction(lower), upper: this.mixer.clipAction(upper) }])
    );
    for (const half of Object.values(this.actions.jump)) {
      half.setLoop(THREE.LoopOnce, 1);
      half.clampWhenFinished = true;
    }
    this.current = null;
    this.play('idle', 0);

    // Upper-body layer: a looping pose (holding something, reading) or a one-shot action
    this.upperActions = Object.fromEntries(kit.upperClips.map((c) => [c.name, this.mixer.clipAction(c)]));
    for (const name of Object.values(TP_ACTION)) {
      const a = this.upperActions[name];
      if (!a) continue;
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
    }
    this.upper = null; // playing upper action
    this.oneShot = null;
    this.pose = null; // 'ingredient' | 'potion' | 'book' | null
    this.upperWeight = 0;
    this.buildProps();
  }

  /**
   * What the body holds: the ladle on grip_R while stirring, a closed or open grimoire on
   * book_socket (about 0.8 of the POV one), and `held` (see hold()) on hand_R_socket.
   */
  buildProps() {
    const bone = (name) => this.model.getObjectByName(name);
    this.handSocket = bone('hand_R_socket');
    this.gripSocket = bone('grip_R');
    this.bookSocket = bone('book_socket');
    // Sockets inherit the rig's scale: props are sized in metres against the body
    this.model.updateMatrixWorld(true);
    const unit = (socket) => 1 / socket.getWorldScale(new THREE.Vector3()).x;
    this.ladle = new THREE.Group();
    const wood = new THREE.MeshStandardNodeMaterial({ color: 0x8d5a3b, roughness: 0.8 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.7, 8), wood);
    handle.position.y = -0.22;
    this.ladle.add(handle);
    dress(this.ladle, 'ladle');
    this.ladle.scale.setScalar(unit(this.gripSocket));
    this.ladle.visible = false;
    this.gripSocket.add(this.ladle);
    // Book space on the socket: X right, Y up the page, Z towards the reader
    this.bookClosed = fitted('book', 0.25 * 0.8);
    this.bookOpen = fitted('grimoire', 0.36 * 0.8);
    this.bookOpen.rotation.x = Math.PI / 2; // lying-open model: its up becomes the page normal
    for (const b of [this.bookClosed, this.bookOpen]) {
      b.scale.multiplyScalar(unit(this.bookSocket));
      b.visible = false;
      this.bookSocket.add(b);
    }
    this.bookClosed.rotation.set(0, Math.PI / 2, 0);
    this.handUnit = unit(this.handSocket);
    this.held = null;
  }

  /** Put `mesh` (an ingredient or a potion, built in metres) in the right hand, or empty it. */
  hold(mesh, kind) {
    this.held?.removeFromParent();
    this.held = mesh;
    if (!mesh) return;
    mesh.scale.multiplyScalar(0.8 * this.handUnit);
    // Upright against the body, as the hold poses present it
    mesh.quaternion.copy(this.upright(kind === 'potion' ? 'tp_hold_potion' : 'tp_hold'));
    mesh.position.set(0, kind === 'potion' ? -0.06 : 0, 0).applyQuaternion(mesh.quaternion).multiplyScalar(this.handUnit);
    this.handSocket.add(mesh);
  }

  /** Socket-space rotation that keeps an object upright in the body's frame in pose `clip`. */
  upright(clip) {
    this.uprights ??= {};
    if (this.uprights[clip]) return this.uprights[clip];
    const q = new THREE.Quaternion();
    const action = this.upperActions[clip];
    if (action) {
      // Sample the pose on a throwaway mixer so the live animation is untouched
      const probe = cloneSkinned(this.model);
      const mixer = new THREE.AnimationMixer(probe);
      mixer.clipAction(action.getClip()).play();
      mixer.update(0);
      probe.updateMatrixWorld(true);
      const socket = probe.getObjectByName('hand_R_socket');
      q.copy(socket.getWorldQuaternion(new THREE.Quaternion())).invert().multiply(probe.getWorldQuaternion(new THREE.Quaternion()));
    }
    return (this.uprights[clip] = q);
  }

  play(clip, fade = 0.2) {
    const next = this.actions[clip];
    if (!next || next === this.current) return;
    for (const half of ['lower', 'upper']) {
      next[half].reset().play();
      if (clip === 'jump') next[half].time = 0.35; // skip the wind-up: the game takes off at once
      if (this.current) next[half].crossFadeFrom(this.current[half], fade, true);
    }
    this.current = next;
  }

  /** Upper body: switch to `clip` (or to nothing) with a crossfade; `restart` replays the same clip. */
  playUpper(clip, fade = 0.2, restart = false) {
    const next = clip ? this.upperActions[clip] : null;
    if (next === this.upper && !restart) return;
    if (next) {
      next.reset().play();
      if (this.upper && this.upper !== next) next.crossFadeFrom(this.upper, fade, true);
    }
    this.upper = next;
  }

  /** What the arms carry between actions (null, 'ingredient', 'potion', 'book'). */
  setPose(pose) {
    this.pose = pose;
    if (!this.oneShot) this.playUpper(TP_POSE[pose] ?? null);
  }

  /** A one-shot action someone did (network name, see TP_ACTION). */
  action(name) {
    const clip = TP_ACTION[name];
    if (!this.upperActions[clip]) return;
    this.playUpper(clip, 0.15, true);
    this.oneShot = this.upper;
  }

  /**
   * @param {string} anim game animation name (idle, walk, run, strafe..., jump)
   * @param {number} speed measured ground speed (m/s, world)
   * @param {boolean} back walking backwards
   * @param {number} bodyScale potion scale of the body (the clips' stride scales with it)
   * @param {number} dt
   */
  update(anim, speed, back, bodyScale, dt) {
    const clip = CLIP_OF[anim] ?? 'idle';
    this.play(clip);
    const base = CLIP_SPEED[clip];
    const scale = base ? THREE.MathUtils.clamp(speed / (base * bodyScale), 0.4, 2.5) * (back ? -1 : 1) : clip === 'jump' ? 1.4 : 1;
    this.current.lower.timeScale = this.current.upper.timeScale = scale;

    // One-shot over: back to the pose. Then fade the upper layer in or out.
    if (this.oneShot && this.oneShot.time >= this.oneShot.getClip().duration - 0.2) {
      this.oneShot = null;
      this.playUpper(TP_POSE[this.pose] ?? null);
    }
    const target = this.upper ? 1 : 0;
    this.upperWeight += (target - this.upperWeight) * (1 - Math.exp(-10 * dt));
    if (!this.upper && this.upperWeight < 0.01) for (const a of Object.values(this.upperActions)) a.stop();
    // A full-body action (the crouching pick-up) takes the legs too
    const full = this.upper?.getClip().userData.full ? this.upperWeight : 0;
    for (const pair of Object.values(this.actions)) {
      pair.upper.weight = 1 - this.upperWeight;
      pair.lower.weight = 1 - full;
    }
    for (const a of Object.values(this.upperActions)) a.weight = this.upperWeight;
    // Props: ladle while stirring; grimoire closed while it comes up or goes down, open in between
    const act = this.upper?.getClip().name;
    const t = this.upper?.time ?? 0;
    this.ladle.visible = act === 'tp_stir';
    const open = act === 'tp_book_idle' || (act === 'tp_book_open' && t > 0.8) || (act === 'tp_book_close' && t < 0.53);
    this.bookOpen.visible = open;
    this.bookClosed.visible = !open && (act === 'tp_book_open' || act === 'tp_book_close');
    if (this.held) this.held.visible = !open && !this.bookClosed.visible && act !== 'tp_stir';
    this.mixer.update(dt);
  }
}
