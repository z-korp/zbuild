// Deterministic, bounded stone trajectories. The room owns the launch and landing; clients
// replay these same fixed steps from the small launch descriptor, including on reconnect.
import { BLOCKS, CYLINDERS, FOREST_RADIUS, inAcid, inBurrow } from './level.js';
import { body, NEUTRAL } from './physics.js';

export const STONE_RADIUS = 0.35;
export const STONE_STEP = 1 / 120;
const GRAVITY = 12;
const MAX_SECONDS = 6;
const finite3 = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

/** Aim is the only client input: position, power and gravity are authoritative. */
export function stoneLaunch(feet, aim, fx = NEUTRAL) {
  if (!finite3(feet) || !finite3(aim)) return null;
  const length = Math.hypot(...aim);
  if (length < 0.001 || !Number.isFinite(length)) return null;
  const direction = aim.map((v) => v / length);
  direction[1] += 0.5; // a level aim still sails across the acid pool
  const power = 15 / Math.hypot(...direction);
  const scale = inBurrow(feet) ? Math.min(fx?.scale ?? 1, 0.5) : fx?.scale ?? 1;
  const height = Math.max(STONE_RADIUS + 0.02, body({ ...NEUTRAL, scale }).eye - 0.12);
  return { start: [feet[0], feet[1] + height, feet[2]], velocity: direction.map((v) => v * power) };
}

/** Sphere/box contact, including ceilings and a launch already touching a wall. */
function boxContact(p, box) {
  for (let i = 0; i < 3; i++) {
    if (p[i] <= box.min[i] - STONE_RADIUS || p[i] >= box.max[i] + STONE_RADIUS) return null;
  }
  const q = p.map((v, i) => Math.max(box.min[i], Math.min(box.max[i], v)));
  const delta = p.map((v, i) => v - q[i]);
  const distance = Math.hypot(...delta);
  if (distance >= STONE_RADIUS) return null;
  if (distance > 1e-8) return { n: delta.map((v) => v / distance), depth: STONE_RADIUS - distance };
  let face = { depth: Infinity };
  for (let i = 0; i < 3; i++) {
    for (const sign of [-1, 1]) {
      const depth = STONE_RADIUS + (sign < 0 ? p[i] - box.min[i] : box.max[i] - p[i]);
      if (depth < face.depth) {
        const n = [0, 0, 0];
        n[i] = sign;
        face = { n, depth };
      }
    }
  }
  return face;
}

/** Precompute once per throw, never per render frame. At most three stones can fly. */
export function simulateStoneFlight(launch, { blocks = BLOCKS, cylinders = CYLINDERS, radius = FOREST_RADIUS, acid = inAcid } = {}) {
  const p = [...launch.start];
  const v = [...launch.velocity];
  const points = [[...p]];
  let reason = null;
  let settled = false;
  const bounce = ({ n, depth }) => {
    for (let i = 0; i < 3; i++) p[i] += n[i] * (depth + 1e-5);
    const inward = v.reduce((sum, value, i) => sum + value * n[i], 0);
    if (inward >= 0) return;
    const floor = n[1] > 0.7;
    for (let i = 0; i < 3; i++) v[i] -= (1 + (floor ? 0.22 : 0.45)) * inward * n[i];
    if (floor) {
      v[0] *= 0.48;
      v[2] *= 0.48;
      if (Math.abs(inward) < 2) settled = true;
    }
  };
  for (let step = 1; step <= MAX_SECONDS / STONE_STEP; step++) {
    v[1] -= GRAVITY * STONE_STEP;
    for (let i = 0; i < 3; i++) p[i] += v[i] * STONE_STEP;
    // Recover at the edge instead of leaving a stone behind the perimeter's trees.
    if (Math.hypot(p[0], p[2]) > radius - STONE_RADIUS) reason = 'boundary';
    if (p[1] <= STONE_RADIUS && acid([p[0], 0, p[2]])) reason = 'acid';
    if (!reason) {
      for (const b of blocks) {
        const contact = boxContact(p, b);
        if (contact) bounce(contact);
      }
      for (const c of cylinders) {
        if (p[1] - STONE_RADIUS >= c.height || p[1] + STONE_RADIUS <= 0) continue;
        const dx = p[0] - c.x, dz = p[2] - c.z;
        if (dx * dx + dz * dz >= (c.radius + STONE_RADIUS) ** 2) continue;
        const distance = Math.hypot(dx, dz);
        const topDepth = c.height + STONE_RADIUS - p[1];
        const sideDepth = c.radius + STONE_RADIUS - distance;
        if (topDepth < sideDepth) bounce({ n: [0, 1, 0], depth: topDepth });
        else bounce({ n: distance > 1e-8 ? [dx / distance, 0, dz / distance] : [1, 0, 0], depth: sideDepth });
      }
      if (p[1] < STONE_RADIUS) bounce({ n: [0, 1, 0], depth: STONE_RADIUS - p[1] });
      if (settled && p[1] - STONE_RADIUS > 1.2) reason = 'perch'; // no stones stranded atop trees/arch
      // A collision can push a resting stone into acid or across the forest edge.
      if (settled && acid([p[0], p[1] - STONE_RADIUS, p[2]])) reason = 'acid';
      if (Math.hypot(p[0], p[2]) > radius - STONE_RADIUS) reason = 'boundary';
    }
    points.push([...p]);
    if (reason || settled) break;
  }
  if (!reason && !settled) reason = 'perch'; // bounded recovery for any awkward collider corner
  return { points, duration: (points.length - 1) * STONE_STEP, reason,
    landing: [p[0], Math.max(0, p[1] - STONE_RADIUS), p[2]] };
}

/** Interpolated centre, with no simulation drift between clients or frame rates. */
export function stonePosition(flight, seconds) {
  const frame = Math.max(0, Math.min(flight.points.length - 1, seconds / STONE_STEP));
  const i = Math.floor(frame);
  const a = flight.points[i], b = flight.points[Math.min(i + 1, flight.points.length - 1)];
  return a.map((v, axis) => v + (b[axis] - v) * (frame - i));
}
