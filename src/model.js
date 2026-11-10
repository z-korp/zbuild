import { validRenderCamera } from "./camera-model.js";
import { aboCatalog, ABO_SOURCE, ABO_REVISION } from "./abo-catalog.js";
import { roomIdentity, validFinish } from "./surface-materials.js";

export const STORAGE_KEY = "zbuild.project.v1";
export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // LAN addresses over HTTP lack randomUUID, but retain getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return [
    hex.slice(0, 4),
    hex.slice(4, 6),
    hex.slice(6, 8),
    hex.slice(8, 10),
    hex.slice(10),
  ]
    .map((part) => part.join(""))
    .join("-");
}
export const clone = (value) => structuredClone(value);
export const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
export const format = (n, digits = 2) =>
  n.toLocaleString("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
export const catalog = {
  sofa: {
    ...aboCatalog.abo_B0714QGC72,
    name: "Chesterfield sofa",
    glyph: "sofa",
  },
  table: {
    ...aboCatalog.abo_B009S7IYKY,
    name: "Table & 4 chairs",
    glyph: "table",
  },
  bed: { ...aboCatalog.abo_B0719SNKSY, name: "Rivet West bed", glyph: "bed" },
  kitchen: { name: "Kitchen", w: 2.4, d: 0.65, h: 0.9, color: "#c8c9bb" },
  bath: { name: "Bath", w: 0.8, d: 1.7, h: 0.55, color: "#e4e8e3" },
  plant: { name: "Plant", w: 0.65, d: 0.65, h: 1.1, color: "#819679" },
  ...aboCatalog,
};
export function makeWall(a, b, defaults = {}) {
  return {
    id: uid(),
    a: { ...a },
    b: { ...b },
    thickness: 0.2,
    height: 2.7,
    material: "plaster",
    openings: [],
    ...defaults,
  };
}
export function emptyProject() {
  return { version: 1, name: "My new project", walls: [], furniture: [] };
}
export function projectExport(project) {
  const result = clone(project);
  const ids = [
    ...new Set(
      project.furniture.map((f) => catalog[f.type]?.assetId).filter(Boolean),
    ),
  ];
  delete result.assetAttribution;
  if (ids.length)
    result.assetAttribution = {
      creator: "Amazon.com — Amazon Berkeley Objects (ABO)",
      adaptation:
        "CodePawl — GLB conversion, compression and LODs; Zbuild — placement and ground alignment",
      source: ABO_SOURCE,
      revision: ABO_REVISION,
      license: "CC BY 4.0",
      licenseURL: "https://creativecommons.org/licenses/by/4.0/",
      ids,
    };
  return result;
}
export function demoProject() {
  const wall = (x1, y1, x2, y2, openings = [], thickness = 0.2) =>
    makeWall({ x: x1, y: y1 }, { x: x2, y: y2 }, { openings, thickness });
  const opening = (type, at, width) => ({ id: uid(), type, at, width });
  const furniture = (type, x, y, rotation = 0) => ({
    id: uid(),
    type,
    x,
    y,
    rotation,
  });
  return {
    version: 1,
    name: "Pine House",
    walls: [
      wall(0, 0, 10, 0, [
        opening("window", 0.23, 2.4),
        opening("window", 0.78, 1.8),
      ]),
      wall(10, 0, 10, 8, [
        opening("window", 0.25, 1.4),
        opening("window", 0.76, 1.2),
      ]),
      wall(10, 8, 0, 8, [
        opening("window", 0.72, 2.6),
        opening("door", 0.44, 0.95),
      ]),
      wall(0, 8, 0, 0, [opening("window", 0.48, 2)]),
      wall(
        6,
        0,
        6,
        8,
        [opening("door", 0.39, 0.9), opening("door", 0.86, 0.85)],
        0.12,
      ),
      wall(6, 4.5, 10, 4.5, [], 0.12),
      wall(6, 6.2, 10, 6.2, [opening("door", 0.72, 0.8)], 0.12),
    ],
    furniture: [
      furniture("sofa", 1.35, 4.15, 90),
      furniture("table", 3.7, 2),
      furniture("kitchen", 2, 0.5),
      furniture("bed", 8.2, 1.7),
      furniture("bath", 9.35, 7.05),
      furniture("plant", 0.6, 0.65),
      furniture("plant", 5.3, 7.3),
    ],
  };
}
export function projectPoint(point, wall) {
  const dx = wall.b.x - wall.a.x,
    dy = wall.b.y - wall.a.y;
  const length2 = dx * dx + dy * dy;
  const t = Math.max(
    0,
    Math.min(
      1,
      ((point.x - wall.a.x) * dx + (point.y - wall.a.y) * dy) / length2,
    ),
  );
  const position = { x: wall.a.x + dx * t, y: wall.a.y + dy * t };
  return { ...position, t, distance: distance(point, position) };
}
export function bounds(project) {
  const points = project.walls.flatMap((w) => [w.a, w.b]);
  if (!points.length) return { minX: 0, minY: 0, maxX: 10, maxY: 8 };
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxY: Math.max(...points.map((p) => p.y)),
  };
}

