// The Night Forest level as deterministic data, shared by the client (meshes, collisions,
// trails, natural biotopes) and the server (foraging ranges, soft respawn, spawn, and grimoire
// recipe diversity). Plain JS, no three.js.
//
// Layout: a central moonlit clearing around the cauldron campfire (0, 0), four winding dirt
// trails leading gently into 4 natural ecological zones where ingredients grow in organic
// concentrations (32 forageable items total — 4 copies of each of the 8 ingredients),
// surrounded by a dense natural perimeter of tall pines and boulders.

/** Playable forest radius (metres); beyond this, a dense perimeter of pines & crags encloses the woods. */
export const FOREST_RADIUS = 29.5;
export const CLEARING_RADIUS = 8.8;

/** South edge of the central clearing, facing north (-Z) straight toward the cauldron & moon. */
export const SPAWN = { minX: -2.2, maxX: 2.2, minZ: 4.4, maxZ: 6.0 };

export const CAULDRON = [0, 0, 0];
export const CAULDRON_RANGE = 2.4;
export const FORAGE_RANGE = 2.5;
export const FORAGE_RESPAWN_MS = 12_000;

/** Peaceful, non-lethal shallow moonlit forest pond in the southwest marsh zone. */
export const POND = { x: -16.2, z: 16.0, rx: 3.9, rz: 3.1 };

/** Cozy fallen log seats framing the clearing edge (cleanly off all dirt trails & spawn). */
export const CAMP_LOGS = [
  { x: -5.4, z: 2.2, rotY: 1.12, length: 2.2, radius: 0.27 },
  { x: 5.4, z: 2.2, rotY: -1.12, length: 2.2, radius: 0.27 },
];

/**
 * The 4 natural ecological foraging zones in the Night Forest (no HUD signs or neon beacons):
 * - undergrowth (NW): mossy stumps, fallen log & lush ferns -> Bluecap + Crimson Root
 * - marsh       (SW): tranquil moonlit pond & damp banks     -> Marsh Frog + Moonfin Fish
 * - crag        (NE): moonlit granite & basalt menhirs       -> Amethyst Shard + Skull Candle
 * - grove       (SE): ancient gnarled oak & warm boulders    -> Grove Honey + Forest Pumpkin
 */
export const FORAGE_ZONES = [
  { id: 'undergrowth', center: [-14.5, 0, -13.4], radius: 6.6, ingredients: ['bluecap', 'crimsonroot'] },
  { id: 'marsh', center: [-15.0, 0, 15.2], radius: 7.0, ingredients: ['marshfrog', 'moonfin'] },
  { id: 'crag', center: [15.8, 0, -12.6], radius: 6.6, ingredients: ['amethyst', 'skullcandle'] },
  { id: 'grove', center: [14.2, 0, 15.0], radius: 6.6, ingredients: ['grovehoney', 'pumpkin'] },
];

