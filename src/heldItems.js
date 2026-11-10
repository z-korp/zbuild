import * as THREE from 'three/webgpu';
import { ITEMS } from './viewmodel.js';

// Third-person held items for other players. The items live in coolalien_fp.glb (Blender rig),
// parented to its right hand; remote bodies use coolalien.glb (FBX rig). Both are the same
// Mixamo skeleton but with different bone axes and units, so the item's hand-local transform is
// converted through the two rigs' bind poses: itemLocal' = inv(B_body) * B_fp * itemLocal.

const HAND = 'mixamorigRightHand';

/** Right arm chain driven by the hold pose; legs, spine and left arm keep the locomotion clip. */
const ARM = [
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'RightHand',
  ...['Thumb', 'Index', 'Middle'].flatMap((f) => [1, 2, 3].map((i) => `RightHand${f}${i}`)),
].map((n) => `mixamorig${n}`);
const ARM_SET = new Set(ARM);
const trackBone = (track) => track.name.slice(0, track.name.lastIndexOf('.'));

/** World matrix of `boneName` at bind time, expressed relative to the skinned mesh's current world. */
function bindWorld(root, boneName) {
  root.updateMatrixWorld(true);
  let result = null;
  root.traverse((o) => {
    if (result || !o.isSkinnedMesh) return;
    const i = o.skeleton.bones.findIndex((b) => b.name === boneName);
    if (i < 0) return;
    result = o.matrixWorld
      .clone()
      .multiply(o.bindMatrix.clone().invert())
      .multiply(o.skeleton.boneInverses[i].clone().invert());
  });
  return result;
}

/** Bind-pose world rotation of each arm bone and its parent. */
function bindRotations(root) {
  const q = new Map();
  for (const name of ARM) {
    const bone = root.getObjectByName(name);
    for (const n of [name, bone.parent.name]) {
      if (q.has(n)) continue;
      const r = new THREE.Quaternion();
      bindWorld(root, n).decompose(new THREE.Vector3(), r, new THREE.Vector3());
      q.set(n, r);
    }
  }
  return q;
}

/** Grab item templates, hold clips and bind poses from coolalien_fp.glb (call before it is modified). */
export function extractHeldItems(fpGltf) {
  const items = {};
  for (const [key, { object, clip }] of Object.entries(ITEMS)) {
    const o = fpGltf.scene.getObjectByName(object);
    const c = fpGltf.animations.find((a) => a.name === clip);
    if (o && c) items[key] = { template: o.clone(true), local: o.matrix.clone(), clip: c };
  }
  const parents = Object.fromEntries(ARM.map((n) => [n, fpGltf.scene.getObjectByName(n).parent.name]));
  // Rest local rotations: a bone a Blender action doesn't key stays at rest, so do the same here
  const rest = Object.fromEntries(ARM.map((n) => [n, fpGltf.scene.getObjectByName(n).quaternion.clone()]));
  return { items, parents, rest, handBind: bindWorld(fpGltf.scene, HAND), armBind: bindRotations(fpGltf.scene) };
}

/**
 * Retarget the right-arm tracks of a Blender hold clip onto the FBX body rig. With per-bone
 * bind offsets O_b = inv(B_src,b) * B_dst,b (world rotations), a local rotation converts as
 * q_dst = inv(O_parent) * q_src * O_b, which keeps the physical pose identical.
 */
function retargetArm(clip, fp, bodyBind, name) {
  const offset = (bone) => fp.armBind.get(bone).clone().invert().multiply(bodyBind.get(bone));
  const keyed = new Map(
    clip.tracks.filter((t) => t.name.endsWith('.quaternion') && ARM_SET.has(trackBone(t))).map((t) => [trackBone(t), t])
  );
  const tracks = [];
  for (const bone of ARM) {
    const track = keyed.get(bone) ?? new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, [0], fp.rest[bone].toArray());
    const ob = offset(bone);
    const opInv = offset(fp.parents[bone]).invert();
    const values = track.values.slice();
    const q = new THREE.Quaternion();
    for (let i = 0; i < values.length; i += 4) {
      q.fromArray(values, i).premultiply(opInv).multiply(ob).toArray(values, i);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(track.name, track.times, values));
  }
  return new THREE.AnimationClip(name, clip.duration, tracks);
}

/**
 * Build what remote bodies (clones of `bodyScene`, scaled by `bodyScale`) need to hold items:
 * - `attach(body)`: hangs every item on the right hand, returns { [item]: Object3D };
 * - `clips`: the body's locomotion clips without right-arm tracks, plus `hold_<item>` arm clips.
 */
export function createRemoteKit(fp, bodyScene, bodyScale, bodyClips) {
  const holder = new THREE.Group();
  holder.scale.setScalar(bodyScale);
  const parent = bodyScene.parent;
  holder.add(bodyScene);
  const bodyBind = bindWorld(holder, HAND);
  const bodyArmBind = bindRotations(holder);
  holder.remove(bodyScene);
  if (parent) parent.add(bodyScene);

  const toBody = bodyBind.clone().invert().multiply(fp.handBind);
  const locals = Object.fromEntries(
    Object.entries(fp.items).map(([key, { local }]) => [key, toBody.clone().multiply(local)])
  );

  const clips = [
    ...bodyClips.map((c) => new THREE.AnimationClip(c.name, c.duration, c.tracks.filter((t) => !ARM_SET.has(trackBone(t))))),
    ...Object.entries(fp.items).map(([key, { clip }]) => retargetArm(clip, fp, bodyArmBind, `hold_${key}`)),
  ];

  const attach = (body) => {
    const hand = body.getObjectByName(HAND);
    const attached = {};
    for (const [key, { template }] of Object.entries(fp.items)) {
      const o = template.clone(true);
      locals[key].decompose(o.position, o.quaternion, o.scale);
      o.visible = false;
      o.traverse((c) => {
        if (c.isMesh) c.castShadow = true;
      });
      hand.add(o);
      attached[key] = o;
    }
    return attached;
  };
  return { attach, clips };
}
