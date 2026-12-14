import * as THREE from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { abs, float, length, mix, sin, smoothstep, texture, time, uniform, uv, vec2, vec3 } from 'three/tsl';
import { dress } from './assets.js';
import { GrimoireBookTurn } from './grimoireBook.js';
import {
  MUSHY_ARMATURE_SCALE,
  MUSHY_SCALE,
  attachMushySockets,
  createMushyMaterial,
  setMushySkin,
  filterArmsOnlyGeometry,
  normalizeMushyArmature,
} from './mushy.js';

// First-person POV arms: Mushy's Peak-toon arms + hands mesh (head/torso/legs stripped via
// skin weights) driven directly in real time by a 2nd-order spring-damped FPS physics engine
// + analytic 2-bone IK + anatomical wrist quaternions + per-finger curl springs. Zero Mixamo
// 3rd-person clips ever touch the POV arms (3P bots/players in src/apprentice.js keep all 33
// Mixamo clips untouched). The Grimoire keeps its authored open/close motion and
// decoupled FOV, with a rigid spine hinge for page turns and hands cupping its covers.

/** One-shot FPS actions: snappy real-time timings (`duration`, key moment `at`) or Grimoire clips. */
export const ACTIONS = {
  grab: { duration: 0.3, at: 0.14 },
  pickup: { duration: 0.3, at: 0.14 },
  throw: { duration: 0.36, at: 0.15 },
  drink: { duration: 0.95, at: 0.58 },
  stir: { duration: 1.2, at: 0.6 },
  punch: { duration: 0.3, at: 0.1 },
  punchLeft: { duration: 0.3, at: 0.1 },
  bookOpen: { clip: 'fp_book_open', book: true, at: 1.1 },
  bookFlip: { clip: 'fp_book_flip', book: true, at: 1.0 },
  bookClose: { clip: 'fp_book_close', book: true, at: 1.33 },
};

/** Per-item POV fit: base sits cleanly at y = 0 so levitation hovers above the open palm with zero clipping. */
const POV_HELD_FIT = {
  potion: { scale: 0.27, x: 0.0, y: 0.0, z: 0.0 },
  moonfin: { scale: 0.34, rotY: -0.35, rotZ: 0.08, x: 0.0, y: 0.004, z: 0.0 },
  marshfrog: { scale: 0.27, rotY: Math.PI * 0.82, x: 0.0, y: 0.004, z: 0.0 },
  skullcandle: { scale: 0.27, rotY: Math.PI * 0.85, x: 0.0, y: 0.0, z: 0.0 },
  amethyst: { scale: 0.27, rotY: 0.35, x: 0.0, y: 0.0, z: 0.0 },
  bluecap: { scale: 0.28, rotY: 0.1, x: 0.0, y: 0.0, z: 0.0 },
  crimsonroot: { scale: 0.32, rotY: 0.2, x: 0.0, y: 0.0, z: 0.0 },
  grovehoney: { scale: 0.27, rotY: 0.2, x: 0.0, y: 0.0, z: 0.0 },
  pumpkin: { scale: 0.25, rotY: 0.2, x: 0.0, y: 0.006, z: 0.0 },
  stone: { scale: 0.22, rotY: 0.4, x: 0.0, y: 0.06, z: 0.0 }, // portal stone, pivot at its centre (src/portalQuest.js)
};

/** Soft radial arcane glow texture for palm levitation (null-safe in headless Node tests). */
let _arcaneGlowTex = null;
function getArcaneGlowTexture() {
  if (_arcaneGlowTex || typeof document === 'undefined') return _arcaneGlowTex;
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
  _arcaneGlowTex = new THREE.CanvasTexture(canvas);
  _arcaneGlowTex.colorSpace = THREE.SRGBColorSpace;
  return _arcaneGlowTex;
}

const BOOK_PARTS = [
  'Grimoire',
  'Grimoire_Corners',
  'Grimoire_Emblem',
  'Grimoire_Gem',
  'Grimoire_Clasp',
  'Grimoire_PageBlock',
  'Grimoire_Ribbon',
];
const PAGES = ['Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack'];
const FADE = 0.18;
const PICKUP_PITCH = THREE.MathUtils.degToRad(5.5);
const BASE_TAN_HALF_V = Math.tan(THREE.MathUtils.degToRad(75) / 2);
const AUTHORED_TAN_HALF_H = Math.tan(THREE.MathUtils.degToRad(78) / 2);

// Anchor Mushy's shoulder joints well below the bottom edge of the camera frustum (y = -0.35 m)
// so severed shoulder geometry can never enter view in any pose or FOV zoom.
const RIG_ANCHOR_Y = -1.35; // mixamorig*Arm bind y = 1.000 -> camera-space y = -0.35
const RIG_ANCHOR_Z = -0.01;
const SHOULDER_WIDE_UNITS = 0.24; // widen shoulders slightly (~3.3 cm each) for natural FPS framing

// Exact Mixamo finger curl deltas (radians) verified against Mushy's bind skeleton.
// Index & Middle curl purely around local +X; Thumb curls along its anatomical opposition arc.
const DEG = Math.PI / 180;
const FINGER_DELTA = {
  Index1: [92 * DEG, 0, 0],
  Index2: [95 * DEG, 0, 0],
  Index3: [55 * DEG, 0, 0],
  Middle1: [92 * DEG, 0, 0],
  Middle2: [95 * DEG, 0, 0],
  Middle3: [55 * DEG, 0, 0],
  // Sign s = +1 for Right, -1 for Left
  Thumb1: [12 * DEG, -7 * DEG, -29 * DEG],
  Thumb2: [7.5 * DEG, 9 * DEG, 51 * DEG],
  Thumb3: [6 * DEG, 5 * DEG, 42 * DEG],
};

/** POV zoom while reading the grimoire (< 1 leans in): its handwriting must read at 1080p. */
const BOOK_ZOOM = 0.54;

/** Fixed POV vertical FOV (deg): 75° base with 78° horizontal floor, independent of world FOV surges. */
export function viewmodelFov(aspect, zoom = 1) {
  const tanHalfV = Math.max(AUTHORED_TAN_HALF_H / Math.max(aspect, 0.1), BASE_TAN_HALF_V) * zoom;
  return THREE.MathUtils.radToDeg(2 * Math.atan(tanHalfV));
}

/** 0 before `a`, 1 between `b` and `c`, 0 after `d`, smooth in between. */
export function envelope(t, a, b, c, d) {
  if (t <= a || t >= d) return 0;
  if (t < b) return THREE.MathUtils.smoothstep(t, a, b);
  if (t > c) return 1 - THREE.MathUtils.smoothstep(t, c, d);
  return 1;
}

/**
 * Unconditionally stable analytical 2nd-order damped spring (under-, critically-, or over-damped).
 * Gives PEAK / Lethal Company weight, recoil, mouse sway, and smooth transitions without ever exploding.
 */
export class Spring1D {
  constructor(value = 0, omega = 18, zeta = 0.78) {
    this.x = value;
    this.v = 0;
    this.omega = omega;
    this.zeta = zeta;
  }

  reset(value = 0) {
    this.x = value;
    this.v = 0;
  }

  impulse(dv) {
    this.v += dv;
  }

  step(target, dt, omega = this.omega, zeta = this.zeta) {
    if (dt <= 0) return this.x;
    const h = Math.min(dt, 0.05);
    const dx = this.x - target;
    const w = Math.max(omega, 0.001);
    const z = Math.max(zeta, 0.01);
    if (z < 1 - 1e-4) {
      const wd = w * Math.sqrt(1 - z * z);
      const e = Math.exp(-z * w * h);
      const c = Math.cos(wd * h);
      const s = Math.sin(wd * h);
      const A = dx;
      const B = (this.v + z * w * dx) / wd;
      this.x = target + e * (A * c + B * s);
      this.v = e * ((B * wd - A * z * w) * c - (A * wd + B * z * w) * s);
    } else if (z > 1 + 1e-4) {
      const s = Math.sqrt(z * z - 1);
      const r1 = -w * (z - s);
      const r2 = -w * (z + s);
      const c2 = (this.v - r1 * dx) / (r2 - r1);
      const c1 = dx - c2;
      const e1 = Math.exp(r1 * h);
      const e2 = Math.exp(r2 * h);
      this.x = target + c1 * e1 + c2 * e2;
      this.v = c1 * r1 * e1 + c2 * r2 * e2;
    } else {
      const e = Math.exp(-w * h);
      const A = dx;
      const B = this.v + w * dx;
      this.x = target + e * (A + B * h);
      this.v = e * (B - w * (A + B * h));
    }
    return this.x;
  }
}

/** 3D second-order spring for hand positions, directions, and mouse look sway. */
export class SpringVec3 {
  constructor(x = 0, y = 0, z = 0, omega = 18, zeta = 0.78) {
    this.sx = new Spring1D(x, omega, zeta);
    this.sy = new Spring1D(y, omega, zeta);
    this.sz = new Spring1D(z, omega, zeta);
    this.value = new THREE.Vector3(x, y, z);
  }

  reset(x, y, z) {
    if (x?.isVector3) {
      this.sx.reset(x.x);
      this.sy.reset(x.y);
      this.sz.reset(x.z);
      this.value.copy(x);
    } else {
      this.sx.reset(x);
      this.sy.reset(y);
      this.sz.reset(z);
      this.value.set(x, y, z);
    }
  }

  impulse(vx, vy, vz) {
    this.sx.impulse(vx);
    this.sy.impulse(vy);
    this.sz.impulse(vz);
  }

  step(target, dt, omega, zeta) {
    this.value.set(
      this.sx.step(target.x, dt, omega, zeta),
      this.sy.step(target.y, dt, omega, zeta),
      this.sz.step(target.z, dt, omega, zeta)
    );
    return this.value;
  }
}

// Reusable scratch objects (zero per-frame GC allocations)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _uDir = new THREE.Vector3();
const _fDir = new THREE.Vector3();
const _bend = new THREE.Vector3();
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _bz = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qOff = new THREE.Quaternion();
const _qLevCam = new THREE.Quaternion();
const _qLevLocal = new THREE.Quaternion();
const _qHandCam = new THREE.Quaternion();
const _qInvHandCam = new THREE.Quaternion();
const _qIdent = new THREE.Quaternion();
const _vLev = new THREE.Vector3();
const _vLevTarget = new THREE.Vector3();
const _invOff = new THREE.Matrix4();
const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
const _levEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _upVec = new THREE.Vector3(0, 1, 0);
const _fwdVec = new THREE.Vector3(0, 0, -1);

/**
 * Analytic 2-bone IK solver in any shared coordinate space.
 * Computes exact elbow `outElbow` and clamped wrist `outWrist` with zero NaNs or hyperextension snap.
 */
export function solveTwoBoneIK(shoulder, target, pole, L1, L2, outElbow, outWrist) {
  _v1.subVectors(target, shoulder);
  let d = _v1.length();
  const minD = Math.abs(L1 - L2) + 0.025;
  const maxD = (L1 + L2) * 0.992;
  if (d < 1e-6) {
    _v1.set(0, 0, -1);
    d = minD;
  } else {
    _v1.multiplyScalar(1 / d);
    d = THREE.MathUtils.clamp(d, minD, maxD);
  }
  const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Project pole direction perpendicular to shoulder->target
  _bend.subVectors(pole, shoulder);
  _bend.addScaledVector(_v1, -_bend.dot(_v1));
  if (_bend.lengthSq() < 1e-6) {
    _bend.set(0, -1, 0);
    _bend.addScaledVector(_v1, -_bend.dot(_v1));
    if (_bend.lengthSq() < 1e-6) _bend.set(1, 0, 0);
  }
  _bend.normalize();

  outElbow.copy(shoulder).addScaledVector(_v1, L1 * cosA).addScaledVector(_bend, L1 * sinA);
  outWrist.copy(shoulder).addScaledVector(_v1, d);
}

/** Build an orthonormal rotation quaternion with local +Y = `yDir` and local +Z aligned toward `zHint`. */
function quatFromYZ(yDir, zHint, outQ) {
  _by.copy(yDir);
  if (_by.lengthSq() < 1e-8) _by.set(0, 0, -1);
  else _by.normalize();

  _bz.copy(zHint).addScaledVector(_by, -zHint.dot(_by));
  if (_bz.lengthSq() < 1e-6) {
    const fallback = Math.abs(_by.y) < 0.9 ? _upVec : _fwdVec;
    _bz.copy(fallback).addScaledVector(_by, -fallback.dot(_by));
  }
  _bz.normalize();
  _bx.crossVectors(_by, _bz).normalize();
  _bz.crossVectors(_bx, _by).normalize();
  _m4.makeBasis(_bx, _by, _bz);
  return outQ.setFromRotationMatrix(_m4);
}

