// Server-side movement check (issue #80). Clients simulate their own body and send where they
// stand; the relay no longer takes that on trust. Each claimed position is checked against what
// the player's body (shared/physics.js) could have done since the last accepted one:
//
// - speed: a distance budget that refills at the fastest run the player's effect allows, with
//   a few seconds of headroom so a lag burst (packets held back, then delivered together) passes;
//   a claim beyond the budget is cut short, so a teleport becomes a walk at full speed;
// - acid: the acid ring is crossed in one leap or not at all. The horizontal path flown over the
//   acid in one go may not exceed the effect's leap, and feet landing in the acid are a fall;
// - walls: the path may not go through a quest piece's wall (ledge block, tunnel ridge and roof,
//   burrow chamber) below what the body can step onto, nor under a roof taller than the body;
// - the forest edge bounds the playable area.
//
// Effects change the body (grow, shrink, low gravity, speed), and a client learns of a change a
// moment after the relay: the checks take the most permissive body among the effects of the last
// FX_GRACE_MS. Every tolerance errs towards the honest player; a cheat still gains nothing.

import { BASE, BURROW_CLEARANCE_RADIUS, KNOCKBACK_SECONDS, NEUTRAL, body, reach, knockbackDistance } from '../shared/physics.js';
import { ACID, BLOCKS, FOREST_RADIUS, STONE_SPOTS, inAcid, inBurrow, inBurrowClearance } from '../shared/level.js';

/** An effect's body still counts this long after it changed (the client learns it late). */
export const FX_GRACE_MS = 2_000;
/** Speed allowance over the fastest run: rounding, frame jitter, air steering. */
const SPEED_SLACK = 1.25;
const SPEED_EXTRA = 0.5; // m/s
/** Seconds of full-speed movement a player may bank (a lag burst delivers them at once). */
const BURST_SECONDS = 3;
/** Distance allowed at once after the relay places a player (the first message comes at any time). */
const START_BUDGET = 1; // m
/**
 * After the relay places or corrects a player, positions the client sent before it heard of it
 * are still on their way: for this long, a move that does not check out is dropped quietly.
 */
export const SETTLE_MS = 1_000;
/** Leap allowance over the acid: a run-up from a little higher ground, rounding. */
const LEAP_SLACK = 1.2;
const LEAP_EXTRA = 0.5; // m
/** Segment sampling step (m) for the acid and wall checks. */
const SAMPLE = 0.05;
/**
 * Walls: how far below a box's walkable top the path must be to count (a jump onto it rises
 * this much between two state messages). A player's centre never enters a box's footprint
 * below that (the client keeps its body radius out), so the footprint itself is the test.
 */
const WALL_DROP = 0.3;

const ISLAND_RADIUS = STONE_SPOTS[0].radius;
const ACID_OUTER = ACID.radius - 0.1; // the waterline grace of inAcid()
/** Minimum tiny body height (matches scale clamp 0.4 in shared/grimoire.js) allowed beneath the burrow roof while exiting. */
const BURROW_MIN_EXIT_HEIGHT = BASE.height * 0.4;

const sameFx = (a, b) => a.scale === b.scale && a.gravity === b.gravity && a.speed === b.speed;

/** Horizontal distance from the acid pool's centre is inside the acid ring. */
const overAcid = (x, z) => {
  const d = Math.hypot(x - ACID.x, z - ACID.z);
  return d > ISLAND_RADIUS && d < ACID_OUTER;
};

/**
 * One player's movement as the relay accepts it.
 * `move()` returns the position to keep and a verdict:
 * 'ok' (as claimed), 'clamped' (cut short: too far, too fast), 'blocked' (through a wall: not
 * moved), 'acid' (in the acid, or across it without the leap for it: the caller sends them home),
 * 'settling' (refused, not moved, right after the relay placed them: a stale position in flight).
 */
export class MovementGuard {
  /** @param {number[]} p @param {number} now */
  constructor(p, now) {
    this.history = [];
    this.reset(p, now);
  }

  /**
   * The relay put the player at `p` (spawn, home, a new round): accept it as is. `settle` when the
   * client has not asked for it (a new round, a fall the relay saw): its older positions follow.
   */
  reset(p, now, settle = false) {
    this.p = [...p];
    this.at = now;
    this.settleUntil = settle ? now + SETTLE_MS : now;
    this.budget = START_BUDGET;
    this.acidRun = 0;
    this.knockback = null;
    this.acidImpulse = 0;
    this.burrowExit = inBurrow(p);
  }

  /** Only the relay's authorized hit grants this finite, directional distance budget. */
  grantKnockback({ vx, vy, vz }, now) {
    if (![vx, vy, vz].every(Number.isFinite)) return;
    const speed = Math.hypot(vx, vz);
    if (speed < 1e-6) return;
    const distance = knockbackDistance(speed) + 0.25; // snapshot rounding / in-flight state
    this.knockback = { x: vx / speed, z: vz / speed, budget: distance, until: now + KNOCKBACK_SECONDS * 1000 + 500 };
    // A physical shove can cross acid; acquiring its stone STILL requires the proven potion.
    this.acidImpulse = distance;
  }

  /** The most permissive body among the effects of the last FX_GRACE_MS (and the current one). */
  limits(fx, now) {
    const current = fx ? { scale: fx.scale, gravity: fx.gravity, speed: fx.speed } : NEUTRAL;
    const last = this.history.at(-1);
    if (last && sameFx(last.fx, current)) last.seen = now;
    else this.history.push({ fx: current, seen: now });
    this.history = this.history.filter((h) => h.seen >= now - FX_GRACE_MS);
    let speed = 0;
    let leap = 0;
    let step = 0;
    let height = Infinity;
    for (const { fx: f } of this.history) {
      const b = body(f);
      speed = Math.max(speed, BASE.runSpeed * b.moveFactor);
      leap = Math.max(leap, reach(f).leap);
      step = Math.max(step, b.step);
      height = Math.min(height, b.height);
    }
    return { speed, leap, step, height };
  }