/** Organic zone landmark props (stumps, fallen logs, flat stones, ancient oak) synced with collisions. */
export const ZONE_PROPS = {
  stumps: [
    { x: -15.8, z: -12.4, radius: 0.52, height: 0.52, rotY: 0.4 },
    { x: -12.6, z: -14.8, radius: 0.45, height: 0.44, rotY: 1.8 },
    { x: -16.4, z: -15.4, radius: 0.48, height: 0.58, rotY: 3.1 },
  ],
  fallenLogs: [
    { x: -12.6, z: -11.2, rotY: 0.52, length: 3.1, radius: 0.29 },
    { x: 11.4, z: 14.5, rotY: 1.18, length: 2.8, radius: 0.25 },
  ],
  flatStones: [
    // Marsh wet shore stones
    { x: -13.2, z: 14.2, radius: 0.62, height: 0.24, rotY: 0.3, kind: 'mossy' },
    { x: -15.3, z: 18.8, radius: 0.58, height: 0.26, rotY: 1.4, kind: 'mossy' },
    { x: -13.6, z: 12.1, radius: 0.56, height: 0.28, rotY: 2.2, kind: 'mossy' },
    // Moonlit crag granite shelves
    { x: 14.6, z: -11.4, radius: 0.68, height: 0.36, rotY: 0.7, kind: 'granite' },
    { x: 17.2, z: -12.8, radius: 0.62, height: 0.34, rotY: 2.0, kind: 'granite' },
    // Ancient grove weathered boulder
    { x: 14.4, z: 12.6, radius: 0.58, height: 0.34, rotY: 1.1, kind: 'warm' },
  ],
  cragOutcrops: [
    { x: 17.6, z: -14.5, radius: 1.05, height: 1.9, rotY: 0.5, kind: 'basalt' },
    { x: 19.0, z: -12.4, radius: 0.95, height: 2.2, rotY: 1.4, kind: 'basalt' },
    { x: 16.4, z: -15.6, radius: 0.85, height: 1.4, rotY: 2.5, kind: 'basalt' },
    { x: 13.0, z: -13.8, radius: 0.9, height: 1.1, rotY: 0.9, kind: 'granite' },
    { x: 15.3, z: -9.8, radius: 0.78, height: 0.92, rotY: 1.9, kind: 'granite' },
  ],
  groveStones: [
    { x: 13.2, z: 15.8, radius: 0.62, height: 0.45, rotY: 0.4 },
    { x: 16.6, z: 13.9, radius: 0.68, height: 0.52, rotY: 1.7 },
    { x: 15.0, z: 17.9, radius: 0.58, height: 0.42, rotY: 2.6 },
    { x: 12.2, z: 16.9, radius: 0.72, height: 0.55, rotY: 0.9 },
  ],
  ancientOak: { x: 15.2, z: 15.9, scale: 1.62, trunkRadius: 0.68, height: 10.5, rotY: 0.65 },
};

/**
 * 32 natural forageable ingredient spots grouped into the 4 ecological zones (4 copies of each
 * of the 8 CC0 ingredients). Indices 0..7 match INGREDIENTS order (bluecap, crimsonroot,
 * marshfrog, moonfin, amethyst, skullcandle, grovehoney, pumpkin); indices 8..31 are the
 * remaining natural patch copies.
 */
