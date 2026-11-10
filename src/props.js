import * as THREE from 'three/webgpu';

// Prototype props for the sandbox (Unity-style blockout) and their box colliders.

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

function box(scene, [w, h, d], [x, y, z], color, label = 'Caisse') {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), materials[color]);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  mesh.updateMatrixWorld();
  colliders.push(new THREE.Box3().setFromObject(mesh));
  mesh.userData.label = label;
  propMeshes.push(mesh);
  return mesh;
}

function cylinder(scene, radius, height, [x, z], color) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 24), materials[color]);
  mesh.position.set(x, height / 2, z);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  mesh.updateMatrixWorld();
  colliders.push(new THREE.Box3().setFromObject(mesh)); // box approximation is enough here
  mesh.userData.label = 'Pilier';
  propMeshes.push(mesh);
}

function sphere(scene, radius, [x, z], color) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), materials[color]);
  mesh.position.set(x, radius, z);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  mesh.updateMatrixWorld();
  colliders.push(new THREE.Box3().setFromObject(mesh));
  mesh.userData.label = 'Sphère';
  propMeshes.push(mesh);
}

export function createProps(scene) {
  // Scattered crates of a few sizes
  const crates = [
    [1, [-3, 0, -12], 'orange'],
    [1, [-1.8, 0, -12.4], 'grey'],
    [0.5, [-2.4, 1, -12.1], 'orange'],
    [2, [6, 0, -14], 'grey'],
    [1, [6.4, 2, -14.2], 'orange'],
    [0.5, [3.5, 0, -10], 'blue'],
    [1.5, [-14, 0, 2], 'grey'],
    [1, [-13.6, 1.5, 2.2], 'blue'],
    [1, [14, 0, 4], 'orange'],
    [0.5, [13, 0, 5.2], 'grey'],
  ];
  for (const [s, p, c] of crates) box(scene, [s, s, s], p, c);

  // Stairs up to a platform
  for (let i = 0; i < 6; i++) box(scene, [2, 0.3 * (i + 1), 0.6], [12, 0, -6 - i * 0.6], i % 2 ? 'grey' : 'white', 'Marche');
  box(scene, [4, 1.8, 4], [12, 0, -11.6], 'dark', 'Plateforme');

  // L-shaped walls: a corner to test the flashlight in
  box(scene, [10, 3, 0.4], [-12, 0, -18], 'white', 'Mur');
  box(scene, [0.4, 3, 8], [-16.8, 0, -14.2], 'white', 'Mur');
  box(scene, [0.4, 3, 4], [-7.2, 0, -16.2], 'grey', 'Mur');

  // Pillars and spheres
  cylinder(scene, 0.4, 4, [0, -20], 'grey');
  cylinder(scene, 0.4, 4, [4, -20], 'grey');
  cylinder(scene, 0.4, 4, [-4, -20], 'grey');
  sphere(scene, 0.6, [8, 10], 'blue');
  sphere(scene, 1, [-8, 12], 'orange');
  sphere(scene, 0.35, [2, 13], 'white');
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
