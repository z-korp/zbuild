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

export const TP_ACTION = Object.fromEntries(Object.keys(TP_ACTION_DEFS).map((k) => [k, `tp_${k}`]));

/** Bones driven by the upper-body layer: spine, neck, head, shoulders, arms, hands, fingers. */
export const UPPER_BONE_RE = /^mixamorig:?(Spine\d?|Neck|Head|HeadTop_End\w*|(Left|Right)(Shoulder|Arm|ForeArm|Hand\w*))$/;
const trackBone = (t) => t.name.slice(0, t.name.lastIndexOf('.'));

/** Split a locomotion clip into lower-body (+ Armature/Hips) and upper-body halves. */
function split(clip) {
  const upper = clip.tracks.filter((t) => UPPER_BONE_RE.test(trackBone(t)));
  const lower = clip.tracks.filter((t) => !UPPER_BONE_RE.test(trackBone(t)));
  return [
    new THREE.AnimationClip(clip.name, clip.duration, lower),
    new THREE.AnimationClip(`${clip.name}__upper`, clip.duration, upper),
  ];
}

/** Restrict an upper-body action/pose clip to upper-body tracks so it never fights Armature/legs. */
function upperOnly(clip) {
  const tracks = clip.tracks.filter((t) => UPPER_BONE_RE.test(trackBone(t)));
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

// Reusable scratch math for smooth 3P arm presentation lifts & levitation (zero per-frame allocations)
const _qAxis = new THREE.Vector3();
const _qDelta = new THREE.Quaternion();
const _qWorld = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qModel = new THREE.Quaternion();
const _qModelToSock = new THREE.Quaternion();
const _qSpin = new THREE.Quaternion();
const _levEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _vPalm = new THREE.Vector3();
const _vUp = new THREE.Vector3();

/** Soft radial arcane glow texture for 3P palm levitation (null-safe in headless Node tests). */
let _tpArcaneGlowTex = null;
function getTpArcaneGlowTexture() {
  if (_tpArcaneGlowTex || typeof document === 'undefined') return _tpArcaneGlowTex;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 128, 128);
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 60);
  g.addColorStop(0, 'rgba(240,252,255,0.98)');
  g.addColorStop(0.28, 'rgba(155,222,255,0.68)');
  g.addColorStop(0.58, 'rgba(166,126,255,0.28)');
  g.addColorStop(1, 'rgba(128,96,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  _tpArcaneGlowTex = new THREE.CanvasTexture(canvas);
  _tpArcaneGlowTex.colorSpace = THREE.SRGBColorSpace;
  return _tpArcaneGlowTex;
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
    this.rightArmBone = this.model.getObjectByName('mixamorigRightArm');
    this.rightForeBone = this.model.getObjectByName('mixamorigRightForeArm');
    this.rightHandBone = this.model.getObjectByName('mixamorigRightHand');
    this.mixer = new THREE.AnimationMixer(this.model);

    // Explicit per-clip fade weights prevent Three.js actions from ever stacking or fighting
    this.actions = Object.fromEntries(
      kit.clips.map(([lower, upper]) => [
        lower.name,
        {
          name: lower.name,
          lower: this.mixer.clipAction(lower),
          upper: this.mixer.clipAction(upper),
          blend: 0,
          fadeRate: 6,
        },
      ])
    );
    if (this.actions.jump) {
      this.actions.jump.lower.setLoop(THREE.LoopRepeat, Infinity);
      this.actions.jump.upper.setLoop(THREE.LoopRepeat, Infinity);
    }
    this.current = null;
    this.play('idle', 0);

    // Upper-body layer: looping pose (holding item, reading) or one-shot action
    this.upperActions = Object.fromEntries(kit.upperClips.map((c) => [c.name, this.mixer.clipAction(c)]));
    this.upperBlends = Object.fromEntries(kit.upperClips.map((c) => [c.name, { blend: 0, fadeRate: 7 }]));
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
    this.upperName = null;
    this.oneShot = null;
    this.pose = null; // 'ingredient' | 'potion' | 'book' | null
    this.upperWeight = 0;
    this.carryLift = 0; // smooth forward presentation lift on hold_idle / hold_walk
    this.stirLift = 0; // smooth cauldron-rim arm lift during stir
    this.bookLift = 0; // smooth right-arm balance lift during book reading
    this.levBlend = 0; // 0 = gripped/empty, 1 = levitating above open right palm
    this.levClock = 0;
    this._heldBasePos = new THREE.Vector3();
    this._heldBaseQuat = new THREE.Quaternion();
    this._deferredClearHeld = false; // keep drink flask visible in hand until tp_drink completes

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
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), wood);
    bowl.position.y = -0.57;
    this.ladle.add(handle, bowl);
    dress(this.ladle, 'ladle');
    this.ladle.scale.setScalar(unit(this.gripSocket));
    // Angle ladle gently forward-down so its bowl plunges clearly into the cauldron in front of Mushy
    this.ladle.rotation.set(0.22, 0, 0);
    this.ladle.visible = false;
    this.gripSocket.add(this.ladle);

    this.bookClosed = fitted('book', 0.25 * 0.9);
    this.bookOpen = fitted('grimoire', 0.42 * 0.92);
    // Lay open grimoire gently tilted up toward Mushy's eyes (natural open reading angle)
    this.bookOpen.rotation.set(0.38, Math.PI, 0);
    for (const b of [this.bookClosed, this.bookOpen]) {
      b.scale.multiplyScalar(unit(this.bookSocket));
      b.visible = false;
      this.bookSocket.add(b);
    }
    this.bookClosed.rotation.set(0, Math.PI / 2, 0);
    this.handUnit = unit(this.handSocket);
    this.held = null;
    this.heldKind = null;

    // Subtle 3P arcane palm glow + 3 tiny drifting magic motes under levitating items
    this.levFx = new THREE.Group();
    this.levFx.name = 'tp_levitation_fx';
    this.levFx.visible = false;
    const glowMat = new THREE.SpriteNodeMaterial({
      color: 0xa488ff,
      map: getTpArcaneGlowTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.levGlow = new THREE.Sprite(glowMat);
    this.levGlow.frustumCulled = false;
    this.levFx.add(this.levGlow);

    const moteGeo = new THREE.OctahedronGeometry(0.011, 0);
    const moteColors = [0xd9c2ff, 0x8ef7ff, 0xb8a0ff];
    this.levMotes = moteColors.map((hex, i) => {
      const mat = new THREE.MeshBasicNodeMaterial({
        color: hex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(moteGeo, mat);
      mesh.frustumCulled = false;
      this.levFx.add(mesh);
      return {
        mesh,
        mat,
        phase: i / 3,
        angle: i * ((Math.PI * 2) / 3) + 0.4,
        radius: 0.036 + (i % 2) * 0.014,
        speed: 0.65 + i * 0.1,
      };
    });
    this.handSocket.add(this.levFx);
  }

  /** Put `mesh` (an ingredient or a potion, built in metres) in the right hand, or empty it. */
  hold(mesh, kind) {
    // If a bot/player drinks their last potion, keep the flask in hand until tp_drink finishes!
    if (!mesh && this.upperName === 'tp_drink' && this.held && this.heldKind === 'potion') {
      this._deferredClearHeld = true;
      return;
    }
    this._deferredClearHeld = false;
    this.held?.removeFromParent();
    this.held = mesh;
    this.heldKind = mesh ? kind : null;
    if (!mesh) {
      this.levBlend = 0;
      if (this.levFx) this.levFx.visible = false;
      return;
    }
    mesh.scale.multiplyScalar(0.9 * this.handUnit);
    mesh.quaternion.copy(this.upright('tp_hold_idle'));
    mesh.position
      .set(0, kind === 'potion' ? -0.04 : -0.015, 0)
      .applyQuaternion(mesh.quaternion)
      .multiplyScalar(this.handUnit);
    this._heldBasePos.copy(mesh.position);
    this._heldBaseQuat.copy(mesh.quaternion);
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
      if (clip === 'tp_hold_idle') {
        this._applyRightArmLift(probe, probe.getObjectByName('mixamorigRightArm'), probe.getObjectByName('mixamorigRightForeArm'), 0.72, 0.35);
      }
      const socket = probe.getObjectByName('hand_R_socket');
      if (socket) {
        q.copy(socket.getWorldQuaternion(new THREE.Quaternion()))
          .invert()
          .multiply(probe.getWorldQuaternion(new THREE.Quaternion()));
      }
    }
    return (this.uprights[clip] = q);
  }

  /** Rotate right upper arm & forearm forward-up (+ optional outward abduction) in model space. */
  _applyRightArmLift(rootObj, upperBone, foreBone, upperRad, foreRad, abductRad = 0) {
    if (!upperBone || (Math.abs(upperRad) < 1e-4 && Math.abs(foreRad) < 1e-4 && Math.abs(abductRad) < 1e-4)) return;
    if (rootObj.parent) rootObj.parent.updateMatrixWorld(true);
    else rootObj.updateMatrixWorld(true);
    rootObj.getWorldQuaternion(_qModel);
    // Character faces +Z; rotating by -rad around +X lifts arm forward-up toward +Z / +Y!
    _qAxis.set(1, 0, 0).applyQuaternion(_qModel);
    if (Math.abs(upperRad) >= 1e-4 || Math.abs(abductRad) >= 1e-4) {
      upperBone.getWorldQuaternion(_qWorld);
      if (Math.abs(upperRad) >= 1e-4) {
        _qDelta.setFromAxisAngle(_qAxis, -upperRad);
        _qWorld.premultiply(_qDelta);
      }
      if (Math.abs(abductRad) >= 1e-4) {
        _qAxis.set(0, 0, 1).applyQuaternion(_qModel);
        _qDelta.setFromAxisAngle(_qAxis, -abductRad);
        _qWorld.premultiply(_qDelta);
      }
      upperBone.parent.getWorldQuaternion(_qParent).invert();
      upperBone.quaternion.copy(_qParent.multiply(_qWorld));
      upperBone.updateMatrixWorld(true);
    }
    if (foreBone && Math.abs(foreRad) >= 1e-4) {
      _qAxis.set(1, 0, 0).applyQuaternion(_qModel);
      _qDelta.setFromAxisAngle(_qAxis, -foreRad);
      foreBone.getWorldQuaternion(_qWorld).premultiply(_qDelta);
      foreBone.parent.getWorldQuaternion(_qParent).invert();
      foreBone.quaternion.copy(_qParent.multiply(_qWorld));
      foreBone.updateMatrixWorld(true);
    }
  }

  /** Switch locomotion clip cleanly using explicit blend weights (never leaves old clips fighting). */
  play(clip, fade = 0.18) {
    const next = this.actions[clip];
    if (!next || next === this.current) return;
    const rate = fade > 1e-4 ? 1 / fade : 1000;
    if (this.current) this.current.fadeRate = rate;
    next.fadeRate = rate;
    if (fade <= 1e-4) {
      for (const pair of Object.values(this.actions)) {
        if (pair !== next) {
          pair.blend = 0;
          pair.lower.stop();
          pair.upper.stop();
        }
      }
      next.blend = 1;
    } else if (next.blend <= 0.001) {
      next.blend = 0.01;
    }
    next.lower.reset().play();
    next.upper.reset().play();
    next.lower.enabled = true;
    next.upper.enabled = true;
    this.current = next;
  }

  /** Upper body: switch to `clip` (or null) cleanly; outgoing clips fade out and stop completely. */
  playUpper(clip, fade = 0.16, restart = false) {
    const next = clip ? this.upperActions[clip] : null;
    if (next === this.upper && !restart) return;
    const rate = fade > 1e-4 ? 1 / fade : 1000;
    if (this.upperName && this.upperBlends[this.upperName]) {
      this.upperBlends[this.upperName].fadeRate = rate;
    }
    if (next && clip) {
      const slot = this.upperBlends[clip];
      slot.fadeRate = rate;
      if (fade <= 1e-4) {
        for (const [k, a] of Object.entries(this.upperActions)) {
          if (k !== clip) {
            this.upperBlends[k].blend = 0;
            a.stop();
          }
        }
        slot.blend = 1;
      } else if (slot.blend <= 0.001 || restart) {
        slot.blend = this.upper ? 0.01 : 1;
      }
      next.reset().play();
      next.enabled = true;
    }
    this.upper = next;
    this.upperName = next ? clip : null;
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
    this.playUpper(clip, 0.12, true);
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
    const safeDt = Math.max(dt, 0);
    const clip = CLIP_OF[anim] ?? 'idle';
    this.play(clip);
    const base = CLIP_SPEED[clip];
    const scale = base
      ? THREE.MathUtils.clamp(speed / (base * bodyScale), 0.45, 2.8) * (back ? -1 : 1)
      : clip === 'jump'
        ? 0.55
        : 1;
    this.current.lower.timeScale = this.current.upper.timeScale = scale;

    // One-shot finished: clear deferred drink flask and transition cleanly to resting pose (or empty locomotion)
    if (this.oneShot) {
      const dur = this.oneShot.getClip().duration;
      const ts = Math.max(this.oneShot.timeScale, 0.1);
      if (this.oneShot.time >= dur - Math.min(0.16 * ts, dur * 0.22)) {
        if (this._deferredClearHeld) {
          this._deferredClearHeld = false;
          this.held?.removeFromParent();
          this.held = null;
          this.heldKind = null;
        }
        this.oneShot = null;
        this.playUpper(this.poseClip(speed));
      }
    } else if (this.pose) {
      this.playUpper(this.poseClip(speed));
    } else if (this.upper) {
      this.playUpper(null);
    }

    // 1. Advance upper-body master layer weight (0 = pure locomotion arms, 1 = upper action/pose)
    const targetUpper = this.upper ? 1 : 0;
    this.upperWeight += (targetUpper - this.upperWeight) * (1 - Math.exp(-12 * safeDt));
    if (!this.upper && this.upperWeight < 0.005) this.upperWeight = 0;

    // 2. Advance per-clip upper blends; STOP every faded-out clip so old one-shots NEVER stack!
    let upperSum = 0;
    for (const [name, slot] of Object.entries(this.upperBlends)) {
      const isActive = name === this.upperName;
      if (isActive) {
        slot.blend = Math.min(1, slot.blend + safeDt * slot.fadeRate);
      } else if (this.upper) {
        // Crossfading to a new upper clip -> fade outgoing clip down to 0 and stop it
        slot.blend = Math.max(0, slot.blend - safeDt * slot.fadeRate);
      }
      // When returning to empty locomotion (this.upper === null), outgoing clip rides down via this.upperWeight
      if (this.upperWeight <= 0.005 || slot.blend <= 0.001) {
        slot.blend = 0;
        const a = this.upperActions[name];
        if (a.isRunning() || a.weight > 0) {
          a.weight = 0;
          a.stop();
        }
      } else {
        upperSum += slot.blend;
      }
    }

    let fullWeight = 0;
    for (const [name, slot] of Object.entries(this.upperBlends)) {
      if (slot.blend <= 0) continue;
      const norm = upperSum > 1e-4 ? slot.blend / upperSum : 0;
      const w = norm * this.upperWeight;
      const a = this.upperActions[name];
      a.weight = w;
      if (!a.isRunning()) a.play();
      if (a.getClip().userData.full) fullWeight += w;
    }

    // 3. Advance per-clip locomotion blends; STOP every faded-out locomotion clip!
    let locoSum = 0;
    for (const pair of Object.values(this.actions)) {
      const isCur = pair === this.current;
      if (isCur) pair.blend = Math.min(1, pair.blend + safeDt * pair.fadeRate);
      else pair.blend = Math.max(0, pair.blend - safeDt * pair.fadeRate);

      if (pair.blend <= 0.001) {
        pair.blend = 0;
        if (pair.lower.isRunning() || pair.lower.weight > 0) {
          pair.lower.weight = 0;
          pair.lower.stop();
        }
        if (pair.upper.isRunning() || pair.upper.weight > 0) {
          pair.upper.weight = 0;
          pair.upper.stop();
        }
      } else {
        locoSum += pair.blend;
      }
    }

    const lowerMask = Math.max(0, 1 - fullWeight);
    const upperMask = Math.max(0, 1 - this.upperWeight);
    for (const pair of Object.values(this.actions)) {
      if (pair.blend <= 0) continue;
      const norm = locoSum > 1e-4 ? pair.blend / locoSum : 0;
      pair.lower.weight = norm * lowerMask;
      pair.upper.weight = norm * upperMask;
      if (!pair.lower.isRunning()) pair.lower.play();
      if (!pair.upper.isRunning()) pair.upper.play();
    }

    // 4. Props: ladle while stirring; grimoire while reading; move potion to left hand during Drinking
    const act = this.upperName;
    const t = this.upper?.time ?? 0;
    this.ladle.visible = act === 'tp_stir';
    const open =
      act === 'tp_book' ||
      act === 'tp_bookFlip' ||
      (act === 'tp_bookOpen' && t > 0.35) ||
      (act === 'tp_bookClose' && t < 0.5);
    this.bookOpen.visible = open;
    this.bookClosed.visible = !open && (act === 'tp_bookOpen' || act === 'tp_bookClose');
    if (this.held) {
      const targetSocket = act === 'tp_drink' && this.leftHandSocket ? this.leftHandSocket : this.handSocket;
      if (this.held.parent !== targetSocket) targetSocket.add(this.held);
      this.held.visible = !open && !this.bookClosed.visible && act !== 'tp_stir';
    }

    this.mixer.update(safeDt);

    // 5. Smooth 3P arm presentation: carry lift for held items, clean cauldron-stirring ladle plunge!
    const liftK = 1 - Math.exp(-10 * safeDt);
    const wantCarry = (act === 'tp_hold_idle' || act === 'tp_hold_walk') ? this.upperWeight : 0;
    const wantStir = act === 'tp_stir' ? this.upperWeight : 0;
    this.carryLift += (wantCarry - this.carryLift) * liftK;
    this.stirLift += (wantStir - this.stirLift) * liftK;

    if (this.carryLift > 0.005) {
      this._applyRightArmLift(
        this.model,
        this.rightArmBone,
        this.rightForeBone,
        this.carryLift * 0.62,
        this.carryLift * 0.3,
        this.carryLift * 0.28
      );
    }

    // 6. 3P magical levitation above the open right palm for held ingredients & flasks at rest (NOT drink/stir)
    const canLev =
      (act === 'tp_hold_idle' || act === 'tp_hold_walk') &&
      !!this.held?.visible &&
      this.held.parent === this.handSocket;
    if (act === 'tp_drink' || !this.held) {
      this.levBlend = 0;
    } else {
      const wantLev = canLev ? this.upperWeight : 0;
      this.levBlend += (wantLev - this.levBlend) * liftK;
    }

    if (this.levBlend > 0.005 && this.held && this.held.parent === this.handSocket) {
      this.levClock += safeDt;

      // Gently tilt right hand slightly palm-up underneath the levitating item
      if (this.rightHandBone) {
        if (this.model.parent) this.model.parent.updateMatrixWorld(true);
        else this.model.updateMatrixWorld(true);
        this.model.getWorldQuaternion(_qModel);
        this.rightHandBone.getWorldQuaternion(_qWorld);
        _vPalm.set(0, 0, 1).applyQuaternion(_qWorld).normalize();
        _vUp.set(0, 1, 0).applyQuaternion(_qModel).normalize();
        _qDelta.setFromUnitVectors(_vPalm, _vUp);
        _qSpin.identity().slerp(_qDelta, this.levBlend * 0.55);
        _qWorld.premultiply(_qSpin);
        this.rightHandBone.parent.getWorldQuaternion(_qParent).invert();
        this.rightHandBone.quaternion.copy(_qParent.multiply(_qWorld));
      }

      if (this.model.parent) this.model.parent.updateMatrixWorld(true);
      else this.model.updateMatrixWorld(true);
      this.model.getWorldQuaternion(_qModel);
      this.handSocket.getWorldQuaternion(_qWorld);
      _qModelToSock.copy(_qWorld).invert().multiply(_qModel);

      const isPotion = this.heldKind === 'potion';
      const baseY = isPotion ? -0.04 : -0.015;
      const liftY = isPotion ? 0.068 : 0.092; // clear floating gap above open right palm in 3P
      const bobY = Math.sin(this.levClock * 2.5) * (isPotion ? 0.011 : 0.016);
      const yOff = THREE.MathUtils.lerp(baseY, liftY + bobY, this.levBlend);

      this.held.position.set(0, yOff, 0).applyQuaternion(_qModelToSock).multiplyScalar(this.handUnit);

      _levEuler.set(
        Math.sin(this.levClock * 1.4) * (isPotion ? 0.04 : 0.075),
        this.levClock * (isPotion ? 0.48 : 0.82),
        Math.cos(this.levClock * 1.15) * (isPotion ? 0.035 : 0.065),
        'YXZ'
      );
      _qSpin.setFromEuler(_levEuler);
      _qDelta.copy(_qModelToSock).multiply(_qSpin);
      this.held.quaternion.copy(this._heldBaseQuat).slerp(_qDelta, this.levBlend);

      // Subtle 3P arcane palm glow + 3 tiny rising magic motes
      const fxAlpha = this.held.visible ? this.levBlend : 0;
      this.levFx.visible = fxAlpha > 0.02;
      if (this.levFx.visible) {
        const pulse = 0.88 + 0.12 * Math.sin(this.levClock * 3.4);
        const gs = (isPotion ? 0.135 : 0.165) * this.handUnit * pulse;
        this.levGlow.position.set(0, liftY * 0.45, 0).applyQuaternion(_qModelToSock).multiplyScalar(this.handUnit);
        this.levGlow.scale.set(gs, gs, 1);
        this.levGlow.material.color.setHex(isPotion ? 0xb49cff : 0xa4dcff);
        this.levGlow.material.opacity = (isPotion ? 0.44 : 0.62) * fxAlpha * pulse;

        for (const m of this.levMotes) {
          const u = (this.levClock * m.speed + m.phase) % 1;
          const env = Math.sin(u * Math.PI);
          const a = m.angle + u * 3.0 + this.levClock * 0.55;
          const r = m.radius * (1 - u * 0.25);
          const my = THREE.MathUtils.lerp(0.0, liftY + 0.032, u);
          m.mesh.position
            .set(Math.cos(a) * r, my, Math.sin(a) * r)
            .applyQuaternion(_qModelToSock)
            .multiplyScalar(this.handUnit);
          m.mesh.rotation.set(this.levClock * 1.6 + m.angle, this.levClock * 2.0, 0);
          m.mesh.scale.setScalar(Math.max(0.001, (0.75 + 0.55 * env) * this.handUnit * fxAlpha));
          m.mat.opacity = (isPotion ? 0.65 : 0.88) * env * fxAlpha;
        }
      }
    } else {
      if (this.held) {
        this.held.position.copy(this._heldBasePos);
        this.held.quaternion.copy(this._heldBaseQuat);
      }
      if (this.levFx) this.levFx.visible = false;
    }

    // During 3P stir: reach right arm forward-up over the cauldron rim & plunge ladle bowl cleanly into the brew!
    if (this.stirLift > 0.005 && this.ladle.visible) {
      this._applyRightArmLift(this.model, this.rightArmBone, this.rightForeBone, this.stirLift * 1.12, -this.stirLift * 0.12);
      if (this.model.parent) this.model.parent.updateMatrixWorld(true);
      else this.model.updateMatrixWorld(true);
      this.model.getWorldQuaternion(_qModel);
      // Desired ladle -Y (bowl) direction in world space: down & forward right into the cauldron mouth
      const wantDown = _qAxis.set(0, -0.78, 0.62).normalize().applyQuaternion(_qModel);
      this.gripSocket.getWorldQuaternion(_qParent);
      const curDown = new THREE.Vector3(0, -1, 0).applyQuaternion(_qParent);
      _qDelta.setFromUnitVectors(curDown, wantDown);
      this.ladle.quaternion.copy(_qParent).invert().multiply(_qDelta).multiply(_qParent);
    } else if (this.ladle.visible) {
      this.ladle.rotation.set(0, 0, 0);
    }
  }
}