export const FORAGE_SPOTS = [
  // Primary 0..7 (exact index alignment with INGREDIENTS in server/grimoire.js)
  { index: 0, id: 'bluecap', ingredientIndex: 0, zone: 'undergrowth', pos: [-15.8, 0.52, -12.4], rotY: 2.1 },
  { index: 1, id: 'crimsonroot', ingredientIndex: 1, zone: 'undergrowth', pos: [-13.5, 0.0, -12.2], rotY: 0.4 },
  { index: 2, id: 'marshfrog', ingredientIndex: 2, zone: 'marsh', pos: [-12.2, 0.0, 13.8], rotY: 2.2 },
  { index: 3, id: 'moonfin', ingredientIndex: 3, zone: 'marsh', pos: [-13.2, 0.24, 14.2], rotY: 2.05 },
  { index: 4, id: 'amethyst', ingredientIndex: 4, zone: 'crag', pos: [14.6, 0.36, -11.4], rotY: 0.8 },
  { index: 5, id: 'skullcandle', ingredientIndex: 5, zone: 'crag', pos: [17.2, 0.34, -12.8], rotY: 2.5 },
  { index: 6, id: 'grovehoney', ingredientIndex: 6, zone: 'grove', pos: [14.4, 0.34, 12.6], rotY: 1.0 },
  { index: 7, id: 'pumpkin', ingredientIndex: 7, zone: 'grove', pos: [12.6, 0.0, 13.4], rotY: 0.5 },

  // Additional natural patch concentration in Zone 1: Mossy Undergrowth (3× bluecap, 3× crimsonroot)
  { index: 8, id: 'bluecap', ingredientIndex: 0, zone: 'undergrowth', pos: [-14.9, 0.0, -12.9], rotY: 0.7 },
  { index: 9, id: 'bluecap', ingredientIndex: 0, zone: 'undergrowth', pos: [-12.6, 0.44, -14.8], rotY: 4.1 },
  { index: 10, id: 'bluecap', ingredientIndex: 0, zone: 'undergrowth', pos: [-15.8, 0.0, -14.6], rotY: 5.2 },
  { index: 11, id: 'crimsonroot', ingredientIndex: 1, zone: 'undergrowth', pos: [-11.9, 0.0, -12.1], rotY: 2.4 },
  { index: 12, id: 'crimsonroot', ingredientIndex: 1, zone: 'undergrowth', pos: [-14.6, 0.0, -14.5], rotY: 1.3 },
  { index: 13, id: 'crimsonroot', ingredientIndex: 1, zone: 'undergrowth', pos: [-13.7, 0.0, -15.7], rotY: 3.9 },

  // Additional natural patch concentration in Zone 2: Forest Pond & Marsh (3× marshfrog, 3× moonfin)
  { index: 14, id: 'marshfrog', ingredientIndex: 2, zone: 'marsh', pos: [-14.4, 0.0, 12.9], rotY: 1.1 },
  { index: 15, id: 'marshfrog', ingredientIndex: 2, zone: 'marsh', pos: [-15.3, 0.26, 18.8], rotY: 0.3 },
  { index: 16, id: 'marshfrog', ingredientIndex: 2, zone: 'marsh', pos: [-11.9, 0.0, 15.2], rotY: 3.7 },
  { index: 17, id: 'moonfin', ingredientIndex: 3, zone: 'marsh', pos: [-13.6, 0.28, 12.1], rotY: 2.8 },
  { index: 18, id: 'moonfin', ingredientIndex: 3, zone: 'marsh', pos: [-12.3, 0.0, 16.0], rotY: 1.9 },
  { index: 19, id: 'moonfin', ingredientIndex: 3, zone: 'marsh', pos: [-18.9, 0.0, 13.3], rotY: 0.4 },

  // Additional natural patch concentration in Zone 3: Moonlit Crag (3× amethyst, 3× skullcandle)
  { index: 20, id: 'amethyst', ingredientIndex: 4, zone: 'crag', pos: [16.8, 0.0, -13.8], rotY: 1.9 },
  { index: 21, id: 'amethyst', ingredientIndex: 4, zone: 'crag', pos: [17.9, 0.0, -11.6], rotY: 0.6 },
  { index: 22, id: 'amethyst', ingredientIndex: 4, zone: 'crag', pos: [13.9, 0.0, -13.0], rotY: 4.4 },
  { index: 23, id: 'skullcandle', ingredientIndex: 5, zone: 'crag', pos: [16.3, 0.0, -11.0], rotY: 2.9 },
  { index: 24, id: 'skullcandle', ingredientIndex: 5, zone: 'crag', pos: [15.1, 0.0, -13.4], rotY: 3.4 },
  { index: 25, id: 'skullcandle', ingredientIndex: 5, zone: 'crag', pos: [15.7, 0.0, -14.6], rotY: 2.1 },

  // Additional natural patch concentration in Zone 4: Ancient Oak Grove (3× grovehoney, 3× pumpkin)
  { index: 26, id: 'grovehoney', ingredientIndex: 6, zone: 'grove', pos: [13.9, 0.0, 15.0], rotY: 0.9 },
  { index: 27, id: 'grovehoney', ingredientIndex: 6, zone: 'grove', pos: [16.3, 0.0, 14.8], rotY: 3.2 },
  { index: 28, id: 'grovehoney', ingredientIndex: 6, zone: 'grove', pos: [11.9, 0.0, 15.6], rotY: 3.8 },
  { index: 29, id: 'pumpkin', ingredientIndex: 7, zone: 'grove', pos: [14.7, 0.0, 14.0], rotY: 1.7 },
  { index: 30, id: 'pumpkin', ingredientIndex: 7, zone: 'grove', pos: [13.1, 0.0, 16.5], rotY: 4.9 },
  { index: 31, id: 'pumpkin', ingredientIndex: 7, zone: 'grove', pos: [15.9, 0.0, 17.4], rotY: 5.4 },
];

// --- Deterministic PRNG & organic forest trails -------------------------------

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quadBezier(p0, p1, p2, steps = 14) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    pts.push([
      inv * inv * p0[0] + 2 * inv * t * p1[0] + t * t * p2[0],
      inv * inv * p0[1] + 2 * inv * t * p1[1] + t * t * p2[1],
    ]);
  }
  return pts;
}

