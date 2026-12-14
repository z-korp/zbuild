import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ApprenticeKit } from '../src/apprentice.js';
import { LobbyMouseLook } from '../src/lobby/mouseLook.js';
import { cursorLookAngles, dampLookAngle, MAX_LOOK_YAW, MAX_LOOK_PITCH } from '../src/lobby/cursorLook.js';

const viewport = { width: 1280, height: 720 };
const head = { x: 900, y: 300 };
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-8, message ?? `${a} ≠ ${b}`);

test('cursor offsets follow each projected head in all four directions and clamp naturally', () => {
  assert.deepEqual(cursorLookAngles(head, head, viewport), { yaw: 0, pitch: 0 });
  for (const [x, y, yaw, pitch] of [[0, 0, -1, 1], [1280, 0, 1, 1], [0, 720, -1, -1], [1280, 720, 1, -1]]) {
    const angles = cursorLookAngles({ x, y }, head, viewport);
    assert.equal(Math.sign(angles.yaw), yaw);
    assert.equal(Math.sign(angles.pitch), pitch);
    assert.ok(Math.abs(angles.yaw) <= MAX_LOOK_YAW);
    assert.ok(Math.abs(angles.pitch) <= MAX_LOOK_PITCH);
  }
  assert.deepEqual(cursorLookAngles({ x: 1e6, y: -1e6 }, head, viewport), { yaw: MAX_LOOK_YAW, pitch: MAX_LOOK_PITCH });
  assert.deepEqual(cursorLookAngles({ x: -1e6, y: 1e6 }, head, viewport), { yaw: -MAX_LOOK_YAW, pitch: -MAX_LOOK_PITCH });
  const pointer = { x: 640, y: 300 };
  assert.ok(cursorLookAngles(pointer, { x: 400, y: 300 }, viewport).yaw > 0);
  assert.ok(cursorLookAngles(pointer, head, viewport).yaw < 0, 'lineup neighbours look toward the same cursor');
});

test('1280×720 and 1920×1080 produce identical gaze angles', () => {
  const small = cursorLookAngles({ x: 1000, y: 100 }, head, viewport);
  const large = cursorLookAngles({ x: 1500, y: 150 }, { x: 1350, y: 450 }, { width: 1920, height: 1080 });
  near(small.yaw, large.yaw);
  near(small.pitch, large.pitch);
});

test('leave/blur targets neutral and damping converges smoothly without overshoot at any frame rate', () => {
  const neutral = cursorLookAngles(null, head, viewport);
  assert.deepEqual(neutral, { yaw: 0, pitch: 0 });
  for (const target of [MAX_LOOK_YAW, -MAX_LOOK_PITCH, neutral.yaw]) {
    const finals = [20, 60, 144].map((fps) => {
      let angle = 0.2;
      for (let i = 0; i < fps; i++) {
        const next = dampLookAngle(angle, target, 1 / fps);
        assert.ok(Math.abs(next - target) < Math.abs(angle - target));
        assert.equal(Math.sign(next - target), Math.sign(angle - target));
        angle = next;
      }
      assert.ok(Math.abs(angle - target) < 0.00005);
      return angle;
    });
    near(finals[0], finals[1]);
    near(finals[1], finals[2]);
  }
});

test('degenerate viewports and non-finite inputs never produce NaN', () => {
  for (const value of [0, -1, NaN, Infinity, undefined]) {
    for (const size of [{ width: value, height: 720 }, { width: 1280, height: value }]) {
      assert.deepEqual(cursorLookAngles(head, head, size), { yaw: 0, pitch: 0 });
    }
  }
  for (const value of [NaN, Infinity, undefined]) {
    assert.deepEqual(cursorLookAngles({ x: value, y: 1 }, head, viewport), { yaw: 0, pitch: 0 });
    assert.deepEqual(cursorLookAngles(head, { x: 0, y: value }, viewport), { yaw: 0, pitch: 0 });
    assert.ok(Number.isFinite(dampLookAngle(value, value, value)));
  }
  near(dampLookAngle(0.2, 1, -1), 0.2);
  near(dampLookAngle(0.2, 1, 0), 0.2);
  assert.deepEqual(cursorLookAngles(head, head, { width: Number.MIN_VALUE, height: Number.MIN_VALUE }), { yaw: 0, pitch: 0 });
});

