// The Night Forest level as deterministic data, shared by the client (meshes, collisions,
// trails, landmarks) and the server (foraging ranges, spawn, and grimoire recipe diversity).
// Plain JS, no three.js.
//
// Layout: a central moonlit clearing around the cauldron campfire (0, 0), five branching dirt
// trails leading out to 8 distinct forest landmarks where ingredients grow, surrounded by a
// dense natural perimeter of tall pines and boulders.

export const LEVEL_ID = 'night-forest';

/** Playable forest radius (metres); beyond this, a dense perimeter of pines & crags encloses the woods. */
export const FOREST_RADIUS = 29.5;
export const CLEARING_RADIUS = 9.0;

/** South edge of the central clearing, facing north (-Z) straight toward the cauldron & moon. */
export const SPAWN = { minX: -2.2, maxX: 2.2, minZ: 4.4, maxZ: 6.0 };

export const CAULDRON = [0, 0, 0];
export const CAULDRON_RANGE = 2.4;
export const PEDESTAL_RANGE = 2.3;

/**
 * The 8 foraging spots in the forest, index-aligned with INGREDIENTS in server/grimoire.js:
 * 0 mandrake, 1 newt, 2 moondust, 3 bluecap, 4 phoenix, 5 blacksalt, 6 toadslime, 7 emberroot.
 */
export const INGREDIENT_SPOTS = [
  { id: 'mandrake', name: 'Wildflower Glade', pos: [-14.5, 0, -11.5], itemY: 0.72, landmark: 'meadow', auraColor: '#8be04e' },
  { id: 'newt', name: 'Hollow Stump', pos: [-19.5, 0, 3.5], itemY: 0.78, landmark: 'stump', auraColor: '#ffd94a' },
  { id: 'moondust', name: 'Moonstone Shrine', pos: [1.5, 0, -21.5], itemY: 0.88, landmark: 'runestone', auraColor: '#b8dcff' },
  { id: 'bluecap', name: 'Glowing Hollow', pos: [14.5, 0, -13.0], itemY: 0.74, landmark: 'mushroom', auraColor: '#42b8ff' },
  { id: 'phoenix', name: 'Eastern Crag', pos: [21.0, 0, -1.5], itemY: 0.92, landmark: 'crag', auraColor: '#ff8a3d' },
  { id: 'blacksalt', name: 'Basalt Outcrop', pos: [16.5, 0, 14.5], itemY: 0.84, landmark: 'basalt', auraColor: '#a48aff' },
  { id: 'toadslime', name: 'Moonlit Pond', pos: [-14.5, 0, 15.5], itemY: 0.66, landmark: 'pond', auraColor: '#52e685' },
  { id: 'emberroot', name: 'Cinder Stones', pos: [-4.5, 0, 21.5], itemY: 0.78, landmark: 'embers', auraColor: '#ff5288' },
];

/** Positions of the 8 foraging spots (index-aligned with INGREDIENTS for client & server compatibility). */
export const PEDESTALS = INGREDIENT_SPOTS.map((s) => s.pos);

/** Peaceful, non-lethal shallow moonlit forest pond beside the Toad Slime shore stone. */
export const POND = { x: -17.2, z: 17.6, rx: 3.6, rz: 2.9 };

/** Cozy fallen log seats framing the clearing edge (cleanly off all dirt trails & spawn). */
export const CAMP_LOGS = [
  { x: -5.4, z: 2.2, rotY: 1.12, length: 2.2, radius: 0.27 },
  { x: 5.4, z: 2.2, rotY: -1.12, length: 2.2, radius: 0.27 },
];

// --- Deterministic PRNG & curved dirt trails ----------------------------------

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
 * Packed-earth forest trails radiating from the clearing to all 8 ingredient glades,
 * plus 2 gentle connecting loops in the outer woods.
 */