/**
 * Four gentle, organic packed-earth paths radiating from the campfire clearing into the
 * four forest quadrants (fading naturally into the undergrowth as they reach each biotope).
 */
export const TRAILS = [
  // NW trail -> Mossy Undergrowth
  quadBezier([-3.2, -3.0], [-9.2, -5.8], [-12.2, -10.8]),
  // NE trail -> Moonlit Rocky Crag
  quadBezier([3.2, -3.0], [9.8, -5.2], [13.2, -10.5]),
  // SW trail -> Forest Pond & Marsh
  quadBezier([-3.4, 3.2], [-9.4, 7.6], [-11.8, 12.6]),
  // SE trail -> Ancient Oak Grove
  quadBezier([3.4, 3.2], [9.4, 7.4], [11.6, 12.2]),
  // Subtle northern woodland footpath linking NW & NE woods
  quadBezier([-11.5, -15.5], [0.5, -20.5], [12.5, -14.8], 14),
  // Portal quest: a footpath to each stone challenge (west acid pool, east pillar, south burrow)
  quadBezier([-8.6, 0.4], [-9.6, -0.6], [-10.4, 0]),
  quadBezier([8.6, 0.4], [12.4, -0.8], [16.8, 0]),
  quadBezier([0.4, 8.6], [-0.8, 12.0], [0, 15.2]),
];

/** Shortest distance from point (x, z) to any trail segment. */
export function distToTrails(x, z) {
  let best = Infinity;
  for (const poly of TRAILS) {
    for (let i = 0; i < poly.length - 1; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq)) : 0;
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      if (d < best) best = d;
    }
  }
  return best;
}

function inPond(x, z, pad = 0) {
  const nx = (x - POND.x) / (POND.rx + pad);
  const nz = (z - POND.z) / (POND.rz + pad);
  return nx * nx + nz * nz <= 1;
}

function inAnyZoneHeart(x, z, scale = 0.85) {
  for (const zDef of FORAGE_ZONES) {
    if (Math.hypot(x - zDef.center[0], z - zDef.center[2]) < zDef.radius * scale) return true;
  }
  return false;
}

function nearAnyForageSpot(x, z, minDist) {
  for (const s of FORAGE_SPOTS) {
    if (Math.hypot(x - s.pos[0], z - s.pos[2]) < minDist) return true;
  }
  return false;
}

// --- Portal quest ---------------------------------------------------------------
// A broken stone portal stands behind the cauldron, facing the spawn. Three portal stones are
// hidden in three challenge spots that a plain apprentice cannot reach. Which potion goal
// unlocks which stone is NOT here: it lives in the secret grimoire (server/grimoire.js), which
// checks it when a stone is taken from its spot. The geometry below is only the obstacle course.
//
// Every piece is a model in public/models/portal-quest/ (README.md there gives its numbers),
// placed at (x, z) and turned by rotY about Y like a three.js Object3D. Colliders are written
// in each model's own frame (metres, front = +Z) and turned into world space here.

const PORTAL_PIECE = { x: 0, z: -10, rotY: 0 };
const ISLAND_PIECE = { x: -19, z: 0, rotY: Math.PI / 2 }; // shore rocks to the west
const LEDGE_PIECE = { x: 20, z: 0, rotY: -Math.PI / 2 }; // ledge front faces the clearing
const TUNNEL_PIECE = { x: 0, z: 18.5, rotY: Math.PI }; // tunnel mouth faces the clearing

/** Model-frame point [x, y, z] of `piece` in world space. */
function placePoint(piece, [x, y, z]) {
  const c = Math.cos(piece.rotY);
  const s = Math.sin(piece.rotY);
  const r = (v) => Math.round(v * 1000) / 1000;
  return [r(piece.x + x * c + z * s), y, r(piece.z - x * s + z * c)];
}
/** Model-frame box of `piece` as a world axis-aligned box (exact for quarter turns). */
function placeBox(piece, min, max) {
  const a = placePoint(piece, min);
  const b = placePoint(piece, max);
  return { min: [Math.min(a[0], b[0]), min[1], Math.min(a[2], b[2])], max: [Math.max(a[0], b[0]), max[1], Math.max(a[2], b[2])] };
}

