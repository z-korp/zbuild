import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { makeRenderCamera, cameraFootprint, cameraImageSize, cameraFrames } from "../src/camera-model.js";
import { planRenderCamera } from "../src/render-test-scene.js";
import { emptyProject, validateProject, projectExport, ProjectStore } from "../src/model.js";

test("plan camera survives validation, export, persistence and undo/redo", () => {
  const project = emptyProject();
  const shot = makeRenderCamera({ x: 5, y: 6 }, { x: 1, y: 2 });
  project.renderCamera = shot;
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(projectExport(project)))).renderCamera, shot);
  const previous = globalThis.localStorage;
  let saved = null;
  globalThis.localStorage = { getItem: () => saved, setItem: (_, data) => { saved = data; } };
  try {
    const store = new ProjectStore(); store.replace(project);
    store.update((p) => { p.renderCamera.position.x = 7; });
    store.undo(); assert.equal(store.project.renderCamera.position.x, 5);
    store.redo(); assert.equal(new ProjectStore().project.renderCamera.position.x, 7);
  } finally { if (previous === undefined) delete globalThis.localStorage; else globalThis.localStorage = previous; }
  for (const invalid of [null, { ...shot, height: NaN }, { ...shot, target: shot.position }, { ...shot, frame: "bad" }, { ...shot, fov: 180 }, { ...shot, position: { x: 501, y: 0 } }])
    assert.throws(() => validateProject({ ...project, renderCamera: invalid }), /camera/);
  assert.doesNotThrow(() => validateProject(emptyProject()));
});

test("plan cone and preview use the final render's camera projection for each frame and tilt", () => {
  for (const frame of Object.keys(cameraFrames)) {
    const shot = { ...makeRenderCamera({ x: 5, y: 6 }, { x: 1, y: 2 }), frame, height: 2.1, targetHeight: 1.3 };
    const camera = planRenderCamera(shot);
    const [position, left, right] = cameraFootprint(shot);
    const target = new THREE.Vector3(shot.target.x, shot.targetHeight, shot.target.y).project(camera);
    assert.ok(Math.abs(target.x) < 1e-10 && Math.abs(target.y) < 1e-10);
    for (const point of [left, right]) {
      const projected = new THREE.Vector3(point.x, shot.targetHeight, point.y).project(camera);
      assert.ok(Math.abs(Math.abs(projected.x) - 1) < 1e-10);
    }
    assert.equal(camera.position.x, position.x);
    assert.equal(camera.position.z, position.y);
    const size = cameraImageSize(frame, 1920);
    assert.equal(Math.max(size.width, size.height), 1920);
    assert.ok(Math.abs(size.width / size.height - camera.aspect) < .002);
  }
});
