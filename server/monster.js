// Night creature, simulated on the server: dormant by day, wanders after nightfall, chases the
// closest player outside the ship, and catches them on contact (they drop what they carry and
// wake up back in the ship). No navmesh yet: it walks straight lines on the open sandbox.

const NIGHT_FROM = 0.5; // share of the round after which it wakes up
const WANDER_SPEED = 1.4; // m/s
const CHASE_SPEED = 3.0; // slightly under a sprint (3.16 m/s) so a running player can escape
const SIGHT = 11; // m
const CATCH = 0.9; // m
const ARENA = 24; // wander waypoints within this radius

const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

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
      const next = [this.p[0] + (dx / d) * step, 0, this.p[2] + (dz / d) * step];
      if (!this.inShip(next)) this.p = next; // the ship is a safe zone
      this.yaw = Math.atan2(dx, dz);
    }

    if (prey && dist2(this.p, prey.p) < CATCH) {
      this.waypoint = null;
      return prey;
    }
    return null;
  }
}