/** Where each piece is drawn (src/portalQuest.js mounts the models here). */
export const QUEST_PIECES = { portal: PORTAL_PIECE, island: ISLAND_PIECE, ledge: LEDGE_PIECE, tunnel: TUNNEL_PIECE };

/**
 * The portal (portal.glb): a 7.2 m arch with a 5.3 m wide gate, and three standing stones
 * with a socket each (left, front, right). Stone N fits socket N only; `sockets` are the
 * anchors where a set stone's centre goes.
 */
export const PORTAL = {
  x: PORTAL_PIECE.x,
  z: PORTAL_PIECE.z,
  gateWidth: 5.3,
  sockets: [
    [-5.16, 1.36, 1.68],
    [0, 1.28, 5.7],
    [5.16, 1.35, 1.68],
  ].map((p) => placePoint(PORTAL_PIECE, p)),
  /** Socket standing stones (pedestals), model frame. */
  pedestals: [
    [-5, 1.2],
    [0, 5.2],
    [5, 1.2],
  ],
};
/** How close (horizontal) a player must stand to a socket's anchor to set its stone. */
export const SOCKET_RANGE = 2.6;

/**
 * Acid pool (acid_island.glb): a walkable rim (top 0.5 m from r = 6.0 to 7.0, sloping down to
 * the ground at 8.1) around 6 m of acid; the island (radius 1.3, top 0.85) in the middle. A
 * 4.7 m jump from the rim, where an unaided running jump clears about 3 m.
 */
export const ACID = { x: ISLAND_PIECE.x, z: ISLAND_PIECE.z, radius: 6.0, rimTop: 7.0, rimFoot: 8.1, rimHeight: 0.5, surface: 0.32 };

/**
 * The three challenge spots, each holding one portal stone at `stone` (its centre).
 * - island: the rock in the acid pool (needs a long leap)
 * - ledge:  a sheer 1.6 m ledge (needs a high reach; plain climb is ~1.07 m)
 * - burrow: a ridge with a 1.06 m high tunnel to a closed chamber (needs a tiny form; a plain
 *   apprentice is 1.6 m)
 */
export const STONE_SPOTS = [
  { id: 'island', x: ISLAND_PIECE.x, z: ISLAND_PIECE.z, radius: 1.3, height: 0.85, stone: placePoint(ISLAND_PIECE, [0, 1.3, 0]) },
  { id: 'ledge', x: LEDGE_PIECE.x, z: LEDGE_PIECE.z, height: 1.6, stone: placePoint(LEDGE_PIECE, [0, 2.04, -0.5]) },
  {
    id: 'burrow',
    x: TUNNEL_PIECE.x,
    z: TUNNEL_PIECE.z,
    tunnel: { halfWidth: 0.575, ceiling: 1.06, mouth: placePoint(TUNNEL_PIECE, [0, 0, 2.82]) },
    ridgeHeight: 3.4,
    stone: placePoint(TUNNEL_PIECE, [0, 0.45, -3.7]),
  },
];
/** How close (horizontal) a player must stand to a stone to pick it up. */
export const STONE_RANGE = 1.5;

/** Model-frame box colliders of each piece (see the models' README for the numbers). */
const QUEST_BOXES = [
  // Portal: the two pillars of the arch, either side of the 5.3 m gate
  [PORTAL_PIECE, [-3.6, 0, -0.65], [-2.65, 7.5, 0.65]],
  [PORTAL_PIECE, [2.65, 0, -0.65], [3.6, 7.5, 0.65]],
  // Ledge: the 1.6 m block, and the tall crags behind it (nothing to climb up from)
  [LEDGE_PIECE, [-2.1, 0, -1.0], [2.1, 1.6, 1.5]],
  [LEDGE_PIECE, [-2.3, 0, -3.3], [2.6, 4.16, -1.0]],
  // Tunnel ridge: walls either side of the bore, its roof at 1.06 m
  [TUNNEL_PIECE, [-3.5, 0, -2.1], [-0.575, 3.4, 2.82]],
  [TUNNEL_PIECE, [0.575, 0, -2.1], [3.5, 3.4, 2.82]],
  [TUNNEL_PIECE, [-0.575, 1.06, -2.1], [0.575, 3.4, 2.82]],
  // The closed chamber behind it, where the stone rests
  [TUNNEL_PIECE, [-3.0, 0, -5.2], [-1.0, 2.6, -2.1]],
  [TUNNEL_PIECE, [1.0, 0, -5.2], [3.0, 2.6, -2.1]],
  [TUNNEL_PIECE, [-3.0, 0, -6.5], [3.0, 2.6, -5.2]],
];

