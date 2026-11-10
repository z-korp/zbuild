import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  camera67,
  collect67Scene,
  geometryTo67,
  place67Asset,
} from "../src/render67-scene.js";

test("67.js snapshot retains world placement, material groups and geometry independently of the editor", () => {
  const root = new THREE.Group();
  root.position.set(4, 0, -2);
  const material = new THREE.MeshStandardMaterial({
    color: "#c5b48f",
    roughness: 0.7,
    metalness: 0.2,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 1), material);
  mesh.position.y = 1.5;
  root.add(mesh);
  const instance = mesh.clone();
  instance.position.x = 3;
  root.add(instance);
  const hidden = mesh.clone();
  hidden.visible = false;
  root.add(hidden);
  root.add(
    new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial(),
    ),
  );
  const { parts } = collect67Scene([root]);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].geometry, parts[1].geometry);
  assert.equal(parts[0].material.roughness, 0.7);
  assert.equal(parts[0].material.metallic, 0.2);
  assert.deepEqual(parts[0].material.color, material.color.toArray());
  assert.deepEqual(Array.from(parts[0].matrix).slice(12, 15), [4, 1.5, -2]);
  const before = parts[0].geometry.positions[0];
  mesh.geometry.attributes.position.array[0] = 900;
  assert.equal(parts[0].geometry.positions[0], before);
  mesh.material = Array.from({ length: 6 }, () => material);
  assert.equal(collect67Scene([mesh]).parts.length, 6);
});

test("ABO imports replace placeholders and share materials without changing the source scene", () => {
  const root = new THREE.Group();
  root.position.set(3, 0.7, 4);
  root.rotation.y = Math.PI / 2;
  root.userData.assetId = "B07124WN69";
  root.add(
    new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()),
  );
  const snapshot = collect67Scene([root]);
  assert.equal(snapshot.parts.length, 0);
  assert.equal(snapshot.assets.length, 1);
  const source = {
    geometry: geometryTo67(new THREE.BoxGeometry(2, 1, 4)),
    matrix: new Float32Array(
      new THREE.Matrix4().makeTranslation(8, -2, 5).elements,
    ),
    material: {},
  };
  const placed = place67Asset([source], snapshot.assets[0].matrix)[0];
  const box = new THREE.Box3()
    .setFromArray(placed.geometry.positions)
    .applyMatrix4(new THREE.Matrix4().fromArray(placed.matrix));
  const dimensions = box.getSize(new THREE.Vector3()).toArray();
  assert.ok(dimensions.every((n, i) => Math.abs(n - [4, 1, 2][i]) < 1e-5));
  assert.ok(Math.abs(box.min.y - 0.7) < 1e-5);
  assert.deepEqual(Array.from(source.matrix).slice(12, 15), [8, -2, 5]);
  assert.equal(placed.material, source.material);
});

test("67.js camera retains orthographic scale, zoom and target", () => {
  const camera = new THREE.OrthographicCamera(-10, 10, 8, -8, 0.1, 150);
  camera.position.set(10, 15, 12);
  camera.zoom = 2;
  const frame = camera67(camera, new THREE.Vector3(3, 0.4, 4));
  assert.equal(frame.orthographicHeight, 8);
  assert.deepEqual(frame.eye, [10, 15, 12]);
  assert.deepEqual(frame.target, [3, 0.4, 4]);
  assert.equal(frame.projection, "orthographic");
});
