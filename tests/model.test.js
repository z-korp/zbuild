import test from "node:test";
import assert from "node:assert/strict";
import {
  demoProject,
  emptyProject,
  findRooms,
  makeWall,
  ProjectStore,
  STORAGE_KEY,
  uid,
  validateProject,
} from "../src/model.js";

const wall = (x1, y1, x2, y2) => makeWall({ x: x1, y: y1 }, { x: x2, y: y2 });
const rectangle = () => [
  wall(0, 0, 6, 0),
  wall(6, 0, 6, 4),
  wall(6, 4, 0, 4),
  wall(0, 4, 0, 0),
];

test("LAN HTTP can create projects and unique IDs without secure-context randomUUID", () => {
  const original = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
  Object.defineProperty(crypto, "randomUUID", {
    value: undefined,
    configurable: true,
  });
  try {
    const ids = Array.from({ length: 256 }, uid);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(
      ids.every((id) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
          id,
        ),
      ),
    );
    assert.equal(validateProject(demoProject()).name, "Maison des Pins");
  } finally {
    if (original) Object.defineProperty(crypto, "randomUUID", original);
    else delete crypto.randomUUID;
  }
});

test("an open contour has no room, a closed contour has its actual area", () => {
  assert.deepEqual(findRooms(rectangle().slice(0, 3)), []);
  const rooms = findRooms(rectangle());
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].area, 24);
  assert.deepEqual(rooms[0].center, { x: 3, y: 2 });
});

test("T junctions partition a room without double counting its exterior", () => {
  const walls = [...rectangle(), wall(2, 0, 2, 4)];
  assert.deepEqual(
    findRooms(walls).map((room) => room.area),
    [16, 8],
  );
});

test("crossing partitions conserve floor area", () => {
  const rooms = findRooms([...rectangle(), wall(2, 0, 2, 4), wall(0, 2, 6, 2)]);
  assert.deepEqual(
    rooms.map((room) => room.area),
    [8, 8, 4, 4],
  );
});

test("diagonal boundaries and disconnected contours work", () => {
  const walls = [
    ...rectangle(),
    wall(10, 0, 14, 0),
    wall(14, 0, 10, 3),
    wall(10, 3, 10, 0),
  ];
  assert.deepEqual(
    findRooms(walls).map((room) => room.area),
    [24, 6],
  );
});

test("wall direction does not affect room detection", () => {
  const walls = rectangle().map((w, i) =>
    i % 2 ? { ...w, a: w.b, b: w.a } : w,
  );
  assert.equal(findRooms(walls)[0].area, 24);
});

test("a room inside another contour does not double count the floor area", () => {
  const rooms = findRooms([
    ...rectangle(),
    wall(1, 1, 3, 1),
    wall(3, 1, 3, 3),
    wall(3, 3, 1, 3),
    wall(1, 3, 1, 1),
  ]);
  assert.deepEqual(
    rooms.map((room) => room.area),
    [20, 4],
  );
  assert.equal(rooms[0].holes.length, 1);
});

test("example imports and contains four rooms totaling 80 m²", () => {
  const project = validateProject(demoProject());
  const rooms = findRooms(project.walls);
  assert.equal(rooms.length, 4);
  assert.equal(
    rooms.reduce((total, room) => total + room.area, 0),
    80,
  );
});

test("imports reject non-finite coordinates, duplicate IDs and invalid furniture", () => {
  const badPoint = demoProject();
  badPoint.walls[0].a.x = Infinity;
  assert.throws(() => validateProject(badPoint));
  const duplicate = demoProject();
  duplicate.walls[1].id = duplicate.walls[0].id;
  assert.throws(() => validateProject(duplicate));
  const badFurniture = demoProject();
  badFurniture.furniture[0].type = "__proto__";
  assert.throws(() => validateProject(badFurniture));
});

test("imports reject openings outside a wall and overlapping openings", () => {
  const project = demoProject();
  project.walls[0].openings[0].at = 0;
  assert.throws(() => validateProject(project));
  const overlap = demoProject();
  overlap.walls[0].openings[1].at = overlap.walls[0].openings[0].at;
  assert.throws(() => validateProject(overlap));
});

test("history persists edits and clears redo on a new edit", () => {
  const memory = new Map();
  globalThis.localStorage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
  };
  const store = new ProjectStore();
  store.replace(emptyProject());
  store.update((p) => p.walls.push(wall(0, 0, 5, 0)));
  store.undo();
  assert.equal(store.project.walls.length, 0);
  store.redo();
  assert.equal(store.project.walls.length, 1);
  assert.equal(JSON.parse(memory.get(STORAGE_KEY)).walls.length, 1);
  store.undo();
  store.update((p) => {
    p.name = "New edit";
  });
  assert.equal(store.redoStack.length, 0);
  assert.equal(new ProjectStore().project.name, "New edit");
});

test("storage failures preserve work in memory", () => {
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("Quota exceeded");
    },
  };
  const store = new ProjectStore();
  store.update((p) => {
    p.name = "Still editable";
  });
  assert.equal(store.project.name, "Still editable");
  assert.equal(store.saveFailed, true);
});
