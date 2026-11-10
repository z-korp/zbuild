import * as THREE from 'three/webgpu';
import { ITEMS } from './viewmodel.js';

// Third-person held items for other players. The items live in coolalien_fp.glb (Blender rig),
// parented to its right hand; remote bodies use coolalien.glb (FBX rig). Both are the same
// Mixamo skeleton but with different bone axes and units, so the item's hand-local transform is
// converted through the two rigs' bind poses: itemLocal' = inv(B_body) * B_fp * itemLocal.

const HAND = 'mixamorigRightHand';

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

/** Grab item templates and the hand bind pose from coolalien_fp.glb (call before it is modified). */
export function extractHeldItems(fpGltf) {
  const items = {};
  for (const [key, { object }] of Object.entries(ITEMS)) {
    const o = fpGltf.scene.getObjectByName(object);
    if (o) items[key] = { template: o.clone(true), local: o.matrix.clone() };
  }
  return { items, handBind: bindWorld(fpGltf.scene, HAND) };
}

/**
 * Returns `attach(body)` which hangs every item on a body cloned from `bodyScene` (scaled by
 * `bodyScale`) and returns { [item]: Object3D } so the caller can show the held one.
 */
export function createItemAttacher(fp, bodyScene, bodyScale) {
  const holder = new THREE.Group();
  holder.scale.setScalar(bodyScale);
  const parent = bodyScene.parent;
  holder.add(bodyScene);
  const bodyBind = bindWorld(holder, HAND);
  holder.remove(bodyScene);
  if (parent) parent.add(bodyScene);

  const toBody = bodyBind.clone().invert().multiply(fp.handBind);
  const locals = Object.fromEntries(
    Object.entries(fp.items).map(([key, { local }]) => [key, toBody.clone().multiply(local)])
  );

  return (body) => {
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
}
