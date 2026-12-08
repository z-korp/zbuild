import * as THREE from 'three/webgpu';
import { toPeakToon } from './materials.js';

// Shared helpers for public/models/mushy_33anims.glb (Mixamo skeleton + native sockets
// hand_R_socket, grip_R, hand_L_socket; single SkinnedMesh "mesh_char_27" with material
// "char25"; 14 authored game_* animations at 30 fps with zero horizontal root motion).
//
// Important rig coordinate note:
// Every clip keys Armature.rotation = +90 deg X ([0.7071, 0, 0, 0.7071]) and
// Armature.scale = [0.01, 0.01, 0.01]. Thus in Armature local space:
//   - X is world lateral X
//   - Y is world forward +Z (horizontal root motion!)
//   - Z is world vertical -Y (hip height & bounce — keep intact!)
// At Armature.scale = 0.01, Mushy stands 0.1255 m tall with feet at y = 0, facing +Z.

export const MUSHY_RAW_HEIGHT = 0.1255;
export const MUSHY_TARGET_HEIGHT = 1.72;
export const MUSHY_SCALE = MUSHY_TARGET_HEIGHT / MUSHY_RAW_HEIGHT;
export const MUSHY_FPS = 30;
export const MUSHY_ARMATURE_SCALE = 0.01;

const ARM_BONE_RE = /^mixamorig:?(Left|Right)(Arm|ForeArm|Hand)/;
const HIPS_POS_RE = /^mixamorig:?Hips\.position$/;

/** Put Armature into its animated upright scale/rotation even before the first mixer tick. */
export function normalizeMushyArmature(root) {
  const armature = root.getObjectByName('Armature');
  if (armature) {
    armature.position.set(0, 0, 0);
    armature.rotation.set(Math.PI / 2, 0, 0);
    armature.scale.setScalar(MUSHY_ARMATURE_SCALE);
  }
  return root;
}

/**
 * Strip horizontal root motion from mixamorigHips.position while preserving vertical hip bob.
 * Because Armature is rotated +90 deg around X, local X and Y are horizontal (world X and +Z),
 * whereas local Z is vertical (world -Y).
 */
export function stripMushyRootMotion(clip) {
  const clone = clip.clone();
  const track = clone.tracks.find((t) => HIPS_POS_RE.test(t.name));
  if (!track) return clone;
  const v = track.values;
  const x0 = v[0];
  const y0 = v[1];
  for (let i = 0; i < v.length; i += 3) {
    v[i] = x0;
    v[i + 1] = y0;
    // Keep v[i + 2] (vertical height & bounce in world Y) intact
  }
  return clone;
}

/**
 * Slice an optional frame range [startFrame, endFrame] at 30 fps and strip horizontal root motion.
 * Falls back gracefully to the full clip when frame bounds are omitted.
 */
export function prepareMushyClip(clip, { name = clip.name, startFrame = null, endFrame = null } = {}) {
  let out = clip;
  if (startFrame !== null && endFrame !== null) {
    out = THREE.AnimationUtils.subclip(clip, name, startFrame, endFrame, MUSHY_FPS);
  } else {
    out = clip.clone();
    out.name = name;
  }
  return stripMushyRootMotion(out);
}

/**
 * Return a cloned BufferGeometry keeping ONLY triangles skinned to arm/hand/finger bones
 * (Left/Right Shoulder, Arm, ForeArm, Hand, Fingers). Used for the 1st-person POV clone
 * so the mushroom cap, head, torso, and legs never clip into the camera.
 */
export function filterArmsOnlyGeometry(skinnedMesh, minWeight = 0.85) {
  const src = skinnedMesh.geometry;
  const geo = src.clone();
  const index = src.index;
  const si = src.attributes.skinIndex;
  const sw = src.attributes.skinWeight;
  const bones = skinnedMesh.skeleton?.bones ?? [];
  if (!index || !si || !sw || !bones.length) return geo;

  const armBoneMask = bones.map((b) => ARM_BONE_RE.test(b.name));
  const vertIsArm = new Uint8Array(si.count);
  for (let i = 0; i < si.count; i++) {
    let armW = 0;
    for (let k = 0; k < 4; k++) {
      const bi = si.getComponent(i, k);
      if (armBoneMask[bi]) armW += sw.getComponent(i, k);
    }
    if (armW >= minWeight) vertIsArm[i] = 1;
  }

  const kept = [];
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t);
    const b = index.getX(t + 1);
    const c = index.getX(t + 2);
    if (vertIsArm[a] && vertIsArm[b] && vertIsArm[c]) {
      kept.push(a, b, c);
    }
  }
  const ctor = index.array.constructor;
  geo.setIndex(new THREE.BufferAttribute(new ctor(kept), 1));
  return geo;
}

