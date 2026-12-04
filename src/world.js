import * as THREE from 'three/webgpu';
import { color, mix, positionWorld, smoothstep, step, fract, sin, time, uniform } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BLOCKS, CYLINDERS, PIT, EXIT, TUNNEL, LEDGE } from '../shared/level.js';

// The lab level (shared/level.js) as meshes, and the player's box colliders.

/** Axis-aligned boxes the player collides with and can stand on. */
export const colliders = BLOCKS.map(({ min, max }) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)));

// Stone walls with a hazard band at the bottom
const wallMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
{
  const y = positionWorld.y;
  const stripes = step(0.5, fract(positionWorld.x.add(positionWorld.z).add(y).mul(1.6)));
  const hazard = mix(color(0x241a2e), color(0xb07cff), stripes);
  const band = step(y, 0.25);
  const mortar = step(0.06, fract(y.mul(2.2)));
  const stone = mix(color(0x3a3346), mix(color(0x6c6378), color(0x4a4256), smoothstep(0, 9, y)), mortar);
  wallMaterial.colorNode = mix(stone, hazard, band);
}

const boxGeometry = ({ min, max }) =>
  new THREE.BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]).translate(
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2
  );

/** Build the static level into `scene`. */
export function buildWorld(scene) {
  const walls = new THREE.Mesh(mergeGeometries(BLOCKS.map(boxGeometry)), wallMaterial);
  walls.castShadow = walls.receiveShadow = true;
  scene.add(walls);

  // Acid pit: glowing, rippling green
  const acid = new THREE.MeshStandardNodeMaterial({ roughness: 0.3 });
  const ripple = sin(positionWorld.x.mul(3).add(time.mul(2))).mul(sin(positionWorld.z.mul(4).sub(time.mul(1.5))));
  acid.colorNode = mix(color(0x2e7d32), color(0xb2ff59), ripple.mul(0.5).add(0.5));
  acid.emissiveNode = color(0x4caf50).mul(ripple.mul(0.3).add(0.6));
  const pit = new THREE.Mesh(new THREE.PlaneGeometry(PIT.maxX - PIT.minX, PIT.maxZ - PIT.minZ), acid);
  pit.rotation.x = -Math.PI / 2;
  pit.position.set((PIT.minX + PIT.maxX) / 2, 0.012, (PIT.minZ + PIT.maxZ) / 2);
  scene.add(pit);

  // Exit portal: a pulsing ring of light on the platform
  const glow = uniform(1);
  const portalMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  portalMat.colorNode = color(0xffd54f).mul(sin(time.mul(3)).mul(0.25).add(1).mul(glow));
  portalMat.opacityNode = sin(time.mul(3)).mul(0.1).add(0.45);
  const portal = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.12, 12, 48), portalMat);
  portal.position.set(0, EXIT.minY + 1.9, (EXIT.minZ + EXIT.maxZ) / 2);
  const pad = new THREE.Mesh(
    new THREE.PlaneGeometry(EXIT.maxX - EXIT.minX, EXIT.maxZ - EXIT.minZ),
    new THREE.MeshStandardNodeMaterial({ color: 0xffe082, emissive: 0x8d6e00, roughness: 0.6 })
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(0, LEDGE.max[1] + 0.012, (EXIT.minZ + EXIT.maxZ) / 2);
  scene.add(portal, pad);

  // Signs over each obstacle
  sign(scene, 'FOSSE ACIDE', [0, 3.2, PIT.maxZ + 0.2]);
  sign(scene, 'HAUT REBORD', [0, 3.6, LEDGE.max[2] + 0.2]);
  sign(scene, 'TUNNEL', [0, LEDGE.max[1] + 3.2, TUNNEL.maxZ + 0.2]);
  sign(scene, 'SORTIE', [0, EXIT.minY + 4, EXIT.maxZ]);
}

function sign(scene, text, position) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(20, 10, 30, 0.8)';
  ctx.beginPath();
  ctx.roundRect(0, 0, 512, 96, 20);
  ctx.fill();
  ctx.fillStyle = '#e1c6ff';
  ctx.font = '700 54px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(text, 256, 66);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteNodeMaterial({ map: texture, transparent: true }));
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