/** Create a mutable camera-space hand pose structure. */
function makeHandPose(x = 0, y = -0.27, z = -0.29) {
  return {
    pos: new THREE.Vector3(x, y, z),
    finger: new THREE.Vector3(0, 0.1, -1),
    palm: new THREE.Vector3(x >= 0 ? -1 : 1, 0.15, 0),
    pole: new THREE.Vector3(x >= 0 ? 0.44 : -0.44, -0.48, -0.14),
    protract: new THREE.Vector3(0, 0, 0), // small off-screen shoulder follow (never enters frustum)
    thumbCurl: 0.16,
    indexCurl: 0.16,
    middleCurl: 0.16,
  };
}

function copyPose(dst, src) {
  dst.pos.copy(src.pos);
  dst.finger.copy(src.finger);
  dst.palm.copy(src.palm);
  dst.pole.copy(src.pole);
  dst.protract.copy(src.protract);
  dst.thumbCurl = src.thumbCurl;
  dst.indexCurl = src.indexCurl;
  dst.middleCurl = src.middleCurl;
}

function blendPose(dst, a, b, t) {
  dst.pos.lerpVectors(a.pos, b.pos, t);
  dst.finger.lerpVectors(a.finger, b.finger, t);
  dst.palm.lerpVectors(a.palm, b.palm, t);
  dst.pole.lerpVectors(a.pole, b.pole, t);
  dst.protract.lerpVectors(a.protract, b.protract, t);
  dst.thumbCurl = THREE.MathUtils.lerp(a.thumbCurl, b.thumbCurl, t);
  dst.indexCurl = THREE.MathUtils.lerp(a.indexCurl, b.indexCurl, t);
  dst.middleCurl = THREE.MathUtils.lerp(a.middleCurl, b.middleCurl, t);
}

function setPose(p, pos, finger, palm, curl, pole = null, protract = null) {
  p.pos.set(pos[0], pos[1], pos[2]);
  p.finger.set(finger[0], finger[1], finger[2]);
  p.palm.set(palm[0], palm[1], palm[2]);
  if (typeof curl === 'number') {
    p.thumbCurl = curl;
    p.indexCurl = curl;
    p.middleCurl = curl;
  } else {
    p.thumbCurl = curl[0];
    p.indexCurl = curl[1];
    p.middleCurl = curl[2];
  }
  if (pole) p.pole.set(pole[0], pole[1], pole[2]);
  if (protract) p.protract.set(protract[0], protract[1], protract[2]);
  else p.protract.set(0, 0, 0);
}