/**
 * Build a WebGPU-compatible stylized material for Mushy's char25 mesh.
 * Preserves any embedded baseColor map if present, avoiding flat unshaded white.
 */
export function createMushyMaterial(source, { hue = null, pov = false } = {}) {
  const hasMap = !!source?.map;
  let tint = null;
  if (!hasMap) {
    if (pov) {
      // Warm luminous mushroom-ivory skin for crisp 3-band shading on POV hands
      tint = new THREE.Color(0xf6ede2);
    } else if (hue !== null && hue !== undefined) {
      // Bright mushroom ivory subtly tinted by the player's hue so teammates read at a glance
      const h = (((hue / (Math.PI * 2)) % 1) + 1) % 1;
      const accent = new THREE.Color().setHSL(h, 0.52, 0.78);
      tint = new THREE.Color(0xf7f0e6).lerp(accent, 0.28);
    } else {
      tint = new THREE.Color(0xf7f0e6);
    }
  }
  return toPeakToon(source, {
    rim: pov ? 0.16 : 0.24,
    rimWarm: 0xffe8cc,
    rimCool: pov ? 0xc8d8ff : 0x8eb8ff,
    warmStone: false,
    tint,
  });
}

/**
 * Resolve native GLB socket bones (`hand_R_socket`, `hand_L_socket`, `grip_R`) without mutating
 * their animated transforms, and attach a chest-front `book_socket` on `mixamorigSpine2` for
 * 3rd-person grimoire display.
 *
 * Because the native socket bones carry `.position`/`.quaternion`/`.scale` animation tracks in
 * `mushy_33anims.glb`, any 1 m world-unit scaling (`unitScale`) is applied to lightweight child
 * carrier nodes (`handMount`, `leftHandMount`, `gripMount`) rather than on the bones themselves.
 */
export function attachMushySockets(root, { unitScale = null } = {}) {
  const handR = root.getObjectByName('mixamorigRightHand');
  const handL = root.getObjectByName('mixamorigLeftHand');
  const spine2 = root.getObjectByName('mixamorigSpine2');

  const resolveSocket = (name, parent, fallbackPos, fallbackRot = [0, 0, 0]) => {
    let s = root.getObjectByName(name);
    if (!s) {
      s = new THREE.Object3D();
      s.name = name;
      s.position.fromArray(fallbackPos);
      s.rotation.fromArray(fallbackRot);
      parent?.add(s);
    }
    return s;
  };

  const makeMount = (name, socket) => {
    if (unitScale === null || !socket) return socket;
    let m = socket.getObjectByName(name);
    if (!m) {
      m = new THREE.Object3D();
      m.name = name;
      socket.add(m);
    }
    m.scale.setScalar(unitScale);
    return m;
  };

  // Native sockets in mushy_33anims.glb:
  //   hand_R_socket / hand_L_socket: +Y points straight out of the palm cradle
  //   grip_R: +Y points thumb-up so the ladle handle extends along -Y straight into the cauldron
  const handSocket = resolveSocket('hand_R_socket', handR, [0.04, 0.48, 0.66], [-Math.PI / 2, 0, Math.PI]);
  const leftHandSocket = resolveSocket('hand_L_socket', handL, [-0.04, 0.48, 0.66], [-Math.PI / 2, 0, -Math.PI]);
  const gripSocket = resolveSocket('grip_R', handR, [0.04, 0.46, 0.38], [0, 0, -Math.PI / 2]);
  // Chest-front socket on Spine2 for 3rd-person grimoire display
  const bookSocket = resolveSocket('book_socket', spine2, [0, 0.25, 2.35], [0, Math.PI, 0]);
  if (unitScale !== null && bookSocket && !bookSocket.isBone) {
    bookSocket.scale.setScalar(unitScale);
  }

  const handMount = makeMount('hand_R_mount', handSocket);
  const leftHandMount = makeMount('hand_L_mount', leftHandSocket);
  const gripMount = makeMount('grip_R_mount', gripSocket);

  return { handSocket, leftHandSocket, gripSocket, bookSocket, handMount, leftHandMount, gripMount };
}
