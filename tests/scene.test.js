import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { SceneView } from "../src/scene-view.js";
import { demoProject, emptyProject, makeWall } from "../src/model.js";

// Exercise the real Three.js geometry without needing a GPU or a window.
function scene(project, cutaway = false) {
  const view = Object.create(SceneView.prototype);
  view.store = { project };
  view.state = { cutaway, grid: true, furniture: true, selected: null };
  view.model = new THREE.Group();
  view.grid = new THREE.Group();
  view.rebuild();
  view.model.updateMatrixWorld(true);
  return view;
}
function solidAt(view, x, y) {
  const ray = new THREE.Raycaster(
    new THREE.Vector3(x, y, 2),
    new THREE.Vector3(0, 0, -1),
  );
  return ray
    .intersectObjects(view.model.children, true)
    .some((hit) => hit.object.userData.selection?.kind === "wall");
}

test("door and window openings remove actual wall geometry", () => {
  const wall = makeWall(
    { x: 0, y: 0 },
    { x: 5, y: 0 },
    {
      openings: [
        { id: "door", type: "door", at: 0.3, width: 0.9 },
        { id: "window", type: "window", at: 0.7, width: 1.2 },
      ],
    },
  );
  const view = scene({ ...emptyProject(), walls: [wall] });
  assert.equal(solidAt(view, 0.5, 1), true);
  assert.equal(solidAt(view, 1.5, 1), false);
  assert.equal(solidAt(view, 1.5, 2.5), true);
  assert.equal(solidAt(view, 3.5, 1.5), false);
  assert.equal(solidAt(view, 3.5, 0.5), true);
});

test("cutaway only changes rendered heights, retaining project dimensions", () => {
  const wall = makeWall({ x: 0, y: 0 }, { x: 4, y: 0 });
  const view = scene({ ...emptyProject(), walls: [wall] }, true);
  assert.ok(
    Math.abs(new THREE.Box3().setFromObject(view.model).max.y - 1.2) < 0.001,
  );
  assert.equal(wall.height, 2.7);
  view.state.cutaway = false;
  view.rebuild();
  assert.ok(
    Math.abs(new THREE.Box3().setFromObject(view.model).max.y - 2.7) < 0.001,
  );
});

test("example builds finite geometry and survives repeated edits", () => {
  const project = demoProject(),
    view = scene(project);
  const box = new THREE.Box3().setFromObject(view.model);
  assert.ok(Number.isFinite(box.max.x));
  assert.ok(box.max.y > 2.5);
  project.walls[0].height = 3.4;
  view.rebuild();
  assert.ok(
    Math.abs(new THREE.Box3().setFromObject(view.model).max.y - 3.4) < 0.001,
  );
  view.store.project = emptyProject();
  view.rebuild();
  assert.equal(view.model.children.length, 0);
});

function surfaceOwners(view, x, z, y) {
  view.model.updateMatrixWorld(true);
  const hits = new THREE.Raycaster(
    new THREE.Vector3(x, y + 1, z),
    new THREE.Vector3(0, -1, 0),
  )
    .intersectObjects(view.model.children, true)
    .filter(
      (hit) =>
        hit.object.userData.selection?.kind === "wall" &&
        Math.abs(hit.point.y - y) < 0.00001,
    );
  return new Set(hits.map((hit) => hit.object.userData.selection.id));
}

const junctions = {
  corner: [
    [0, 0, 4, 0],
    [4, 0, 4, 4],
  ],
  tee: [
    [0, 0, 8, 0],
    [4, 0, 4, 4],
  ],
  crossing: [
    [0, 0, 8, 0],
    [4, -4, 4, 4],
  ],
  diagonal: [
    [0, 0, 4, 0],
    [4, 0, 7, 3],
  ],
  duplicate: [
    [0, 0, 8, 0],
    [8, 0, 0, 0],
  ],
};
for (const [name, coordinates] of Object.entries(junctions)) {
  for (const cutaway of [false, true])
    test(`${name} has one visible wall cap in ${cutaway ? "cutaway" : "full height"} mode`, () => {
      const walls = coordinates.map(([x1, y1, x2, y2], i) =>
        makeWall(
          { x: x1, y: y1 },
          { x: x2, y: y2 },
          { material: i ? "brick" : "plaster" },
        ),
      );
      const view = scene({ ...emptyProject(), walls }, cutaway);
      const height = cutaway ? 1.2 : 2.7;
      // This point lies inside both original boxes, away from triangulation edges.
      assert.equal(surfaceOwners(view, 4.017, 0.031, height).size, 1);
      view.state.selected = { kind: "wall", id: walls[1].id };
      view.rebuild();
      assert.equal(surfaceOwners(view, 4.017, 0.031, height).size, 1);
    });
}

test("unequal wall heights keep the taller wall above the shared junction", () => {
  const walls = [
    makeWall({ x: 0, y: 0 }, { x: 4, y: 0 }, { height: 2 }),
    makeWall({ x: 4, y: 0 }, { x: 4, y: 4 }, { height: 3.5 }),
  ];
  const view = scene({ ...emptyProject(), walls });
  assert.deepEqual([...surfaceOwners(view, 4.017, 0.031, 3.5)], [walls[1].id]);
  assert.equal(surfaceOwners(view, 4.017, 0.031, 2).size, 1);
});