/** Smooth cubic Hermite ease [0..1] -> [0..1]. */
function easeInOut(t) {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function easeOutBack(t, s = 1.35) {
  const c = THREE.MathUtils.clamp(t, 0, 1) - 1;
  return 1 + (s + 1) * c * c * c + s * c * c;
}

function easeOutCubic(t) {
  const c = 1 - THREE.MathUtils.clamp(t, 0, 1);
  return 1 - c * c * c;
}

function easeInQuad(t) {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c;
}

/**
 * First-person POV viewmodel with real-time spring-damped physics, analytic 2-bone IK,
 * and individual finger curls on Mushy's arms, plus the animated Grimoire from apprenti_fp.glb.
 */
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
    this.offset = new THREE.Group(); // global mouse sway, landing recoil, roll tilt
    this.root.add(this.offset);

    // --- Mushy POV arms rig (arms + hands + fingers only, zero head/torso/legs, zero Mixamo clips) ---
    this.armsPivot = new THREE.Group();
    this.offset.add(this.armsPivot);

    const rig = cloneSkinned(mushyGltf.scene);
    normalizeMushyArmature(rig);
    rig.scale.setScalar(MUSHY_SCALE);
    rig.rotation.y = Math.PI; // Mushy faces +Z -> turn to face -Z (FPS camera look dir)
    rig.position.set(0, RIG_ANCHOR_Y, RIG_ANCHOR_Z);
    rig.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = false;
      o.frustumCulled = false;
      if (o.isSkinnedMesh) {
        // 0.78 keeps both full left & right upper arms cleanly while excluding torso/head/legs
        o.geometry = filterArmsOnlyGeometry(o, 0.78);
      }
      o.material = createMushyMaterial(o.material, { pov: true });
    });
    this.armsPivot.add(rig);
    this.model = rig;

    // Slightly widen shoulders off-screen for natural FPS framing
    const shL = rig.getObjectByName('mixamorigLeftShoulder');
    const shR = rig.getObjectByName('mixamorigRightShoulder');
    if (shL) shL.position.x -= SHOULDER_WIDE_UNITS;
    if (shR) shR.position.x += SHOULDER_WIDE_UNITS;

    // Bind arm chains & measure exact segment lengths directly from the skeleton
    this.root.updateMatrixWorld(true);
    this.armR = this._bindArmChain('Right');
    this.armL = this._bindArmChain('Left');

    // Sockets pre-scaled to 1 m world units so lab.js props & ladle work 1:1 in metres
    const unitScale = 1 / (MUSHY_ARMATURE_SCALE * MUSHY_SCALE);
    const sockets = attachMushySockets(rig, { unitScale });
    this.rightHandSocket = sockets.handSocket;
    this.leftHandSocket = sockets.leftHandSocket;
    this.grip = sockets.gripSocket;

    /** Right palm carrier: held ingredient or potion mounts here. */
    this.socket = new THREE.Object3D();
    this.socket.name = 'hand_R_socket_carrier';
    this.rightHandSocket.add(this.socket);
    this.leftSocket = new THREE.Object3D();
    this.leftSocket.name = 'hand_L_socket_carrier';
    this.leftHandSocket.add(this.leftSocket);
    this.carryCount = 0;

    // --- Grimoire rig from apprenti_fp.glb (upgraded parchment TSL shader + rich leather/brass materials) ---
    this.uFlipPhase = uniform(0);
    this.uFlipSheen = uniform(0);
    this.pageShaders = {};
    this._bookFallbackColor = new THREE.DataTexture(new Uint8Array([244, 230, 196, 255]), 1, 1, THREE.RGBAFormat);
    this._bookFallbackColor.colorSpace = THREE.SRGBColorSpace;
    this._bookFallbackColor.needsUpdate = true;
    this._bookFallbackGlow = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    this._bookFallbackGlow.colorSpace = THREE.SRGBColorSpace;
    this._bookFallbackGlow.needsUpdate = true;

    const pageSet = new Set(PAGES);
    this.bookModel = bookGltf.scene;
    this.bookModel.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = false;
      o.frustumCulled = false;
      if (o.name === 'Apprenti_FP_Mains') {
        o.visible = false;
        return;
      }
      if (pageSet.has(o.name)) {
        const { material, pageTex, glowTex } = this._createGrimoirePageMaterial(o.name);
        o.material = material;
        this.pageShaders[o.name] = { material, pageTex, glowTex };
      } else {
        o.material = this._upgradeGrimoireBindingMaterial(o);
      }
    });
    /** Grimoire page materials by mesh name; use `setPageTexture` for color + arcane glow maps. */
    this.pageMaterials = Object.fromEntries(PAGES.map((n) => [n, this.bookModel.getObjectByName(n)?.material]).filter(([, m]) => m));
    // every grimoire part (covers first), each a separate object in the glb so it can be recoloured
    this.bookMeshes = [...BOOK_PARTS, ...PAGES].map((n) => this.bookModel.getObjectByName(n)).filter(Boolean);
    for (const m of this.bookMeshes) m.visible = false;
    this.bookCoverL = this.bookModel.getObjectByName('Grimoire_CoverL');
    this.bookCoverR = this.bookModel.getObjectByName('Grimoire_CoverR');
    this.bookFlip1 = this.bookModel.getObjectByName('Grimoire_Flip1');
    this.bookFlip2 = this.bookModel.getObjectByName('Grimoire_Flip2');
    this.bookPageFlip = this.bookModel.getObjectByName('Grimoire_PageFlip');
    this.bookTurn = new GrimoireBookTurn(this.bookModel);
    this.offset.add(this.bookModel);

    // Warm local candlelight illuminating the open grimoire + subtle drifting golden/violet dust motes
    this.bookLight = new THREE.PointLight(0xffcb7d, 0, 1.8, 1.0);
    this.bookLight.position.set(0, 0.26, -0.04);
    this.offset.add(this.bookLight);
    this.bookFx = this._buildBookMagicFx();
    this.offset.add(this.bookFx);
    this.bookGlowBlend = new Spring1D(0, 9, 0.9);
    this.bookFlipSpark = 0;

    this.bookOpen = false;
    this.zoom = 1; // POV camera zoom, < 1 while reading Grimoire

    // Own camera with a fixed base FOV (75° V, 78° H floor), decoupled from dynamic world FOV
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 10);

    // --- Book animation mixer ONLY (Mushy arms use zero Mixamo clips!) ---
    this.bookMixer = new THREE.AnimationMixer(this.bookModel);
    this.actions = {};
    for (const c of bookGltf.animations) {
      if (!c.name.startsWith('fp_book')) continue;
      const action = this.bookMixer.clipAction(this.bookTurn.clip(c));
      if (c.name !== 'fp_book_idle') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions[c.name] = action;
    }

    this.currentBook = null;
    this.held = null; // null | 'ingredient' | 'potion'
    this.oneShot = null; // { name, def, time, duration, aimTarget: Vector3 | null, at: fn | null, action?: AnimationAction }
    this.punchLeft = false;
    this.wasGrounded = true;
    this.airTime = 0;
    this.cameraPitch = 0;
    this.clock = 0;

    // --- 2nd-Order Spring-Damped FPS Physics State ---
    this.swayPos = new SpringVec3(0, 0, 0, 15, 0.72); // mouse look lag translation
    this.swayRot = new SpringVec3(0, 0, 0, 14, 0.74); // mouse look lag rotation + banking tilt
    this.vertSpring = new Spring1D(0, 19, 0.56); // jump lift & landing bounce
    this.moveWeight = new Spring1D(0, 12, 0.85);
    this.sprintWeight = new Spring1D(0, 13, 0.82);
    this.airWeight = new Spring1D(0, 11, 0.8);
    this.bookHandBlend = new Spring1D(0, 14, 0.86);
    this.levBlend = new Spring1D(0, 14, 0.82); // 0 = gripped/empty, 1 = levitating above open palm
    this.drinkGripBlend = new Spring1D(0, 18, 0.88); // 1 = side-gripped flask during drink pour
    this.levLag = new SpringVec3(0, 0, 0, 10.5, 0.56); // soft weightless lag during turns & movement
    this.levClock = 0;

    // Per-hand smooth kinematic springs (carry hands seamlessly between poses)
    this.handSpringR = this._makeHandSprings(makeHandPose(0.28, -0.27, -0.29));
    this.handSpringL = this._makeHandSprings(makeHandPose(-0.28, -0.27, -0.29));

    // Scratch poses for per-frame evaluation
    this._targetR = makeHandPose(0.28, -0.27, -0.29);
    this._targetL = makeHandPose(-0.28, -0.27, -0.29);
    this._restR = makeHandPose(0.28, -0.27, -0.29);
    this._restL = makeHandPose(-0.28, -0.27, -0.29);
    this._evalR = makeHandPose(0.28, -0.27, -0.29);
    this._evalL = makeHandPose(-0.28, -0.27, -0.29);
    this._bookR = makeHandPose(0.19, -0.15, -0.39);
    this._bookL = makeHandPose(-0.19, -0.15, -0.39);

    this.bobPhase = 0;
    this.lookVelocity = new THREE.Vector2();
    this.prevYaw = 0;
    this.prevPitch = 0;
    this._hasPrevLook = false;

    // Compute exact upright quaternions for held ingredients & potions from our open palm-up hold poses
    this.socket.userData.upright = {};
    this._holdHandQ = {};
    for (const kind of ['ingredient', 'potion']) {
      this._evalHoldPose(kind, this._targetR, this._targetL);
      this._snapHandSprings(this.handSpringR, this._targetR);
      this._snapHandSprings(this.handSpringL, this._targetL);
      this.root.position.set(0, 0, 0);
      this.root.quaternion.identity();
      this.offset.position.set(0, 0, 0);
      this.offset.quaternion.identity();
      this.root.updateMatrixWorld(true);
      this._solveArm(this.armR, this._targetR, 1);
      this._solveArm(this.armL, this._targetL, -1);
      this.root.updateMatrixWorld(true);
      const qHand = this.rightHandSocket.getWorldQuaternion(new THREE.Quaternion());
      this._holdHandQ[kind] = qHand;
      this.socket.userData.upright[kind] = qHand.clone().invert();
    }

    // Calibrate the mirrored palm using the same rig and IK as the primary hand.
    this._evalLeftHoldPose(this._targetL);
    this._solveArm(this.armL, this._targetL, -1);
    this.root.updateMatrixWorld(true);
    this._leftHoldQ = this.leftHandSocket.getWorldQuaternion(new THREE.Quaternion());
    this.leftSocket.userData.upright = { ingredient: this._leftHoldQ.clone().invert() };

    // Measure exact socket transform that rotates a levitating potion smoothly into Mushy's side-grip for drinking
    this._evalDrinkGripPose(this._targetR, this._targetL);
    this.root.updateMatrixWorld(true);
    this._solveArm(this.armR, this._targetR, 1);
    this._solveArm(this.armL, this._targetL, -1);
    this.root.updateMatrixWorld(true);
    const qDrinkGrip = this.rightHandSocket.getWorldQuaternion(new THREE.Quaternion());
    this._drinkSocketQ = qDrinkGrip.clone().invert().multiply(this._holdHandQ.potion);
    this._drinkSocketPos = new THREE.Vector3(0.005, -0.025, 0.013).applyQuaternion(qDrinkGrip.clone().invert());

    // Fit carried items upright above either palm (called by lab.js showHeld)
    for (const socket of [this.socket, this.leftSocket]) socket.userData.fitHeld = (mesh, kind, id, slot = { offset: [0, 0, 0], scale: 1 }) => {
      const fit =
        kind === 'potion'
          ? POV_HELD_FIT.potion
          : (POV_HELD_FIT[id] ?? { scale: 0.27, x: 0.0, y: 0.0, z: 0.0 });
      const upright = socket.userData.upright?.[kind];
      if (upright) mesh.quaternion.copy(upright);
      mesh.position.set((fit.x ?? 0) + slot.offset[0], (fit.y ?? 0) + slot.offset[1], (fit.z ?? 0) + slot.offset[2]);
      if (upright) mesh.position.applyQuaternion(upright);
      if (fit.rotY || fit.rotZ) {
        mesh.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, fit.rotY ?? 0, fit.rotZ ?? 0)));
      }
      mesh.scale.setScalar(fit.scale * slot.scale);
    };

    // Subtle arcane levitation glow + 4 tiny drifting magic motes between open palm and floating item
    this.levFx = this._buildLevitationFx();
    this.rightHandSocket.add(this.levFx);

    // Ladle, shown only while stirring: grip_R holds it in a hammer grip, bowl straight down in the cauldron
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

    // Measure exact mid-stir ladle bowl position in camera space so main.js lines up with the cauldron
    this.stirBowl = new THREE.Vector3(0.05, -0.68, -0.44);
    this._evalStirPose(ACTIONS.stir.at / ACTIONS.stir.duration, this._targetR, this._targetL);
    this.root.updateMatrixWorld(true);
    this._solveArm(this.armR, this._targetR, 1);
    this._solveArm(this.armL, this._targetL, -1);
    this.root.updateMatrixWorld(true);
    this.stirBowl.copy(bowl.getWorldPosition(new THREE.Vector3()));

    // Initialize cleanly into relaxed idle pose
    this._evalIdlePose(this._targetR, this._targetL, 0);
    this._snapHandSprings(this.handSpringR, this._targetR);
    this._snapHandSprings(this.handSpringL, this._targetL);
    this.root.updateMatrixWorld(true);
    this._solveArm(this.armR, this._targetR, 1);
    this._solveArm(this.armL, this._targetL, -1);
    this.root.updateMatrixWorld(true);
  }

  /** WebGPU TSL material for Grimoire pages: matte aged parchment, spine-crease AO, warm candlelight & shimmering arcane ink. */
  _createGrimoirePageMaterial(meshName) {
    const pageTex = texture(this._bookFallbackColor);
    const glowTex = texture(this._bookFallbackGlow);
    const isLeftSide = meshName === 'Grimoire_PageL' || meshName === 'Grimoire_PageFlipBack';
    const isFlipMesh = meshName === 'Grimoire_PageFlip' || meshName === 'Grimoire_PageFlipBack';
    const pageUv = uv();

    const spineDist = isLeftSide ? float(1).sub(pageUv.x) : pageUv.x;
    const spineAo = mix(float(0.62), float(1.0), smoothstep(0.0, 0.15, spineDist));
    const candlePool = mix(float(0.86), float(1.02), smoothstep(0.92, 0.15, length(pageUv.sub(vec2(0.5, 0.42)))));
    // Keep parchment rich and dark-inked under the bright viewmodel key/hemisphere lights (zero washout!)
    const baseRgb = pageTex.rgb.mul(spineAo).mul(candlePool).mul(0.58);

    const shimmer = float(0.75).add(sin(time.mul(2.8).add(pageUv.x.mul(9.5)).add(pageUv.y.mul(5.5))).mul(0.25));
    const candleBreath = float(0.96).add(sin(time.mul(5.2)).mul(0.04));
    const warmSelfLit = baseRgb.mul(vec3(0.09, 0.075, 0.055)).mul(candleBreath);
    const arcaneGlow = glowTex.rgb.mul(shimmer).mul(0.62);

    let emissive = warmSelfLit.add(arcaneGlow);
    if (isFlipMesh) {
      const diag = pageUv.x.add(pageUv.y.mul(0.32));
      const ribbon = smoothstep(0.26, 0.0, abs(diag.sub(this.uFlipPhase.mul(1.32))));
      emissive = emissive.add(vec3(1.0, 0.84, 0.52).mul(ribbon).mul(this.uFlipSheen).mul(0.28));
    }

    const material = new THREE.MeshStandardNodeMaterial({
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.0,
    });
    material.colorNode = baseRgb;
    material.emissiveNode = emissive;
    return { material, pageTex, glowTex };
  }

  /** Upgrade book cover, brass clasps, and page stack edges (preserving embedded maps if the GLB has them). */
  _upgradeGrimoireBindingMaterial(mesh) {
    // Keep the colours authored in apprenti_fp.glb (leather, dark border, brass, page edges, ribbon)
    // and the gem's emissive; only the surface response is tuned per material family.
    const src = mesh.material;
    const matName = src?.name ?? '';
    let roughness = 0.8;
    let metalness = 0.05;
    if (/Laiton|Brass|Gold|Metal/i.test(matName)) [roughness, metalness] = [0.34, 0.65];
    else if (/Cuir|Leather/i.test(matName)) [roughness, metalness] = [0.76, 0.08];
    else if (/Tranche|Edge/i.test(matName)) [roughness, metalness] = [0.86, 0.02];
    const material = new THREE.MeshStandardNodeMaterial({
      map: src?.map ?? null,
      color: src?.map ? 0xffffff : (src?.color?.clone() ?? 0x5c3626),
      roughness,
      metalness,
    });
    if (src?.emissive && src.emissive.getHex() !== 0) {
      material.emissive.copy(src.emissive);
      material.emissiveIntensity = src.emissiveIntensity ?? 1;
    }
    return material;
  }

  /** Subtle warm candlelight halo behind the open book + 10 floating golden & amethyst dust motes above the top edge. */
  _buildBookMagicFx() {
    const group = new THREE.Group();
    group.name = 'pov_grimoire_fx';
    group.visible = false;

    const tex = getArcaneGlowTexture();
    const auraMat = new THREE.SpriteNodeMaterial({
      color: 0xc292ff,
      map: tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.bookAura = new THREE.Sprite(auraMat);
    this.bookAura.frustumCulled = false;
    this.bookAura.position.set(0, 0.02, -0.46);
    this.bookAura.scale.set(0.62, 0.42, 1);
    group.add(this.bookAura);

    const moteGeo = new THREE.OctahedronGeometry(0.0028, 0);
    const palette = [0xffe49e, 0xcba6ff, 0xffd180, 0x9cf0ff, 0xe4b8ff];
    const spreadXs = [-0.24, -0.19, -0.13, -0.07, 0.07, 0.13, 0.19, 0.24, -0.22, 0.22];
    this.bookMotes = spreadXs.map((bx, i) => {
      const mat = new THREE.MeshBasicNodeMaterial({
        color: palette[i % palette.length],
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(moteGeo, mat);
      mesh.frustumCulled = false;
      group.add(mesh);
      return {
        mesh,
        mat,
        phase: i * 0.1,
        baseX: bx,
        speed: 0.24 + (i % 4) * 0.05,
        sway: 0.015 + (i % 3) * 0.006,
      };
    });

    return group;
  }

  /** Assign a page's color + emissive arcane glow CanvasTextures to one of the 4 page meshes. */
  setPageTexture(meshName, colorTex, glowTex = null) {
    const slot = this.pageShaders[meshName];
    if (!slot) return;
    if (colorTex) {
      slot.pageTex.value = colorTex;
      slot.material.map = colorTex;
    }
    if (glowTex) {
      slot.glowTex.value = glowTex;
    }
  }

  /** Lightweight WebGPU-safe palm glow + 4 drifting arcane motes (no solid rings). */
  _buildLevitationFx() {
    const group = new THREE.Group();
    group.name = 'pov_levitation_fx';
    group.visible = false;

    const tex = getArcaneGlowTexture();
    const glowMat = new THREE.SpriteNodeMaterial({
      color: 0xa488ff,
      map: tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.levGlow = new THREE.Sprite(glowMat);
    this.levGlow.frustumCulled = false;
    this.levGlow.scale.setScalar(0.095);
    group.add(this.levGlow);

    const moteGeo = new THREE.OctahedronGeometry(0.0052, 0);
    const moteColors = [0xd9c2ff, 0x8ef7ff, 0xc4a2ff, 0xa8f0ff];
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
      group.add(mesh);
      return {
        mesh,
        mat,
        phase: i * 0.25,
        angle: i * (Math.PI * 0.5) + 0.3,
        radius: 0.024 + (i % 2) * 0.012,
        speed: 0.62 + i * 0.09,
      };
    });

    return group;
  }

  /** Wear skin `id` (shared/skins.js) on the arms, as the player's own Mushy wears it. */
  setSkin(id) {
    this.model.traverse((o) => {
      if (o.isMesh) setMushySkin(o.material, id);
    });
  }

  /** Collect bone references, rest transforms, and exact limb lengths for one Mushy arm. */
  _bindArmChain(side) {
    const p = `mixamorig${side}`;
    const shoulder = this.model.getObjectByName(`${p}Shoulder`);
    const upper = this.model.getObjectByName(`${p}Arm`);
    const fore = this.model.getObjectByName(`${p}ForeArm`);
    const hand = this.model.getObjectByName(`${p}Hand`);
    const pUpper = upper.getWorldPosition(new THREE.Vector3());
    const pFore = fore.getWorldPosition(new THREE.Vector3());
    const pHand = hand.getWorldPosition(new THREE.Vector3());
    const L1 = pUpper.distanceTo(pFore);
    const L2 = pFore.distanceTo(pHand);

    const fingerNames = [
      'Thumb1', 'Thumb2', 'Thumb3',
      'Index1', 'Index2', 'Index3',
      'Middle1', 'Middle2', 'Middle3',
    ];
    const fingers = {};
    for (const fn of fingerNames) {
      const bone = this.model.getObjectByName(`${p}Hand${fn}`);
      if (bone) {
        fingers[fn] = { bone, restQ: bone.quaternion.clone() };
      }
    }

    return {
      side,
      shoulder,
      shoulderRestPos: shoulder.position.clone(),
      upper,
      fore,
      hand,
      L1,
      L2,
      fingers,
    };
  }

  _makeHandSprings(initPose) {
    return {
      pos: new SpringVec3(initPose.pos.x, initPose.pos.y, initPose.pos.z, 20, 0.8),
      finger: new SpringVec3(initPose.finger.x, initPose.finger.y, initPose.finger.z, 22, 0.82),
      palm: new SpringVec3(initPose.palm.x, initPose.palm.y, initPose.palm.z, 22, 0.82),
      pole: new SpringVec3(initPose.pole.x, initPose.pole.y, initPose.pole.z, 18, 0.84),
      protract: new SpringVec3(0, 0, 0, 20, 0.84),
      thumbCurl: new Spring1D(initPose.thumbCurl, 26, 0.78),
      indexCurl: new Spring1D(initPose.indexCurl, 26, 0.78),
      middleCurl: new Spring1D(initPose.middleCurl, 26, 0.78),
    };
  }

  _snapHandSprings(sp, pose) {
    sp.pos.reset(pose.pos);
    sp.finger.reset(pose.finger);
    sp.palm.reset(pose.palm);
    sp.pole.reset(pose.pole);
    sp.protract.reset(pose.protract);
    sp.thumbCurl.reset(pose.thumbCurl);
    sp.indexCurl.reset(pose.indexCurl);
    sp.middleCurl.reset(pose.middleCurl);
  }

  _stepHandSprings(sp, target, dt, outPose, stiffness = 20, damping = 0.8) {
    outPose.pos.copy(sp.pos.step(target.pos, dt, stiffness, damping));
    outPose.finger.copy(sp.finger.step(target.finger, dt, stiffness + 2, damping + 0.02));
    outPose.palm.copy(sp.palm.step(target.palm, dt, stiffness + 2, damping + 0.02));
    outPose.pole.copy(sp.pole.step(target.pole, dt, stiffness - 2, damping + 0.04));
    outPose.protract.copy(sp.protract.step(target.protract, dt, stiffness, damping + 0.04));
    const fc = stiffness + 6;
    outPose.thumbCurl = sp.thumbCurl.step(target.thumbCurl, dt, fc, 0.78);
    outPose.indexCurl = sp.indexCurl.step(target.indexCurl, dt, fc, 0.78);
    outPose.middleCurl = sp.middleCurl.step(target.middleCurl, dt, fc, 0.78);
  }

  /**
   * Solve 2-bone analytic IK, zero-twist forearm roll, anatomical wrist orientation,
   * and per-finger curls for one arm in camera (`this.offset`) space.
   * @param {object} arm this.armR or this.armL
   * @param {object} pose target hand pose in `this.offset` space
   * @param {1 | -1} sign +1 for Right, -1 for Left
   */
  _solveArm(arm, pose, sign) {
    const unitPerMeter = 1 / (MUSHY_ARMATURE_SCALE * MUSHY_SCALE);

    // Subtle off-screen clavicle protraction (clamped well below frustum bottom!)
    // In Spine2 local space (after rig.rotation.y=PI & Armature.rotation.x=PI/2):
    // Spine2 local +X = camera +X, local +Y = camera +Y, local +Z = camera +Z (backward),
    // so forward protraction (pz > 0 toward -Z) subtracts from shoulder.position.z!
    const px = THREE.MathUtils.clamp(pose.protract.x, -0.04, 0.04);
    const py = THREE.MathUtils.clamp(pose.protract.y, -0.04, 0.05);
    const pz = THREE.MathUtils.clamp(pose.protract.z, -0.03, 0.09);
    arm.shoulder.position.set(
      arm.shoulderRestPos.x + px * unitPerMeter,
      arm.shoulderRestPos.y + py * unitPerMeter,
      arm.shoulderRestPos.z - pz * unitPerMeter
    );
    arm.shoulder.updateMatrixWorld(true);

    // Transform offset-space target & pole into world space
    const offM = this.offset.matrixWorld;
    this.offset.getWorldQuaternion(_qOff);
    const shoulderW = arm.upper.getWorldPosition(_v2);
    const targetW = _v3.copy(pose.pos).applyMatrix4(offM);
    const poleW = new THREE.Vector3().copy(pose.pole).applyMatrix4(offM);

    const elbowW = new THREE.Vector3();
    const wristW = new THREE.Vector3();
    solveTwoBoneIK(shoulderW, targetW, poleW, arm.L1, arm.L2, elbowW, wristW);

    _uDir.subVectors(elbowW, shoulderW).normalize();
    _fDir.subVectors(wristW, elbowW).normalize();

    // Desired hand finger (+Y) and palm (+Z) directions in world space
    const fingerW = new THREE.Vector3().copy(pose.finger).normalize().applyQuaternion(_qOff);
    const palmW = new THREE.Vector3().copy(pose.palm).normalize().applyQuaternion(_qOff);
    const dorsalW = palmW.clone().negate(); // ForeArm +Z = dorsal (back of hand, opposite palm)
    const upW = _upVec.clone().applyQuaternion(_qOff);

    // 1. Upper arm: +Y along shoulder->elbow, +Z smoothly blends dorsal & up (zero shoulder twist)
    const upperZHint = upW.clone().lerp(dorsalW, 0.42).normalize();
    quatFromYZ(_uDir, upperZHint, _q1);
    arm.upper.parent.getWorldQuaternion(_qParent);
    arm.upper.quaternion.copy(_qParent).invert().multiply(_q1);
    arm.upper.updateMatrixWorld(false);

    // 2. Forearm: +Y along elbow->wrist, +Z matches dorsal (-palm) -> 0° wrist twist, zero candy-wrapping!
    quatFromYZ(_fDir, dorsalW, _q1);
    arm.fore.parent.getWorldQuaternion(_qParent);
    arm.fore.quaternion.copy(_qParent).invert().multiply(_q1);
    arm.fore.updateMatrixWorld(false);

    // 3. Hand: +Y along fingerDir, +Z along palmDir (anatomical right-handed basis for BOTH L & R!)
    quatFromYZ(fingerW, palmW, _q1);
    arm.hand.parent.getWorldQuaternion(_qParent);
    arm.hand.quaternion.copy(_qParent).invert().multiply(_q1);
    arm.hand.updateMatrixWorld(false);

    // 4. Individual fingers: clean anatomical curl around exact Mixamo axes relative to bind pose
    const applyCurl = (key, amount) => {
      const f = arm.fingers[key];
      if (!f) return;
      const d = FINGER_DELTA[key];
      const isThumb = key.startsWith('Thumb');
      const sy = isThumb ? sign : 1;
      const sz = isThumb ? sign : 1;
      _euler.set(d[0] * amount, d[1] * amount * sy, d[2] * amount * sz);
      _q2.setFromEuler(_euler);
      f.bone.quaternion.copy(f.restQ).multiply(_q2);
    };
    const tc = THREE.MathUtils.clamp(pose.thumbCurl, -0.2, 1.15);
    const ic = THREE.MathUtils.clamp(pose.indexCurl, -0.22, 1.22);
    const mc = THREE.MathUtils.clamp(pose.middleCurl, -0.22, 1.22);
    applyCurl('Thumb1', tc);
    applyCurl('Thumb2', tc);
    applyCurl('Thumb3', tc);
    applyCurl('Index1', ic);
    applyCurl('Index2', ic);
    applyCurl('Index3', ic);
    applyCurl('Middle1', mc);
    applyCurl('Middle2', mc);
    applyCurl('Middle3', mc);
  }

  // ==================== RESTING & LOCOMOTION POSE EVALUATORS ====================

  /** Idle: relaxed open hands tucked low in bottom-left / bottom-right corners (crosshair wide open). */
  _evalIdlePose(r, l, t) {
    const breathY = Math.sin(t * 1.65) * 0.006;
    const breathX = Math.cos(t * 0.85) * 0.004;
    const fingerWave = Math.sin(t * 1.65 - 0.6) * 0.025;
    setPose(
      r,
      [0.295 + breathX, -0.28 + breathY, -0.28],
      [-0.24, 0.08, -0.97],
      [-0.86, 0.36, 0.35],
      [0.14 + fingerWave, 0.16 + fingerWave, 0.19 + fingerWave],
      [0.44, -0.5, -0.1]
    );
    setPose(
      l,
      [-0.295 - breathX, -0.28 + breathY, -0.28],
      [0.24, 0.08, -0.97],
      [0.86, 0.36, 0.35],
      [0.14 + fingerWave, 0.16 + fingerWave, 0.19 + fingerWave],
      [-0.44, -0.5, -0.1]
    );
  }

  /** Smoothly stow left arm completely below viewport during 1-hand hold & single-hand actions. */
  _stowLeftHand(l) {
    setPose(
      l,
      [-0.36, -0.49, -0.18],
      [0.05, -0.65, -0.76],
      [0.95, 0.0, 0.3],
      [0.22, 0.24, 0.26],
      [-0.46, -0.58, -0.02]
    );
  }

  /** A mirrored open palm supports the second ingredient. */
  _evalLeftHoldPose(l, t = 0) {
    const breath = Math.sin(t * 1.7 + 0.3) * 0.0045;
    setPose(l, [-0.235, -0.232 + breath, -0.34], [0.2, 0.06, -0.98], [0.24, 0.95, 0.2],
      [0.18, 0.2, 0.24], [-0.43, -0.5, -0.13], [-0.01, 0, 0.02]);
  }

  /** One ingredient keeps the original right-hand pose; a recipe occupies both palms. */
  _evalHoldPose(kind, r, l, t = 0) {
    const breath = Math.sin(t * 1.7) * 0.0045;
    const fingerWave = Math.sin(t * 2.1 - 0.5) * 0.025;
    if (kind === 'potion') {
      setPose(
        r,
        [0.23, -0.228 + breath, -0.335],
        [-0.22, 0.07, -0.97],
        [-0.26, 0.94, 0.21], // open palm facing UP & gently inward toward camera
        [0.22 + fingerWave, 0.24 + fingerWave, 0.28 + fingerWave],
        [0.43, -0.5, -0.13],
        [0.01, 0, 0.02]
      );
    } else {
      setPose(
        r,
        [0.235, -0.232 + breath, -0.34],
        [-0.2, 0.06, -0.98],
        [-0.24, 0.95, 0.2], // open palm-up spellcaster cradling pose
        [0.18 + fingerWave, 0.2 + fingerWave, 0.24 + fingerWave],
        [0.43, -0.5, -0.13],
        [0.01, 0, 0.02]
      );
    }
    if (kind === 'ingredient' && this.carryCount > 1) this._evalLeftHoldPose(l, t);
    else this._stowLeftHand(l);
  }

  /** Reference side-grip pose used to align the flask cleanly in Mushy's fingers during `drink`. */
  _evalDrinkGripPose(r, l) {
    setPose(
      r,
      [0.22, -0.19, -0.325],
      [-0.26, 0.14, -0.95],
      [-0.93, 0.12, 0.34],
      [0.48, 0.55, 0.6],
      [0.42, -0.48, -0.12],
      [0.01, 0, 0.015]
    );
    this._stowLeftHand(l);
  }

  /** Evaluate full resting + locomotion (idle / walk figure-8 / sprint pump / airborne) pose. */
  _evalLocomotionPose(r, l, t, phase, moveW, sprintW, airW, vertOff) {
    if (this.held) {
      this._evalHoldPose(this.held, r, l, t);
    } else {
      this._evalIdlePose(r, l, t);
    }

    // 1. Walk figure-8 bob (smooth, organic)
    const walkW = moveW * (1 - sprintW * 0.7);
    if (walkW > 0.001) {
      const figX = Math.cos(phase) * 0.014 * walkW;
      const figY = Math.sin(phase * 2) * 0.01 * walkW;
      const swing = Math.sin(phase) * 0.026 * walkW;
      if (this.held) {
        // Carried ingredients follow a gentle figure-8 on each occupied palm
        r.pos.x += figX * 0.85;
        r.pos.y += figY * 0.9;
        r.pos.z += swing * 0.35;
        if (this.carryCount > 1) {
          l.pos.x += figX * 0.85;
          l.pos.y += figY * 0.9;
          l.pos.z -= swing * 0.35;
        }
      } else {
        r.pos.x += figX;
        r.pos.y += figY + Math.sin(phase) * 0.014 * walkW;
        r.pos.z += swing;
        l.pos.x += figX;
        l.pos.y += figY - Math.sin(phase) * 0.014 * walkW;
        l.pos.z -= swing;
      }
    }

    // 2. Sprint alternating athletic pump on lower-left / lower-right edges (crosshair 100% clear!)
    if (sprintW > 0.001) {
      const s = Math.sin(phase);
      const c = Math.cos(phase);
      if (this.held) {
        // Occupied palms stay steady in the lower corners during sprint.
        r.pos.x += c * 0.018 * sprintW;
        r.pos.y += (-0.015 + Math.abs(s) * 0.018) * sprintW;
        r.pos.z += s * 0.02 * sprintW;
        if (this.carryCount > 1) {
          l.pos.x -= c * 0.018 * sprintW;
          l.pos.y += (-0.015 + Math.abs(s) * 0.018) * sprintW;
          l.pos.z -= s * 0.02 * sprintW;
        }
      } else {
        // Empty-hands sprint: compact athletic 90° elbow pump strictly in lower corners (crosshair 100% clear!)
        const rp = s;
        const lp = -s;
        r.pos.x = THREE.MathUtils.lerp(r.pos.x, 0.26 - Math.max(0, rp) * 0.032 + c * 0.01, sprintW);
        r.pos.y = THREE.MathUtils.lerp(r.pos.y, -0.25 + rp * 0.046, sprintW);
        r.pos.z = THREE.MathUtils.lerp(r.pos.z, -0.275 - rp * 0.055, sprintW);
        r.finger.lerp(_v1.set(-0.42, 0.3 + rp * 0.22, -0.84), sprintW);
        r.palm.lerp(_v1.set(-0.9, 0.14, 0.41), sprintW);
        r.pole.lerp(_v1.set(0.45, -0.52, -0.06), sprintW);
        r.protract.z += Math.max(0, rp) * 0.015 * sprintW;
        r.thumbCurl = THREE.MathUtils.lerp(r.thumbCurl, 0.56, sprintW);
        r.indexCurl = THREE.MathUtils.lerp(r.indexCurl, 0.64, sprintW);
        r.middleCurl = THREE.MathUtils.lerp(r.middleCurl, 0.68, sprintW);

        l.pos.x = THREE.MathUtils.lerp(l.pos.x, -0.26 + Math.max(0, lp) * 0.032 + c * 0.01, sprintW);
        l.pos.y = THREE.MathUtils.lerp(l.pos.y, -0.25 + lp * 0.046, sprintW);
        l.pos.z = THREE.MathUtils.lerp(l.pos.z, -0.275 - lp * 0.055, sprintW);
        l.finger.lerp(_v1.set(0.42, 0.3 + lp * 0.22, -0.84), sprintW);
        l.palm.lerp(_v1.set(0.9, 0.14, 0.41), sprintW);
        l.pole.lerp(_v1.set(-0.45, -0.52, -0.06), sprintW);
        l.protract.z += Math.max(0, lp) * 0.015 * sprintW;
        l.thumbCurl = THREE.MathUtils.lerp(l.thumbCurl, 0.56, sprintW);
        l.indexCurl = THREE.MathUtils.lerp(l.indexCurl, 0.64, sprintW);
        l.middleCurl = THREE.MathUtils.lerp(l.middleCurl, 0.68, sprintW);
      }
    }

    // 3. Airborne float & landing spring bounce
    if (airW > 0.001) {
      const spread = 0.022 * airW;
      const lift = 0.026 * airW;
      r.pos.x += spread;
      r.pos.y += lift;
      if (!this.held) {
        l.pos.x -= spread;
        l.pos.y += lift;
        r.indexCurl = THREE.MathUtils.lerp(r.indexCurl, 0.08, airW);
        r.middleCurl = THREE.MathUtils.lerp(r.middleCurl, 0.1, airW);
        l.indexCurl = THREE.MathUtils.lerp(l.indexCurl, 0.08, airW);
        l.middleCurl = THREE.MathUtils.lerp(l.middleCurl, 0.1, airW);
      }
    }

    r.pos.y += vertOff;
    if (!this.held || this.carryCount > 1) l.pos.y += vertOff;
  }

  // ==================== ONE-SHOT FPS ACTION CHOREOGRAPHERS ====================

  /** Pickup / Grab (0.30s, exact contact at 0.14s): swift open-hand reach -> snap grip -> elastic return to hold. */
  _evalPickupPose(name, t, dur, aimOffset, r, l) {
    const at = ACTIONS[name].at; // 0.14s
    const isLow = name === 'pickup';
    const ax = aimOffset ? THREE.MathUtils.clamp(aimOffset.x, -0.09, 0.08) : 0;
    const ay = aimOffset ? THREE.MathUtils.clamp(aimOffset.y, -0.07, 0.07) : 0;

    // Rest/start pose (idle or current) and end hold pose
    const startR = makeHandPose();
    const holdR = makeHandPose();
    this._evalIdlePose(startR, l, this.clock);
    this._evalHoldPose(this.held ?? 'ingredient', holdR, l, this.clock);

    // Contact reach pose: fingers wide open just before `at`, snapping closed cleanly at `at`
    const reachR = makeHandPose();
    setPose(
      reachR,
      [0.095 + ax, (isLow ? -0.145 : -0.095) + ay, -0.455],
      [-0.18 + ax * 0.5, isLow ? -0.22 : -0.04, -0.96],
      [-0.58, -0.78, 0.24], // palm angled down-in to scoop naturally
      [0.04, 0.05, 0.06],
      [0.42, -0.44, -0.18],
      [0.02, 0.01, 0.07]
    );

    if (t < at) {
      const k = easeOutCubic(t / at);
      blendPose(r, startR, reachR, k);
      // Slight anticipation splay before snapping closed right at contact
      const preClose = easeInQuad(THREE.MathUtils.clamp((t - at * 0.72) / (at * 0.28), 0, 1));
      r.thumbCurl = THREE.MathUtils.lerp(0.04, 0.62, preClose);
      r.indexCurl = THREE.MathUtils.lerp(0.04, 0.68, preClose);
      r.middleCurl = THREE.MathUtils.lerp(0.05, 0.72, preClose);
    } else {
      const k = easeOutBack((t - at) / Math.max(dur - at, 0.01), 1.1);
      // Keep grip closed as hand pulls item back to lower-right hold pose
      reachR.thumbCurl = 0.62;
      reachR.indexCurl = 0.68;
      reachR.middleCurl = 0.72;
      blendPose(r, reachR, holdR, Math.min(k, 1.06));
      // Subtle upward scoop arc during lift
      const arc = Math.sin(THREE.MathUtils.clamp((t - at) / (dur - at), 0, 1) * Math.PI);
      r.pos.y += arc * 0.028;
    }

    // Single-handed pickup/grab: smoothly stow left arm below viewport
    this._stowLeftHand(l);
  }

  /** Throw (0.36s, exact release at 0.15s): snappy windup -> explosive forward whip & open fingers -> follow-through. */
  _evalThrowPose(t, dur, r, l) {
    const startR = makeHandPose();
    const idleR = makeHandPose();
    this._evalHoldPose(this.held ?? 'ingredient', startR, l, this.clock);
    this._evalIdlePose(idleR, l, this.clock);

    const windR = makeHandPose();
    setPose(
      windR,
      [0.31, -0.1, -0.21],
      [0.12, 0.56, -0.82],
      [-0.9, -0.05, 0.43],
      [0.64, 0.74, 0.78],
      [0.48, -0.44, -0.06],
      [-0.01, 0.01, -0.02]
    );

    const releaseR = makeHandPose();
    setPose(
      releaseR,
      [0.075, -0.095, -0.47],
      [-0.22, -0.08, -0.97],
      [-0.68, -0.68, 0.27],
      [-0.08, -0.1, -0.1], // fingers splay wide open on release!
      [0.4, -0.42, -0.2],
      [0.02, 0.01, 0.075]
    );

    const followR = makeHandPose();
    setPose(
      followR,
      [0.05, -0.21, -0.41],
      [-0.3, -0.42, -0.86],
      [-0.55, -0.78, 0.29],
      [0.04, 0.06, 0.08],
      [0.4, -0.48, -0.18],
      [0.01, 0, 0.04]
    );

    if (t < 0.09) {
      blendPose(r, startR, windR, easeInOut(t / 0.09));
    } else if (t < 0.165) {
      const k = easeOutCubic((t - 0.09) / 0.075);
      blendPose(r, windR, releaseR, k);
      // Snap fingers open right around release (0.14..0.16s)
      const openK = easeOutCubic(THREE.MathUtils.clamp((t - 0.13) / 0.035, 0, 1));
      r.thumbCurl = THREE.MathUtils.lerp(0.64, -0.08, openK);
      r.indexCurl = THREE.MathUtils.lerp(0.74, -0.1, openK);
      r.middleCurl = THREE.MathUtils.lerp(0.78, -0.1, openK);
    } else if (t < 0.24) {
      blendPose(r, releaseR, followR, easeInOut((t - 0.165) / 0.075));
    } else {
      blendPose(r, followR, idleR, easeInOut((t - 0.24) / Math.max(dur - 0.24, 0.01)));
    }

    // Single-handed throw: keep left arm cleanly stowed below viewport (rises smoothly back to idle after throw)
    this._stowLeftHand(l);
  }

  /** Drink (0.95s, effect at 0.58s): smooth lift to lower-center mouth -> decisive ~95° flask tilt + 2 gulps -> lower. */
  _evalDrinkPose(t, dur, r, l) {
    const startR = makeHandPose();
    const endR = makeHandPose();
    this._evalHoldPose('potion', startR, l, this.clock);
    if (this.held) this._evalHoldPose(this.held, endR, l, this.clock);
    else this._evalIdlePose(endR, l, this.clock);

    // At hold_potion: finger = (-0.26, 0.14, -0.95), palm = (-0.93, 0.12, 0.34) -> +X (flask UP) ≈ (+0.16, +0.98, +0.10).
    // Tilt the flask decisively ~95° toward the mouth (camera origin, i.e. +Z and slightly -X/+Y)
    // so the cork tips straight toward the player's lips while the glass belly stays completely clear of fingers!
    // With finger (+Y) = (-0.88, -0.38, -0.28) and palm (+Z) = (-0.34, 0.90, -0.26):
    //   X = Y × Z = ((-0.38)*(-0.26) - (-0.28)*0.90, (-0.28)*(-0.34) - (-0.88)*(-0.26), (-0.88)*0.90 - (-0.38)*(-0.34))
    // Wait: we want X.z > 0 (+Z toward mouth) and X.y ≈ -0.08..+0.05 (horizontal/95° pour)!
    // Take finger (+Y) = (-0.52, 0.80, -0.29) and palm (+Z) = (-0.80, -0.58, -0.16):
    //   X = Y × Z = (0.80*(-0.16) - (-0.29)*(-0.58), (-0.29)*(-0.80) - (-0.52)*(-0.16), (-0.52)*(-0.58) - 0.80*(-0.80))
    //             = (-0.30, +0.15, +0.94) -> Tilted ~82°..96° directly toward the player's mouth, cork high and clear!
    const tiltR = makeHandPose();
    setPose(
      tiltR,
      [0.095, -0.095, -0.265],
      [-0.56, 0.78, -0.28],
      [-0.79, -0.59, -0.16],
      [0.46, 0.54, 0.58], // matches hold_potion grip -> ZERO glass/finger clipping!
      [0.39, -0.44, -0.12],
      [0.01, 0.015, 0.015]
    );

    // Mid-lift waypoint so the wrist rolls smoothly without flipping
    const liftR = makeHandPose();
    setPose(
      liftR,
      [0.145, -0.125, -0.29],
      [-0.45, 0.5, -0.74],
      [-0.86, -0.24, 0.45],
      [0.46, 0.54, 0.58],
      [0.4, -0.46, -0.12],
      [0.01, 0.01, 0.015]
    );

    if (t < 0.15) {
      blendPose(r, startR, liftR, easeInOut(t / 0.15));
    } else if (t < 0.3) {
      blendPose(r, liftR, tiltR, easeInOut((t - 0.15) / 0.15));
    } else if (t < 0.72) {
      copyPose(r, tiltR);
      // 2 distinct gentle gulps between 0.30s and 0.70s (~95° peak tilt on each gulp)
      const u = (t - 0.3) / 0.42;
      const gulp = Math.pow(Math.max(0, Math.sin(u * Math.PI * 2)), 1.4);
      r.pos.y += gulp * 0.015;
      r.pos.z += gulp * 0.01;
      r.finger.x -= gulp * 0.14;
      r.palm.y -= gulp * 0.12;
    } else if (t < 0.84) {
      blendPose(r, tiltR, liftR, easeInOut((t - 0.72) / 0.12));
    } else {
      blendPose(r, liftR, endR, easeInOut((t - 0.84) / Math.max(dur - 0.84, 0.01)));
    }

    // Single-handed drink: keep left arm stowed cleanly below viewport
    this._stowLeftHand(l);
  }

  /** Punch & PunchLeft (0.30s, exact impact at 0.10s): true R/L alternating explosive jab + opposite guard! */
  _evalPunchPose(isLeft, t, dur, r, l) {
    const s = isLeft ? -1 : 1; // +1 for Right punch, -1 for Left punch
    const striker = isLeft ? l : r;
    const guard = isLeft ? r : l;

    const idleStrike = makeHandPose();
    const idleGuard = makeHandPose();
    if (isLeft) this._evalIdlePose(idleGuard, idleStrike, this.clock);
    else this._evalIdlePose(idleStrike, idleGuard, this.clock);

    // Tight closed fist windup
    const wind = makeHandPose();
    setPose(
      wind,
      [0.24 * s, -0.24, -0.21],
      [-0.2 * s, 0.1, -0.97],
      [-0.86 * s, -0.36, 0.35],
      [1.08, 1.18, 1.2],
      [0.42 * s, -0.5, -0.06],
      [0, 0, -0.01]
    );

    // Explosive jab/cross impact at t = 0.10s: tight knuckles forward, palm pronated inward-down!
    const impact = makeHandPose();
    setPose(
      impact,
      [0.045 * s, -0.09, -0.455],
      [-0.22 * s, 0.12, -0.97],
      [-0.64 * s, -0.74, 0.21],
      [1.12, 1.2, 1.22],
      [0.4 * s, -0.42, -0.18],
      [0.015 * s, 0.02, 0.065]
    );

    if (t < 0.035) {
      blendPose(striker, idleStrike, wind, easeInOut(t / 0.035));
    } else if (t < 0.105) {
      const k = easeOutCubic((t - 0.035) / 0.07);
      blendPose(striker, wind, impact, k);
    } else if (t < 0.14) {
      // Micro impact hit-stop / extension hold
      copyPose(striker, impact);
      const settle = (t - 0.105) / 0.035;
      striker.pos.z += settle * 0.012;
    } else {
      const k = easeInOut((t - 0.14) / Math.max(dur - 0.14, 0.01));
      blendPose(striker, impact, idleStrike, k);
      // Gradually uncurl fist on return
      const uncurl = easeInOut(THREE.MathUtils.clamp((t - 0.17) / (dur - 0.17), 0, 1));
      striker.thumbCurl = THREE.MathUtils.lerp(1.0, idleStrike.thumbCurl, uncurl);
      striker.indexCurl = THREE.MathUtils.lerp(1.0, idleStrike.indexCurl, uncurl);
      striker.middleCurl = THREE.MathUtils.lerp(1.0, idleStrike.middleCurl, uncurl);
    }

    // Opposite hand pulls cleanly into compact boxer guard
    const gEnv = envelope(t, 0.0, 0.07, 0.14, dur);
    const guardPose = makeHandPose();
    setPose(
      guardPose,
      [-0.225 * s, -0.215, -0.255],
      [0.34 * s, 0.34, -0.88],
      [0.84 * s, -0.05, 0.54],
      [0.84, 0.88, 0.9],
      [-0.42 * s, -0.48, -0.1]
    );
    blendPose(guard, idleGuard, guardPose, gEnv);
  }

  /** Stir (1.20s, at = 0.60s): hammer grip on grip_R, ladle plunging into cauldron, 2 smooth horizontal circles! */
  _evalStirPose(u, r, l) {
    // u in [0..1]
    const radius = 0.078 * envelope(u, 0.0, 0.14, 0.86, 1.0);
    const theta = u * Math.PI * 4; // 2 complete smooth horizontal circles!
    // Calibrated for Mushy's true 1.26 m eye height so startStir looks gently down into the glowing brew
    const cx = 0.1 + Math.cos(theta) * radius;
    const cz = -0.35 + Math.sin(theta) * radius * 0.96;
    const cy = 0.015 - Math.sin(theta) * radius * 0.22;

    const tiltX = -Math.cos(theta) * 0.08 * (radius / 0.078);
    const tiltZ = -Math.sin(theta) * 0.08 * (radius / 0.078);

    const stirR = makeHandPose();
    setPose(
      stirR,
      [cx, cy, cz],
      [-0.14 + tiltX, 0.86, -0.49 + tiltZ],
      [-0.97, 0.05, 0.24],
      [1.04, 1.15, 1.18], // firm hammer grip around ladle handle
      [0.42, -0.38, -0.14],
      [0.015, 0.035, 0.06]
    );

    const idleR = makeHandPose();
    this._evalIdlePose(idleR, l, this.clock);
    const w = envelope(u, 0.0, 0.12, 0.88, 1.0);
    blendPose(r, idleR, stirR, w);

    // Single-handed stir: keep left arm stowed cleanly below viewport
    this._stowLeftHand(l);
  }

  /**
   * Grimoire hands: follow the TRUE animated bone transforms of `Grimoire_CoverL`, `Grimoire_CoverR`,
   * and `Grimoire_PageFlip` so palms/fingers stay strictly behind/outside the leather cover edges on
   * 100% of frames of open/idle/close, and during `bookFlip` the right hand sweeps strictly on the
   * camera side (+Z in front of the turning page) around the right cover edge with ZERO clipping.
   */
  _evalBookHands(r, l) {
    this.offset.updateMatrixWorld(true);
    this.bookModel.updateMatrixWorld(true);
    _invOff.copy(this.offset.matrixWorld).invert();
    const invOffQ = this.offset.getWorldQuaternion(new THREE.Quaternion()).invert();

    // Helper: transform a point & direction vectors from a Grimoire bone's local space into `offset` space
    const coverPose = (bone, localPos, localFinger, localPalm, curl, pole, protract, out) => {
      if (!bone) return;
      const wp = new THREE.Vector3().fromArray(localPos);
      bone.localToWorld(wp);
      wp.applyMatrix4(_invOff);

      const bq = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(invOffQ);
      const fd = new THREE.Vector3().fromArray(localFinger).applyQuaternion(bq).normalize();
      const pd = new THREE.Vector3().fromArray(localPalm).applyQuaternion(bq).normalize();

      out.pos.copy(wp);
      out.finger.copy(fd);
      out.palm.copy(pd);
      out.thumbCurl = curl[0];
      out.indexCurl = curl[1];
      out.middleCurl = curl[2];
      out.pole.fromArray(pole);
      out.protract.fromArray(protract);
    };

    // Measure exact real-time openness of CoverL relative to CoverR (0 = closed, 1 = open flat)
    let openness = 1;
    if (this.bookCoverL && this.bookCoverR) {
      const nL = new THREE.Vector3(0, 0, 1).applyQuaternion(this.bookCoverL.getWorldQuaternion(new THREE.Quaternion()));
      const nR = new THREE.Vector3(0, 0, 1).applyQuaternion(this.bookCoverR.getWorldQuaternion(new THREE.Quaternion()));
      openness = THREE.MathUtils.clamp((nL.dot(nR) + 1) * 0.5, 0, 1);
    }

    // 1. RIGHT HAND: cradles outer-bottom-right edge STRICTLY BEHIND CoverR (z <= -0.070 < -0.018 leather back)
    // Fingers angle up & backward (-Z) behind the cover so ZERO finger vertex ever pierces CoverR/PageR!
    const rightCradle = makeHandPose();
    coverPose(
      this.bookCoverR,
      [0.228, -0.03, -0.075], // 5 mm further back: the boards are 7 mm thick now
      [-0.12, 0.93, -0.34],
      [-0.36, 0.16, 0.92], // palm faces +Z onto back of leather cover
      [0.22, 0.14, 0.16],
      [0.44, -0.48, -0.18],
      [0.015, 0, 0.05],
      rightCradle
    );
    copyPose(r, rightCradle);

    // 2. LEFT HAND:
    // - When open (openness -> 1): cradles outer-bottom-left edge STRICTLY BEHIND CoverL.
    // - When closed/closing/opening (openness -> 0): cradles left-outer side of the spine strictly BEHIND CoverR
    //   so it NEVER crosses through the swinging front cover (CoverL)!
    const leftOpen = makeHandPose();
    coverPose(
      this.bookCoverL,
      [-0.228, -0.03, -0.07],
      [0.12, 0.93, -0.34],
      [0.36, 0.16, 0.92],
      [0.22, 0.14, 0.16],
      [-0.44, -0.48, -0.18],
      [-0.015, 0, 0.05],
      leftOpen
    );
    const leftClosed = makeHandPose();
    coverPose(
      this.bookCoverR,
      [-0.095, -0.036, -0.082],
      [0.12, 0.9, -0.42],
      [0.42, 0.14, 0.9],
      [0.22, 0.16, 0.18],
      [-0.44, -0.5, -0.16],
      [-0.01, 0, 0.04],
      leftClosed
    );

    const openK = easeInOut(THREE.MathUtils.clamp((openness - 0.52) / 0.38, 0, 1));
    blendPose(l, leftClosed, leftOpen, openK);
    // Extra -Z clearance behind the covers during the mid-swing arc so zero collision with swinging CoverL
    const swingClear = Math.sin(openK * Math.PI);
    l.pos.z -= swingClear * 0.05;
    l.pos.y -= swingClear * 0.015;

    // 3. BOOK FLIP: route right hand OUTWARD around the right cover edge onto the CAMERA SIDE (+Z),
    // track the real animated bottom-outer corner of Grimoire_PageFlip with strictly positive +Z margin
    // (never touching PageFlip, PageR, or PageL!), then return outward around the right edge to rightCradle.
    if (this.oneShot?.name === 'bookFlip' && this.oneShot.action) {
      const t = this.oneShot.action.time;
      const dur = Math.max(this.oneShot.action.getClip().duration, 0.1);
      const u = THREE.MathUtils.clamp(t / dur, 0, 1);

      // Measure real animated bottom-outer corner & closest-to-camera Z of Grimoire_PageFlip in offset space
      const corner = new THREE.Vector3(0.16, -0.11, -0.34);
      let pageMaxZ = -0.36;
      if (this.bookPageFlip?.isSkinnedMesh) {
        this.bookPageFlip.skeleton.update();
        const posAttr = this.bookPageFlip.geometry.attributes.position;
        const v = new THREE.Vector3();
        let bestScore = -Infinity;
        for (let i = 0; i < posAttr.count; i++) {
          v.fromBufferAttribute(posAttr, i);
          this.bookPageFlip.applyBoneTransform(i, v);
          v.applyMatrix4(this.bookPageFlip.matrixWorld);
          v.applyMatrix4(_invOff);
          if (v.z > pageMaxZ) pageMaxZ = v.z;
          const distFromSpine = Math.hypot(v.x, v.z + 0.38);
          const score = distFromSpine - v.y * 0.8;
          if (score > bestScore) {
            bestScore = score;
            corner.copy(v);
          }
        }
      }

      // Outer right clearance waypoint (strictly outside CoverR x = +0.20 AND on camera side z = -0.25)
      const clearEdge = makeHandPose();
      setPose(
        clearEdge,
        [0.29, -0.165, -0.255],
        [-0.22, 0.93, 0.28], // fingers angle up & toward camera (+Z) so they never dip behind CoverR
        [-0.78, -0.26, -0.56],
        [0.14, 0.12, 0.18],
        [0.48, -0.46, -0.14],
        [0.02, 0, 0.04]
      );

      // Camera-side tracking pose following the turning page's bottom-outer corner (+Z strictly > pageMaxZ!)
      const followPage = makeHandPose();
      const followX = THREE.MathUtils.clamp(corner.x + 0.115, -0.02, 0.265);
      const followY = THREE.MathUtils.clamp(corner.y - 0.055, -0.19, -0.07);
      // Keep wrist strictly +6.8 cm on camera side of turning page, and fingers angled slightly +Z/up-left
      // so EVERY fingertip stays cleanly in front of PageFlip, PageR, and PageL!
      const followZ = THREE.MathUtils.clamp(Math.max(corner.z, pageMaxZ) + 0.068, -0.265, -0.145);
      setPose(
        followPage,
        [followX, followY, followZ],
        [-0.76, 0.62, 0.2], // +0.20 Z guarantees fingertips NEVER reach back into the page plane!
        [-0.3, -0.22, -0.93], // palm faces gently toward the turning page
        [0.18, 0.1, 0.2],
        [0.44, -0.46, -0.12],
        [0.015, 0.01, 0.05]
      );

      // Clean 4-phase loop around the outer right cover edge (zero pass-through!)
      if (u < 0.14) {
        // Phase 1: sweep wide past outer edge (x > +0.30) while coming forward to camera side
        const k = easeInOut(u / 0.14);
        blendPose(r, rightCradle, clearEdge, k);
        r.pos.x += Math.sin(k * Math.PI) * 0.085;
      } else if (u < 0.24) {
        // Phase 2: approach bottom-right corner of lifting page from camera side
        blendPose(r, clearEdge, followPage, easeInOut((u - 0.14) / 0.1));
      } else if (u < 0.68) {
        // Phase 3: glide smoothly with the turning page's bottom-outer corner on the camera side
        copyPose(r, followPage);
      } else if (u < 0.84) {
        // Phase 4a: peel smoothly back out to outer right clearance on camera side
        blendPose(r, followPage, clearEdge, easeInOut((u - 0.68) / 0.16));
      } else {
        // Phase 4b: tuck back wide around outer right edge behind CoverR
        const k = easeInOut((u - 0.84) / 0.16);
        blendPose(r, clearEdge, rightCradle, k);
        r.pos.x += Math.sin(k * Math.PI) * 0.085;
      }
    }
  }

  // ==================== PUBLIC API (100% COMPATIBLE WITH main.js & lab.js) ====================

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
    return next;
  }

  /** Carried item kind and count select the resting pose for both hands. */
  setHeld(kind, count = kind ? 1 : 0) {
    this.held = kind;
    this.carryCount = count;
  }

  /**
   * Play a one-shot action.
   * @param {'grab' | 'pickup' | 'throw' | 'drink' | 'stir' | 'punch' | 'bookOpen' | 'bookFlip' | 'bookClose'} name
   * @param {{ target?: THREE.Vector3, at?: () => void, reverse?: boolean }} [opts]
   */
  act(name, opts = {}) {
    const { target = null, at = null } = opts;
    if (name === 'punch') {
      name = this.punchLeft ? 'punchLeft' : 'punch';
      this.punchLeft = !this.punchLeft;
    }
    this.flush(); // a pending callback of a cut-short action still runs
    this.onAct?.(name); // other players see it on the full body (3P Mixamo untouched!)
    const def = ACTIONS[name];
    if (!def) return;

    const isBook = !!def.book;
    if (!isBook) {
      if (this.bookOpen) {
        this.bookOpen = false;
        this.zoom = 1;
      }
      this.actions.fp_book_close?.stop();
      // Compute soft camera-space aim offset toward world target for pickup/grab
      let aimOffset = null;
      if (target && (name === 'pickup' || name === 'grab')) {
        aimOffset = this._computeAimOffset(target);
      }
      this.oneShot = {
        name,
        def,
        time: 0,
        duration: def.duration,
        aimOffset,
        at,
      };
      return;
    }

    const action = this.actions[def.clip];
    if (!action) return;
    const prev = this.currentBook;
    const dur = action.getClip().duration;
    const reverse = name === 'bookFlip' && !!opts?.reverse;
    action.reset();
    action.timeScale = reverse ? -1 : 1;
    action.time = reverse ? dur : 0;
    action.play();
    if (prev && prev !== action) action.crossFadeFrom(prev, FADE * 0.6, false);
    this.currentBook = action;
    this.oneShot = {
      name,
      def,
      action,
      reverse,
      time: reverse ? dur : 0,
      duration: dur,
      aimOffset: null,
      at,
    };
    if (name === 'bookFlip') {
      this.bookFlipSpark = 1;
      this.bookTurn.update(reverse ? 1 : 0);
    } else {
      this.bookTurn.update(null);
    }
  }

  /** Subtle camera-space offset so pickup/grab reaches cleanly toward the targeted world item. */
  _computeAimOffset(target) {
    const invCam = this.root.quaternion.clone().invert();
    const rel = target.clone().sub(this.root.position).applyQuaternion(invCam);
    if (rel.lengthSq() < 1e-6) return null;
    rel.normalize();
    // Map normalized look-relative direction onto a gentle ±7 cm hand aim nudge
    return new THREE.Vector3(
      THREE.MathUtils.clamp(rel.x * 0.16, -0.08, 0.08),
      THREE.MathUtils.clamp((rel.y + 0.22) * 0.14, -0.06, 0.06),
      0
    );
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

  /** Turn a page forward or backward; `landed` runs on the frame the turning page settles. */
  flipPage(landed, { reverse = false } = {}) {
    if (this.bookOpen) this.act('bookFlip', { at: landed, reverse });
  }

  /** Logical resting state name for the current movement/item state. */
  restClip(speed, running, grounded) {
    if (this.bookOpen) return 'fp_book_idle';
    if (this.held === 'ingredient') return speed > 0.3 ? 'hold_walk' : 'hold';
    if (this.held === 'potion') return speed > 0.3 ? 'hold_walk' : 'hold_potion';
    if (!grounded) return 'jump';
    if (speed > 0.3) return running ? 'sprint' : 'walk';
    return 'idle';
  }

  /**
   * @param {THREE.Camera} camera
   * @param {number} dt
   * @param {number} speed horizontal speed (m/s)
   * @param {boolean} grounded
   * @param {boolean} running
   */
  update(camera, dt, speed, grounded, running) {
    const safeDt = Math.max(dt, 0);
    this.clock += safeDt;

    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);
    this.camera.position.copy(camera.position);
    this.camera.quaternion.copy(camera.quaternion);

    // Lean in on the open grimoire; keep FOV independent of world camera.fov surges (Giant / Tiny)
    this.zoom += ((this.bookOpen ? BOOK_ZOOM : 1) - this.zoom) * (1 - Math.exp(-6 * safeDt));
    this.camera.fov = viewmodelFov(camera.aspect, this.zoom);
    this.camera.aspect = camera.aspect;
    this.camera.updateProjectionMatrix();

    // --- Advance one-shot state & trigger exact key moments (`at`) ---
    this.cameraPitch = 0;
    const s = this.oneShot;
    if (s) {
      if (s.def.book && s.action) {
        this.bookMixer.update(safeDt);
        s.time = s.action.time;
        const dur = s.action.getClip().duration;
        if (s.name === 'bookFlip') {
          // Finish at the actual endpoint, before hiding the full-size sheet.
          // Early crossfades used to shrink it and reset its angle mid-flight.
          if (s.reverse ? s.time <= 0 : s.time >= dur) {
            this.flush();
            s.action.timeScale = 1;
            this.oneShot = null;
          }
        } else {
          if (s.at && s.time >= s.def.at) this.flush();
          if (s.time >= dur - Math.min(FADE, dur * 0.2)) {
            this.flush();
            this.oneShot = null;
          }
        }
      } else {
        s.time += safeDt;
        if (s.at && s.time >= s.def.at) this.flush();
        if (s.name === 'pickup') {
          this.cameraPitch = PICKUP_PITCH * envelope(s.time, 0, s.def.at * 0.75, s.def.at * 1.1, s.duration * 0.92);
        }
        if (s.time >= s.duration) {
          this.flush();
          this.oneShot = null;
        }
      }
    } else if (this.bookOpen) {
      this.play('fp_book_idle');
      this.bookMixer.update(safeDt);
    } else {
      // Keep bookClose finishing if still running
      const closing = this.actions.fp_book_close;
      if (closing?.isRunning() && closing.time < closing.getClip().duration) {
        this.bookMixer.update(safeDt);
      }
    }

    // Visibility: Mushy's arms stay visible during Grimoire too (holding the bottom corners!)
    this.ladle.visible = this.oneShot?.name === 'stir';
    const isBookOneShot = !!this.oneShot?.def.book;
    const isBookRest = !this.oneShot && this.bookOpen;
    const closing = this.actions.fp_book_close;
    const isBookClosing = !this.oneShot && closing?.isRunning() && closing.getEffectiveWeight() > 0 && closing.time < 1.33;
    const bookActive = isBookOneShot || isBookRest || isBookClosing;
    for (const m of this.bookMeshes) m.visible = bookActive;
    this.bookTurn.update(s?.name === 'bookFlip' ? s.time / s.duration : null,
      bookActive && this.oneShot?.name === 'bookFlip');
    this.model.visible = true;
    this.socket.visible = !bookActive && this.oneShot?.name !== 'stir';
    this.leftSocket.visible = this.socket.visible && this.carryCount > 1;

    // Animate gentle warm candlelight, page-flip golden sheen & floating arcane book motes behind/above the book
    const bookGlow = THREE.MathUtils.clamp(this.bookGlowBlend.step(this.bookOpen ? 1 : 0, safeDt), 0, 1);
    const flicker = 1 + 0.04 * Math.sin(this.clock * 7.3) + 0.025 * Math.sin(this.clock * 13.1);
    this.bookLight.intensity = 0.26 * bookGlow * flicker;
    this.bookFlipSpark = Math.max(0, this.bookFlipSpark - safeDt * 1.35);

    if (this.oneShot?.name === 'bookFlip' && this.oneShot.action) {
      const dur = Math.max(this.oneShot.duration, 0.1);
      const u = THREE.MathUtils.clamp(this.oneShot.action.time / dur, 0, 1);
      this.uFlipPhase.value = u;
      this.uFlipSheen.value = Math.sin(u * Math.PI);
    } else {
      this.uFlipPhase.value = 0;
      this.uFlipSheen.value = 0;
    }

    this.bookFx.visible = bookGlow > 0.02 && bookActive;
    if (this.bookFx.visible) {
      const auraPulse = 0.88 + 0.12 * Math.sin(this.clock * 2.6);
      this.bookAura.material.opacity = (0.14 + 0.14 * this.bookFlipSpark) * bookGlow * auraPulse;
      this.bookAura.scale.set(0.6 + 0.08 * this.bookFlipSpark, 0.4 + 0.05 * this.bookFlipSpark, 1);
      for (let i = 0; i < this.bookMotes.length; i++) {
        const m = this.bookMotes[i];
        const speedBoost = 1 + this.bookFlipSpark * 1.4;
        const u = (this.clock * m.speed * speedBoost + m.phase) % 1;
        const env = Math.sin(u * Math.PI);
        const mx = m.baseX + Math.sin(this.clock * 1.7 + i * 1.3) * m.sway;
        const my = THREE.MathUtils.lerp(0.06, 0.28, u);
        const mz = -0.45 + Math.cos(this.clock * 1.4 + i) * 0.025;
        m.mesh.position.set(mx, my, mz);
        m.mesh.rotation.set(this.clock * 1.8 + i, this.clock * 2.3, 0);
        const sMote = Math.max(0.001, (0.65 + 0.5 * env + 0.35 * this.bookFlipSpark) * bookGlow);
        m.mesh.scale.setScalar(sMote);
        m.mat.opacity = (0.48 + 0.32 * this.bookFlipSpark) * env * bookGlow;
      }
    }

    // Always keep held object cleanly on Mushy's right palm (zero left-hand swap hacks)
    if (this.socket.parent !== this.rightHandSocket) {
      this.rightHandSocket.add(this.socket);
      this.socket.quaternion.identity();
    }

    // --- 2nd-Order Spring Physics: Jump/Landing Impulse + Mouse Look Lag / Sway ---
    if (!grounded) {
      if (this.wasGrounded) {
        // Takeoff inertia impulse: hands dip slightly on launch then float upward
        this.vertSpring.impulse(-0.42);
      }
      this.airTime = Math.min(this.airTime + safeDt, 1.5);
    } else if (!this.wasGrounded) {
      // Snappy landing dip proportional to airtime, with juicy spring rebound
      const landStrength = THREE.MathUtils.clamp(0.45 + this.airTime * 1.1, 0.45, 1.35);
      this.vertSpring.impulse(-landStrength);
      this.airTime = 0;
    }
    this.wasGrounded = grounded;
    const vertOff = THREE.MathUtils.clamp(this.vertSpring.step(0, safeDt), -0.075, 0.055);

    // Mouse look angular velocity -> spring-damped translational & rotational sway
    if (!this._hasPrevLook) {
      this.prevYaw = camera.rotation.y;
      this.prevPitch = camera.rotation.x;
      this._hasPrevLook = true;
    }
    const dYaw = Math.atan2(Math.sin(camera.rotation.y - this.prevYaw), Math.cos(camera.rotation.y - this.prevYaw));
    const dPitch = camera.rotation.x - this.prevPitch;
    this.prevYaw = camera.rotation.y;
    this.prevPitch = camera.rotation.x;
    if (safeDt > 0) {
      // Ignore single-frame teleports / scripted camera snaps (> 0.6 rad in one frame)
      const rawVx = Math.abs(dYaw) < 0.6 ? dYaw / safeDt : 0;
      const rawVy = Math.abs(dPitch) < 0.6 ? -dPitch / safeDt : 0;
      const k = 1 - Math.exp(-safeDt / 0.055);
      this.lookVelocity.x += (rawVx - this.lookVelocity.x) * k;
      this.lookVelocity.y += (rawVy - this.lookVelocity.y) * k;
    }

    const swayScale = bookActive ? 0.35 : 1.0;
    const targetSwayPos = _v1.set(
      THREE.MathUtils.clamp(this.lookVelocity.x * 0.013, -0.042, 0.042) * swayScale,
      THREE.MathUtils.clamp(this.lookVelocity.y * 0.012, -0.036, 0.036) * swayScale,
      0
    );
    this.swayPos.step(targetSwayPos, safeDt);

    // Locomotion weights & figure-8 bob phase (synced to brisk 2.4 m/s walk & 4.6 m/s sprint)
    const moving = grounded && speed > 0.22;
    const isSprinting = moving && running && !bookActive;
    const moveW = this.moveWeight.step(moving && !bookActive ? Math.min(speed / 2.4, 1) : 0, safeDt);
    const sprintW = this.sprintWeight.step(isSprinting ? 1 : 0, safeDt);
    const airW = this.airWeight.step(!grounded && !bookActive ? 1 : 0, safeDt);

    if (moving && !bookActive) {
      const freq = THREE.MathUtils.lerp(6.4, 10.6, sprintW);
      this.bobPhase += safeDt * (freq + Math.min(speed, 10) * 0.32);
    }

    // Dynamic roll tilt from mouse turn + sprint rhythm
    const sprintRoll = Math.cos(this.bobPhase) * 0.03 * sprintW;
    const targetSwayRot = _v2.set(
      THREE.MathUtils.clamp(-this.lookVelocity.y * 0.014, -0.05, 0.05) * swayScale,
      THREE.MathUtils.clamp(this.lookVelocity.x * 0.016, -0.06, 0.06) * swayScale,
      THREE.MathUtils.clamp(this.lookVelocity.x * 0.022, -0.07, 0.07) * swayScale + sprintRoll
    );
    this.swayRot.step(targetSwayRot, safeDt);

    this.offset.position.copy(this.swayPos.value);
    this.offset.rotation.set(this.swayRot.value.x, this.swayRot.value.y, this.swayRot.value.z);
    this.root.updateMatrixWorld(true);

    // --- Evaluate Target Camera-Space Hand Poses ---
    this._evalLocomotionPose(this._restR, this._restL, this.clock, this.bobPhase, moveW, sprintW, airW, vertOff);

    const active = this.oneShot;
    let stiffness = 20;
    let damping = 0.8;

    if (active && !active.def.book) {
      // Snappy real-time FPS one-shot choreography (high stiffness keeps 100ms impact peaks crisp!)
      stiffness = 72;
      damping = 0.92;
      switch (active.name) {
        case 'pickup':
        case 'grab':
          this._evalPickupPose(active.name, active.time, active.duration, active.aimOffset, this._targetR, this._targetL);
          break;
        case 'throw':
          this._evalThrowPose(active.time, active.duration, this._targetR, this._targetL);
          break;
        case 'drink':
          this._evalDrinkPose(active.time, active.duration, this._targetR, this._targetL);
          break;
        case 'punch':
          this._evalPunchPose(false, active.time, active.duration, this._targetR, this._targetL);
          break;
        case 'punchLeft':
          this._evalPunchPose(true, active.time, active.duration, this._targetR, this._targetL);
          break;
        case 'stir':
          this._evalStirPose(
            THREE.MathUtils.clamp(active.time / active.duration, 0, 1),
            this._targetR,
            this._targetL
          );
          break;
        default:
          copyPose(this._targetR, this._restR);
          copyPose(this._targetL, this._restL);
      }
    } else if (bookActive) {
      this._evalBookHands(this._bookR, this._bookL);
      const bw = this.bookHandBlend.step(1, safeDt, 44, 0.94);
      blendPose(this._targetR, this._restR, this._bookR, bw);
      blendPose(this._targetL, this._restL, this._bookL, bw);
      // Responsive tracking keeps hands tightly locked to moving covers & turning page (zero lag clip!)
      stiffness = isBookOneShot ? 64 : 36;
      damping = 0.94;
    } else {
      const bw = this.bookHandBlend.step(0, safeDt);
      if (bw > 0.005) {
        blendPose(this._targetR, this._restR, this._bookR, bw);
        blendPose(this._targetL, this._restL, this._bookL, bw);
      } else {
        copyPose(this._targetR, this._restR);
        copyPose(this._targetL, this._restL);
      }
    }

    // Single-hand actions pour/reach with the right while the remaining recipe stays cradled.
    if (this.carryCount > 1 && active && ['pickup', 'grab', 'throw'].includes(active.name)) {
      copyPose(this._targetL, this._restL);
    }

    // Advance per-hand springs (zero snap at dt = 0, butter-smooth blending across all states)
    this._stepHandSprings(this.handSpringR, this._targetR, safeDt, this._evalR, stiffness, damping);
    this._stepHandSprings(this.handSpringL, this._targetL, safeDt, this._evalL, stiffness, damping);

    // Solve analytic 2-bone IK + zero-twist wrist + individual finger curls onto Mushy's skeleton
    this._solveArm(this.armR, this._evalR, 1);
    this._solveArm(this.armL, this._evalL, -1);

    this.root.updateMatrixWorld(true);

    // --- Magical Levitation Above Open Right Palm + Arcane Glow & Drifting Motes ---
    const isDrinking = active?.name === 'drink' && active.time < active.duration * 0.86;
    const pickupReady = (active?.name === 'pickup' || active?.name === 'grab') && active.time >= active.def.at;
    const wantLev =
      this.held && !bookActive && (!active || pickupReady) ? 1 : 0;
    const levStiff = wantLev > 0.5 ? 12 : 28; // crisp catch on drink/throw, airy float-up on hold
    const levDamp = wantLev > 0.5 ? 0.72 : 0.92;
    const lev = THREE.MathUtils.clamp(this.levBlend.step(wantLev, safeDt, levStiff, levDamp), 0, 1);
    const drinkGrip = THREE.MathUtils.clamp(
      this.drinkGripBlend.step(isDrinking ? 1 : 0, safeDt, 26, 0.92),
      0,
      1
    );

    if (lev > 0.005) this.levClock += safeDt;
    const isPotion = this.held === 'potion';

    // Responsive weightless lag behind mouse look & vertical bounce
    _vLevTarget.set(
      THREE.MathUtils.clamp(-this.lookVelocity.x * 0.012, -0.028, 0.028),
      THREE.MathUtils.clamp(this.lookVelocity.y * 0.01 - vertOff * 0.35, -0.024, 0.024),
      0
    );
    const lag = this.levLag.step(wantLev > 0.5 ? _vLevTarget : _v3.set(0, 0, 0), safeDt);

    // Compute live camera-space hand orientation so levitation floats straight UP in camera/world frame
    _q1.copy(this.root.quaternion).invert();
    this.rightHandSocket.getWorldQuaternion(_qHandCam).premultiply(_q1);
    _qInvHandCam.copy(_qHandCam).invert();

    const baseLift = isPotion ? 0.042 : 0.054; // +~1.8 cm above palm skin = 6.0..7.2 cm clear palm gap
    const bobY = Math.sin(this.levClock * 2.45) * (isPotion ? 0.009 : 0.013);
    const driftX = Math.cos(this.levClock * 1.15) * (isPotion ? 0.0025 : 0.004);
    const centerX = -0.014; // center item directly above the cupped palm & fingers

    _vLev.set(centerX + driftX + lag.x, baseLift + bobY + lag.y, lag.z).multiplyScalar(lev);
    _vLev.applyQuaternion(_qInvHandCam);
    if (drinkGrip > 0.001) {
      _vLev.lerp(this._drinkSocketPos, drinkGrip);
    }
    this.socket.position.copy(_vLev);

    // Graceful slow spin + gentle airy tilt around camera UP, smoothly blending to side-grip for drinking
    const spinY = this.carryCount > 2 ? Math.sin(this.levClock * 0.8) * 0.1 : this.levClock * (isPotion ? 0.42 : 0.68);
    const tiltX = Math.sin(this.levClock * 1.35) * (isPotion ? 0.04 : 0.075);
    const tiltZ = Math.cos(this.levClock * 1.1) * (isPotion ? 0.035 : 0.065);
    _levEuler.set(tiltX, spinY, tiltZ, 'YXZ');
    _qLevCam.setFromEuler(_levEuler);

    const holdRefQ = this._holdHandQ[isPotion ? 'potion' : 'ingredient'] ?? this._holdHandQ.ingredient;
    _qLevLocal.copy(_qInvHandCam).multiply(_qLevCam).multiply(holdRefQ);
    this.socket.quaternion.copy(_qIdent).slerp(_qLevLocal, lev);
    if (drinkGrip > 0.001) {
      this.socket.quaternion.slerp(this._drinkSocketQ, drinkGrip);
    }

    // The left ingredient stays upright above its own moving palm, including during a right-hand pour.
    if (this.carryCount > 1) {
      this.leftHandSocket.getWorldQuaternion(_qHandCam).premultiply(_q1);
      _qInvHandCam.copy(_qHandCam).invert();
      this.leftSocket.position.set(0.014 - driftX + lag.x, 0.054 + Math.sin(this.clock * 2.45 + 0.5) * 0.009 + lag.y, lag.z)
        .applyQuaternion(_qInvHandCam);
      _levEuler.set(tiltX, -this.levClock * 0.45, -tiltZ, 'YXZ');
      this.leftSocket.quaternion.copy(_qInvHandCam).multiply(_qLevCam.setFromEuler(_levEuler)).multiply(this._leftHoldQ);
      // Restore the primary palm transform used by its glow below.
      this.rightHandSocket.getWorldQuaternion(_qHandCam).premultiply(_q1);
      _qInvHandCam.copy(_qHandCam).invert();
    }

    // Update subtle arcane palm glow & 4 rising magic motes (strictly hidden during drink/stir/throw/book)
    const fxAlpha = this.socket.visible ? lev * (1 - drinkGrip) : 0;
    this.levFx.visible = fxAlpha > 0.02;
    if (this.levFx.visible) {
      const pulse = 0.88 + 0.12 * Math.sin(this.levClock * 3.4);
      const glowScale = (isPotion ? 0.115 : 0.14) * (0.85 + 0.15 * lev) * pulse;
      this.levGlow.position.set(centerX, baseLift * 0.44, 0).applyQuaternion(_qInvHandCam);
      this.levGlow.scale.set(glowScale, glowScale, 1);
      this.levGlow.material.color.setHex(isPotion ? 0xb49cff : 0xa4dcff);
      this.levGlow.material.opacity = (isPotion ? 0.46 : 0.62) * fxAlpha * pulse;

      for (const m of this.levMotes) {
        const u = (this.levClock * m.speed + m.phase) % 1;
        const env = Math.sin(u * Math.PI);
        const a = m.angle + u * 3.1 + this.levClock * 0.5;
        const r = m.radius * (1 - u * 0.28);
        const y = THREE.MathUtils.lerp(-0.002, baseLift + 0.024, u);
        m.mesh.position.set(centerX + Math.cos(a) * r + lag.x * u * 0.7, y + lag.y * u * 0.7, Math.sin(a) * r);
        m.mesh.position.applyQuaternion(_qInvHandCam);
        m.mesh.rotation.set(this.levClock * 1.6 + m.angle, this.levClock * 2.1, 0);
        const s = Math.max(0.001, (0.7 + 0.55 * env) * fxAlpha);
        m.mesh.scale.setScalar(s);
        m.mat.opacity = (isPotion ? 0.68 : 0.86) * env * fxAlpha;
      }
    }

    this.root.updateMatrixWorld(true);
    if (this.ladle.parent !== this.grip) {
      this.ladle.matrix.copy(this.grip.matrixWorld);
      this.ladle.matrixWorldNeedsUpdate = true;
    }
  }
}
