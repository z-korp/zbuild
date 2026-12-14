import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Viewmodel } from '../src/viewmodel.js';

async function loadGlb(path) {
  const buffer = fs.readFileSync(path);
  const loader = new GLTFLoader();
  loader.register(() => ({ name: 'NODE_TEXTURE_STUB', loadTexture: () => Promise.resolve(new THREE.Texture()) }));
  return loader.parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), '');
}

async function setup() {
  const vm = new Viewmodel(...await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'), loadGlb('public/models/apprenti_fp.glb'),
  ]));
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 10);
  camera.position.set(13, 2, -7);
  camera.rotation.set(-0.2, 0.8, 0.1);
  const step = (dt) => vm.update(camera, dt, 0, true, false);
  vm.openBook();
  for (let i = 0; i < 120; i++) step(1 / 60);
  return { vm, camera, step };
}

const near = (a, b, label, tolerance = 2e-6) => assert.ok(Math.abs(a - b) < tolerance, `${label}: ${a} != ${b}`);

// Measure actual skinned vertices in the book's moving frame, not projected X
// width (which correctly approaches zero when the sheet is viewed edge-on).
function measure(vm, mesh) {
  vm.root.updateMatrixWorld(true);
  mesh.skeleton.update();
  const socket = vm.bookFlip1.parent;
  const toBook = socket.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const positions = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(toBook));
  const uv = mesh.geometry.attributes.uv;
  const back = mesh.name.endsWith('Back');
  const vertexAt = (u, v) => positions[Array.from({ length: uv.count }, (_, i) => i)
    .find((i) => uv.getX(i) === u && uv.getY(i) === v)];
  const inner = [vertexAt(back ? 1 : 0, 0), vertexAt(back ? 1 : 0, 1)];
  const outer = [vertexAt(back ? 0 : 1, 0), vertexAt(back ? 0 : 1, 1)];
  let area = 0;
  const index = mesh.geometry.index;
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => positions[index.getX(i + j)]);
    area += b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
  }
  return { inner, outer, positions, area, width: inner[0].distanceTo(outer[0]), height: inner[0].distanceTo(inner[1]) };
}

for (const reverse of [false, true]) {
  test(`${reverse ? 'backward' : 'forward'} turn keeps both faces anchored and full-size through every frame and clip transition`, async () => {
    const { vm, camera, step } = await setup();
    let landed = 0;
    vm.flipPage(() => landed++, { reverse });
    step(0);
    const duration = vm.oneShot.duration;
    const sheets = vm.bookTurn.sheets;
    const baseline = sheets.map((mesh) => measure(vm, mesh));
    let elapsed = 0;
    // Include the requested quarters and the tiny scale-to-hide/crossfade
    // intervals that the old GLB used at both ends of a turn.
    const samples = [...new Set([0, 0.25, 0.5, 0.75, 1, ...Array.from({ length: 101 }, (_, i) => i / 100)])].sort((a, b) => a - b);
    for (const t of samples) {
      camera.fov = t < 0.5 ? 110 : 40; // Giant/Tiny world FOV must not affect page scale.
      step((t - elapsed) * duration);
      elapsed = t;
      for (let face = 0; face < sheets.length; face++) {
        const mesh = sheets[face];
        const sample = measure(vm, mesh);
        const start = baseline[face];
        const label = `${mesh.name} t=${t}`;
        near(sample.width, 0.172, `${label} true width`);
        near(sample.height, 0.234, `${label} true height`);
        near(sample.area, start.area, `${label} area`);
        for (let j = 0; j < 2; j++) {
          near(sample.inner[j].distanceTo(start.inner[j]), 0, `${label} fixed inner edge`);
          near(sample.inner[j].x, 0, `${label} spine X`);
          near(sample.inner[j].z, vm.bookFlip1.position.z, `${label} spine Z`);
        }
        // All pairwise distances remain constant: catches local skinning
        // distortion even when total area or the outer bounds happen to match.
        for (let i = 0; i < sample.positions.length; i++) {
          near(sample.positions[i].distanceTo(sample.inner[0]), start.positions[i].distanceTo(start.inner[0]), `${label} vertex ${i}`);
        }
        near(vm.bookFlip1.scale.x, 1, `${label} hinge scale`);
        if (t < 1) assert.equal(mesh.visible, true, `${label} visible`);
        if (t === 0 || t === 1) {
          const rightSide = reverse ? t === 1 : t === 0;
          assert.equal(sample.outer[0].x > 0, rightSide, `${label} destination side`);
        }
      }
      if (t < 1) assert.equal(landed, 0, 'content must not settle before the sheet');
    }
    // Allow roundoff of accumulated dt at the exact final key.
    step(1e-8);
    assert.equal(landed, 1);
    assert.equal(vm.oneShot, null);
    assert.equal(vm.actions.fp_book_flip.timeScale, 1);
    for (const mesh of sheets) assert.equal(mesh.visible, false, 'hide instead of scaling away');
    for (let i = 0; i < 20; i++) {
      step(1 / 60);
      near(vm.bookFlip1.scale.x, 1, 'idle crossfade cannot shrink hinge');
      for (const mesh of sheets) assert.equal(mesh.visible, false, 'idle cannot resurrect stale page textures');
    }
  });
}

test('front/back faces share the hinge, retain opposite winding and readable mirrored UVs', async () => {
  const { vm, step } = await setup();
  vm.flipPage(() => {});
  step(vm.oneShot.duration / 2);
  const [front, back] = vm.bookTurn.sheets;
  const [a, b] = [front, back].map((mesh) => measure(vm, mesh));
  for (let i = 0; i < a.positions.length; i++) {
    near(a.positions[i].distanceTo(b.positions[i]), 0, 'two faces of the same sheet');
    near(front.geometry.attributes.uv.getX(i) + back.geometry.attributes.uv.getX(i), 1, 'back text is mirrored in mesh UVs');
  }
  const normal = (mesh, sample) => {
    const [a, b, c] = [0, 1, 2].map((i) => sample.positions[mesh.geometry.index.getX(i)]);
    return b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  };
  near(normal(front, a).dot(normal(back, b)), -1, 'opposite winding');
  for (const mesh of [front, back]) assert.equal(mesh.material.side, THREE.FrontSide, 'one texture per visible face');
});

test('rapid alternating turns and closing/reopening settle callbacks once without leaving a stray sheet', async () => {
  const { vm, step } = await setup();
  const landed = Array(12).fill(0);
  for (let i = 0; i < landed.length; i++) {
    vm.flipPage(() => landed[i]++, { reverse: i % 2 === 1 });
    step(0.035);
    near(measure(vm, vm.bookPageFlip).width, 0.172, 'restarted turn full width');
  }
  vm.closeBook();
  step(0);
  assert.deepEqual(landed, Array(12).fill(1), 'interrupted turns settle exactly once');
  assert.ok(vm.bookTurn.sheets.every((mesh) => !mesh.visible));
  for (let i = 0; i < 100; i++) step(1 / 60);
  vm.openBook();
  for (let i = 0; i < 100; i++) step(1 / 60);
  vm.flipPage(() => landed.push(1), { reverse: true });
  for (let i = 0; i < 100; i++) step(1 / 60);
  assert.equal(landed.length, 13);
  assert.equal(vm.oneShot, null);
  assert.equal(vm.bookOpen, true);
  assert.ok(vm.bookTurn.sheets.every((mesh) => !mesh.visible));
});
