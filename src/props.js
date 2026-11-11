import * as THREE from 'three/webgpu';
import { color, mix, positionWorld, smoothstep, step, fract } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SHIP_HULL, SHIP_FLOORS } from '../shared/level.js';
import { MAZE, generateMaze } from '../shared/maze.js';

// Level geometry and the player's box colliders: the fixed ship hull, plus the procedural
// facility (shared/maze.js) rebuilt whenever the server announces a new seed.

/** Axis-aligned boxes the player collides with and can stand on. */
export const colliders = [];
let staticColliders = 0;

// Concrete walls with a yellow/black hazard band at the bottom
const wallMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
{
  const y = positionWorld.y;
  const stripes = step(0.5, fract(positionWorld.x.add(positionWorld.z).add(y).mul(1.6)));
  const hazard = mix(color(0x1c1c1c), color(0xf2b632), stripes);
  const band = step(y, 0.32);
  const concrete = mix(color(0x6d737b), color(0x8b9199), smoothstep(0.4, 3, y));
  wallMaterial.colorNode = mix(concrete, hazard, band);
}
const floorMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x3d4248, roughness: 0.95 });
const ceilingMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x2c3036, roughness: 0.9 });
const crateMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xc8742e, roughness: 0.8 });
const lampMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x000000, emissive: 0xfff1d6, emissiveIntensity: 2 });

const boxGeometry = ({ min, max }) =>
  new THREE.BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]).translate(
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2
  );
/** Merge boxes into one geometry (never empty, mergeGeometries rejects that). */
const mergeBoxes = (geometries) => mergeGeometries([...geometries, new THREE.BoxGeometry(0.001, 0.001, 0.001)]);
const toBox3 = ({ min, max }) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));

/** Fixed colliders (ship hull and hold floor); the ship model itself is drawn by LootView. */
export function createProps() {
  for (const b of [...SHIP_HULL, ...SHIP_FLOORS]) colliders.push(toBox3(b));
  staticColliders = colliders.length;
}

/** The facility currently in the scene. */
export class Facility {
  constructor(scene) {
    this.scene = scene;
    this.group = null;
    this.seed = null;
  }

  /** Build (or rebuild) the facility for `seed`; no-op when it is already up. */
  build(seed) {
    if (seed === this.seed) return;
    this.seed = seed;
    if (this.group) {
      this.scene.remove(this.group);
      this.group.traverse((o) => o.geometry?.dispose());
    }
    const maze = generateMaze(seed);
    const { cols, rows, cell, height, x0, z0 } = MAZE;
    const width = cols * cell;
    const depth = rows * cell;
    const group = new THREE.Group();
    group.name = 'Facility';

    const walls = new THREE.Mesh(mergeBoxes(maze.walls.map(boxGeometry)), wallMaterial);
    walls.castShadow = walls.receiveShadow = true;

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(x0 + width / 2, 0.02, z0 - depth / 2); // above the grid lines (no z-fighting at range)
    floor.receiveShadow = true;

    // Roof: keeps the sun out, so inside is dark whatever the time of day
    const roof = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, 0.2, depth + 0.3), ceilingMaterial);
    roof.position.set(x0 + width / 2, height + 0.1, z0 - depth / 2);
    roof.castShadow = roof.receiveShadow = true;

    const crates = new THREE.Mesh(mergeBoxes(maze.crates.map(boxGeometry)), crateMaterial);
    crates.castShadow = crates.receiveShadow = true;

    // Dim ceiling panels: something to navigate by, they don't light anything
    const lamps = new THREE.Mesh(
      mergeBoxes(
        maze.lamps.map((i) => {
          const c = i % cols;
          const r = Math.floor(i / cols);
          return new THREE.BoxGeometry(1.2, 0.04, 0.25).translate(x0 + (c + 0.5) * cell, height - 0.02, z0 - (r + 0.5) * cell);
        })
      ),
      lampMaterial
    );

    group.add(walls, floor, roof, crates, lamps);
    this.scene.add(group);
    this.group = group;

    colliders.length = staticColliders;
    for (const b of [...maze.walls, ...maze.crates]) colliders.push(toBox3(b));
  }
}

/**
 * Push a vertical capsule (feet at `pos`) out of the colliders and return the ground height
 * under it. Boxes whose top is within `step` of the feet are walkable (stairs) instead of blocking.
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
