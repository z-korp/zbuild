// How a potion effect changes the player's body, shared by the client (movement) and the
// server (checking at grimoire draw time that every potion goal is reachable by some recipe).
// Plain JS, no three.js.

import { BLOCKS, BURROW, CYLINDERS, FOREST_RADIUS, inBurrow, inBurrowClearance } from './level.js';

/** Unaffected player: units are meters, seconds, m/s. */
export const BASE = {
  height: 1.6,
  eye: 1.26, // true Mushy eye level right under the mushroom cap (matches 3P Mushy eyes)
  radius: 0.3,
  step: 0.35,
  jumpSpeed: 4.5,
  gravity: 14,
  walkSpeed: 2.4, // brisk Night Forest clearing & foraging walk speed (m/s)
  runSpeed: 4.6, // brisk Night Forest sprint speed (m/s)
  groundAccel: 14, // crisp grounded horizontal steering rate (1/s)
  airAccel: 10.2, // ~0.73x ground responsiveness for smooth Peak/arcade mid-air steering
  airDrag: 0.45, // whisper-light drag when releasing keys mid-air to preserve jump momentum
  jumpBufferSec: 0.1, // 100 ms buffer for a fresh Space press just before touchdown
  coyoteSec: 0.1, // 100 ms coyote grace after stepping off a ledge
};

/** No potion: every factor at 1. */
export const NEUTRAL = Object.freeze({ scale: 1, gravity: 1, speed: 1 });

// External horizontal velocity is separate from steering so holding W cannot erase a hit.
// Its finite exponential tail travels 4.45 m at 10 m/s; gravity handles the small hop.
export const KNOCKBACK_SECONDS = 1.1;
export const KNOCKBACK_DRAG = 2;
export const knockbackDistance = (speed, seconds = KNOCKBACK_SECONDS) => speed * (1 - Math.exp(-KNOCKBACK_DRAG * seconds)) / KNOCKBACK_DRAG;
export const createKnockback = () => ({ x: 0, z: 0, remaining: 0 });
export function applyKnockback(state, hit) {
  state.x = hit.vx;
  state.z = hit.vz;
  state.remaining = KNOCKBACK_SECONDS;
}
/** Integrate external velocity exactly, independent of render rate, returning displacement. */
export function stepKnockback(state, dt) {
  const step = Math.min(Math.max(0, dt), state.remaining);
  const k = knockbackDistance(1, step);
  const move = { x: state.x * k, z: state.z * k };
  state.remaining = Math.max(0, state.remaining - step);
  const decay = state.remaining > 1e-6 ? Math.exp(-KNOCKBACK_DRAG * step) : 0;
  state.x *= decay;
  state.z *= decay;
  return move;
}

/**
 * Body of a player under `fx`. A giant has longer legs: it steps higher, jumps higher and
 * runs faster (by sqrt(scale), so a jump's height grows linearly with the body).
 * @param {{ scale: number, gravity: number, speed: number }} fx
 */
export function body(fx = NEUTRAL) {
  const legs = Math.sqrt(fx.scale);
  return {
    height: BASE.height * fx.scale,
    eye: BASE.eye * fx.scale,
    radius: BASE.radius * Math.min(fx.scale, 1.5),
    step: BASE.step * fx.scale,
    jumpSpeed: BASE.jumpSpeed * legs,
    gravity: BASE.gravity * fx.gravity,
    moveFactor: fx.speed * legs,
  };
}

/**
 * Advance horizontal velocity (`vel.x`, `vel.z`).
 * Grounded: snappy full steering toward `wish`.
 * Mid-air: crisp arcade air steering (~73% of ground responsiveness) whenever directional
 * input is held (`wish` non-zero), while releasing keys preserves natural momentum cleanly.
 * Works identically under normal gravity, Low Gravity, Giant, and Tiny potions.
 */
export function stepHorizontalVelocity(vel, wish, grounded, dt) {
  if (dt <= 0) return vel;
  if (grounded) {
    const k = 1 - Math.exp(-BASE.groundAccel * dt);
    vel.x += (wish.x - vel.x) * k;
    vel.z += (wish.z - vel.z) * k;
    return vel;
  }
  const wishSq = wish.x * wish.x + wish.z * wish.z;
  if (wishSq > 1e-6) {
    const k = 1 - Math.exp(-BASE.airAccel * dt);
    vel.x += (wish.x - vel.x) * k;
    vel.z += (wish.z - vel.z) * k;
  } else if (BASE.airDrag > 0) {
    const keep = Math.exp(-BASE.airDrag * dt);
    vel.x *= keep;
    vel.z *= keep;
  }
  return vel;
}

/** Create mutable state for strictly edge-triggered jumping (no auto-jump when holding Space). */
export function createJumpState() {
  return {
    prevHeld: false,
    bufferTimer: 0,
    coyoteTimer: 0,
  };
}

