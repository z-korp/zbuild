// How a potion effect changes the player's body, shared by the client (movement) and the
// server (checking at grimoire draw time that every obstacle can be beaten by some recipe).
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