  /**
   * @param {number[]} claim the position the client says it reached
   * @param {{ scale: number, gravity: number, speed: number } | null} fx the player's effect now
   * @param {number} now
   * @returns {{ p: number[], verdict: 'ok' | 'clamped' | 'blocked' | 'acid' | 'settling' }}
   */
  move(claim, fx, now) {
    const result = this.check(claim, fx, now);
    if (result.verdict !== 'ok' && now < this.settleUntil) return { p: this.p, verdict: 'settling' };
    if (result.verdict !== 'blocked' && result.verdict !== 'acid') this.commit(result);
    // Refused: the caller corrects the client, whose positions sent meanwhile are stale too
    if (result.verdict !== 'ok') this.settleUntil = now + SETTLE_MS;
    return { p: result.p, verdict: result.verdict };
  }

  /** Accept a checked move. */
  commit({ p, dist, acidRun, impulseUsed = 0, alignment = 1 }) {
    this.budget = Math.max(0, this.budget - (dist - impulseUsed));
    if (this.knockback && impulseUsed) this.knockback.budget = Math.max(0, this.knockback.budget - impulseUsed / alignment);
    this.acidRun = acidRun;
    this.p = p;
    if (inBurrow(p)) this.burrowExit = true;
    else if (this.burrowExit && !inBurrowClearance(p, BURROW_CLEARANCE_RADIUS)) this.burrowExit = false;
  }

  /** Check a move without accepting it (the budget refills with the time gone by). */
  check(claim, fx, now) {
    const lim = this.limits(fx, now);
    const rate = lim.speed * SPEED_SLACK + SPEED_EXTRA;
    const dt = Math.max(0, now - this.at) / 1000;
    this.at = now;
    this.budget = Math.min(this.budget + rate * dt, rate * BURST_SECONDS);
    if (this.knockback && now > this.knockback.until) this.knockback = null;
    if (!this.knockback && !this.acidRun) this.acidImpulse = 0;

    let target = [...claim];
    let verdict = 'ok';
    // The forest edge: nobody stands beyond the perimeter pines
    const r = Math.hypot(target[0], target[2]);
    if (r > FOREST_RADIUS) {
      target = [(target[0] * FOREST_RADIUS) / r, target[1], (target[2] * FOREST_RADIUS) / r];
      verdict = 'clamped';
    }

    const from = this.p;
    let dist = Math.hypot(target[0] - from[0], target[2] - from[2]);
    const alignment = this.knockback && dist > 0 ? Math.max(0, ((target[0] - from[0]) * this.knockback.x + (target[2] - from[2]) * this.knockback.z) / dist) : 0;
    const impulseAvailable = (this.knockback?.budget ?? 0) * alignment;
    const available = this.budget + impulseAvailable;
    if (dist > available) {
      const k = available / dist;
      target = [from[0] + (target[0] - from[0]) * k, target[1], from[2] + (target[2] - from[2]) * k];
      dist = available;
      verdict = 'clamped';
    }

    // Walk the segment: walls stop the move, a flight over the acid adds up
    const allowBurrowExit = this.burrowExit || inBurrow(from);
    const steps = Math.max(1, Math.ceil(dist / SAMPLE));
    let acidRun = this.acidRun;
    let prev = from;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const q = [from[0] + (target[0] - from[0]) * t, from[1] + (target[1] - from[1]) * t, from[2] + (target[2] - from[2]) * t];
      if (throughWall(q, lim, allowBurrowExit)) return { p: this.p, verdict: 'blocked' };
      const mx = (prev[0] + q[0]) / 2;
      const mz = (prev[2] + q[2]) / 2;
      acidRun = overAcid(mx, mz) ? acidRun + Math.hypot(q[0] - prev[0], q[2] - prev[2]) : 0;
      if (acidRun > lim.leap * LEAP_SLACK + LEAP_EXTRA + this.acidImpulse) return { p: target, verdict: 'acid' };
      prev = q;
    }
    if (inAcid(target)) return { p: target, verdict: 'acid' };
    return { p: target, verdict, dist, acidRun, impulseUsed: Math.min(dist, impulseAvailable), alignment };
  }
}

/** Feet at `q` are inside a quest wall, below what the body can step onto, or under a roof. */
function throughWall(q, lim, allowBurrowExit = false) {
  for (const b of BLOCKS) {
    // Bounds included: the tunnel's roof and walls share their edges, no gap between them
    const inside = q[0] >= b.min[0] && q[0] <= b.max[0] && q[2] >= b.min[2] && q[2] <= b.max[2];
    if (!inside) continue;
    if (q[1] >= b.max[1] - lim.step - WALL_DROP) continue; // on top of it, or stepping up onto it
    // A player who entered the Narrow Burrow while Tiny may still walk back out beneath its low
    // roof (b.min[1] > 0) after Tiny expires, until they step clear of the mouth.
    const height = allowBurrowExit && b.min[1] > 0 ? Math.min(lim.height, BURROW_MIN_EXIT_HEIGHT) : lim.height;
    // Vertical packet slack must not admit a body taller than the tunnel's Tiny threshold.
    if (height <= b.min[1] && q[1] + height * 0.9 <= b.min[1]) continue;
    return true;
  }
  return false;
}
