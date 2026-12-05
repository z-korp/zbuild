import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { acidMaterial, acidSmoke } from './liquids.js';
import { dress } from './assets.js';
import {
  createPeakFlagstoneFloorMaterial,
  createWorkshopStoneMaterial,
  createPitWallMaterial,
  createPortalRingMaterial,
  createPortalVortexMaterial,
  createExitRunePadMaterial,
} from './materials.js';
import { BLOCKS, CYLINDERS, PIT, EXIT, TUNNEL, LEDGE } from '../shared/level.js';

// The lab level (shared/level.js) as meshes, and the player's box colliders.

/** How far the acid is sunk below the model's original level, and the resulting acid height. */
const PIT_DROP = 0.55;
const PIT_ACID_Y = -0.15 - PIT_DROP;

/** Axis-aligned boxes the player collides with and can stand on. */
export const colliders = BLOCKS.map(({ min, max }) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)));

// Warm sunlit Peak plaster & sandstone masonry for structural boxes
const wallMaterial = createWorkshopStoneMaterial();
// Hand-painted Peak limestone flagstone floor (zero overlapping tiles, clean acid pit cutout)
const floorMaterial = createPeakFlagstoneFloorMaterial();

const boxGeometry = ({ min, max }) =>
  new THREE.BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]).translate(
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2
  );

/** Add a flat flagstone floor slab covering [minX..maxX] x [minZ..maxZ] at height `y`. */
function floorSlab(scene, minX, maxX, minZ, maxZ, y) {
  const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ);
  const mesh = new THREE.Mesh(geo, floorMaterial);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((minX + maxX) / 2, y, (minZ + maxZ) / 2);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return mesh;
}

/** Build the static level into `scene`. */
export function buildWorld(scene) {
  // Structural walls receive crisp architectural shadows without casting a dark blanket over half the room
  const walls = new THREE.Mesh(mergeGeometries(BLOCKS.map(boxGeometry)), wallMaterial);
  walls.castShadow = false;
  walls.receiveShadow = true;
  scene.add(walls);

  // Clean segmented Peak flagstone floor with a physical cutout for the recessed acid pit
  floorSlab(scene, -5.05, 5.05, PIT.maxZ, 12.1, 0); // Main alchemy workshop
  floorSlab(scene, -5.05, 5.05, LEDGE.max[2], PIT.minZ, 0); // Landing before High Ledge
  floorSlab(scene, -5.05, 5.05, LEDGE.min[2], LEDGE.max[2], LEDGE.max[1] + 0.004); // High Ledge & Exit deck

  // Acid pit: recessed basin with animated toon Acid_Surface (waves, bubbles, sizzling edge, smoke)
  const pitW = PIT.maxX - PIT.minX;
  const pitD = PIT.maxZ - PIT.minZ;
  const pitFallbackMat = acidMaterial(pitW, pitD, { displaceY: false });
  const acidSurfaceMat = acidMaterial(pitW, pitD, { displaceY: true });
  const pit = new THREE.Mesh(new THREE.PlaneGeometry(pitW, pitD), pitFallbackMat);
  acidSmoke(scene, PIT);
  pit.rotation.x = -Math.PI / 2;
  pit.position.set((PIT.minX + PIT.maxX) / 2, 0.012, (PIT.minZ + PIT.maxZ) / 2);
  // The model's acid sits only 0.15 m under its rim rocks: sink the acid and bones into a deep
  // basin (meshes inside the model are upright, local y = world up).
  dress(pit, 'acid_pit', { Acid_Surface: acidSurfaceMat }, (model) => {
    model.traverse((o) => {
      if (!o.isMesh) return;
      if (o.name.startsWith('Acid_Surface')) o.position.y -= PIT_DROP;
      else if (o.material.name === 'M_stone_dark') o.visible = false; // shallow tray, replaced by the basin
      else if (o.material.name === 'M_green') o.visible = false; // slime blobs would float
      else if (o.material.name === 'M_white') o.position.y -= PIT_DROP - 0.04; // bones poke out of the acid
    });
  });
  scene.add(pit);

  // Deep basin: four stone walls + floor cut down into the flagstones (no top face)
  const basinDepth = 1.4;
  const basin = new THREE.Mesh(new THREE.BoxGeometry(pitW, basinDepth, pitD), createPitWallMaterial(PIT_ACID_Y));
  basin.geometry.groups = basin.geometry.groups.filter((g) => g.start !== 12); // drop the +Y face
  basin.position.set((PIT.minX + PIT.maxX) / 2, -basinDepth / 2, (PIT.minZ + PIT.maxZ) / 2);
  basin.receiveShadow = true;
  basin.raycast = () => {};
  scene.add(basin);

  // Exit portal: pulsing rune ring + swirling golden cel-shaded vortex + glowing floor rune circle
  const exitZ = (EXIT.minZ + EXIT.maxZ) / 2;
  const portalRingMat = createPortalRingMaterial();
  const portal = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.12, 12, 48), portalRingMat);
  portal.position.set(0, EXIT.minY + 1.9, exitZ);
  dress(portal, 'portal', { Portal_Ring: portalRingMat });

  const vortex = new THREE.Mesh(new THREE.CircleGeometry(1.48, 48), createPortalVortexMaterial());
  vortex.position.set(0, LEDGE.max[1] + 2.0, exitZ);
  vortex.raycast = () => {};

  const runePad = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 5.2), createExitRunePadMaterial());
  runePad.rotation.x = -Math.PI / 2;
  runePad.position.set(0, LEDGE.max[1] + 0.018, exitZ);
  runePad.raycast = () => {};
  scene.add(portal, vortex, runePad);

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
