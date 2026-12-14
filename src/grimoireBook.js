import * as THREE from 'three/webgpu';

/** A rigid sheet hinged in book_socket space, independent of clip blending. */
export class GrimoireBookTurn {
  constructor(model) {
    this.hinge = model.getObjectByName('Grimoire_Flip1');
    this.left = model.getObjectByName('Grimoire_CoverL');
    this.right = model.getObjectByName('Grimoire_CoverR');
    this.sheets = ['Grimoire_PageFlip', 'Grimoire_PageFlipBack'].map((name) => model.getObjectByName(name));
    this.hinge.scale.setScalar(1);
    this.halfTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI);
    this.destination = new THREE.Quaternion();

    for (const mesh of this.sheets) {
      // The GLB blends three bending bones, and hides their root using scale
      // 0.0001. Bind both faces to ONE rigid hinge instead: no skinning collapse,
      // animated scale or blended translation can change the sheet's dimensions.
      mesh.geometry = mesh.geometry.clone();
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      const boneIndex = mesh.skeleton.bones.indexOf(this.hinge);
      const toHinge = mesh.skeleton.boneInverses[boneIndex].clone().multiply(mesh.bindMatrix);
      const fromHinge = toHinge.clone().invert();
      const point = new THREE.Vector3();
      let innerX = Infinity;
      for (let i = 0; i < position.count; i++) {
        innerX = Math.min(innerX, point.fromBufferAttribute(position, i).applyMatrix4(toHinge).x);
      }
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(toHinge);
        // Extend the unprinted gutter to the actual spine (the asset leaves an
        // 8 mm gap). Both faces share that edge and have opposite winding/UVs.
        if (Math.abs(point.x - innerX) < 1e-6) point.x = 0;
        point.z = 0;
        point.applyMatrix4(fromHinge);
        position.setXYZ(i, point.x, point.y, point.z);
        skinIndex.setXYZW(i, boneIndex, 0, 0, 0);
        skinWeight.setXYZW(i, 1, 0, 0, 0);
      }
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
      mesh.visible = false;
    }
  }

  /** Keep cover/open/close motion; never mix the asset's scale-to-hide tracks. */
  clip(clip) {
    return new THREE.AnimationClip(clip.name, clip.duration,
      clip.tracks.filter((track) => !/^Grimoire_Flip[123]\./.test(track.name)), clip.blendMode);
  }

  /** phase is right -> left, so backward playback uses 1 -> 0. */
  update(phase, visible = phase != null) {
    if (phase != null) {
      const t = THREE.MathUtils.clamp(phase, 0, 1);
      const eased = t * t * (3 - 2 * t);
      this.destination.copy(this.left.quaternion).multiply(this.halfTurn);
      this.hinge.quaternion.copy(this.right.quaternion).slerp(this.destination, eased);
    }
    for (const mesh of this.sheets) mesh.visible = visible;
  }
}
