import * as THREE from 'three/webgpu';
import { BLOCKS, CYLINDERS, FOREST_RADIUS } from '../shared/level.js';
import { resolveLevelCollision } from '../shared/physics.js';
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
  const { ground } = resolveLevelCollision(pos, radius, height, step, BLOCKS, CYLINDERS, FOREST_RADIUS);
  return Math.max(ground, walkableGroundHeight(pos.x, pos.z));
}