async function loadKit() {
  const bytes = fs.readFileSync('public/models/mushy_33anims.glb');
  const loader = new GLTFLoader();
  loader.register(() => ({ name: 'NODE_TEXTURE_STUB', loadTexture: () => Promise.resolve(new THREE.Texture()) }));
  return new ApprenticeKit(await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), ''));
}

test('actual Mixamo rig looks left/right/up/down after the mixer, restores exactly, and never accumulates', async () => {
  const kit = await loadKit();
  const body = kit.create(0);
  const look = new LobbyMouseLook(body.model);
  assert.deepEqual(look.bones.map(({ bone }) => bone.name), ['mixamorigSpine1', 'mixamorigNeck', 'mixamorigHead']);
  const camera = new THREE.PerspectiveCamera(60, viewport.width / viewport.height, 0.1, 100);
  camera.position.set(0, 1, 3);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  const projected = look.head.getWorldPosition(new THREE.Vector3()).project(camera);
  const center = { x: (projected.x + 1) * viewport.width / 2, y: (1 - projected.y) * viewport.height / 2 };
  const neutralQ = look.head.getWorldQuaternion(new THREE.Quaternion());
  const base = look.bones.map(({ bone }) => bone.quaternion.clone());
  for (const [dx, dy] of [[-500, 0], [500, 0], [0, -300], [0, 300]]) {
    look.angles.yaw = look.angles.pitch = 0;
    for (let i = 0; i < 120; i++) {
      look.restore();
      body.update('idle', 0, false, 1, 0, 0); // frozen/constant tracks must not accumulate
      look.update(1 / 60, camera, { x: center.x + dx, y: center.y + dy }, viewport);
    }
    const delta = look.head.getWorldQuaternion(new THREE.Quaternion()).multiply(neutralQ.clone().invert());
    const direction = new THREE.Vector3(0, 0, 1).applyQuaternion(delta);
    if (dx) assert.equal(Math.sign(direction.x), Math.sign(dx), 'actual world-space head yaw follows the cursor');
    if (dy) assert.equal(Math.sign(direction.y), -Math.sign(dy), 'actual world-space head pitch follows the cursor');
    assert.ok(Math.abs(Math.atan2(direction.x, direction.z)) <= MAX_LOOK_YAW + 0.01);
    assert.ok(Math.abs(Math.asin(direction.y)) <= MAX_LOOK_PITCH + 0.01);
    look.restore();
    look.bones.forEach(({ bone }, i) => assert.deepEqual(bone.quaternion.toArray(), base[i].toArray()));
  }
  body.dispose();
});

test('animated idle/flourish keep moving under gaze; skin-preview turns ease back to neutral', async () => {
  const kit = await loadKit();
  const body = kit.create(0);
  const control = kit.create(0);
  const look = new LobbyMouseLook(body.model);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  camera.position.set(0, 1, 3);
  camera.updateMatrixWorld();
  body.action('stir');
  control.action('stir');
  for (let i = 0; i < 120; i++) {
    look.restore();
    body.update('idle', 0, false, 1, 1 / 60);
    control.update('idle', 0, false, 1, 1 / 60);
    for (const { bone } of look.bones) {
      assert.ok(bone.quaternion.angleTo(control.model.getObjectByName(bone.name).quaternion) < 1e-7);
    }
    look.update(1 / 60, camera, { x: 0, y: 0 }, viewport, i >= 60);
  }
  assert.deepEqual(look.target, { yaw: 0, pitch: 0 });
  assert.ok(Math.abs(look.angles.yaw) < 0.00005 && Math.abs(look.angles.pitch) < 0.00005);
  body.dispose();
  control.dispose();
});
