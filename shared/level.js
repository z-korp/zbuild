// Fixed part of the level (the crew ship) as data, shared by the client (meshes, player
// collisions) and the server (creature steering). Plain JS, no three.js, so both sides can
// import it. The facility itself is procedural: shared/maze.js.

// --- Crew ship (assets/blender/ship, public/models/ship.glb) ------------------------------
// The GLB's rear door faces its local +Z; it is placed at SHIP_POSITION turned 180° so the
// door faces the play area (-Z). World-space values below are derived from the Blender
// agent's colliders.json under that transform.
export const SHIP_POSITION = [0, 0, 14];
export const SHIP_ROTATION_Y = Math.PI;

/** Cargo hold floor area: depositing, selling, quota terminal, spawn and creature safe zone. */
export const SHIP = { minX: -2, maxX: 2, minZ: 12, maxZ: 16 };
export const SHIP_FLOOR = 0.25;

/** Invisible hull walls (box bounds) that block players and the creature. */
export const SHIP_HULL = [
  { min: [2, 0, 11.3], max: [3, 3.1, 16.2] },
  { min: [-3, 0, 11.3], max: [-2, 3.1, 16.2] },
  { min: [-2, 0, 16], max: [2, 3.1, 17] },
  { min: [1.2, 0, 10.91], max: [2.2, 2.55, 11.45] },
  { min: [-2.2, 0, 10.91], max: [-1.2, 2.55, 11.45] },
];

/** Walkable raised floor (hold + doorway), stepped onto like a low box. */
export const SHIP_FLOORS = [
  { min: [-2, 0, 11.35], max: [2, SHIP_FLOOR, 16] },
  { min: [-1.2, 0, 10.96], max: [1.2, SHIP_FLOOR, 11.35] },
];
