export const cameraFrames = { "4:3": 4 / 3, "16:9": 16 / 9, "3:2": 3 / 2, "1:1": 1, "3:4": 3 / 4 };

export function makeRenderCamera(position, target) {
  return { position: { ...position }, target: { ...target }, height: 1.55, targetHeight: 1.55, fov: 60, frame: "4:3", ceiling: true };
}

export function validRenderCamera(camera) {
  const number = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
  const point = (p) => p && number(p.x, -500, 500) && number(p.y, -500, 500);
  return !!camera && point(camera.position) && point(camera.target)
    && Math.hypot(camera.position.x - camera.target.x, camera.position.y - camera.target.y) >= 0.1
    && number(camera.height, 0.2, 10) && number(camera.targetHeight, 0.2, 10)
    && number(camera.fov, 20, 100) && Object.hasOwn(cameraFrames, camera.frame)
    && typeof camera.ceiling === "boolean";
}

export function cameraImageSize(frame, longEdge) {
  const aspect = cameraFrames[frame];
  if (!aspect || !Number.isFinite(longEdge) || longEdge <= 0) throw new Error("Invalid camera frame.");
  return aspect >= 1 ? { width: longEdge, height: Math.round(longEdge / aspect) }
    : { width: Math.round(longEdge * aspect), height: longEdge };
}

// Project the actual perspective frame's horizontal edges onto the floor plane.
export function cameraFootprint(camera) {
  const dx = camera.target.x - camera.position.x, dy = camera.target.y - camera.position.y;
  const horizontal = Math.hypot(dx, dy), depth = Math.hypot(horizontal, camera.targetHeight - camera.height);
  const halfWidth = Math.tan(camera.fov * Math.PI / 360) * cameraFrames[camera.frame] * depth;
  const offset = { x: -dy / horizontal * halfWidth, y: dx / horizontal * halfWidth };
  return [camera.position, { x: camera.target.x + offset.x, y: camera.target.y + offset.y }, { x: camera.target.x - offset.x, y: camera.target.y - offset.y }];
}
