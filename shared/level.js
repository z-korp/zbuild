// The alchemy lab as data, shared by the client (meshes, collisions) and the server (pick-up
// ranges, the exit, and the grimoire's solvability check). Plain JS, no three.js.
//
// Layout, walking towards -Z: the lab (cauldron + ingredient shelves), an acid pit, a high
// ledge, a low tunnel, then the exit. Each obstacle wants a body change a potion can give.

const box = (min, max) => ({ min, max });
const WALL_HEIGHT = 9; // nothing a potion allows can jump over it

/** Lab floor area where players start. */
export const SPAWN = { minX: -2.5, maxX: 2.5, minZ: 9, maxZ: 11 };
export const CAULDRON = [0, 0, 5.5];
export const CAULDRON_RANGE = 2.2;
export const PEDESTAL_RANGE = 1.8;

/** Ingredient shelves, one per grimoire ingredient (index-aligned with the ingredient list). */
export const PEDESTALS = [
  [-4.1, 0, 2],
  [-4.1, 0, 4.5],
  [-4.1, 0, 7],
  [-4.1, 0, 9.5],
  [4.1, 0, 2],
  [4.1, 0, 4.5],
  [4.1, 0, 7],
  [4.1, 0, 9.5],
];

/** Acid pit across the corridor: touching its floor sends you back to its near edge. */
export const PIT = { minX: -5, maxX: 5, minZ: -4, maxZ: 0 };
export const PIT_RESPAWN = [0, 0, 1.2];

/** Platform behind the ledge; its front face is the wall to climb. */
export const LEDGE = box([-5, 0, -22], [5, 1.7, -9]);

/** Tunnel through the last wall, on the platform. */
export const TUNNEL = { minX: -0.6, maxX: 0.6, minZ: -16, maxZ: -13, clearance: 0.95 };

/** Everyone standing here ends the game. */
export const EXIT = { minX: -5, maxX: 5, minZ: -22, maxZ: -18, minY: LEDGE.max[1] - 0.2 };

const floorY = LEDGE.max[1];
const tunnelTop = floorY + TUNNEL.clearance;

/** Solid boxes: walls and the ledge platform. */
export const BLOCKS = [
  box([-6, 0, -23], [-5, WALL_HEIGHT, 13]), // west wall
  box([5, 0, -23], [6, WALL_HEIGHT, 13]), // east wall
  box([-6, 0, 12], [6, WALL_HEIGHT, 13]), // behind the lab
  box([-6, 0, -23], [6, WALL_HEIGHT, -22]), // behind the exit
  LEDGE,
  box([-5, floorY, TUNNEL.minZ], [TUNNEL.minX, WALL_HEIGHT, TUNNEL.maxZ]),
  box([TUNNEL.maxX, floorY, TUNNEL.minZ], [5, WALL_HEIGHT, TUNNEL.maxZ]),
  box([TUNNEL.minX, tunnelTop, TUNNEL.minZ], [TUNNEL.maxX, WALL_HEIGHT, TUNNEL.maxZ]),
];

/** Solid round props in the lab: the cauldron and the ingredient pedestals (feet at y = 0). */
export const CYLINDERS = [
  { x: CAULDRON[0], z: CAULDRON[2], radius: 0.88, height: 1.08 },
  ...PEDESTALS.map(([x, , z]) => ({ x, z, radius: 0.42, height: 0.9 })),
];

/**
 * What each obstacle demands of a running jump (see shared/physics.js reach()). The grimoire
 * is redrawn until every obstacle has a stable recipe that passes it.
 */
export const OBSTACLES = [
  { id: 'pit', label: 'Fosse acide', passes: (r) => r.leap >= PIT.maxZ - PIT.minZ + 0.3 },
  { id: 'ledge', label: 'Haut rebord', passes: (r) => r.climb >= LEDGE.max[1] },
  { id: 'tunnel', label: 'Tunnel bas', passes: (r) => r.height <= TUNNEL.clearance },
];

const inside = (a, [x, , z]) => x > a.minX && x < a.maxX && z > a.minZ && z < a.maxZ;
export const inPit = (p) => inside(PIT, p) && p[1] < 0.05;
export const inExit = (p) => inside(EXIT, p) && p[1] >= EXIT.minY;
export const near = (a, b, range) => Math.hypot(a[0] - b[0], a[2] - b[2]) <= range;