/** Ground height of the quest pieces at (x, z) (the acid pool's rim and its slope). */
export function questGround(x, z) {
  const d = Math.hypot(x - ACID.x, z - ACID.z);
  if (d < ACID.radius || d > ACID.rimFoot) return 0;
  if (d <= ACID.rimTop) return ACID.rimHeight;
  return (ACID.rimHeight * (ACID.rimFoot - d)) / (ACID.rimFoot - ACID.rimTop);
}

/** Area kept clear of trees, rocks and undergrowth around each piece. */
const area = (piece, x, z, r) => {
  const [wx, , wz] = placePoint(piece, [x, 0, z]);
  return { x: wx, z: wz, r };
};
const QUEST_AREAS = [
  area(PORTAL_PIECE, 0, 1.5, 7.4),
  area(ISLAND_PIECE, 0, 0, ACID.rimFoot + 1.4),
  area(LEDGE_PIECE, 0.4, -1.4, 5.6),
  area(TUNNEL_PIECE, 0, -2.2, 7.2),
];
export const inQuestArea = (x, z, pad = 0) => QUEST_AREAS.some((a) => Math.hypot(x - a.x, z - a.z) < a.r + pad);

/** Feet `p` are in the acid (inside the rim, not on the island, below the acid surface + a margin). */
export function inAcid(p) {
  const d = Math.hypot(p[0] - ACID.x, p[2] - ACID.z);
  return d < ACID.radius && d > STONE_SPOTS[0].radius && p[1] < 0.4;
}

/** Feet `p` are inside the portal's gate (used once it is active). */
export const inPortalGate = (p) => Math.abs(p[0] - PORTAL.x) < PORTAL.gateWidth / 2 && Math.abs(p[2] - PORTAL.z) < 0.65 && p[1] < 3;

// --- Procedural deterministic forest layout -----------------------------------

