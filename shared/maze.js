// Procedural facility: a seeded grid maze with a few open rooms, shared by the server (loot
// spawns, creature pathfinding) and the client (walls, ceiling, colliders). The same seed gives
// the same layout on both sides; the server picks a new seed every round.
//
// Grid: `cols` × `rows` cells of `cell` metres. Row 0 touches the courtyard in front of the
// ship (+Z side); rows grow towards -Z. The entrance is a gap in the south wall of cell
// (ENTRANCE_COL, 0).

export const MAZE = { cols: 9, rows: 8, cell: 4, height: 3, thick: 0.3, x0: -18, z0: 6 };
export const ENTRANCE_COL = 4;
const ROOMS = 3;
const LOOP_CHANCE = 0.12; // share of remaining inner walls knocked down, so chases have escapes
const LOOT_MIN_DEPTH = 3; // cells away from the entrance

/** Deterministic PRNG (mulberry32): same seed, same sequence on client and server. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const { cols, rows, cell, x0, z0 } = MAZE;
const idx = (c, r) => r * cols + c;
export const ENTRANCE = idx(ENTRANCE_COL, 0);

/** Centre of cell `i` as [x, 0, z]. */
export function cellCenter(i) {
  const c = i % cols;
  const r = Math.floor(i / cols);
  return [x0 + (c + 0.5) * cell, 0, z0 - (r + 0.5) * cell];
}

/** Cell index under world position `p`, or -1 outside the facility. */
export function cellAt(p) {
  const c = Math.floor((p[0] - x0) / cell);
  const r = Math.floor((z0 - p[2]) / cell);
  return c >= 0 && c < cols && r >= 0 && r < rows ? idx(c, r) : -1;
}

/** Just outside the entrance gap, in the courtyard. */
export const EXIT_POINT = [x0 + (ENTRANCE_COL + 0.5) * cell, 0, z0 + 1];

function neighbours(i) {
  const c = i % cols;
  const r = Math.floor(i / cols);
  const out = [];
  if (c > 0) out.push(i - 1);
  if (c < cols - 1) out.push(i + 1);
  if (r > 0) out.push(i - cols);
  if (r < rows - 1) out.push(i + cols);
  return out;
}

function shuffle(a, rand) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * @param {number} seed
 * @returns {{ seed: number, links: Set<number>[], rooms: { c: number, r: number, w: number, h: number }[],
 *   walls: { min: number[], max: number[] }[], crates: { min: number[], max: number[] }[],
 *   lamps: number[], lootSpots: number[][], monsterStart: number[], next: Int16Array, dist: Int16Array }}
 */
