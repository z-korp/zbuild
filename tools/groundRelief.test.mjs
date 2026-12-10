import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { createSurfaceSampler } from '../src/groundRelief.js';
import { groundDetail } from '../src/groundDetail.js';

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

test('groundDetail grain and slope maps wrap seamlessly across both tile borders', () => {
  const { grain, slopes } = groundDetail();
  const size = grain.image.width;
  const checkSeamless = (data, label) => {
    let borderSum = 0;
    let interiorSum = 0;
    let maxBorder = 0;
    for (let i = 0; i < size; i++) {
      for (let ch = 0; ch < 3; ch++) {
        // Horizontal wrap seam (x = 0 vs x = size - 1) vs interior step (x = 64 vs x = 65)
        const hx = Math.abs(data[(i * size) * 4 + ch] - data[(i * size + size - 1) * 4 + ch]);
        const hi = Math.abs(data[(i * size + 64) * 4 + ch] - data[(i * size + 65) * 4 + ch]);
        // Vertical wrap seam (y = 0 vs y = size - 1) vs interior step (y = 64 vs y = 65)
        const vx = Math.abs(data[i * 4 + ch] - data[((size - 1) * size + i) * 4 + ch]);
        const vi = Math.abs(data[(64 * size + i) * 4 + ch] - data[(65 * size + i) * 4 + ch]);
        borderSum += hx + vx;
        interiorSum += hi + vi;
        maxBorder = Math.max(maxBorder, hx, vx);
      }
    }
    const ratio = borderSum / Math.max(1, interiorSum);
    assert.ok(ratio < 1.35, `${label} border/interior gradient ratio ${ratio.toFixed(2)} indicates a tile seam`);
    assert.ok(maxBorder < 48, `${label} max border jump ${maxBorder} indicates a discontinuity`);
  };
  checkSeamless(grain.image.data, 'grain');
  checkSeamless(slopes.image.data, 'slopes');
});
