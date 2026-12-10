import * as THREE from 'three/webgpu';
import { BLOCKS, CYLINDERS, FOREST_RADIUS } from '../shared/level.js';
import { buildNightForest, walkableGroundHeight } from './forest.js';

// The Night Forest level (shared/level.js): tree/rock/cauldron colliders, circular forest
// boundary containment, and CC0 InstancedMesh woodland environment (src/forest.js).

/** Axis-aligned boxes the player collides with and can stand on (the portal quest pieces). */
export const colliders = BLOCKS.map(({ min, max }) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)));

/** Build the active level world (Night Forest) into `scene`. */
export function buildWorld(scene, options) {
  return buildNightForest(scene, options);
}

/**
 * Push a vertical capsule (feet at `pos`) out of the colliders and return the ground height
 * under it. Props whose top is within `step` of the feet are walkable instead of blocking.
 */
export function collide(pos, radius, height, step) {
  let ground = 0;
  for (const b of colliders) {
    const overlapsVertically = pos.y < b.max.y && pos.y + height > b.min.y;
    if (pos.y >= b.max.y - step) {
      if (pos.x > b.min.x && pos.x < b.max.x && pos.z > b.min.z && pos.z < b.max.z) ground = Math.max(ground, b.max.y);
      continue;
    }
    if (!overlapsVertically) continue;
    const cx = THREE.MathUtils.clamp(pos.x, b.min.x, b.max.x);
    const cz = THREE.MathUtils.clamp(pos.z, b.min.z, b.max.z);
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const d = Math.hypot(dx, dz);
    if (d >= radius) continue;
    if (d > 1e-6) {
      pos.x += (dx / d) * (radius - d);
      pos.z += (dz / d) * (radius - d);
    } else {
      const exits = [
        [b.min.x - radius - pos.x, 0],
        [b.max.x + radius - pos.x, 0],
        [0, b.min.z - radius - pos.z],
        [0, b.max.z + radius - pos.z],
      ].sort((a, c) => Math.hypot(...a) - Math.hypot(...c));
      pos.x += exits[0][0];
      pos.z += exits[0][1];
    }
  }

  // Round props: cauldron, tree trunks, mossy boulders, and ingredient plinths
  for (const c of CYLINDERS) {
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
    } else pos.z += c.radius + radius;
  }

  // Smooth organic perimeter boundary against the dense outer pine treeline
  const maxR = FOREST_RADIUS - radius;
  const dist = Math.hypot(pos.x, pos.z);
  if (dist > maxR && dist > 1e-6) {
    const scale = maxR / dist;
    pos.x *= scale;
    pos.z *= scale;
  }

  return Math.max(ground, walkableGroundHeight(pos.x, pos.z));
}