export function generateMaze(seed) {
  const rand = rng(seed);
  const n = cols * rows;
  const links = Array.from({ length: n }, () => new Set());
  const link = (a, b) => (links[a].add(b), links[b].add(a));

  // Spanning tree (recursive backtracker) from the entrance: every cell is reachable
  const seen = new Uint8Array(n);
  const stack = [ENTRANCE];
  seen[ENTRANCE] = 1;
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const free = neighbours(cur).filter((j) => !seen[j]);
    if (!free.length) {
      stack.pop();
      continue;
    }
    const next = free[Math.floor(rand() * free.length)];
    seen[next] = 1;
    link(cur, next);
    stack.push(next);
  }

  // Open rooms: every inner wall of a 2×2 or 3×2 block goes away
  const rooms = [];
  const inRoom = new Uint8Array(n);
  for (let tries = 0; rooms.length < ROOMS && tries < 50; tries++) {
    const w = rand() < 0.5 ? 2 : 3;
    const h = 2;
    const c = Math.floor(rand() * (cols - w + 1));
    const r = 1 + Math.floor(rand() * (rows - h)); // never on the entrance row
    let free = true;
    for (let y = r - 1; y <= r + h && free; y++)
      for (let x = c - 1; x <= c + w && free; x++)
        if (x >= 0 && x < cols && y >= 0 && y < rows && inRoom[idx(x, y)]) free = false; // keep rooms apart
    if (!free) continue;
    for (let y = r; y < r + h; y++)
      for (let x = c; x < c + w; x++) {
        inRoom[idx(x, y)] = 1;
        if (x + 1 < c + w) link(idx(x, y), idx(x + 1, y));
        if (y + 1 < r + h) link(idx(x, y), idx(x, y + 1));
      }
    rooms.push({ c, r, w, h });
  }

  // A few loops
  for (let i = 0; i < n; i++)
    for (const j of neighbours(i)) if (j > i && !links[i].has(j) && rand() < LOOP_CHANCE) link(i, j);

  // Walls as merged runs of boxes
  const { thick, height } = MAZE;
  const walls = [];
  const runs = (count, isWall, box) => {
    let start = -1;
    for (let k = 0; k <= count; k++) {
      const on = k < count && isWall(k);
      if (on && start < 0) start = k;
      if (!on && start >= 0) {
        walls.push(box(start, k));
        start = -1;
      }
    }
  };
  for (let r = 0; r <= rows; r++) {
    // wall line along X at the south edge of row r (between rows r-1 and r)
    const z = z0 - r * cell;
    runs(
      cols,
      (c) => (r === 0 ? c !== ENTRANCE_COL : r === rows || !links[idx(c, r - 1)].has(idx(c, r))),
      (a, b) => ({ min: [x0 + a * cell - thick / 2, 0, z - thick / 2], max: [x0 + b * cell + thick / 2, height, z + thick / 2] })
    );
  }
  for (let c = 0; c <= cols; c++) {
    const x = x0 + c * cell;
    runs(
      rows,
      (r) => c === 0 || c === cols || !links[idx(c - 1, r)].has(idx(c, r)),
      (a, b) => ({ min: [x - thick / 2, 0, z0 - b * cell - thick / 2], max: [x + thick / 2, height, z0 - a * cell + thick / 2] })
    );
  }

  // All-pairs shortest paths on the cell graph (72 cells: trivial), for the creature
  const dist = new Int16Array(n * n).fill(-1);
  const next = new Int16Array(n * n).fill(-1);
  for (let s = 0; s < n; s++) {
    const queue = [s];
    dist[s * n + s] = 0;
    for (let q = 0; q < queue.length; q++) {
      const cur = queue[q];
      for (const j of links[cur]) {
        if (dist[s * n + j] >= 0) continue;
        dist[s * n + j] = dist[s * n + cur] + 1;
        next[s * n + j] = cur === s ? j : next[s * n + cur];
        queue.push(j);
      }
    }
  }
  const depth = (i) => dist[ENTRANCE * n + i];

  // Crates in room corners (cover, and something to hide loot behind)
  const crates = [];
  for (const room of rooms) {
    const count = 2 + Math.floor(rand() * 3);
    const corners = shuffle(
      [0, 1, 2, 3].flatMap((k) => [[room.c + (k & 1 ? room.w - 1 : 0), room.r + (k & 2 ? room.h - 1 : 0), k]]),
      rand
    );
    for (const [c, r, k] of corners.slice(0, count)) {
      const s = 0.7 + rand() * 0.6;
      const [cx, , cz] = cellCenter(idx(c, r));
      const off = cell / 2 - thick / 2 - s / 2 - 0.1;
      const x = cx + (k & 1 ? off : -off);
      const z = cz + (k & 2 ? -off : off);
      crates.push({ min: [x - s / 2, 0, z - s / 2], max: [x + s / 2, s, z + s / 2] });
    }
  }

  // Ceiling lamps on some cells
  const lamps = [];
  for (let i = 0; i < n; i++) if (rand() < 0.3) lamps.push(i);

  // Loot: dead ends and rooms first, deep enough to make the trip count
  const candidates = [];
  for (let i = 0; i < n; i++) {
    if (depth(i) < LOOT_MIN_DEPTH) continue;
    const score = (links[i].size === 1 ? 2 : 0) + (inRoom[i] ? 1 : 0) + rand() * 2.5;
    candidates.push([score, i]);
  }
  candidates.sort((a, b) => b[0] - a[0]);
  const lootSpots = candidates.map(([, i]) => {
    const [x, , z] = cellCenter(i);
    const jitter = inRoom[i] ? 0.6 : 1.6; // room corners hold crates
    return [+(x + (rand() - 0.5) * jitter).toFixed(2), 0, +(z + (rand() - 0.5) * jitter).toFixed(2)];
  });

  // The creature sleeps in the deepest cell
  let deepest = 0;
  for (let i = 0; i < n; i++) if (depth(i) > depth(deepest)) deepest = i;

  return { seed, links, rooms, walls, crates, lamps, lootSpots, monsterStart: cellCenter(deepest), next, dist };
}

/** Is `p` inside the facility footprint? */
export const insideMaze = (p) => cellAt(p) >= 0;
