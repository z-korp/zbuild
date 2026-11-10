import * as THREE from 'three/webgpu';
import { PROPS, SHIP_HULL, SHIP_FLOORS } from '../shared/level.js';

// Prototype props for the sandbox (Unity-style blockout, layout in shared/level.js) and their
// box colliders.

const PALETTE = {
  orange: 0xff8a3d,
  grey: 0x9aa3ad,
  dark: 0x4a5059,
  blue: 0x4f7cff,
  white: 0xf2f2f2,
};

const materials = Object.fromEntries(
  Object.entries(PALETTE).map(([k, c]) => [k, new THREE.MeshStandardNodeMaterial({ color: c, roughness: 0.75 })])
);

/** Axis-aligned boxes the player collides with and can stand on. */
export const colliders = [];

/** Scannable prop meshes with a display name in `userData.label`. */
export const propMeshes = [];

function add(scene, mesh, prop) {
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  mesh.updateMatrixWorld();
  colliders.push(new THREE.Box3().setFromObject(mesh)); // box approximation is enough for rounds
  mesh.userData.label = prop.label;
  propMeshes.push(mesh);
}

/** Build the meshes and colliders for shared/level.js. */
export function createProps(scene) {
  // Ship hull and hold floor: colliders only, the ship model is drawn by LootView
  for (const b of [...SHIP_HULL, ...SHIP_FLOORS]) {
    colliders.push(new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)));
  }
  for (const p of PROPS) {
    if (p.kind === 'box') {
      const [w, h, d] = p.size;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), materials[p.color]);
      mesh.position.set(p.pos[0], p.pos[1] + h / 2, p.pos[2]);
      add(scene, mesh, p);
    } else if (p.kind === 'cylinder') {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(p.radius, p.radius, p.height, 24), materials[p.color]);
      mesh.position.set(p.pos[0], p.height / 2, p.pos[1]);
      add(scene, mesh, p);
    } else if (p.kind === 'sphere') {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(p.radius, 32, 16), materials[p.color]);
      mesh.position.set(p.pos[0], p.radius, p.pos[1]);
      add(scene, mesh, p);
    }
  }
}

/**
 * Push a vertical capsule (feet at `pos`) out of the props and return the ground height under it.
 * Boxes whose top is within `step` of the feet are walkable (stairs) instead of blocking.
 */
export function collideProps(pos, radius, height, step) {
  let ground = 0;
  for (const b of colliders) {
    const overlapsVertically = pos.y < b.max.y && pos.y + height > b.min.y;
    if (pos.y >= b.max.y - step) {
      // Standing on / stepping onto it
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
      // Center inside the box: leave through the nearest face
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
  return ground;
}
