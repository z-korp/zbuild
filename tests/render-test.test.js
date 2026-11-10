import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { findRooms } from "../src/model.js";
import { cloneRenderScene, renderCamera, applyRenderLighting, probeWebGPU, prepareArchitecture, interiorCamera } from "../src/render-test-scene.js";

test("render snapshots isolate editor resources and keep instance sharing", () => {
  const source = new THREE.Scene();
  const geometry = new THREE.BoxGeometry();
  const texture = new THREE.DataTexture(new Uint8Array([255, 128, 0, 255]), 1, 1);
  const material = new THREE.MeshStandardMaterial({ map: texture });
  source.add(new THREE.Mesh(geometry, material), new THREE.Mesh(geometry, material));
  source.add(new THREE.GridHelper());
  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  source.add(light);
  let sourceDisposals = 0;
  for (const resource of [geometry, texture, material])
    resource.addEventListener("dispose", () => sourceDisposals++);
  const snapshot = cloneRenderScene(source);
  const [first, second, clonedLight] = snapshot.scene.children;
  assert.notEqual(first.geometry, geometry);
  assert.equal(first.geometry, second.geometry);
  assert.notEqual(first.material, material);
  assert.equal(first.material, second.material);
  assert.notEqual(first.material.map, texture);
  assert.notEqual(clonedLight.shadow, light.shadow);
  first.geometry.attributes.position.setX(0, 42);
  assert.notEqual(geometry.attributes.position.getX(0), 42);
  snapshot.dispose();
  snapshot.dispose();
  assert.equal(sourceDisposals, 0);
  assert.equal(source.children.length, 4);
});

test("render framing and lighting do not mutate the editor camera or lights", () => {
  const original = new THREE.OrthographicCamera(-10, 10, 8, -8, 0.1, 150);
  original.position.set(12, 17, 15);
  original.zoom = 1.4;
  const copy = renderCamera(original, 1280, 960);
  assert.equal((copy.right - copy.left) / (copy.top - copy.bottom), 4 / 3);
  assert.equal(copy.zoom, 1.4);
  assert.deepEqual(copy.position, original.position);
  assert.equal(original.left, -10);
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight("white", 3);
  scene.add(sun);
  const snapshot = cloneRenderScene(scene);
  applyRenderLighting(snapshot.scene, "evening", new THREE.Vector3(5, 0, 4));
  assert.equal(sun.intensity, 3);
  assert.equal(scene.children[0], sun);
  assert.equal(snapshot.scene.children.filter((item) => item.isLight).length, 1);
  snapshot.dispose();
});

test("WebGPU capability states distinguish HTTP, unavailable adapters and real support", async () => {
  let requests = 0;
  const gpu = { requestAdapter: async () => { requests++; return null; } };
  assert.equal((await probeWebGPU({ secure: false, gpu })).available, false);
  assert.equal(requests, 0);
  assert.match((await probeWebGPU({ secure: true, gpu: null })).reason, /browser/);
  assert.match((await probeWebGPU({ secure: true, gpu })).reason, /adapter/);
  const supported = await probeWebGPU({ secure: true, gpu: {
    requestAdapter: async () => ({ features: new Set(["texture-compression-bc"]), info: { vendor: "test" } }),
  } });
  assert.equal(supported.available, true);
  assert.deepEqual(supported.features, ["texture-compression-bc"]);
  assert.equal((await probeWebGPU({ secure: true, gpu: { requestAdapter: async () => { throw new Error("lost"); } } })).available, false);
});

test("interior preparation adds ceiling and physical glass only to the render snapshot", () => {
  const scene = new THREE.Scene();
  const glass = new THREE.Mesh(new THREE.BoxGeometry(1, 1, .02), new THREE.MeshStandardMaterial({ transparent: true, opacity: .4 }));
  glass.userData.selection = { kind: "opening" };
  scene.add(glass);
  const points = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
  const project = { walls: points.map((a, i) => ({ id: `wall:${i}`, a, b: points[(i + 1) % 4], height: i === 0 ? 2.7 : 3 })) };
  const [room] = findRooms(project.walls);
  assert.deepEqual(new Set(room.wallIds), new Set(project.walls.map((wall) => wall.id)));
  const snapshot = cloneRenderScene(scene);
  prepareArchitecture(snapshot.scene, project, [room], true);
  const pane = snapshot.scene.children[0];
  assert.equal(pane.material.transmission, 1);
  assert.equal(pane.material.ior, 1.5);
  assert.equal(glass.material.isMeshStandardMaterial, true);
  assert.equal(glass.material.opacity, .4);
  assert.equal(scene.children.length, 1);
  const ceiling = snapshot.scene.children[1];
  assert.equal(ceiling.position.y, 2.7);
  ceiling.geometry.computeBoundingBox();
  assert.ok(ceiling.geometry.boundingBox.max.y > .119);
  let disposed = 0;
  ceiling.geometry.addEventListener("dispose", () => disposed++);
  snapshot.dispose(); snapshot.dispose();
  assert.equal(disposed, 1);
  for (const angle of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const camera = interiorCamera(room, 1280, 960, angle);
    assert.equal(camera.position.y, 1.55);
    assert.ok(camera.position.x >= .5 && camera.position.x <= 3.5);
    assert.ok(camera.position.z >= .5 && camera.position.z <= 3.5);
  }
});

test("photographic perspective preserves the overview's target and vertical framing", () => {
  const source = new THREE.OrthographicCamera(-8, 8, 6, -6, .1, 150);
  const target = new THREE.Vector3(3, .4, 2);
  source.position.set(13, 17, 15); source.zoom = 2;
  const camera = renderCamera(source, 1280, 960, { perspective: true, target });
  assert.equal(camera.isPerspectiveCamera, true);
  const verticalSpan = 2 * camera.position.distanceTo(target) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  assert.ok(Math.abs(verticalSpan - 6) < 1e-10);
  assert.equal(source.zoom, 2);
});
