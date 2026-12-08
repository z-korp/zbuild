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

// Full-body character (public/models/mushy_33anims.glb): Mixamo skeleton with 33 real animations.
// Normalized to ~1.72 m tall with feet planted at y = 0 facing +Z. Horizontal root motion on
// mixamorigHips is stripped while keeping vertical bounce. Used for remote players, bots, and
// the local player's shadow caster.

export const MODEL_SCALE = MUSHY_SCALE;

/** Ground speed of each looping clip at MODEL_SCALE (m/s), measured from Mixamo stride lengths. */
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

/** Source Mixamo clip definitions for locomotion (root-motion stripped). */
const LOCO_SOURCES = {
  idle: { src: 'holding idle' },
  walk: { src: 'Walking' },
  run: { src: 'Fast Run' },
  jump: { src: 'Running' },
  strafe_walk: { src: 'Walking' },
  strafe_run: { src: 'Running' },
};

/**
 * Upper-body / full-body actions over the network (see main.js `localAct`) mapped to
 * real Mixamo clips of mushy_33anims.glb with snappy frame trims and timeScale.
 */
const TP_ACTION_DEFS = {
  grab: { src: 'Pick Fruit', startFrame: 66, endFrame: 96, timeScale: 1.35, full: false },
  pickup: { src: 'Lifting', startFrame: 22, endFrame: 78, timeScale: 1.55, full: true },
  throw: { src: 'wheelbarrow dump', startFrame: 63, endFrame: 156, timeScale: 2.4, full: false },
  drink: { src: 'Drinking', startFrame: 54, endFrame: 150, timeScale: 1.8, full: false },
  stir: { src: 'watering', startFrame: 15, endFrame: 141, timeScale: 1.8, full: false },
  punch: { src: 'Punching', startFrame: null, endFrame: null, timeScale: 1.25, full: false },
  punchLeft: { src: 'Punching', startFrame: null, endFrame: null, timeScale: 1.25, full: false },
  bookOpen: { src: 'box idle', startFrame: 0, endFrame: 30, timeScale: 1.1, full: false },
  bookFlip: { src: 'box idle', startFrame: 0, endFrame: 24, timeScale: 1.1, full: false },
  bookClose: { src: 'Closing', startFrame: 0, endFrame: 40, timeScale: 1.1, full: false },
};

/** Looping upper-body poses while carrying an item or reading the grimoire. */
const TP_POSE_DEFS = {
  hold_idle: { src: 'holding idle' },
  hold_walk: { src: 'holding walk' },
  book: { src: 'box idle' },
};

const TP_ACTION = Object.fromEntries(Object.keys(TP_ACTION_DEFS).map((k) => [k, `tp_${k}`]));

/** Bones driven by the upper-body layer: spine, neck, head, shoulders, arms, hands, fingers. */
const UPPER = /^mixamorig:?(Spine\d?|Neck|Head|HeadTop_End\w*|(Left|Right)(Shoulder|Arm|ForeArm|Hand\w*))$/;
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
      const prepared = prepareMushyClip(src, {
        name: `tp_${key}`,
        startFrame: def.startFrame,
        endFrame: def.endFrame,
      });
      const clip = def.full ? prepared : upperOnly(prepared);
      clip.userData = { full: def.full, timeScale: def.timeScale ?? 1, oneShot: true };
      this.upperClips.push(clip);
    }
    for (const [key, def] of Object.entries(TP_POSE_DEFS)) {
      const src = byName.get(def.src);
      if (!src) continue;
      const prepared = prepareMushyClip(src, { name: `tp_${key}` });
      const clip = upperOnly(prepared);
      clip.userData = { full: false, timeScale: 1, oneShot: false };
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
        half.setLoop(THREE.LoopRepeat, Infinity);
      }
    }
    this.current = null;
    this.play('idle', 0);

    // Upper-body layer: looping pose (holding item, reading) or one-shot action
    this.upperActions = Object.fromEntries(kit.upperClips.map((c) => [c.name, this.mixer.clipAction(c)]));
    for (const clip of kit.upperClips) {
      const a = this.upperActions[clip.name];
      if (!a) continue;
      a.timeScale = clip.userData.timeScale ?? 1;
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
   * Props held by the 3rd-person body: ladle on grip_R while stirring, closed/open grimoire on
   * book_socket while reading, and `held` (ingredient/potion) on hand_R_socket (or hand_L_socket
   * during the left-handed Drinking clip).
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

  /** Put `mesh` (an ingredient or a potion, built in metres) in the right hand, or empty it. */
  hold(mesh, kind) {
    this.held?.removeFromParent();
    this.held = mesh;
    this.heldKind = mesh ? kind : null;
    if (!mesh) return;
    mesh.scale.multiplyScalar(0.85 * this.handUnit);
    mesh.quaternion.copy(this.upright('tp_hold_idle'));
    mesh.position
      .set(0, kind === 'potion' ? -0.05 : -0.02, 0)
      .applyQuaternion(mesh.quaternion)
      .multiplyScalar(this.handUnit);
    this.handSocket.add(mesh);
  }

  /** Socket-space rotation that keeps an object upright in the body's frame in pose `clip`. */
  upright(clip) {
    this.uprights ??= {};
    if (this.uprights[clip]) return this.uprights[clip];
    const q = new THREE.Quaternion();
    const action = this.upperActions[clip];
    if (action) {
      const probe = cloneSkinned(this.model);
      normalizeMushyArmature(probe);
      const mixer = new THREE.AnimationMixer(probe);
      mixer.clipAction(action.getClip()).play();
      mixer.update(0);
      probe.updateMatrixWorld(true);
      const socket = probe.getObjectByName('hand_R_socket');
      if (socket) {
        q.copy(socket.getWorldQuaternion(new THREE.Quaternion()))
          .invert()
          .multiply(probe.getWorldQuaternion(new THREE.Quaternion()));
      }
    }
    return (this.uprights[clip] = q);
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
      const warp = this.upper?.loop === THREE.LoopRepeat && next.loop === THREE.LoopRepeat;
      next.reset().play();
      if (this.upper && this.upper !== next) next.crossFadeFrom(this.upper, fade, warp);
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
      : clip === 'jump'
        ? 0.55
        : 1;
    this.current.lower.timeScale = this.current.upper.timeScale = scale;

    // One-shot over: return to resting pose
    if (this.oneShot) {
      const dur = this.oneShot.getClip().duration;
      const ts = Math.max(this.oneShot.timeScale, 0.1);
      if (this.oneShot.time >= dur - Math.min(0.18 * ts, dur * 0.25)) {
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

    // Props: ladle while stirring; grimoire while reading; move potion to left hand during Drinking
    const act = this.upper?.getClip().name;
    const t = this.upper?.time ?? 0;
    this.ladle.visible = act === 'tp_stir';
    const open = act === 'tp_book' || act === 'tp_bookFlip' || (act === 'tp_bookOpen' && t > 0.35) || (act === 'tp_bookClose' && t < 0.5);
    this.bookOpen.visible = open;
    this.bookClosed.visible = !open && (act === 'tp_bookOpen' || act === 'tp_bookClose');
    if (this.held) {
      const targetSocket = act === 'tp_drink' && this.leftHandSocket ? this.leftHandSocket : this.handSocket;
      if (this.held.parent !== targetSocket) targetSocket.add(this.held);
      this.held.visible = !open && !this.bookClosed.visible && act !== 'tp_stir';
    }
    this.mixer.update(dt);
  }
}
