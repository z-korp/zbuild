import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { createSurfaceSampler } from '../src/groundRelief.js';

test('slab support matches raycast geometry through rotation, tilt and negative spatial cells', () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 0.18, 0.7).toNonIndexed(), new THREE.MeshBasicMaterial(), 2);
  const dummy = new THREE.Object3D();
  for (const [i, x, z, yaw] of [[0, -0.98, 1.01, 0.7], [1, 0.95, -0.98, -0.3]]) {
    dummy.position.set(x, 0.02, z);
    dummy.rotation.set(0.07, yaw, -0.04);
    dummy.scale.set(0.9, 1.1, 1.2);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.updateMatrixWorld();
  let enabled = true;
  const sample = createSurfaceSampler([mesh], () => 0.012, () => enabled);
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  let hits = 0;
  for (let x = -1.6; x <= 1.6; x += 0.08) {
    for (let z = -1.6; z <= 1.6; z += 0.08) {
      ray.ray.origin.set(x, 2, z);
      const hit = ray.intersectObject(mesh)[0];
      if (hit) hits++;
      const expected = Math.max(0.012, hit?.point.y ?? 0);
      assert.ok(Math.abs(sample(x, z) - expected) < 1e-6, `support at ${x}, ${z}`);
    }
  }
  assert.ok(hits > 100, 'exercise both slabs, their edges and adjacent hash cells');
  enabled = false;
  assert.equal(sample(-0.98, 1.01), 0.012, 'hidden stones must not leave invisible steps');
  const pond = createSurfaceSampler([], () => -0.22, () => true);
  assert.equal(pond(0, 0), 0, 'preserve the existing pond collision floor');
  mesh.geometry.dispose();
  mesh.material.dispose();
});
