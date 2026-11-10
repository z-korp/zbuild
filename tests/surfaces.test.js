import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import * as THREE from "three";
import {
  findRooms,
  makeWall,
  demoProject,
  emptyProject,
  validateProject,
  projectExport,
  ProjectStore,
} from "../src/model.js";
import {
  floorFinish,
  surfaceMaterials,
  pointInRoom,
} from "../src/surface-materials.js";
import { applySurfaceUVs } from "../src/surface-textures.js";
import { collect67Scene } from "../src/render67-scene.js";
import { PlanView } from "../src/plan-view.js";

const rectangle = (x, y, w, h) => [
  makeWall({ x, y }, { x: x + w, y }),
  makeWall({ x: x + w, y }, { x: x + w, y: y + h }),
  makeWall({ x: x + w, y: y + h }, { x, y: y + h }),
  makeWall({ x, y: y + h }, { x, y }),
];

test("all bundled surface maps match the published source checksums", async () => {
  for (const item of Object.values(surfaceMaterials)) {
    assert.ok(item.size.every((value) => value > 0));
    for (const map of Object.values(item.maps)) {
      const bytes = await readFile(
        new URL(`../public${map.path}`, import.meta.url),
      );
      assert.equal(createHash("md5").update(bytes).digest("hex"), map.md5);
    }
  }
});

test("room finishes follow boundaries through dimension changes and area sorting", () => {
  const project = demoProject();
  const rooms = findRooms(project.walls),
    ids = rooms.map((room) => room.id).sort();
  assert.equal(new Set(ids).size, rooms.length);
  project.roomFinishes = {
    [rooms[0].id]: { material: "marble", scale: 2, rotation: 90 },
  };
  project.walls.forEach((wall) => {
    for (const end of ["a", "b"]) if (wall[end].x === 6) wall[end].x = 3;
  });
  project.walls.reverse();
  const next = findRooms(project.walls);
  assert.deepEqual(next.map((room) => room.id).sort(), ids);
  assert.equal(
    floorFinish(
      project,
      next.find((room) => room.id === rooms[0].id),
    ).material,
    "marble",
  );
});

test("split rooms inherit the default finish, and room picking respects holes", () => {
  const project = {
    ...emptyProject(),
    walls: rectangle(0, 0, 6, 4),
    floorFinish: { material: "tiles", scale: 1, rotation: 0 },
  };
  const original = findRooms(project.walls)[0];
  project.roomFinishes = {
    [original.id]: { material: "marble", scale: 1, rotation: 0 },
  };
  project.walls.push(makeWall({ x: 3, y: 0 }, { x: 3, y: 4 }));
  const rooms = findRooms(project.walls);
  assert.equal(rooms.length, 2);
  assert.ok(
    rooms.every((room) => floorFinish(project, room).material === "tiles"),
  );
  const nested = findRooms([
    ...rectangle(0, 0, 10, 10),
    ...rectangle(3, 3, 2, 2),
  ]);
  assert.equal(
    nested.filter((room) => pointInRoom({ x: 4, y: 4 }, room)).length,
    1,
  );
  const plan = Object.create(PlanView.prototype);
  plan.store = { project };
  plan.scale = 40;
  plan.state = { furniture: true };
  assert.equal(plan.hit({ x: 1, y: 1 }).kind, "room");
  assert.equal(plan.hit({ x: 3, y: 2 }).kind, "wall");
});

test("surface choices validate, export and undo without breaking legacy projects", () => {
  const project = demoProject();
  assert.ok(validateProject(project));
  const finish = { material: "marble", scale: 1.5, rotation: 90 };
  project.floorFinish = finish;
  project.walls[0].material = "oak";
  project.walls[0].materialScale = 2;
  const room = findRooms(project.walls)[0];
  project.roomFinishes = { [room.id]: finish };
  assert.deepEqual(
    validateProject(projectExport(project)).roomFinishes,
    project.roomFinishes,
  );
  for (const bad of [
    null,
    { material: "plaster", scale: 1, rotation: 0 },
    { ...finish, scale: 0 },
    { ...finish, rotation: NaN },
  ]) {
    assert.throws(() => validateProject({ ...project, floorFinish: bad }));
  }
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const store = new ProjectStore();
  store.replace(project);
  store.update((p) => {
    p.floorFinish = { ...finish, material: "concrete" };
  });
  store.undo();
  assert.equal(store.project.floorFinish.material, "marble");
  store.redo();
  assert.equal(store.project.floorFinish.material, "concrete");
});

test("wall texture coordinates are continuous across vertical opening segments", () => {
  const wall = makeWall({ x: 2, y: 3 }, { x: 5, y: 7 });
  function point(y) {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([3.8, y, 5.4], 3),
    );
    g.setAttribute(
      "normal",
      new THREE.Float32BufferAttribute([-0.8, 0, 0.6], 3),
    );
    return g;
  }
  const finish = { material: "brick", scale: 1, rotation: 0 };
  const lower = applySurfaceUVs(point(2.2), finish, { wall, bottom: 0 });
  const upper = applySurfaceUVs(point(0.2), finish, { wall, bottom: 2 });
  assert.ok(Math.abs(lower.attributes.uv.getX(0) - 1) < 1e-5);
  assert.ok(
    Math.abs(lower.attributes.uv.getY(0) - upper.attributes.uv.getY(0)) < 1e-5,
  );
});

test("floor texture scale and rotation preserve geometry and survive 67.js conversion", () => {
  const geometry = new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2);
  const positions = Array.from(geometry.attributes.position.array);
  applySurfaceUVs(geometry, { material: "concrete", scale: 2, rotation: 90 });
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    assert.ok(
      Math.abs(uv.getX(i) + geometry.attributes.position.getZ(i) / 4) < 1e-5,
    );
    assert.ok(
      Math.abs(uv.getY(i) - geometry.attributes.position.getX(i) / 4) < 1e-5,
    );
  }
  const image = { width: 1024, height: 1024 };
  const texture = new THREE.Texture(image);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    normalMap: texture,
    roughnessMap: texture,
  });
  const [part] = collect67Scene([new THREE.Mesh(geometry, material)]).parts;
  assert.deepEqual(Array.from(part.geometry.positions), positions);
  assert.deepEqual(Array.from(part.geometry.uvs), Array.from(uv.array));
  assert.equal(part.material.map.image, image);
  assert.equal(part.material.map.colorSpace, "srgb");
  assert.equal(part.material.normalMap.colorSpace, "linear");
  assert.equal(part.material.metallicRoughnessMap.wrapS, 10497);
  const root = new THREE.Group();
  for (let i = 0; i < 20; i++)
    root.add(new THREE.Mesh(geometry, material.clone()));
  const parts = collect67Scene([root]).parts;
  assert.equal(new Set(parts.map((p) => p.material.map)).size, 1);
  assert.equal(new Set(parts.map((p) => p.material.normalMap)).size, 1);
});
