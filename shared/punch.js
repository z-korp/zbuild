// Room-authoritative fist hits. Used by the WebSocket relay and the offline room.
import { BLOCKS, CYLINDERS } from './level.js';
import { BASE } from './physics.js';

export const PUNCH_COOLDOWN_MS = 750;
export const HIT_RECOVERY_MS = 1100; // a crowd cannot juggle one victim indefinitely
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const scaleOf = (pl, now) => pl.fx && (pl.fx.until == null || pl.fx.until > now) ? clamp(pl.fx.scale, 0.4, 3) : 1;

/** A fist cannot pass through a quest wall, tree trunk, rock or cauldron. */
function obstructed(a, b, y) {
  const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.05));
  for (let i = 0; i <= steps; i++) {
    const x = a[0] + (b[0] - a[0]) * i / steps;
    const z = a[2] + (b[2] - a[2]) * i / steps;
    if (BLOCKS.some(({ min, max }) => x > min[0] && x < max[0] && y > min[1] && y < max[1] && z > min[2] && z < max[2])) return true;
    if (CYLINDERS.some((c) => y < c.height && Math.hypot(x - c.x, z - c.z) < c.radius)) return true;
  }
  return false;
}

/** Mutates only cooldowns; position, inventory and potion/stone permissions stay untouched. */
export function punch(attacker, players, dir, now = Date.now()) {
  if (attacker.through || attacker.hand != null || attacker.stone != null || attacker.belt?.length || attacker.book) return null;
  if (!Array.isArray(dir) || dir.length !== 2 || !dir.every(Number.isFinite)) return null;
  const length = Math.hypot(...dir);
  if (length < 1e-4 || length > 1e4 || now - (attacker.punchAt ?? -Infinity) < PUNCH_COOLDOWN_MS) return null;
  attacker.punchAt = now; // misses cost a swing too
  const [dx, dz] = dir.map((v) => v / length);
  const attackerScale = scaleOf(attacker, now);
  const reach = 2.1 * Math.max(1, attackerScale * 0.85);
  let nearest = null;
  let best = Infinity;
  let contactY = 0;
  for (const target of players) {
    if (target.id === attacker.id || target.through || now < (target.hitUntil ?? 0)) continue;
    const x = target.p[0] - attacker.p[0];
    const z = target.p[2] - attacker.p[2];
    const distance = Math.hypot(x, z);
    if (distance > reach || distance >= best || (distance > 1e-4 && (x * dx + z * dz) / distance <= 0.35)) continue;
    const bottom = Math.max(attacker.p[1], target.p[1]);
    const top = Math.min(attacker.p[1] + BASE.height * attackerScale, target.p[1] + BASE.height * scaleOf(target, now));
    if (bottom > top + 0.25) continue;
    const y = (bottom + top) / 2;
    if (obstructed(attacker.p, target.p, y)) continue;
    nearest = target;
    best = distance;
    contactY = y;
  }
  if (!nearest) return null;
  const power = clamp(attackerScale / scaleOf(nearest, now), 0.4, 2.2);
  nearest.hitUntil = now + HIT_RECOVERY_MS;
  return {
    t: 'knockback', from: attacker.id, to: nearest.id,
    vx: dx * 10 * power, vy: 4.2 * Math.sqrt(power), vz: dz * 10 * power, power,
    p: [nearest.p[0] - dx * 0.2, contactY, nearest.p[2] - dz * 0.2],
  };
}
