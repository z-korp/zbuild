import { PROPS, propBounds, SHIP_HULL } from '../shared/level.js';

// Night creature, simulated on the server: dormant by day, wanders after nightfall, chases the
// closest player outside the ship, and catches them on contact (they drop what they carry and
// wake up back in the ship). No navmesh: it steers around the level's props by trying a fan of
// headings around the direct one.

const NIGHT_FROM = 0.5; // share of the round after which it wakes up
const WANDER_SPEED = 1.4; // m/s
const CHASE_SPEED = 3.0; // slightly under a sprint (3.16 m/s) so a running player can escape
const SIGHT = 11; // m
const CATCH = 0.9; // m
const ARENA = 24; // wander waypoints within this radius
// Flashlight: holding it in a beam stuns it; it flees for a moment, then ignores light for a while
const BEAM_RANGE = 12; // m
const BEAM_COS = Math.cos((18 * Math.PI) / 180); // half-angle of the effective beam
const STUN_MS = 2500;
const FLEE_SPEED = 2.4;
const STUN_IMMUNE_MS = 5000;
const EYE = 1.45;
const BODY = 1.2;

/** Is `monster` inside the flashlight cone of player `pl` (yaw/pitch of their camera)? */
function inBeam(pl, m) {
  if (!pl.light || pl.item !== 'flashlight') return false;
  const dir = [Math.sin(pl.yaw) * Math.cos(pl.pitch), Math.sin(pl.pitch), Math.cos(pl.yaw) * Math.cos(pl.pitch)];
  const to = [m[0] - pl.p[0], BODY - (pl.p[1] + EYE), m[2] - pl.p[2]];
  const d = Math.hypot(...to);
  if (d > BEAM_RANGE || d < 1e-3) return false;
  return (dir[0] * to[0] + dir[1] * to[1] + dir[2] * to[2]) / d > BEAM_COS;
}

const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

const RADIUS = 0.35;
const OBSTACLES = [...PROPS.map(propBounds), ...SHIP_HULL]
  .filter((b) => b.min[1] < 1.6) // anything it would walk into
  .map((b) => ({ minX: b.min[0] - RADIUS, maxX: b.max[0] + RADIUS, minZ: b.min[2] - RADIUS, maxZ: b.max[2] + RADIUS }));
const blocked = ([x, , z]) => OBSTACLES.some((o) => x > o.minX && x < o.maxX && z > o.minZ && z < o.maxZ);
const SIDE_FAN = [35, 70, 90, 110, 150].map((d) => (d * Math.PI) / 180);

export class Monster {
  constructor(ship) {
    this.ship = ship;
    this.reset();
  }

  reset() {
    this.p = [0, 0, -22];
    this.yaw = 0;
    this.state = 'dormant';
    this.waypoint = null;
    this.target = null;
    this.side = null;
    this.stunnedUntil = 0;
    this.immuneUntil = 0;
    this.fleeFrom = null;
  }

  inShip(p) {
    const s = this.ship;
    return p[0] > s.minX - 0.5 && p[0] < s.maxX + 0.5 && p[2] > s.minZ - 0.5 && p[2] < s.maxZ + 0.5;
  }

  public() {
    return { p: this.p.map((v) => Math.round(v * 100) / 100), yaw: +this.yaw.toFixed(3), state: this.state };
  }

  /**
   * @param {number} dt seconds
   * @param {number} roundProgress 0..1
   * @param {Iterable<{ id: number, p: number[] }>} players
   * @returns {object | null} the player caught this tick
   */
  update(dt, roundProgress, players) {
    if (roundProgress < NIGHT_FROM) {
      if (this.state !== 'dormant') this.reset();
      return null;
    }
    if (this.state === 'dormant') this.state = 'wander';

    const now = Date.now();
    if (now > this.immuneUntil && now > this.stunnedUntil) {
      for (const pl of players) {
        if (!inBeam(pl, this.p)) continue;
        this.stunnedUntil = now + STUN_MS;
        this.immuneUntil = this.stunnedUntil + STUN_IMMUNE_MS;
        this.fleeFrom = [...pl.p];
        break;
      }
    }
    if (now < this.stunnedUntil) {
      // Flee straight away from whoever lit it
      this.state = 'stunned';
      const dx = this.p[0] - this.fleeFrom[0];
      const dz = this.p[2] - this.fleeFrom[2];
      const d = Math.hypot(dx, dz) || 1;
      const next = [this.p[0] + (dx / d) * FLEE_SPEED * dt, 0, this.p[2] + (dz / d) * FLEE_SPEED * dt];
      if (!this.inShip(next) && Math.hypot(next[0], next[2]) < ARENA + 6) this.p = next;
      this.yaw = Math.atan2(-dx, -dz); // keeps facing the light while backing off
      this.waypoint = null;
      return null;
    }

    // Closest visible player outside the ship
    let prey = null;
    let best = SIGHT;
    for (const pl of players) {
      if (this.inShip(pl.p)) continue;
      const d = dist2(this.p, pl.p);
      if (d < best) {
        best = d;
        prey = pl;
      }
    }

    let goal;
    let speed;
    if (prey) {
      this.state = 'chase';
      goal = prey.p;
      speed = CHASE_SPEED;
    } else {
      this.state = 'wander';
      if (!this.waypoint || dist2(this.p, this.waypoint) < 1) {
        const a = Math.random() * Math.PI * 2;
        const r = 6 + Math.random() * (ARENA - 6);
        this.waypoint = [Math.cos(a) * r, 0, Math.sin(a) * r - 4];
      }
      goal = this.waypoint;
      speed = WANDER_SPEED;
    }

    const dx = goal[0] - this.p[0];
    const dz = goal[2] - this.p[2];
    const d = Math.hypot(dx, dz);
    if (d > 1e-3) {
      const step = Math.min(d, speed * dt);
      const heading = Math.atan2(dx, dz);
      let moved = false;
      // Wall-following: once blocked, keep turning the same way until the direct heading is free,
      // otherwise it dithers left/right against walls
      const side = this.side ?? 1;
      const order = [0, ...SIDE_FAN.map((o) => o * side), ...SIDE_FAN.map((o) => -o * side)];
      for (const off of order) {
        const a = heading + off;
        const next = [this.p[0] + Math.sin(a) * step, 0, this.p[2] + Math.cos(a) * step];
        if (blocked(next) || this.inShip(next)) continue; // props block, the ship is a safe zone
        this.p = next;
        this.yaw = a;
        moved = true;
        if (off === 0) this.side = null;
        else this.side ??= Math.sign(off);
        break;
      }
      if (!moved) this.waypoint = null; // boxed in: pick another wander target
    }

    if (prey && dist2(this.p, prey.p) < CATCH) {
      this.waypoint = null;
      return prey;
    }
    return null;
  }
}