export const TRAILS = [
  // North main trail -> Moon Dust shrine
  quadBezier([0, -4.2], [-1.8, -12.5], [1.5, -21.0]),
  // Northwest trail -> Mandrake meadow
  quadBezier([-3.2, -2.8], [-9.6, -5.2], [-14.5, -11.5]),
  // West trail -> Newt Eye hollow stump
  quadBezier([-4.2, 0.5], [-12.2, 3.8], [-19.5, 3.5]),
  // Northeast trail -> Bluecap glowing hollow
  quadBezier([3.2, -2.8], [9.5, -6.5], [14.5, -13.0]),
  // East trail -> Phoenix Feather crag
  quadBezier([4.2, -0.4], [12.8, -3.4], [21.0, -1.5]),
  // Southeast trail -> Black Salt basalt outcrop
  quadBezier([3.4, 3.0], [11.2, 7.6], [16.5, 14.5]),
  // Southwest trail -> Toad Slime moonlit pond
  quadBezier([-3.4, 3.2], [-10.2, 8.8], [-14.5, 15.5]),
  // South trail -> Ember Root cinder stones
  quadBezier([-0.6, 5.8], [-1.2, 13.6], [-4.5, 21.5]),
  // Soft northern woodland connector: Mandrake -> Moon Dust -> Bluecap
  quadBezier([-14.5, -11.5], [-7.5, -19.5], [1.5, -21.5], 12),
  quadBezier([1.5, -21.5], [10.0, -19.8], [14.5, -13.0], 12),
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

function nearAnySpot(x, z, minDist) {
  for (const s of INGREDIENT_SPOTS) {
    if (Math.hypot(x - s.pos[0], z - s.pos[2]) < minDist) return true;
  }
  return false;
}

// --- Procedural deterministic forest layout -----------------------------------

function generateForestLayout() {
  const rand = mulberry32(0x4e16f0a3);
  const trees = [];
  const rocks = [];
  const stumps = [];

  // 1. Interior explorable trees (radius 9.6 m .. 28.8 m)
  const targetInterior = 128;
  for (let attempt = 0; attempt < 1800 && trees.length < targetInterior; attempt++) {
    const angle = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * (FOREST_RADIUS - 0.8);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;

    if (r < CLEARING_RADIUS + 0.6) continue;
    if (distToTrails(x, z) < 2.25) continue;
    if (nearAnySpot(x, z, 4.1)) continue;
    if (inPond(x, z, 1.4)) continue;

    let tooClose = false;
    for (const t of trees) {
      if (Math.hypot(x - t.x, z - t.z) < 3.45) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const kind = rand() < 0.74 ? 'pine' : 'broadleaf';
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

  // 2. Dense organic perimeter treeline (radius 30.2 m .. 43.0 m) — natural border, zero invisible wall look
  const ringSpecs = [
    { rMin: 30.2, rMax: 33.2, count: 62, scaleMin: 1.18, scaleMax: 1.68 },
    { rMin: 34.0, rMax: 38.5, count: 54, scaleMin: 1.35, scaleMax: 1.92 },
    { rMin: 39.2, rMax: 43.5, count: 40, scaleMin: 1.5, scaleMax: 2.1 },
  ];
  for (const ring of ringSpecs) {
    for (let i = 0; i < ring.count; i++) {
      const baseAngle = (i / ring.count) * Math.PI * 2;
      const angle = baseAngle + (rand() - 0.5) * (Math.PI * 2 / ring.count) * 0.7;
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
  for (let attempt = 0; attempt < 900 && rocks.length < 52; attempt++) {
    const angle = rand() * Math.PI * 2;
    const r = 9.5 + rand() * (FOREST_RADIUS - 10.5);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (distToTrails(x, z) < 2.15) continue;
    if (nearAnySpot(x, z, 3.2)) continue;
    if (inPond(x, z, 0.3)) continue;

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

  // Perimeter boulders tucked between the outer pines for a rugged Peak treeline silhouette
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
      solid: false, // outside playable FOREST_RADIUS
    });
  }

  // 4. Mossy hollow stumps scattered in clearings & beside trails
  for (let attempt = 0; attempt < 400 && stumps.length < 16; attempt++) {
    const angle = rand() * Math.PI * 2;
    const r = 9.2 + rand() * (FOREST_RADIUS - 11.0);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (distToTrails(x, z) < 1.9) continue;
    if (nearAnySpot(x, z, 3.0)) continue;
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
export const TREES = layout.trees;
export const ROCKS = layout.rocks;
export const STUMPS = layout.stumps;

/** No box walls, ledges, or tunnels in the open Night Forest. */
export const BLOCKS = [];

/**
 * Solid round colliders (feet at y = 0):
 * cauldron, ingredient resting plinths/stumps, interior tree trunks, solid boulders, and stumps.
 */
export const CYLINDERS = [
  { x: CAULDRON[0], z: CAULDRON[2], radius: 0.88, height: 1.08 },
  ...INGREDIENT_SPOTS.map((s) => ({ x: s.pos[0], z: s.pos[2], radius: 0.36, height: +(s.itemY - 0.14).toFixed(2) })),
  ...TREES.filter((t) => !t.perimeter).map((t) => ({ x: t.x, z: t.z, radius: t.trunkRadius, height: t.height })),
  ...ROCKS.filter((r) => r.solid).map((r) => ({ x: r.x, z: r.z, radius: +(r.radius * 0.78).toFixed(2), height: r.height })),
  ...STUMPS.map((s) => ({ x: s.x, z: s.z, radius: +(s.radius * 0.88).toFixed(2), height: s.height })),
];

/**
 * Potion diversity targets used when drawing a new grimoire (server/grimoire.js):
 * guarantees every Night Forest game contains discoverable recipes for Long Leap,
 * Giant Reach, and Tiny Form without any single recipe doing everything.
 */
export const OBSTACLES = [
  { id: 'leap', label: 'Long leap', passes: (r) => r.leap >= 4.3 },
  { id: 'giant', label: 'High reach', passes: (r) => r.climb >= 1.7 },
  { id: 'tiny', label: 'Tiny form', passes: (r) => r.height <= 0.95 },
];

/** Open foraging level: no obstacle exit portal. */
export const EXIT = null;

export const inExit = () => false;
export const near = (a, b, range) => Math.hypot(a[0] - b[0], a[2] - b[2]) <= range;