/**
 * Strictly edge-triggered jump with ~100 ms fresh-press buffer and ~100 ms coyote time.
 * Holding `jumpHeld = true` across a landing NEVER auto-jumps; the player must release
 * (`jumpHeld = false`) and press again (`jumpHeld = true`) for the next jump.
 * @returns {boolean} true on the exact frame a jump should launch
 */
export function stepJump(state, jumpHeld, grounded, dt) {
  const safeDt = Math.max(dt, 0);
  const held = !!jumpHeld;
  const freshPress = held && !state.prevHeld;
  state.prevHeld = held;

  if (freshPress) {
    state.bufferTimer = BASE.jumpBufferSec;
  } else if (state.bufferTimer > 0) {
    state.bufferTimer = Math.max(0, state.bufferTimer - safeDt);
  }

  if (grounded) {
    state.coyoteTimer = BASE.coyoteSec;
  } else if (state.coyoteTimer > 0) {
    state.coyoteTimer = Math.max(0, state.coyoteTimer - safeDt);
  }

  if (state.bufferTimer > 0 && state.coyoteTimer > 0) {
    state.bufferTimer = 0;
    state.coyoteTimer = 0;
    return true;
  }
  return false;
}

/** What a running jump under `fx` can clear: standing height, ledge height, gap width. */
export function reach(fx = NEUTRAL) {
  const b = body(fx);
  const airTime = (2 * b.jumpSpeed) / b.gravity;
  return {
    height: b.height,
    climb: (b.jumpSpeed * b.jumpSpeed) / (2 * b.gravity) + b.step,
    leap: BASE.runSpeed * b.moveFactor * airTime,
  };
}

/**
 * Maximum body scale retained while exiting the Narrow Burrow after Tiny expires
 * (height = 0.88 m < 0.95 m tunnel roof, radius = 0.165 m).
 */
export const BURROW_EXIT_SCALE = 0.55;

/**
 * Horizontal clearance radius beyond the tunnel mouth required before restoring full standing
 * size (slightly exceeds BASE.radius so growing back has zero overlap with the roof collider).
 */
export const BURROW_CLEARANCE_RADIUS = BASE.radius + 0.04;

/** Create mutable state tracking whether a player is inside the Narrow Burrow and deferring resize. */
export function createBurrowState() {
  return {
    inside: false,
    crouchScale: BURROW_EXIT_SCALE,
    deferred: false,
  };
}

/** Reset burrow state after a teleport (spawn, home, round restart, server correction). */
export function resetBurrowState(state, pos) {
  const p = Array.isArray(pos) ? pos : [pos.x, pos.y, pos.z];
  state.inside = inBurrow(p);
  state.crouchScale = BURROW_EXIT_SCALE;
  state.deferred = false;
  return state;
}

/**
 * Resolve the player's effective physical effect (`{ scale, gravity, speed }`) at feet `pos`
 * given active potion effect `fx`.
 *
 * When a player entered the Narrow Burrow (low tunnel or closed chamber behind it) while small
 * and their Tiny effect expires (or is replaced by a taller effect) before they step clear of the
 * tunnel mouth, restoring full standing size is deferred until they exit (`!inBurrowClearance`).
 * Gravity and speed reflect `fx` immediately; only `scale` stays capped so the player can walk
 * straight back out (carrying the burrow stone) and smoothly return to normal size once clear.
 *
 * A player who was NOT already inside the burrow never activates deferral and cannot enter.
 *
 * @param {ReturnType<typeof createBurrowState>} state
 * @param {number[] | { x: number, y: number, z: number }} pos
 * @param {{ scale: number, gravity: number, speed: number }} [fx]
 */
export function stepBurrowBody(state, pos, fx = NEUTRAL) {
  const p = Array.isArray(pos) ? pos : [pos.x, pos.y, pos.z];
  const wasDeferred = state.deferred;

  if (inBurrow(p)) {
    state.inside = true;
  } else if (state.inside && !inBurrowClearance(p, BURROW_CLEARANCE_RADIUS)) {
    state.inside = false;
  }

  const target = fx ?? NEUTRAL;
  const targetScale = target.scale ?? NEUTRAL.scale;
  if (state.inside && targetScale <= BURROW_EXIT_SCALE) {
    state.crouchScale = targetScale;
  }

  const maxSafeScale = Math.min(state.crouchScale, BURROW_EXIT_SCALE);
  const needsDefer = state.inside && BASE.height * targetScale > BURROW.roof.min[1] - 0.06;
  state.deferred = needsDefer;

  const effectiveScale = needsDefer ? maxSafeScale : targetScale;
  if (!state.inside) {
    state.crouchScale = BURROW_EXIT_SCALE;
  }

  return {
    fx: effectiveScale === targetScale ? target : { scale: effectiveScale, gravity: target.gravity ?? 1, speed: target.speed ?? 1 },
    deferred: needsDefer,
    justDeferred: needsDefer && !wasDeferred,
    justRestored: !needsDefer && wasDeferred,
  };
}

