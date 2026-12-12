// Walking paths for test automation that plays through the relay socket (tools/qa/solo-chain-round.mjs).
// The relay checks every move (server/movement.js, issue #80): a script may no longer set the
// player's position anywhere at once, it has to walk there like a player. walk() gives the
// positions to send, one per state message at SEND_HZ, along a route through the clearing that
// stays clear of the quest walls. A raised target (the ledge top) is reached by going up in front
// of it, then across; the acid is crossed in one leap (the script has drunk a long-leap potion).
import { HOME, ACID, STONE_SPOTS } from '../../shared/level.js';

/** State messages per second, as the game client sends them (src/net.js). */
export const SEND_HZ = 20;
/** Walking speed (m/s): under an unaided run, so any effect's speed check passes. */
export const WALK_SPEED = 4;
/** Height kept while flying over the acid (feet below 0.1 m there are a fall). */
const LEAP_HEIGHT = 0.3;
/** How far in front of a raised target the script goes up. */
const APPROACH = 3;

const overAcid = (x, z) => {
  const d = Math.hypot(x - ACID.x, z - ACID.z);
  return d > STONE_SPOTS[0].radius && d < ACID.radius;
};

/** Waypoints from `from` to `to`, through the clearing (HOME). */
export function route(from, to) {
  const pts = [from];
  // Leave a raised spot across its top first, then down to the ground
  if (from[1] > 0.5) {
    const out = towards(from, HOME, APPROACH);
    pts.push([out[0], from[1], out[2]], [out[0], 0, out[2]]);
  }
  pts.push([HOME[0], 0, HOME[2]]);
  if (to[1] > 0.5) {
    const up = towards(to, HOME, APPROACH);
    pts.push([up[0], 0, up[2]], [up[0], to[1], up[2]]);
  }
  pts.push(to);
  return pts;
}

/** The point `dist` from `p` towards `q` (horizontally). */
function towards(p, q, dist) {
  const dx = q[0] - p[0];
  const dz = q[2] - p[2];
  const d = Math.hypot(dx, dz) || 1;
  return [p[0] + (dx / d) * dist, p[1], p[2] + (dz / d) * dist];
}

/** Positions to send, one per state message, walking `from` to `to` (ends exactly at `to`). */
export function walk(from, to, speed = WALK_SPEED, hz = SEND_HZ) {
  const pts = route(from, to);
  const step = speed / hz;
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[2] + (b[2] - a[2]) * t;
      let y = a[1] + (b[1] - a[1]) * t;
      if (overAcid(x, z)) y = Math.max(y, LEAP_HEIGHT);
      out.push([x, y, z].map((v) => Math.round(v * 100) / 100));
    }
  }
  return out;
}
