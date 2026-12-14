import * as THREE from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { dress, fitted } from './assets.js';
import {
  MUSHY_SCALE,
  attachMushySockets,
  createMushyMaterial,
  normalizeMushyArmature,
  setMushySkin,
  requestMushySkin,
  commitMushySkin,
  cancelMushySkinRequest,
  releaseMushySkins,
  prepareMushyClip,
} from './mushy.js';
import { collectSkinMorphUniforms } from './skinMorph.js';
import { disposeCarriedMesh } from './carriedItems.js';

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

// Reusable scratch math for smooth 3P arm IK, pitch, and levitation (zero per-frame allocations)
const _qAxis = new THREE.Vector3();
const _qDelta = new THREE.Quaternion();
const _qWorld = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qModel = new THREE.Quaternion();
const _qModelToSock = new THREE.Quaternion();
const _qSpin = new THREE.Quaternion();
const _qIk1 = new THREE.Quaternion();
const _qIkLocal = new THREE.Quaternion();
const _levEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _vUp = new THREE.Vector3();
const _vModelPos = new THREE.Vector3();
const _vSh = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vElbow = new THREE.Vector3();
const _vWrist = new THREE.Vector3();
const _vTmp1 = new THREE.Vector3();
const _vBend = new THREE.Vector3();
const _vUDir = new THREE.Vector3();
const _vFDir = new THREE.Vector3();
const _vFin = new THREE.Vector3();
const _vPlm = new THREE.Vector3();
const _vDors = new THREE.Vector3();
const _vHint = new THREE.Vector3();
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _bz = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _fwdFallback = new THREE.Vector3(0, 0, 1);
const _upFallback = new THREE.Vector3(0, 1, 0);

const PITCH_BONES = [
  ['mixamorigSpine2', 0.35],
  ['mixamorigHead', 0.5],
];

/** Analytic 2-bone IK solver in world space (zero GC, zero NaN). */
function solveTwoBoneIK3P(shoulder, target, pole, L1, L2, outElbow, outWrist) {
  _vTmp1.subVectors(target, shoulder);
  let d = _vTmp1.length();
  const minD = Math.abs(L1 - L2) + 0.025;
  const maxD = (L1 + L2) * 0.99;
  if (d < 1e-6) {
    _vTmp1.set(0, 0, 1);
    d = minD;
  } else {
    _vTmp1.multiplyScalar(1 / d);
    d = THREE.MathUtils.clamp(d, minD, maxD);
  }
  const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  _vBend.subVectors(pole, shoulder);
  _vBend.addScaledVector(_vTmp1, -_vBend.dot(_vTmp1));
  if (_vBend.lengthSq() < 1e-6) {
    _vBend.set(0, -1, 0);
    _vBend.addScaledVector(_vTmp1, -_vBend.dot(_vTmp1));
    if (_vBend.lengthSq() < 1e-6) _vBend.set(1, 0, 0);
  }
  _vBend.normalize();

  outElbow.copy(shoulder).addScaledVector(_vTmp1, L1 * cosA).addScaledVector(_vBend, L1 * sinA);
  outWrist.copy(shoulder).addScaledVector(_vTmp1, d);
}

/** Build an orthonormal quaternion with local +Y = `yDir` and local +Z aligned toward `zHint`. */
function quatFromYZ3P(yDir, zHint, outQ) {
  _by.copy(yDir);
  if (_by.lengthSq() < 1e-8) _by.set(0, 0, 1);
  else _by.normalize();

  _bz.copy(zHint).addScaledVector(_by, -zHint.dot(_by));
  if (_bz.lengthSq() < 1e-6) {
    const fb = Math.abs(_by.y) < 0.9 ? _upFallback : _fwdFallback;
    _bz.copy(fb).addScaledVector(_by, -fb.dot(_by));
  }
  _bz.normalize();
  _bx.crossVectors(_by, _bz).normalize();
  _bz.crossVectors(_bx, _by).normalize();
  _m4.makeBasis(_bx, _by, _bz);
  return outQ.setFromRotationMatrix(_m4);
}

function smoothEnvelope(u, a, b, c, d) {
  if (u <= a || u >= d) return 0;
  if (u < b) return THREE.MathUtils.smoothstep(u, a, b);
  if (u > c) return 1 - THREE.MathUtils.smoothstep(u, c, d);
  return 1;
}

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

  /** A new Mushy character wearing `hue`'s subtle tint and skin `skin` (shared/skins.js). */
  create(hue, skin = null) {
    return new Apprentice(this, hue, skin);
  }
}

