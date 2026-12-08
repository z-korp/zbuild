import * as THREE from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { dress, fitted } from './assets.js';
import {
  MUSHY_SCALE,
  attachMushySockets,
  createMushyMaterial,
  normalizeMushyArmature,
  prepareMushyClip,
} from './mushy.js';

// Full-body character (public/models/mushy_33anims.glb): Mixamo skeleton + native sockets
// (hand_R_socket, grip_R, hand_L_socket) with 14 authored game_* animations at 30 fps.
// Normalized to ~1.72 m tall with feet planted at y = 0 facing +Z, zero horizontal root motion.
// Used for remote players, bots, and the local player's shadow caster.

export const MODEL_SCALE = MUSHY_SCALE;

/** Ground speed of each looping clip at MODEL_SCALE (m/s), matched to game_walk / game_run stride. */
const CLIP_SPEED = {
  walk: 1.22,
  run: 3.15,
  strafe_walk: 1.22,
  strafe_run: 3.15,
};

/** Game animation names (sent over the network) to internal locomotion clips. */
const CLIP_OF = {
  idle: 'idle',
  walk: 'walk',
  run: 'run',
  jump: 'jump',
  strafeLeftWalk: 'strafe_walk',
  strafeRightWalk: 'strafe_walk',
  strafeLeft: 'strafe_run',
  strafeRight: 'strafe_run',
};

/** Source game_* clip definitions for locomotion. */
export const LOCO_SOURCES = {
  idle: { src: 'game_idle' },
  walk: { src: 'game_walk' },
  run: { src: 'game_run' },
  jump: { src: 'game_jump' },
  strafe_walk: { src: 'game_walk' },
  strafe_run: { src: 'game_run' },
};

/**
 * Upper-body / full-body actions over the network (see main.js `localAct`) mapped directly to
 * the 14 authored game_* clips of mushy_33anims.glb at native 30 fps (timeScale = 1.0).
 */
export const TP_ACTION_DEFS = {
  grab: { src: 'game_grab', timeScale: 1.0, full: false },
  pickup: { src: 'game_pickup', timeScale: 1.0, full: true },
  throw: { src: 'game_throw', timeScale: 1.0, full: false },
  drink: { src: 'game_drink', timeScale: 1.0, full: false },
  stir: { src: 'game_stir', timeScale: 1.0, full: false },
  punch: { src: 'game_punch_R', timeScale: 1.0, full: false },
  punchLeft: { src: 'game_punch_L', timeScale: 1.0, full: false },
  bookOpen: { src: 'game_book_hold', timeScale: 1.0, full: false },
  bookFlip: { src: 'game_book_hold', timeScale: 1.0, full: false },
  bookClose: { src: 'game_book_hold', timeScale: 1.0, full: false },
};

/** Looping upper-body poses while carrying an item or reading the grimoire. */
export const TP_POSE_DEFS = {
  hold_idle: { src: 'game_hold' },
  hold_walk: { src: 'game_hold_walk' },
  book: { src: 'game_book_hold' },
};

const TP_ACTION = Object.fromEntries(Object.keys(TP_ACTION_DEFS).map((k) => [k, `tp_${k}`]));

/** Bones driven by the upper-body layer: spine, neck, head, shoulders, arms, hands, fingers & native sockets. */
const UPPER = /^(mixamorig:?(Spine\d?|Neck|Head|HeadTop_End\w*|(Left|Right)(Shoulder|Arm|ForeArm|Hand\w*))|hand_[RL]_socket|grip_R)$/;
const trackBone = (t) => t.name.slice(0, t.name.lastIndexOf('.'));

/** Split a locomotion clip into lower-body (+ Armature/Hips) and upper-body halves. */
function split(clip) {
  const upper = clip.tracks.filter((t) => UPPER.test(trackBone(t)));
  const lower = clip.tracks.filter((t) => !UPPER.test(trackBone(t)));
  return [
    new THREE.AnimationClip(clip.name, clip.duration, lower),
    new THREE.AnimationClip(`${clip.name}__upper`, clip.duration, upper),
  ];
}

