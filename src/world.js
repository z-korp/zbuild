import * as THREE from 'three/webgpu';
import { acidSmoke } from './liquids.js';
import { BLOCKS, CYLINDERS, PIT, EXIT, TUNNEL, LEDGE } from '../shared/level.js';

// The lab level (shared/level.js): box/cylinder colliders, rising acid vapour, and overhead
// obstacle signs. All visible hall geometry comes from public/models/lab/dungeon_hall.glb
// (loaded by furnishLevel in src/assets.js).

/** Axis-aligned boxes the player collides with and can stand on. */
export const colliders = BLOCKS.map(({ min, max }) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)));

/** Build dynamic level accents (acid vapour + obstacle signs) into `scene`. */
export function buildWorld(scene) {
  // Soft toxic vapour rising out of the recessed 1.4 m acid basin
  acidSmoke(scene, PIT);

  // Signs over each obstacle
  sign(scene, 'ACID PIT', [0, 3.2, PIT.maxZ + 0.2]);
  sign(scene, 'HIGH LEDGE', [0, 3.6, LEDGE.max[2] + 0.2]);
  sign(scene, 'TUNNEL', [0, LEDGE.max[1] + 3.2, TUNNEL.maxZ + 0.2]);
  sign(scene, 'EXIT', [0, EXIT.minY + 4.2, EXIT.maxZ]);
}

function sign(scene, text, position) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(46, 32, 26, 0.88)';
  ctx.beginPath();
  ctx.roundRect(4, 4, 504, 88, 22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(248, 206, 114, 0.85)';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#fff5dc';
  ctx.font = '700 50px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(text, 256, 65);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteNodeMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(2.4, 0.45, 1);
  sprite.position.fromArray(position);
  scene.add(sprite);
}

/**
 * Push a vertical capsule (feet at `pos`) out of the colliders and return the ground height
 * under it. Boxes whose top is within `step` of the feet are walkable (stairs) instead of blocking.
 */
export function collide(pos, radius, height, step) {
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
  // Round props: push out radially, so the player slides around them
  for (const c of CYLINDERS) {
    const dx = pos.x - c.x;
    const dz = pos.z - c.z;
    const d = Math.hypot(dx, dz);
    if (pos.y >= c.height - step) {
      if (d < c.radius) ground = Math.max(ground, c.height); // on top
      continue;
    }
    if (pos.y + height <= 0 || d >= c.radius + radius) continue;
    const push = (c.radius + radius - d) / (d > 1e-6 ? d : 1);
    if (d > 1e-6) {
      pos.x += dx * push;
      pos.z += dz * push;
    } else pos.z += c.radius + radius;
  }
  return ground;
}
