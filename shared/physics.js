// How a potion effect changes the player's body, shared by the client (movement) and the
// server (checking at grimoire draw time that every potion goal is reachable by some recipe).
// Plain JS, no three.js.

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