/** Restrict an upper-body action/pose clip to upper-body tracks so it never fights Armature/legs. */
function upperOnly(clip) {
  const tracks = clip.tracks.filter((t) => UPPER.test(trackBone(t)));
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

export class ApprenticeKit {
  /** @param {{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }} gltf mushy_33anims.glb */
  constructor(gltf) {
    this.source = gltf.scene;
    normalizeMushyArmature(this.source);
    const byName = new Map(gltf.animations.map((c) => [c.name, c]));

    // Locomotion in two halves, so the upper half can give way cleanly to holds and actions
    this.clips = Object.entries(LOCO_SOURCES)
      .map(([name, def]) => {
        const src = byName.get(def.src);
        if (!src) return null;
        return split(prepareMushyClip(src, { name }));
      })
      .filter(Boolean);

    this.upperClips = [];
    for (const [key, def] of Object.entries(TP_ACTION_DEFS)) {
      const src = byName.get(def.src);
      if (!src) continue;
      const prepared = prepareMushyClip(src, { name: `tp_${key}` });
      const clip = def.full ? prepared : upperOnly(prepared);
      clip.userData = { full: def.full, timeScale: def.timeScale ?? 1.0, oneShot: true };
      this.upperClips.push(clip);
    }
    for (const [key, def] of Object.entries(TP_POSE_DEFS)) {
      const src = byName.get(def.src);
      if (!src) continue;
      const prepared = prepareMushyClip(src, { name: `tp_${key}` });
      const clip = upperOnly(prepared);
      clip.userData = { full: false, timeScale: 1.0, oneShot: false };
      this.upperClips.push(clip);
    }
  }

  /** A new Mushy character wearing `hue`'s subtle tint. */
  create(hue) {
    return new Apprentice(this, hue);
  }
}

export class Apprentice {
  constructor(kit, hue) {
    this.model = cloneSkinned(kit.source);
    normalizeMushyArmature(this.model);
    this.model.scale.setScalar(MODEL_SCALE);
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      o.material = createMushyMaterial(o.material, { hue, pov: false });
    });

    this.sockets = attachMushySockets(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);

    // Each locomotion clip plays as a pair: lower body, and upper body weighted by 1 - upperWeight
    this.actions = Object.fromEntries(
      kit.clips.map(([lower, upper]) => [
        lower.name,
        { lower: this.mixer.clipAction(lower), upper: this.mixer.clipAction(upper) },
      ])
    );
    if (this.actions.jump) {
      for (const half of Object.values(this.actions.jump)) {
        half.setLoop(THREE.LoopOnce, 1);
        half.clampWhenFinished = true;
      }
    }
    this.current = null;
    this.play('idle', 0);

    // Upper-body layer: looping pose (holding item, reading) or one-shot action
    this.upperActions = Object.fromEntries(kit.upperClips.map((c) => [c.name, this.mixer.clipAction(c)]));
    for (const clip of kit.upperClips) {
      const a = this.upperActions[clip.name];
      if (!a) continue;
      a.timeScale = clip.userData.timeScale ?? 1.0;
      if (clip.userData.oneShot) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
    }
    this.upper = null;
    this.oneShot = null;
    this.pose = null; // 'ingredient' | 'potion' | 'book' | null
    this.upperWeight = 0;

    // Evaluate initial frame so Armature scale (0.01) is active before measuring socket scales
    this.mixer.update(0);
    this.model.updateMatrixWorld(true);
    this.buildProps();
  }

  /**
   * Props held by the 3rd-person body: wooden ladle on native grip_R while stirring, closed/open
   * grimoire on book_socket while reading, and held ingredients/potions on native hand_R_socket
   * (including during game_drink — right-handed sip, no left-hand swap).
   */
  buildProps() {
    this.handSocket = this.sockets.handSocket;
    this.leftHandSocket = this.sockets.leftHandSocket;
    this.gripSocket = this.sockets.gripSocket;
    this.bookSocket = this.sockets.bookSocket;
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

    this.bookClosed = fitted('book', 0.25 * 0.85);
    this.bookOpen = fitted('grimoire', 0.36 * 0.85);
    this.bookOpen.rotation.x = Math.PI / 2;
    for (const b of [this.bookClosed, this.bookOpen]) {
      b.scale.multiplyScalar(unit(this.bookSocket));
      b.visible = false;
      this.bookSocket.add(b);
    }
    this.bookClosed.rotation.set(0, Math.PI / 2, 0);
    this.handUnit = unit(this.handSocket);
    this.held = null;
    this.heldKind = null;
  }

  /** Put `mesh` (an ingredient or a potion, built in metres) in native hand_R_socket, or empty it. */
  hold(mesh, kind) {
    this.held?.removeFromParent();
    this.held = mesh;
    this.heldKind = mesh ? kind : null;
    if (!mesh) return;
    // Native hand_R_socket already points +Y straight out of the palm cradle
    const propScale = kind === 'potion' ? 0.56 : 0.6;
    mesh.scale.multiplyScalar(propScale * this.handUnit);
    mesh.quaternion.identity();
    mesh.position.set(0, 0.004 * this.handUnit, 0);
    this.handSocket.add(mesh);
  }

  play(clip, fade = 0.2) {
    const next = this.actions[clip];
    if (!next || next === this.current) return;
    for (const half of ['lower', 'upper']) {
      next[half].reset().play();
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

  /** Resting upper-body pose clip for the current held state and movement speed. */
  poseClip(speed = 0) {
    if (this.pose === 'book') return 'tp_book';
    if (this.pose === 'ingredient' || this.pose === 'potion') {
      return speed > 0.25 ? 'tp_hold_walk' : 'tp_hold_idle';
    }
    return null;
  }

  /** What the arms carry between actions (null, 'ingredient', 'potion', 'book'). */
  setPose(pose) {
    this.pose = pose;
    if (!this.oneShot) this.playUpper(this.poseClip(0));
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
    const scale = base
      ? THREE.MathUtils.clamp(speed / (base * bodyScale), 0.45, 2.4) * (back ? -1 : 1)
      : 1.0;
    this.current.lower.timeScale = this.current.upper.timeScale = scale;

    // One-shot over: return to resting pose
    if (this.oneShot) {
      const dur = this.oneShot.getClip().duration;
      const ts = Math.max(this.oneShot.timeScale, 0.1);
      if (this.oneShot.time >= dur - Math.min(0.16 * ts, dur * 0.25)) {
        this.oneShot = null;
        this.playUpper(this.poseClip(speed));
      }
    } else if (this.pose) {
      this.playUpper(this.poseClip(speed));
    }

    const target = this.upper ? 1 : 0;
    this.upperWeight += (target - this.upperWeight) * (1 - Math.exp(-10 * dt));
    if (!this.upper && this.upperWeight < 0.01) {
      for (const a of Object.values(this.upperActions)) a.stop();
    }
    const full = this.upper?.getClip().userData.full ? this.upperWeight : 0;
    for (const pair of Object.values(this.actions)) {
      pair.upper.weight = 1 - this.upperWeight;
      pair.lower.weight = 1 - full;
    }
    for (const a of Object.values(this.upperActions)) a.weight = this.upperWeight;

    // Props: ladle on grip_R while stirring; grimoire on book_socket while reading;
    // held ingredient/potion stays on native hand_R_socket (including during game_drink!)
    const act = this.upper?.getClip().name;
    const t = this.upper?.time ?? 0;
    this.ladle.visible = act === 'tp_stir';
    const open = act === 'tp_book' || act === 'tp_bookFlip' || (act === 'tp_bookOpen' && t > 0.35) || (act === 'tp_bookClose' && t < 0.5);
    this.bookOpen.visible = open;
    this.bookClosed.visible = !open && (act === 'tp_bookOpen' || act === 'tp_bookClose');
    if (this.held) {
      if (this.held.parent !== this.handSocket) this.handSocket.add(this.held);
      this.held.visible = !open && !this.bookClosed.visible && act !== 'tp_stir';
    }
    this.mixer.update(dt);
  }
}