/**
 * Push a vertical capsule (feet at mutable `pos` `{ x, y, z }`) out of level `blocks`,
 * `cylinders`, and circular `forestRadius`, clamping upward jumps against overhead ceilings
 * (`b.min[1] > 0`) and refusing to wedge a capsule sideways into adjacent walls.
 *
 * @returns {{ ground: number, ceilingHit: boolean }}
 */
export function resolveLevelCollision(
  pos,
  radius,
  height,
  step,
  blocks = BLOCKS,
  cylinders = CYLINDERS,
  forestRadius = FOREST_RADIUS
) {
  let ground = 0;
  let ceilingHit = false;

  for (const b of blocks) {
    if (pos.y >= b.max[1] - step) {
      if (pos.x > b.min[0] && pos.x < b.max[0] && pos.z > b.min[2] && pos.z < b.max[2]) {
        ground = Math.max(ground, b.max[1]);
      }
      continue;
    }

    const overlapsVertically = pos.y < b.max[1] && pos.y + height > b.min[1];
    if (!overlapsVertically) continue;

    // Overhead ceiling (e.g., Narrow Burrow tunnel roof where b.min[1] > 0):
    // if the capsule fits underneath and jumped up into it, clamp vertical height (head bonk)
    // instead of ejecting the player sideways into a tunnel wall.
    if (b.min[1] > 0 && height <= b.min[1] && pos.y < b.min[1]) {
      const underX = pos.x > b.min[0] - radius && pos.x < b.max[0] + radius;
      const underZ = pos.z > b.min[2] - radius && pos.z < b.max[2] + radius;
      if (underX && underZ) {
        const clampedY = Math.max(0, b.min[1] - height);
        if (pos.y > clampedY) {
          pos.y = clampedY;
          ceilingHit = true;
        }
        continue;
      }
    }

    const cx = Math.max(b.min[0], Math.min(b.max[0], pos.x));
    const cz = Math.max(b.min[2], Math.min(b.max[2], pos.z));
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const d = Math.hypot(dx, dz);
    if (d >= radius) continue;

    if (d > 1e-6) {
      pos.x += (dx / d) * (radius - d);
      pos.z += (dz / d) * (radius - d);
    } else {
      // Safety guard: centre is strictly inside this box's XZ footprint.
      // Never push sideways into an adjacent solid wall (such as the burrow's side walls),
      // and for overhead roofs prefer escaping outward toward the clearing/mouth.
      const candidates = [
        [b.min[0] - radius - pos.x, 0],
        [b.max[0] + radius - pos.x, 0],
        [0, b.min[2] - radius - pos.z],
        [0, b.max[2] + radius - pos.z],
      ];
      const unobstructed = candidates.filter(([ex, ez]) => {
        const nx = pos.x + ex;
        const nz = pos.z + ez;
        return !blocks.some(
          (other) =>
            other !== b &&
            pos.y < other.max[1] - step &&
            pos.y + height > other.min[1] &&
            nx > other.min[0] - radius + 1e-4 &&
            nx < other.max[0] + radius - 1e-4 &&
            nz > other.min[2] - radius + 1e-4 &&
            nz < other.max[2] + radius - 1e-4
        );
      });
      const pool = unobstructed.length ? unobstructed : candidates;
      if (b.min[1] > 0 && unobstructed.length > 1) {
        pool.sort((a, c) => {
          const aOut = a[0] * BURROW.exitDir[0] + a[1] * BURROW.exitDir[2];
          const cOut = c[0] * BURROW.exitDir[0] + c[1] * BURROW.exitDir[2];
          if ((aOut > 0) !== (cOut > 0)) return cOut - aOut;
          return Math.hypot(...a) - Math.hypot(...c);
        });
      } else {
        pool.sort((a, c) => Math.hypot(...a) - Math.hypot(...c));
      }
      pos.x += pool[0][0];
      pos.z += pool[0][1];
    }
  }

  for (const c of cylinders) {
    const dx = pos.x - c.x;
    const dz = pos.z - c.z;
    const d = Math.hypot(dx, dz);
    if (pos.y >= c.height - step) {
      if (d < c.radius) ground = Math.max(ground, c.height);
      continue;
    }
    if (pos.y + height <= 0 || d >= c.radius + radius) continue;
    const push = (c.radius + radius - d) / (d > 1e-6 ? d : 1);
    if (d > 1e-6) {
      pos.x += dx * push;
      pos.z += dz * push;
    } else {
      pos.z += c.radius + radius;
    }
  }

  const maxR = forestRadius - radius;
  const dist = Math.hypot(pos.x, pos.z);
  if (dist > maxR && dist > 1e-6) {
    const scale = maxR / dist;
    pos.x *= scale;
    pos.z *= scale;
  }

  return { ground, ceilingHit };
}