function generateForestLayout() {
  const rand = mulberry32(0x4e16f0a3);
  const trees = [];
  const rocks = [];
  const stumps = [];

  // Signature Ancient Oak in the SE grove zone
  const oak = ZONE_PROPS.ancientOak;
  trees.push({
    x: oak.x,
    z: oak.z,
    kind: 'broadleaf',
    scale: oak.scale,
    rotY: oak.rotY,
    tiltX: 0.03,
    tiltZ: -0.02,
    trunkRadius: oak.trunkRadius,
    height: oak.height,
    hueShift: 0.04,
    perimeter: false,
  });

  // 1. Interior explorable trees (radius 9.4 m .. 28.8 m)
  const targetInterior = 112;
  for (let attempt = 0; attempt < 2000 && trees.length < targetInterior; attempt++) {
    const angle = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * (FOREST_RADIUS - 0.8);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;

    if (r < CLEARING_RADIUS + 0.7) continue;
    if (distToTrails(x, z) < 2.25) continue;
    if (inAnyZoneHeart(x, z, 0.78)) continue;
    if (nearAnyForageSpot(x, z, 2.5)) continue;
    if (inPond(x, z, 1.5)) continue;

    let tooClose = false;
    for (const t of trees) {
      if (Math.hypot(x - t.x, z - t.z) < 3.45) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    // Favor more broadleaf trees near the NW undergrowth & SE oak grove, more pines elsewhere
    const nearGrove = Math.hypot(x - 14.2, z - 15.0) < 11 || Math.hypot(x + 14.5, z + 13.4) < 11;
    const kind = rand() < (nearGrove ? 0.55 : 0.78) ? 'pine' : 'broadleaf';
    const scale = 0.82 + rand() * 0.62;
    trees.push({
      x: +x.toFixed(2),
      z: +z.toFixed(2),
      kind,
      scale: +scale.toFixed(2),
      rotY: +(rand() * Math.PI * 2).toFixed(2),
      tiltX: +((rand() - 0.5) * 0.09).toFixed(3),
      tiltZ: +((rand() - 0.5) * 0.09).toFixed(3),
      trunkRadius: +(0.34 * scale).toFixed(2),
      height: +((kind === 'pine' ? 7.8 : 6.4) * scale).toFixed(2),
      hueShift: +((rand() - 0.5) * 0.14).toFixed(3),
      perimeter: false,
    });
  }

  // 2. Dense organic perimeter treeline (radius 30.2 m .. 43.5 m)
  const ringSpecs = [
    { rMin: 30.2, rMax: 33.2, count: 62, scaleMin: 1.18, scaleMax: 1.68 },
    { rMin: 34.0, rMax: 38.5, count: 54, scaleMin: 1.35, scaleMax: 1.92 },
    { rMin: 39.2, rMax: 43.5, count: 40, scaleMin: 1.5, scaleMax: 2.1 },
  ];
  for (const ring of ringSpecs) {
    for (let i = 0; i < ring.count; i++) {
      const baseAngle = (i / ring.count) * Math.PI * 2;
      const angle = baseAngle + (rand() - 0.5) * ((Math.PI * 2) / ring.count) * 0.7;
      const r = ring.rMin + rand() * (ring.rMax - ring.rMin);
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const scale = ring.scaleMin + rand() * (ring.scaleMax - ring.scaleMin);
      trees.push({
        x: +x.toFixed(2),
        z: +z.toFixed(2),
        kind: rand() < 0.88 ? 'pine' : 'broadleaf',
        scale: +scale.toFixed(2),
        rotY: +(rand() * Math.PI * 2).toFixed(2),
        tiltX: +((rand() - 0.5) * 0.08).toFixed(3),
        tiltZ: +((rand() - 0.5) * 0.08).toFixed(3),
        trunkRadius: +(0.4 * scale).toFixed(2),
        height: +(8.4 * scale).toFixed(2),
        hueShift: +((rand() - 0.5) * 0.12).toFixed(3),
        perimeter: true,
      });
    }
  }

  // 3. Mossy forest boulders & perimeter crags
  for (let attempt = 0; attempt < 900 && rocks.length < 48; attempt++) {
    const angle = rand() * Math.PI * 2;
    const r = 9.5 + rand() * (FOREST_RADIUS - 10.5);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (distToTrails(x, z) < 2.15) continue;
    if (inAnyZoneHeart(x, z, 0.8)) continue;
    if (nearAnyForageSpot(x, z, 2.1)) continue;
    if (inPond(x, z, 0.5)) continue;

    let blocked = false;
    for (const t of trees) {
      if (!t.perimeter && Math.hypot(x - t.x, z - t.z) < 1.8) {
        blocked = true;
        break;
      }
    }
    for (const rk of rocks) {
      if (Math.hypot(x - rk.x, z - rk.z) < 2.4) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    const rad = 0.55 + rand() * 0.95;
    rocks.push({
      x: +x.toFixed(2),
      z: +z.toFixed(2),
      radius: +rad.toFixed(2),
      height: +(rad * (0.65 + rand() * 0.45)).toFixed(2),
      rotY: +(rand() * Math.PI * 2).toFixed(2),
      variant: Math.floor(rand() * 3),
      solid: rad >= 0.72,
    });
  }

  for (let i = 0; i < 36; i++) {
    const angle = (i / 36) * Math.PI * 2 + (rand() - 0.5) * 0.14;
    const r = 30.2 + rand() * 4.5;
    const rad = 1.2 + rand() * 1.4;
    rocks.push({
      x: +(Math.cos(angle) * r).toFixed(2),
      z: +(Math.sin(angle) * r).toFixed(2),
      radius: +rad.toFixed(2),
      height: +(rad * (0.75 + rand() * 0.5)).toFixed(2),
      rotY: +(rand() * Math.PI * 2).toFixed(2),
      variant: Math.floor(rand() * 3),
      solid: false,
    });
  }

  // 4. Scattered hollow stumps outside zone hearts (zone-specific stumps live in ZONE_PROPS.stumps)
  for (let attempt = 0; attempt < 400 && stumps.length < 12; attempt++) {
    const angle = rand() * Math.PI * 2;
    const r = 9.4 + rand() * (FOREST_RADIUS - 11.2);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (distToTrails(x, z) < 1.9) continue;
    if (inAnyZoneHeart(x, z, 0.85)) continue;
    if (nearAnyForageSpot(x, z, 2.0)) continue;
    if (inPond(x, z, 1.0)) continue;

    let blocked = false;
    for (const t of trees) {
      if (!t.perimeter && Math.hypot(x - t.x, z - t.z) < 2.2) {
        blocked = true;
        break;
      }
    }
    for (const rk of rocks) {
      if (Math.hypot(x - rk.x, z - rk.z) < 1.9) {
        blocked = true;
        break;
      }
    }
    for (const st of stumps) {
      if (Math.hypot(x - st.x, z - st.z) < 4.5) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    const rad = 0.38 + rand() * 0.24;
    stumps.push({
      x: +x.toFixed(2),
      z: +z.toFixed(2),
      radius: +rad.toFixed(2),
      height: +(0.45 + rand() * 0.35).toFixed(2),
      rotY: +(rand() * Math.PI * 2).toFixed(2),
    });
  }

  return { trees, rocks, stumps };
}

const layout = generateForestLayout();
const clearOfQuest = (o) => o.perimeter || !inQuestArea(o.x, o.z, o.radius ?? o.trunkRadius ?? 0);
export const TREES = layout.trees.filter(clearOfQuest);
export const ROCKS = layout.rocks.filter(clearOfQuest);
export const STUMPS = [...ZONE_PROPS.stumps, ...layout.stumps.filter(clearOfQuest)];

/** Axis-aligned boxes ({ min, max }) the player collides with: the quest pieces' walls and ledges. */
export const BLOCKS = QUEST_BOXES.map(([piece, min, max]) => placeBox(piece, min, max));

/**
 * Solid round colliders (feet at y = 0):
 * cauldron, interior tree trunks, solid boulders, crag outcrops, grove stones, and stumps.
 */
export const CYLINDERS = [
  { x: CAULDRON[0], z: CAULDRON[2], radius: 0.88, height: 1.08 },
  ...TREES.filter((t) => !t.perimeter).map((t) => ({ x: t.x, z: t.z, radius: t.trunkRadius, height: t.height })),
  ...ROCKS.filter((r) => r.solid).map((r) => ({ x: r.x, z: r.z, radius: +(r.radius * 0.78).toFixed(2), height: r.height })),
  ...ZONE_PROPS.cragOutcrops.map((r) => ({ x: r.x, z: r.z, radius: +(r.radius * 0.78).toFixed(2), height: r.height })),
  ...ZONE_PROPS.groveStones.map((r) => ({ x: r.x, z: r.z, radius: +(r.radius * 0.75).toFixed(2), height: r.height })),
  ...STUMPS.map((s) => ({ x: s.x, z: s.z, radius: +(s.radius * 0.88).toFixed(2), height: s.height })),
  // The portal's three socket standing stones (3.1 m) and the island in the acid
  ...PORTAL.pedestals.map(([x, z]) => {
    const [wx, , wz] = placePoint(PORTAL_PIECE, [x, 0, z]);
    return { x: wx, z: wz, radius: 0.72, height: 3.12 };
  }),
  { x: STONE_SPOTS[0].x, z: STONE_SPOTS[0].z, radius: STONE_SPOTS[0].radius, height: STONE_SPOTS[0].height },
];

/**
 * Potion diversity targets used when drawing a new grimoire (server/grimoire.js):
 * guarantees every Night Forest game contains discoverable recipes for Long Leap,
 * Giant Reach, and Tiny Form without any single recipe doing everything.
 */
export const POTION_GOALS = [
  { id: 'leap', label: 'Long leap', passes: (r) => r.leap >= 6.25 },
  { id: 'giant', label: 'High reach', passes: (r) => r.climb >= 1.7 },
  { id: 'tiny', label: 'Tiny form', passes: (r) => r.height <= 0.95 },
];

export const near = (a, b, range) => Math.hypot(a[0] - b[0], a[2] - b[2]) <= range;
