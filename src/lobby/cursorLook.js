// Lobby gaze in radians: positive yaw looks screen-right, positive pitch looks up.
export const MAX_LOOK_YAW = 40 * Math.PI / 180;
export const MAX_LOOK_PITCH = 24 * Math.PI / 180;

const clamp = (n) => Math.max(-1, Math.min(1, n));

/** Map CSS-pixel cursor offsets from each projected head, independent of resolution. */
export function cursorLookAngles(pointer, head, viewport, out = { yaw: 0, pitch: 0 }) {
  out.yaw = out.pitch = 0;
  if (!pointer || !head || !viewport || viewport.width <= 0 || viewport.height <= 0) return out;
  if (![pointer.x, pointer.y, head.x, head.y, viewport.width, viewport.height].every(Number.isFinite)) return out;
  out.yaw = clamp((pointer.x - head.x) / Math.max(1, viewport.width * 0.45)) * MAX_LOOK_YAW;
  out.pitch = clamp((head.y - pointer.y) / Math.max(1, viewport.height * 0.45)) * MAX_LOOK_PITCH;
  return out;
}

/** Exponential damping has the same response at 20, 60 or 144 fps and never overshoots. */
export function dampLookAngle(current, target, dt) {
  if (!Number.isFinite(current)) current = 0;
  if (!Number.isFinite(target)) target = 0;
  if (!Number.isFinite(dt) || dt <= 0) return current;
  return current + (target - current) * -Math.expm1(-10 * dt);
}
