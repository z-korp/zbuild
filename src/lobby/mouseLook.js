import * as THREE from 'three/webgpu';
import { cursorLookAngles, dampLookAngle } from './cursorLook.js';

// Parent first: the combined chain stays within 40° yaw / 24° pitch, with most motion
// in the head. Face ink is skinned geometry, so the eyes follow at no extra texture cost.
const SHARES = [['Spine1', 0.1], ['Neck', 0.2], ['Head', 0.7]];

/** Additive overlay owned only by a lobby avatar, never by an in-game Apprentice. */
export class LobbyMouseLook {
  constructor(model) {
    this.model = model;
    this.bones = SHARES.map(([name, share]) => ({
      name,
      bone: model.getObjectByName(`mixamorig${name}`) ?? model.getObjectByName(`mixamorig:${name}`),
      share,
      base: new THREE.Quaternion(),
    })).filter(({ bone }) => bone);
    this.head = this.bones.find(({ name }) => name === 'Head')?.bone;
    this.angles = { yaw: 0, pitch: 0 };
    this.target = { yaw: 0, pitch: 0 };
    this.screen = new THREE.Vector3();
    this.modelQ = new THREE.Quaternion();
    this.inverseModelQ = new THREE.Quaternion();
    this.parentQ = new THREE.Quaternion();
    this.worldQ = new THREE.Quaternion();
    this.delta = new THREE.Quaternion();
    this.euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.applied = false;
  }

  /** Restore BEFORE mixer.update: constant/unkeyed tracks may not overwrite our last pose. */
  restore() {
    if (!this.applied) return;
    for (const { bone, base } of this.bones) bone.quaternion.copy(base);
    this.applied = false;
  }

  /** Call AFTER Apprentice.update (including its mixer) and camera framing. */
  update(dt, camera, pointer, viewport, turning = false) {
    if (!this.head) return;
    this.head.getWorldPosition(this.screen).project(camera);
    const inFront = this.screen.z >= -1 && this.screen.z <= 1;
    this.screen.x = (this.screen.x + 1) * viewport.width / 2;
    this.screen.y = (1 - this.screen.y) * viewport.height / 2;
    // Let the skin's full-body preview turn finish without twisting the neck backwards.
    cursorLookAngles(!turning && inFront ? pointer : null, this.screen, viewport, this.target);
    this.angles.yaw = dampLookAngle(this.angles.yaw, this.target.yaw, dt);
    this.angles.pitch = dampLookAngle(this.angles.pitch, this.target.pitch, dt);

    this.model.getWorldQuaternion(this.modelQ);
    this.inverseModelQ.copy(this.modelQ).invert();
    for (const { bone, share, base } of this.bones) {
      base.copy(bone.quaternion);
      this.euler.set(-this.angles.pitch * share, this.angles.yaw * share, -this.angles.yaw * share * 0.06);
      // Mixamo's local bone axes are not world up/right. Apply a character-space
      // rotation in world space, then convert it back through the animated parent.
      this.delta.setFromEuler(this.euler).premultiply(this.modelQ).multiply(this.inverseModelQ);
      bone.getWorldQuaternion(this.worldQ).premultiply(this.delta);
      bone.parent.getWorldQuaternion(this.parentQ).invert();
      bone.quaternion.copy(this.parentQ.multiply(this.worldQ));
      bone.updateMatrixWorld(true);
    }
    this.applied = true;
  }
}
