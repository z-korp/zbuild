import { SHIP_HULL } from '../shared/level.js';
import { MAZE, ENTRANCE, EXIT_POINT, cellAt, cellCenter } from '../shared/maze.js';

// Night creature, simulated on the server: dormant by day in the deepest cell of the facility,
// wanders the maze after nightfall, chases players it can reach within a few cells, and catches
// them on contact (they drop what they carry and wake up back in the ship). Inside the facility
// it follows shortest paths on the maze's cell graph; outside it steers straight, sliding along
// walls. The ship is a safe zone.

const NIGHT_FROM = 0.5; // share of the round after which it wakes up
const WANDER_SPEED = 1.4; // m/s
const CHASE_SPEED = 3.0; // slightly under a sprint (3.16 m/s) so a running player can escape
const SIGHT_CELLS = 4; // inside: notices players this many cells away along the corridors
const SIGHT = 11; // outside (and from the entrance): straight-line range
const LEASH = 14; // stops chasing outside once this far from the entrance
const CATCH = 0.9; // m
// Flashlight: holding it in a beam stuns it; it flees for a moment, then ignores light for a while
const BEAM_RANGE = 12; // m
const BEAM_COS = Math.cos((18 * Math.PI) / 180); // half-angle of the effective beam
const STUN_MS = 2500;
const FLEE_SPEED = 2.4;
const STUN_IMMUNE_MS = 5000;
const EYE = 1.45;
const BODY = 1.2;
const RADIUS = 0.35;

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
const SIDE_FAN = [35, 70, 90, 110, 150].map((d) => (d * Math.PI) / 180);
const N = MAZE.cols * MAZE.rows;

export class Monster {
  constructor(ship, maze) {
    this.ship = ship;
    this.setMaze(maze);
  }

  /** New facility layout (each round): rebuild obstacles and go back to sleep. */
  setMaze(maze) {
    this.maze = maze;
    this.obstacles = [...maze.walls, ...SHIP_HULL].map((b) => ({
      minX: b.min[0] - RADIUS,
      maxX: b.max[0] + RADIUS,
      minZ: b.min[2] - RADIUS,
      maxZ: b.max[2] + RADIUS,
    }));
    this.reset();
  }

  reset() {
    this.p = [...this.maze.monsterStart];
    this.yaw = 0;
    this.state = 'dormant';
    this.waypoint = null;
    this.side = null;
    this.stunnedUntil = 0;
    this.immuneUntil = 0;
    this.fleeFrom = null;
  }

  blocked([x, , z]) {
    return this.obstacles.some((o) => x > o.minX && x < o.maxX && z > o.minZ && z < o.maxZ);
  }

  inShip(p) {
    const s = this.ship;
    return p[0] > s.minX - 0.5 && p[0] < s.maxX + 0.5 && p[2] > s.minZ - 0.5 && p[2] < s.maxZ + 0.5;
  }

  public() {
    return { p: this.p.map((v) => Math.round(v * 100) / 100), yaw: +this.yaw.toFixed(3), state: this.state };
  }

  /** Corridor distance in cells between two cells, -1 if unreachable. */
  cells(a, b) {
    return this.maze.dist[a * N + b];
  }

  /** Where to head next to reach `goal`, through the maze's corridors and its single entrance. */
  steerPoint(goal) {
    const from = cellAt(this.p);
    const to = cellAt(goal);
    if (from >= 0 && to >= 0) {
      const ahead = from === to ? goal : cellCenter(this.maze.next[from * N + to]);
      // Coming in off-centre, a straight line to the next cell can clip a wall corner: re-centre first
      return this.clear(ahead) ? ahead : cellCenter(from);
    }
    if (from >= 0) return from === ENTRANCE ? EXIT_POINT : cellCenter(this.maze.next[from * N + ENTRANCE]);
    if (to >= 0) return dist2(this.p, EXIT_POINT) < 0.8 ? cellCenter(ENTRANCE) : EXIT_POINT;
    return goal;
  }

  /** Is the straight segment from here to `p` free of walls? */
  clear(p) {
    const d = dist2(this.p, p);
    const steps = Math.ceil(d / 0.2);
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      if (this.blocked([this.p[0] + (p[0] - this.p[0]) * t, 0, this.p[2] + (p[2] - this.p[2]) * t])) return false;
    }
    return true;
  }

  /** Can it notice player `pl` from where it stands? */
  sees(pl) {
    const from = cellAt(this.p);
    const at = cellAt(pl.p);
    if (from >= 0 && at >= 0) {
      const d = this.cells(from, at);
      return d >= 0 && d <= SIGHT_CELLS;
    }
    // Across the entrance, or both outside: straight line, but not too far from the facility
    if (from >= 0 && from !== ENTRANCE) return false;
    return dist2(this.p, pl.p) < SIGHT && dist2(pl.p, EXIT_POINT) < LEASH;
  }

  /** Step towards `target` at `speed`, sliding along walls when the direct heading is blocked. */
  move(target, speed, dt) {
    const dx = target[0] - this.p[0];
    const dz = target[2] - this.p[2];
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) return true;
    const step = Math.min(d, speed * dt);
    const heading = Math.atan2(dx, dz);
    const side = this.side ?? 1;
    const order = [0, ...SIDE_FAN.map((o) => o * side), ...SIDE_FAN.map((o) => -o * side)];
    for (const off of order) {
      const a = heading + off;
      const next = [this.p[0] + Math.sin(a) * step, 0, this.p[2] + Math.cos(a) * step];
      if (this.blocked(next) || this.inShip(next)) continue;
      this.p = next;
      this.yaw = a;
      if (off === 0) this.side = null;
      else this.side ??= Math.sign(off);
      return true;
    }
    return false;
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
      // Back off from whoever lit it, along the corridors when inside
      this.state = 'stunned';
      const from = cellAt(this.p);
      let away;
      if (from >= 0) {
        const options = [from, ...this.maze.links[from]].map(cellCenter);
        away = options.reduce((best, c) => (dist2(c, this.fleeFrom) > dist2(best, this.fleeFrom) ? c : best));
      } else {
        const dx = this.p[0] - this.fleeFrom[0];
        const dz = this.p[2] - this.fleeFrom[2];
        const d = Math.hypot(dx, dz) || 1;
        away = [this.p[0] + dx / d, 0, this.p[2] + dz / d];
      }
      this.move(away, FLEE_SPEED, dt);
      this.yaw = Math.atan2(this.fleeFrom[0] - this.p[0], this.fleeFrom[2] - this.p[2]); // keeps facing the light
      this.waypoint = null;
      return null;
    }

    // Closest player it can notice, outside the ship
    let prey = null;
    let best = Infinity;
    for (const pl of players) {
      if (this.inShip(pl.p) || !this.sees(pl)) continue;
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
      this.waypoint = null;
    } else {
      this.state = 'wander';
      // Wander between random cells of the facility; head back in if it was lured outside
      if (!this.waypoint || dist2(this.p, this.waypoint) < 0.6) this.waypoint = cellCenter(Math.floor(Math.random() * N));
      goal = this.waypoint;
      speed = WANDER_SPEED;
    }

    if (!this.move(this.steerPoint(goal), speed, dt)) this.waypoint = null; // boxed in: pick another target

    if (prey && dist2(this.p, prey.p) < CATCH && Math.abs(prey.p[1] - this.p[1]) < 1.5) {
      this.waypoint = null;
      return prey;
    }
    return null;
  }
}