export class Apprentice {
  constructor(kit, hue, skin = null) {
    this.model = cloneSkinned(kit.source);
    normalizeMushyArmature(this.model);
    this.model.scale.setScalar(MODEL_SCALE);
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      // Cast crisp contact shadows on the ground/scenery, but do not self-shadow the stylized
      // skinned character: MeshToonNodeMaterial keeps a 0.60 shadow floor on back-facing normals,
      // which makes low-angle PCF shadow lookups stripe/speckle across Mushy's curved stem & limbs
      // (especially at Tiny scale). Matches all other character props & foliage.
      o.castShadow = true;
      o.receiveShadow = false;
      o.frustumCulled = false;
      o.material = createMushyMaterial(o.material, { hue, pov: false, skin });
    });
    this.skin = skin;
    this.morphUniforms = collectSkinMorphUniforms(this.model);

    this.sockets = attachMushySockets(this.model);
    this.rightArmBone = this.model.getObjectByName('mixamorigRightArm');
    this.rightForeBone = this.model.getObjectByName('mixamorigRightForeArm');
    this.rightHandBone = this.model.getObjectByName('mixamorigRightHand');
    this.pitchBones = PITCH_BONES.map(([name, share]) => [this.model.getObjectByName(name), share]).filter(([b]) => b);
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
    this.carryLift = 0; // smooth 3P right-arm IK blend while holding an ingredient/potion
    this.stirLift = 0; // smooth 3P right-arm IK blend during cauldron stir
    this.bookLift = 0; // smooth 3P dual-arm IK blend during open Grimoire reading
    this.drinkLift = 0; // smooth 3P right-arm IK blend during potion drinking
    this.levBlend = 0; // 0 = gripped/empty, 1 = levitating above open right palm
    this.levClock = 0;
    this._lastSpeed = 0;
    this._heldBasePos = new THREE.Vector3();
    this._heldBaseQuat = new THREE.Quaternion();
    this._deferredClearHeld = false; // keep drink flask visible in hand until tp_drink completes

    // Evaluate initial frame so Armature scale (0.01) is active before measuring arm lengths & socket scales
    this.mixer.update(0);
    this.model.updateMatrixWorld(true);
    this.armR = this._bindArm('Right');
    this.armL = this._bindArm('Left');
    this.buildProps();
  }

  /** Collect bone refs and exact rest limb lengths (in 1:1 metres at bodyScale = 1). */
  _bindArm(side) {
    const p = `mixamorig${side}`;
    const upper = this.model.getObjectByName(`${p}Arm`);
    const fore = this.model.getObjectByName(`${p}ForeArm`);
    const hand = this.model.getObjectByName(`${p}Hand`);
    if (!upper || !fore || !hand) return null;
    const pU = upper.getWorldPosition(new THREE.Vector3());
    const pF = fore.getWorldPosition(new THREE.Vector3());
    const pH = hand.getWorldPosition(new THREE.Vector3());
    return {
      upper,
      fore,
      hand,
      L1: pU.distanceTo(pF),
      L2: pF.distanceTo(pH),
    };
  }

  /**
   * Post-mixer analytic 2-bone IK overlay for one 3P arm in character-space metres
   * (+Z forward, +Y up, -X right, +X left). Smoothly slerps Mixamo bones toward IK by `weight`.
   */
  _solveArmIK(arm, targetM, fingerM, palmM, poleM, weight, bodyScale = 1) {
    if (!arm || weight <= 0.002) return;
    const w = THREE.MathUtils.clamp(weight, 0, 1);
    const s = Math.max(bodyScale, 0.1);
    if (this.model.parent) this.model.parent.updateMatrixWorld(true);
    else this.model.updateMatrixWorld(true);

    this.model.getWorldPosition(_vModelPos);
    this.model.getWorldQuaternion(_qModel);

    _vTarget.set(targetM[0] * s, targetM[1] * s, targetM[2] * s).applyQuaternion(_qModel).add(_vModelPos);
    _vPole.set(poleM[0] * s, poleM[1] * s, poleM[2] * s).applyQuaternion(_qModel).add(_vModelPos);
    arm.upper.getWorldPosition(_vSh);

    solveTwoBoneIK3P(_vSh, _vTarget, _vPole, arm.L1 * s, arm.L2 * s, _vElbow, _vWrist);

    _vUDir.subVectors(_vElbow, _vSh).normalize();
    _vFDir.subVectors(_vWrist, _vElbow).normalize();
    _vFin.set(fingerM[0], fingerM[1], fingerM[2]).normalize().applyQuaternion(_qModel);
    _vPlm.set(palmM[0], palmM[1], palmM[2]).normalize().applyQuaternion(_qModel);
    _vDors.copy(_vPlm).negate();
    _vUp.set(0, 1, 0).applyQuaternion(_qModel);

    // 1. Upper arm
    _vHint.copy(_vUp).lerp(_vDors, 0.42).normalize();
    quatFromYZ3P(_vUDir, _vHint, _qIk1);
    arm.upper.parent.getWorldQuaternion(_qParent).invert();
    _qIkLocal.copy(_qParent).multiply(_qIk1);
    arm.upper.quaternion.slerp(_qIkLocal, w);
    arm.upper.updateMatrixWorld(false);

    // 2. Forearm (zero wrist twist!)
    quatFromYZ3P(_vFDir, _vDors, _qIk1);
    arm.fore.parent.getWorldQuaternion(_qParent).invert();
    _qIkLocal.copy(_qParent).multiply(_qIk1);
    arm.fore.quaternion.slerp(_qIkLocal, w);
    arm.fore.updateMatrixWorld(false);

    // 3. Hand (+Y along fingers, +Z out of palm)
    quatFromYZ3P(_vFin, _vPlm, _qIk1);
    arm.hand.parent.getWorldQuaternion(_qParent).invert();
    _qIkLocal.copy(_qParent).multiply(_qIk1);
    arm.hand.quaternion.slerp(_qIkLocal, w);
    arm.hand.updateMatrixWorld(true);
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
    this.heldLeft = null;
    this.heldKind = null;

    // Lightweight fallback glowing purple flask shown during tp_drink if network cleared belt before act arrived
    this._drinkFallbackFlask = new THREE.Group();
    const fbGlass = new THREE.MeshStandardNodeMaterial({
      color: 0xb388ff,
      emissive: 0x7c4dff,
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    const fbCork = new THREE.MeshStandardNodeMaterial({ color: 0x8d6e63, roughness: 0.85 });
    const fbBody = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 10), fbGlass);
    fbBody.position.y = 0.115;
    const fbNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.1, 8), fbGlass);
    fbNeck.position.y = 0.25;
    const fbTop = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.045, 8), fbCork);
    fbTop.position.y = 0.32;
    this._drinkFallbackFlask.add(fbBody, fbNeck, fbTop);
    this._drinkFallbackFlask.scale.setScalar(0.9 * this.handUnit);
    this._drinkFallbackFlask.visible = false;
    this.handSocket.add(this._drinkFallbackFlask);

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

  /** Carry metre-sized props on the right palm, plus an optional left-hand ingredient bundle. */
  hold(mesh, kind, left = null) {
    // If a bot/player drinks their last potion, keep the flask in hand until tp_drink finishes!
    if (!mesh && this.upperName === 'tp_drink' && this.held && this.heldKind === 'potion') {
      this._deferredClearHeld = true;
      return;
    }
    this._deferredClearHeld = false;
    disposeCarriedMesh(this.held);
    disposeCarriedMesh(this.heldLeft);
    this.heldLeft = left;
    if (left) {
      left.scale.multiplyScalar(0.9 * this.handUnit);
      this.leftHandSocket.add(left);
    }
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
  /** Leave for good: free the skin textures this Mushy wore (src/mushy.js). */
  dispose() {
    disposeCarriedMesh(this.held);
    disposeCarriedMesh(this.heldLeft);
    this.model.removeFromParent();
    releaseMushySkins(this.model);
  }

  /** Wear skin `id` (shared/skins.js): a texture swap, nothing recompiles. */
  setSkin(id) {
    if (id === this.skin) return;
    this.skin = id;
    this.model.traverse((o) => {
      if (o.isMesh) setMushySkin(o.material, id);
    });
  }

  /** Begin loading skin `id` for a TSL morph transition without rebinding `map` yet. */
  requestSkin(id, onReady) {
    let notified = false;
    this.model.traverse((o) => {
      if (!o.isMesh || !o.material?.userData?.baseMap) return;
      requestMushySkin(o.material, id, (tex) => {
        if (notified) return;
        notified = true;
        onReady?.(tex);
      });
    });
    if (!notified && !this.morphUniforms.length) onReady?.(null);
  }

  /** Commit a loaded skin texture onto all body meshes at the morph peak. */
  commitSkin(id, tex) {
    this.skin = id;
    this.model.traverse((o) => {
      if (o.isMesh && o.material?.userData?.baseMap) commitMushySkin(o.material, id, tex);
    });
  }

  /** Cancel a pending skin request when reversing back to the currently shown skin. */
  cancelSkinRequest(shownId) {
    this.skin = shownId;
    this.model.traverse((o) => {
      if (o.isMesh && o.material?.userData?.baseMap) cancelMushySkinRequest(o.material, shownId);
    });
  }

  setPose(pose) {
    if (this.pose === pose) return; // NEVER reset upper-body clip on repeated 20 Hz WS snapshots!
    this.pose = pose;
    if (!this.oneShot) this.playUpper(this.poseClip(this._lastSpeed));
  }

  /** A one-shot action someone did (network name, see TP_ACTION). */
  action(name) {
    const clip = TP_ACTION[name];
    if (!this.upperActions[clip]) return;
    this.playUpper(clip, 0.12, true);
    this.oneShot = this.upper;
  }

  /** Tilt upper spine & head cleanly for remote look pitch BEFORE procedural arm IK & levitation. */
  _applyPitch(pitch) {
    if (!pitch || Math.abs(pitch) < 1e-4) return;
    if (this.model.parent) this.model.parent.updateMatrixWorld(true);
    else this.model.updateMatrixWorld(true);
    this.model.getWorldQuaternion(_qModel);
    _qAxis.set(1, 0, 0).applyQuaternion(_qModel);
    for (const [bone, share] of this.pitchBones) {
      _qDelta.setFromAxisAngle(_qAxis, -pitch * share);
      bone.getWorldQuaternion(_qWorld).premultiply(_qDelta);
      bone.parent.getWorldQuaternion(_qParent).invert();
      bone.quaternion.copy(_qParent.multiply(_qWorld));
      bone.updateMatrixWorld(true);
    }
  }

  /** Recoil the whole body in the incoming impulse's direction, over any current clip. */
  hit(vx, vz, power) {
    const yaw = this.model.parent?.rotation.y ?? 0;
    const speed = Math.hypot(vx, vz) || 1;
    const angle = 0.24 * Math.sqrt(power);
    this.recoil = { left: 0.38, x: (vx * Math.sin(yaw) + vz * Math.cos(yaw)) / speed * angle, z: -(vx * Math.cos(yaw) - vz * Math.sin(yaw)) / speed * angle };
  }

  /**
   * @param {string} anim game animation name (idle, walk, run, strafe..., jump)
   * @param {number} speed measured ground speed (m/s, world)
   * @param {boolean} back walking backwards
   * @param {number} bodyScale potion scale of the body (the clips' stride scales with it)
   * @param {number} dt
   * @param {number} [pitch] optional look pitch (radians)
   */
  update(anim, speed, back, bodyScale, dt, pitch = 0) {
    const safeDt = Math.max(dt, 0);
    this._lastSpeed = speed;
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
        slot.blend = Math.max(0, slot.blend - safeDt * slot.fadeRate);
      }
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

    // 4. Props visibility: ladle while stirring; grimoire while reading; right-handed flask for drink & hold!
    const act = this.upperName;
    const t = this.upper?.time ?? 0;
    const dur = Math.max(this.upper?.getClip().duration ?? 1, 0.05);
    const uAct = THREE.MathUtils.clamp(t / dur, 0, 1);

    this.ladle.visible = act === 'tp_stir';
    const isBookAct = act === 'tp_book' || act === 'tp_bookOpen' || act === 'tp_bookFlip' || act === 'tp_bookClose';
    const open =
      act === 'tp_book' ||
      act === 'tp_bookFlip' ||
      (act === 'tp_bookOpen' && t > 0.25) ||
      (act === 'tp_bookClose' && t < 0.5);
    this.bookOpen.visible = open;
    this.bookClosed.visible = !open && (act === 'tp_bookOpen' || act === 'tp_bookClose');

    // Always keep held object cleanly on Mushy's right hand_R_socket (including right-handed drinking!)
    if (this.held) {
      if (this.held.parent !== this.handSocket) this.handSocket.add(this.held);
      this.held.visible = !open && !this.bookClosed.visible && act !== 'tp_stir';
    }
    if (this.heldLeft) this.heldLeft.visible = !open && !this.bookClosed.visible && act !== 'tp_stir';
    const useDrinkFallback = act === 'tp_drink' && !this.held;
    if (this._drinkFallbackFlask) this._drinkFallbackFlask.visible = useDrinkFallback;

    this.mixer.update(safeDt);
    if (this.recoil) {
      this.recoil.left = Math.max(0, this.recoil.left - safeDt);
      const k = this.recoil.left / 0.38;
      this.model.rotation.x = this.recoil.x * k * k;
      this.model.rotation.z = this.recoil.z * k * k;
      if (!this.recoil.left) this.recoil = null;
    }
    this._applyPitch(pitch);

    // 5. Unmistakable Post-Mixer 3P Procedural Arm IK Overrides (never drooped or overridden by Walk/Run!)
    const liftK = 1 - Math.exp(-12 * safeDt);
    const isHolding = act === 'tp_hold_idle' || act === 'tp_hold_walk';
    const isDrinking = act === 'tp_drink';
    const isStirring = act === 'tp_stir';

    this.carryLift += ((isHolding ? this.upperWeight : 0) - this.carryLift) * liftK;
    this.bookLift += ((isBookAct ? this.upperWeight : 0) - this.bookLift) * liftK;
    this.drinkLift += ((isDrinking ? this.upperWeight : 0) - this.drinkLift) * liftK;
    this.stirLift += ((isStirring ? this.upperWeight : 0) - this.stirLift) * liftK;

    if (isHolding || this.carryLift > 0.005) {
      this.levClock += safeDt;
    }

    // 5a. HOLDING (idle, walk, OR sprint): right arm raised clearly forward palm-up, cradling levitating item!
    if (this.carryLift > 0.005) {
      const moveRatio = THREE.MathUtils.clamp(speed / 3.5, 0, 1);
      const strideBob = Math.sin(this.levClock * (4.5 + moveRatio * 4.5)) * (0.006 + 0.014 * moveRatio);
      const strideSway = Math.cos(this.levClock * (2.25 + moveRatio * 2.25)) * 0.01 * moveRatio;
      this._solveArmIK(
        this.armR,
        [-0.29 + strideSway, 0.84 + strideBob, 0.33],
        [0.06, 0.16, 0.98], // fingers pointing forward
        [0.08, 0.98, 0.16], // open palm facing straight UP!
        [-0.42, 0.72, 0.04],
        this.carryLift,
        bodyScale
      );
    }

    if (this.heldLeft?.visible && !isBookAct && !isStirring && !isDrinking) {
      this._solveArmIK(this.armL, [0.29, 0.84 + Math.sin(this.levClock * 4.5 + 0.3) * 0.008, 0.33],
        [-0.06, 0.16, 0.98], [-0.08, 0.98, 0.16], [0.42, 0.72, 0.04], this.upperWeight, bodyScale);
    }

    // 5b. OPEN GRIMOIRE: BOTH arms raised cleanly in front of chest framing the open book (zero clipping!)
    if (this.bookLift > 0.005) {
      const flipArc = act === 'tp_bookFlip' ? Math.sin(uAct * Math.PI) : 0;
      const rx = -0.21 + flipArc * 0.16;
      const ry = 0.94 + flipArc * 0.07;
      const rz = 0.36 + flipArc * 0.04;
      this._solveArmIK(
        this.armR,
        [rx, ry, rz],
        [0.14, 0.56, 0.82],
        [0.64, 0.66, -0.39],
        [-0.38, 0.76, 0.1],
        this.bookLift,
        bodyScale
      );
      this._solveArmIK(
        this.armL,
        [0.21, 0.94, 0.36],
        [-0.14, 0.56, 0.82],
        [-0.64, 0.66, -0.39],
        [0.38, 0.76, 0.1],
        this.bookLift,
        bodyScale
      );
    }

    // 5c. DRINKING: right arm lifts flask unmistakably up to Mushy's mouth & tilts ~95deg with 2 gulps!
    if (this.drinkLift > 0.005) {
      const env = smoothEnvelope(uAct, 0.0, 0.18, 0.82, 1.0);
      const pour = smoothEnvelope(uAct, 0.16, 0.28, 0.74, 0.88);
      const gulp = pour * Math.pow(Math.max(0, Math.sin(((uAct - 0.24) / 0.52) * Math.PI * 2)), 1.3);
      const w = this.drinkLift * Math.max(env, 0.15);
      this._solveArmIK(
        this.armR,
        [-0.08 - (1 - env) * 0.14, 0.88 + env * 0.21 + gulp * 0.025, 0.33 - env * 0.05],
        [0.35, 0.42 + pour * 0.45, 0.84 - pour * 0.52],
        [0.82, -0.24 - pour * 0.42, -0.52],
        [-0.36, 0.82, 0.16],
        w,
        bodyScale
      );
    }

    // 5d. STIRRING: right arm extends forward over cauldron rim driving 2 clear horizontal stirring circles!
    if (this.stirLift > 0.005 && this.ladle.visible) {
      const env = smoothEnvelope(uAct, 0.0, 0.12, 0.88, 1.0);
      const theta = uAct * Math.PI * 4; // 2 smooth complete circles
      const rad = 0.1 * env;
      this._solveArmIK(
        this.armR,
        [-0.08 + Math.cos(theta) * rad, 0.97 + Math.sin(theta) * 0.02 * env, 0.39 + Math.sin(theta) * rad * 0.85],
        [0.08, 0.14, 0.98],
        [0.95, 0.15, -0.26],
        [-0.36, 0.84, 0.12],
        this.stirLift,
        bodyScale
      );
      if (this.model.parent) this.model.parent.updateMatrixWorld(true);
      else this.model.updateMatrixWorld(true);
      this.model.getWorldQuaternion(_qModel);
      // Plunge ladle bowl cleanly down & forward right into the glowing cauldron brew!
      const wantDown = _qAxis.set(0, -0.82, 0.57).normalize().applyQuaternion(_qModel);
      this.gripSocket.getWorldQuaternion(_qParent);
      const curDown = _vUp.set(0, -1, 0).applyQuaternion(_qParent);
      _qDelta.setFromUnitVectors(curDown, wantDown);
      this.ladle.quaternion.copy(_qParent).invert().multiply(_qDelta).multiply(_qParent);
    } else if (this.ladle.visible) {
      this.ladle.rotation.set(0, 0, 0);
    }

    // 5e. Crisp 3P procedural accents for Grab, Throw, and alternating Punch so they read clearly from afar
    if (act === 'tp_grab') {
      const w = smoothEnvelope(uAct, 0.0, 0.25, 0.65, 1.0) * this.upperWeight;
      this._solveArmIK(this.armR, [-0.14, 0.92, 0.44], [0.05, -0.1, 0.99], [0.2, -0.92, 0.34], [-0.36, 0.78, 0.1], w * 0.85, bodyScale);
    } else if (act === 'tp_throw') {
      const w = smoothEnvelope(uAct, 0.0, 0.15, 0.75, 1.0) * this.upperWeight;
      const whip = THREE.MathUtils.smoothstep(uAct, 0.18, 0.52);
      const tx = THREE.MathUtils.lerp(-0.28, -0.08, whip);
      const ty = THREE.MathUtils.lerp(1.16, 0.92, whip);
      const tz = THREE.MathUtils.lerp(0.1, 0.45, whip);
      this._solveArmIK(this.armR, [tx, ty, tz], [0.1, 0.2 - whip * 0.35, 0.95], [0.4, -0.8, 0.44], [-0.4, 0.84, 0.08], w * 0.85, bodyScale);
    } else if (act === 'tp_punch' || act === 'tp_punchLeft') {
      const isLeft = act === 'tp_punchLeft';
      const s = isLeft ? 1 : -1;
      const jab = smoothEnvelope(uAct, 0.05, 0.26, 0.48, 0.85) * this.upperWeight;
      this._solveArmIK(
        isLeft ? this.armL : this.armR,
        [0.08 * s, 0.98, 0.45],
        [-0.08 * s, 0.08, 0.99],
        [-0.5 * s, -0.84, 0.2],
        [0.36 * s, 0.84, 0.08],
        jab * 0.9,
        bodyScale
      );
    }

    if (this.heldLeft?.visible) {
      this.model.updateWorldMatrix(true, true);
      this.model.getWorldQuaternion(_qModel);
      this.leftHandSocket.getWorldQuaternion(_qWorld);
      _qModelToSock.copy(_qWorld).invert().multiply(_qModel);
      this.heldLeft.position.set(0, 0.092 + Math.sin(this.levClock * 2.5 + 0.5) * 0.012, 0)
        .applyQuaternion(_qModelToSock).multiplyScalar(this.handUnit);
      _levEuler.set(0, -this.levClock * 0.45, 0);
      this.heldLeft.quaternion.copy(_qModelToSock).multiply(_qSpin.setFromEuler(_levEuler));
    }

    // 6. 3P magical levitation above the open right palm for held items at rest (and crisp drink flask tilt!)
    const canLev = isHolding && !!this.held?.visible && this.held.parent === this.handSocket;
    if (isDrinking || !this.held) {
      this.levBlend = 0;
    } else {
      const wantLev = canLev ? this.upperWeight : 0;
      this.levBlend += (wantLev - this.levBlend) * liftK;
    }

    if (isDrinking) {
      // Orient the active potion flask cleanly gripped in Mushy's right hand, tipping cork ~95deg toward mouth!
      const flask = this.held ?? (useDrinkFallback ? this._drinkFallbackFlask : null);
      if (flask) {
        if (this.model.parent) this.model.parent.updateMatrixWorld(true);
        else this.model.updateMatrixWorld(true);
        this.model.getWorldQuaternion(_qModel);
        this.handSocket.getWorldQuaternion(_qWorld);
        _qModelToSock.copy(_qWorld).invert().multiply(_qModel);

        const pour = smoothEnvelope(uAct, 0.16, 0.3, 0.74, 0.88);
        const gulp = pour * Math.pow(Math.max(0, Math.sin(((uAct - 0.24) / 0.52) * Math.PI * 2)), 1.3);
        const tiltRad = -(pour * 1.58 + gulp * 0.24); // tilts flask +Y (cork) straight back (-Z) toward mouth!
        _levEuler.set(tiltRad, 0, 0, 'XYZ');
        _qSpin.setFromEuler(_levEuler);
        flask.quaternion.copy(_qModelToSock).multiply(_qSpin);
        flask.position.set(0, -0.025, 0.015).applyQuaternion(_qModelToSock).multiplyScalar(this.handUnit);
      }
      if (this.levFx) this.levFx.visible = false;
    } else if (this.levBlend > 0.005 && this.held && this.held.parent === this.handSocket) {
      if (this.model.parent) this.model.parent.updateMatrixWorld(true);
      else this.model.updateMatrixWorld(true);
      this.model.getWorldQuaternion(_qModel);
      this.handSocket.getWorldQuaternion(_qWorld);
      _qModelToSock.copy(_qWorld).invert().multiply(_qModel);

      const isPotion = this.heldKind === 'potion';
      const baseY = isPotion ? -0.04 : -0.015;
      const liftY = isPotion ? 0.07 : 0.092; // unmistakable clear floating gap above open right palm!
      const bobY = Math.sin(this.levClock * 2.5) * (isPotion ? 0.011 : 0.016);
      const yOff = THREE.MathUtils.lerp(baseY, liftY + bobY, this.levBlend);

      this.held.position.set(0, yOff, 0).applyQuaternion(_qModelToSock).multiplyScalar(this.handUnit);

      _levEuler.set(
        Math.sin(this.levClock * 1.4) * (isPotion ? 0.04 : 0.075),
        this.heldLeft ? Math.sin(this.levClock * 0.8) * 0.1 : this.levClock * (isPotion ? 0.48 : 0.82),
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
        const gs = (isPotion ? 0.14 : 0.175) * this.handUnit * pulse;
        this.levGlow.position.set(0, liftY * 0.46, 0).applyQuaternion(_qModelToSock).multiplyScalar(this.handUnit);
        this.levGlow.scale.set(gs, gs, 1);
        this.levGlow.material.color.setHex(isPotion ? 0xb49cff : 0xa4dcff);
        this.levGlow.material.opacity = (isPotion ? 0.46 : 0.65) * fxAlpha * pulse;

        for (const m of this.levMotes) {
          const u = (this.levClock * m.speed + m.phase) % 1;
          const env = Math.sin(u * Math.PI);
          const a = m.angle + u * 3.0 + this.levClock * 0.55;
          const r = m.radius * (1 - u * 0.25);
          const my = THREE.MathUtils.lerp(0.0, liftY + 0.034, u);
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
  }
}