// Split crossing walls into a planar graph, then walk each face with its interior on the left.
export function findRooms(walls) {
  const cross = (a, b) => a.x * b.y - a.y * b.x;
  const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const splits = walls.map(() => [0, 1]);
  for (let i = 0; i < walls.length; i++)
    for (let j = i + 1; j < walls.length; j++) {
      const a = walls[i],
        b = walls[j],
        r = subtract(a.b, a.a),
        s = subtract(b.b, b.a);
      const den = cross(r, s);
      if (Math.abs(den) < 1e-8) continue;
      const delta = subtract(b.a, a.a),
        t = cross(delta, s) / den,
        u = cross(delta, r) / den;
      if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
        splits[i].push(Math.max(0, Math.min(1, t)));
        splits[j].push(Math.max(0, Math.min(1, u)));
      }
    }
  const nodes = new Map(),
    edgeOwners = new Map();
  function node(p) {
    const key = `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
    if (!nodes.has(key)) nodes.set(key, { ...p, key, neighbors: [] });
    return nodes.get(key);
  }
  walls.forEach((w, i) => {
    const ts = splits[i]
      .sort((a, b) => a - b)
      .filter(
        (t, index, sorted) =>
          index === 0 || Math.abs(t - sorted[index - 1]) > 1e-9,
      );
    for (let k = 0; k < ts.length - 1; k++) {
      const at = (t) => ({
        x: w.a.x + (w.b.x - w.a.x) * t,
        y: w.a.y + (w.b.y - w.a.y) * t,
      });
      const a = node(at(ts[k])),
        b = node(at(ts[k + 1]));
      if (a.key === b.key) continue;
      edgeOwners.set(`${a.key}>${b.key}`, `${w.id}:+`);
      edgeOwners.set(`${b.key}>${a.key}`, `${w.id}:-`);
      if (!a.neighbors.includes(b)) a.neighbors.push(b);
      if (!b.neighbors.includes(a)) b.neighbors.push(a);
    }
  });
  nodes.forEach((n) =>
    n.neighbors.sort(
      (a, b) =>
        Math.atan2(a.y - n.y, a.x - n.x) - Math.atan2(b.y - n.y, b.x - n.x),
    ),
  );
  const visited = new Set(),
    rooms = [];
  nodes.forEach((start) =>
    start.neighbors.forEach((next) => {
      if (visited.has(`${start.key}>${next.key}`)) return;
      const polygon = [],
        boundary = [];
      let a = start,
        b = next,
        closed = false;
      for (let step = 0; step < nodes.size * 4 + 1; step++) {
        const edge = `${a.key}>${b.key}`;
        if (visited.has(edge)) {
          closed = a === start && b === next;
          break;
        }
        visited.add(edge);
        boundary.push(edgeOwners.get(edge));
        polygon.push({ x: a.x, y: a.y });
        const index = b.neighbors.indexOf(a);
        const c =
          b.neighbors[(index - 1 + b.neighbors.length) % b.neighbors.length];
        a = b;
        b = c;
      }
      let doubleArea = 0,
        cx = 0,
        cy = 0;
      polygon.forEach((p, i) => {
        const q = polygon[(i + 1) % polygon.length],
          cr = cross(p, q);
        doubleArea += cr;
        cx += (p.x + q.x) * cr;
        cy += (p.y + q.y) * cr;
      });
      if (closed && doubleArea > 0.2)
        rooms.push({
          id: roomIdentity(boundary),
          wallIds: [...new Set(boundary.map((edge) => edge.slice(0, -2)))],
          polygon,
          holes: [],
          area: doubleArea / 2,
          center: { x: cx / (3 * doubleArea), y: cy / (3 * doubleArea) },
        });
    }),
  );
  // A disconnected enclosed contour is a room inside another room, not extra floor area.
  const inside = (point, polygon) => {
    let result = false;
    polygon.forEach((a, i) => {
      const b = polygon[(i + 1) % polygon.length];
      if (
        a.y > point.y !== b.y > point.y &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      )
        result = !result;
    });
    return result;
  };
  const originalAreas = new Map(rooms.map((room) => [room, room.area]));
  for (const child of rooms) {
    const parents = rooms.filter(
      (parent) =>
        parent !== child &&
        originalAreas.get(parent) > originalAreas.get(child) &&
        child.polygon.every(
          (point) =>
            inside(point, parent.polygon) &&
            parent.polygon.every(
              (a, i) =>
                projectPoint(point, {
                  a,
                  b: parent.polygon[(i + 1) % parent.polygon.length],
                }).distance > 0.0001,
            ),
        ),
    );
    const parent = parents.sort(
      (a, b) => originalAreas.get(a) - originalAreas.get(b),
    )[0];
    if (parent) {
      parent.holes.push(child.polygon);
      parent.area -= originalAreas.get(child);
    }
  }
  for (const room of rooms) {
    const inRoom = (point) =>
      inside(point, room.polygon) &&
      !room.holes.some((hole) => inside(point, hole));
    if (inRoom(room.center)) continue;
    const minX = Math.min(...room.polygon.map((p) => p.x)),
      maxX = Math.max(...room.polygon.map((p) => p.x));
    const minY = Math.min(...room.polygon.map((p) => p.y)),
      maxY = Math.max(...room.polygon.map((p) => p.y));
    let best = null,
      clearance = -1;
    for (let x = 1; x < 10; x++)
      for (let y = 1; y < 10; y++) {
        const point = {
          x: minX + ((maxX - minX) * x) / 10,
          y: minY + ((maxY - minY) * y) / 10,
        };
        if (!inRoom(point)) continue;
        const gap = Math.min(
          ...[room.polygon, ...room.holes].flatMap((polygon) =>
            polygon.map(
              (a, i) =>
                projectPoint(point, { a, b: polygon[(i + 1) % polygon.length] })
                  .distance,
            ),
          ),
        );
        if (gap > clearance) {
          best = point;
          clearance = gap;
        }
      }
    if (best) room.center = best;
  }
  return rooms.sort((a, b) => b.area - a.area);
}

export function validateProject(value) {
  if (
    !value ||
    value.version !== 1 ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 100 ||
    !Array.isArray(value.walls) ||
    value.walls.length > 500 ||
    !Array.isArray(value.furniture) ||
    value.furniture.length > 300
  )
    throw new Error("Invalid project format.");
  const number = (n, min, max) =>
    typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
  const point = (p) => p && number(p.x, -500, 500) && number(p.y, -500, 500);
  const ids = new Set();
  const id = (x) => {
    if (typeof x !== "string" || !x || ids.has(x)) return false;
    ids.add(x);
    return true;
  };
  for (const w of value.walls) {
    if (
      !id(w.id) ||
      !point(w.a) ||
      !point(w.b) ||
      distance(w.a, w.b) < 0.1 ||
      !number(w.thickness, 0.05, 1) ||
      !number(w.height, 0.5, 10) ||
      !validFinish(
        {
          material: w.material,
          scale: w.materialScale === undefined ? 1 : w.materialScale,
          rotation: w.materialRotation === undefined ? 0 : w.materialRotation,
        },
        "wall",
      ) ||
      !Array.isArray(w.openings) ||
      w.openings.length > 100
    )
      throw new Error("A wall contains invalid data.");
    const spans = [];
    for (const o of w.openings) {
      const half = o.width / distance(w.a, w.b) / 2;
      if (
        !id(o.id) ||
        !["door", "window"].includes(o.type) ||
        !number(o.width, 0.4, 5) ||
        !number(o.at, half, 1 - half)
      )
        throw new Error("An opening contains invalid data.");
      if (spans.some((s) => o.at - half < s[1] && o.at + half > s[0]))
        throw new Error("Openings overlap.");
      spans.push([o.at - half, o.at + half]);
    }
  }
  for (const f of value.furniture)
    if (
      !id(f.id) ||
      !Object.hasOwn(catalog, f.type) ||
      !point(f) ||
      !number(f.rotation, -360, 360) ||
      (f.elevation !== undefined && !number(f.elevation, 0, 10))
    )
      throw new Error("A furniture item contains invalid data.");
  if (
    value.floorFinish !== undefined &&
    !validFinish(value.floorFinish, "floor")
  )
    throw new Error("The floor finish is invalid.");
  if (value.roomFinishes !== undefined) {
    if (
      !value.roomFinishes ||
      typeof value.roomFinishes !== "object" ||
      Array.isArray(value.roomFinishes) ||
      Object.keys(value.roomFinishes).length > 500
    )
      throw new Error("The room finishes are invalid.");
    for (const [key, finish] of Object.entries(value.roomFinishes)) {
      if (!/^room_[0-9a-f]{16}$/.test(key) || !validFinish(finish, "floor"))
        throw new Error("A room finish is invalid.");
    }
  }
  if (value.renderCamera !== undefined && !validRenderCamera(value.renderCamera))
    throw new Error("The render camera is invalid. Keep its position and target at least 10 cm apart.");
  return clone(value);
}

export class ProjectStore {
  constructor() {
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = new Set();
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      this.project = saved ? validateProject(JSON.parse(saved)) : demoProject();
    } catch {
      this.project = demoProject();
      this.loadFailed = true;
    }
  }
  subscribe(fn) {
    this.listeners.add(fn);
  }
  emit() {
    this.listeners.forEach((fn) => fn());
  }
  update(fn) {
    const before = clone(this.project);
    fn(this.project);
    if (JSON.stringify(before) === JSON.stringify(this.project)) return;
    this.undoStack.push(before);
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack = [];
    this.persist();
    this.emit();
  }
  replace(project) {
    this.update((current) => {
      Object.keys(current).forEach((key) => delete current[key]);
      Object.assign(current, clone(project));
    });
  }
  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(clone(this.project));
    this.project = this.undoStack.pop();
    this.persist();
    this.emit();
  }
  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(clone(this.project));
    this.project = this.redoStack.pop();
    this.persist();
    this.emit();
  }
  persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.project));
      this.saveFailed = false;
    } catch {
      this.saveFailed = true;
    }
  }
}
