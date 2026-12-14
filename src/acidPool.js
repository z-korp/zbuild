import * as THREE from 'three/webgpu';
import {
  color,
  float,
  length,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  mx_worley_noise_float,
  normalWorld,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  texture,
  time,
  vec2,
  vec3,
} from 'three/tsl';
import { ACID, STONE_SPOTS } from '../shared/level.js';
import { TOON_GRADIENT, rimLightNode } from './materials.js';
import { getDecorTexture } from './decorTextures.js';

// The acid pool of the portal quest, built in code: a toxic pool sunk in the forest floor (no
// rim, no plinth), its glowing wet shore and a low mossy island. Its rocks, reeds and the dead
// tree on the island come from the forest kit (acidPoolDressing, mounted by src/forest.js).
// Gameplay numbers (pool radius, island radius and height) come from shared/level.js.

const ISLAND = STONE_SPOTS[0];
const SURFACE_Y = 0.03;

/** Shore radius at a point: the pool's edge wanders a little inside the deadly radius. */
const shoreRadius = (p) => float(ACID.radius - 0.05).sub(mx_noise_float(vec3(p.mul(0.45), 0)).mul(0.5).add(0.5).mul(0.35));
/** Island's waterline radius at a point (a little wider than its collider: the acid laps its foot). */
const islandRadius = (p) => float(ISLAND.radius + 0.05).add(mx_noise_float(vec3(p.mul(1.3), 3)).mul(0.12));

/** Animated toxic acid: slow flowing swirls, popping bubbles, a bright edge where it laps the shore. */
function acidSurfaceMaterial() {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true });
  m.fog = true;
  // The ring lies flat (rotated -90° about X): local xy = world x, -z from the pool centre
  const p = positionLocal.xy;
  const d = length(p);
  const t = time;
  // Gentle swell, so the surface is never a flat plane
  const swell = mx_noise_float(vec3(p.mul(0.5), t.mul(0.35))).mul(0.035);
  m.positionNode = positionLocal.add(vec3(0, 0, swell));

  const flow = mx_fractal_noise_float(vec3(p.mul(0.32).add(vec2(t.mul(0.06), t.mul(-0.04))), t.mul(0.08)), 3, 2.0, 0.5).mul(0.5).add(0.5);
  const ripples = mx_noise_float(vec3(p.mul(1.4).sub(vec2(t.mul(0.12), t.mul(-0.09))), t.mul(0.25))).mul(0.5).add(0.5);
  const cells = mx_worley_noise_float(vec3(p.mul(2.4), t.mul(0.55)));
  const pop = sin(t.mul(2.3).add(p.x.mul(1.7)).add(p.y.mul(1.3))).mul(0.5).add(0.5);
  const bubbles = smoothstep(0.16, 0.03, cells).mul(pop);

  const shore = shoreRadius(p);
  const isle = islandRadius(p);
  // Bright toxic film near the banks (outer shore and the island's foot)
  const edge = smoothstep(shore.sub(1.1), shore, d).add(smoothstep(isle.add(0.8), isle, d)).clamp(0, 1);

  const deep = color(0x061d08);
  const toxic = color(0x3c9a1e);
  let c = mix(deep, toxic, flow.mul(0.7).add(ripples.mul(0.3)).pow(2.2));
  c = c.add(color(0xb4f060).mul(bubbles.mul(0.4)));
  c = c.add(color(0x8fe040).mul(edge.mul(edge).mul(0.32)));
  m.colorNode = c;
  // Soft, irregular waterline on both banks
  m.opacityNode = smoothstep(shore, shore.sub(0.18), d).mul(smoothstep(isle, isle.add(0.15), d));
  return m;
}

/** Wet dark mud with a soft green glow where the acid laps it, fading into the forest floor. */
function shoreMaterial(inner, outer, island = false) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const p = positionLocal.xy;
  const d = length(p);
  const waterline = island ? islandRadius(p) : shoreRadius(p);
  // 0 at the waterline, 1 where the shore fades into the forest floor
  const k = (island ? d.sub(waterline).div(outer - ISLAND.radius) : d.sub(waterline).div(outer - ACID.radius)).clamp(0, 1);
  const flicker = sin(time.mul(1.8).add(p.x.mul(0.7))).mul(0.12).add(0.88);
  const glow = color(0x6fcc30).mul(smoothstep(0.22, 0, k).mul(flicker).mul(0.22));
  m.colorNode = mix(color(0x0e1a0c), color(0x1d2a17), k).add(glow);
  m.opacityNode = smoothstep(1, 0.15, k).mul(0.85).mul(smoothstep(inner - 0.05, inner + 0.3, d));
  return m;
}

/** Earth and moss blended by slope, broken up by noise: the island's low mound. */
function islandMaterial() {
  const m = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT });
  const n = mx_noise_float(positionWorld.mul(2.2)).mul(0.5).add(0.5);
  const mossy = smoothstep(0.35, 0.8, normalWorld.y.add(n.mul(0.35).sub(0.15)));
  const soilPaint = texture(getDecorTexture('forestSoil'), positionWorld.xz.mul(0.34)).rgb;
  const baseCol = mix(color(0x3a2f25), color(0x3c6a33), mossy).mul(n.mul(0.3).add(0.82));
  m.colorNode = mix(baseCol, baseCol.mul(soilPaint.mul(2.1).add(0.25)), float(0.52));
  m.emissiveNode = rimLightNode(0.05, 3.0, 0xc8ffb0, 0x203018).add(color(0x9dff4a).mul(smoothstep(0.12, 0, positionWorld.y).mul(0.12)));
  return m;
}

/** A low, uneven mound: a squashed half-sphere with a wandering outline and lumps. */
function islandGeometry() {
  const geo = new THREE.SphereGeometry(1, 48, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const a = Math.atan2(v.z, v.x);
    const r = ISLAND.radius + 0.22 + 0.16 * Math.sin(a * 3 + 0.7) + 0.08 * Math.sin(a * 7 + 2.1);
    const lump = 1 + 0.25 * Math.sin(v.x * 4.1 + 1.3) * Math.cos(v.z * 3.7);
    pos.setXYZ(i, v.x * r, v.y * (ISLAND.height + 0.1) * lump - 0.08, v.z * r);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * The pool's forest-kit dressing, in world space: the same rocks, ferns, grass, dead tree and
 * glowing mushrooms as the woods around it (src/forest.js mounts them with the forest's own
 * instances, so they cost no extra draw call). Rocks sit in clusters of uneven size, sunk into
 * the bank, with tufts and reeds at their feet; the east bank, where the footpath arrives and
 * players take their run-up, stays clear. The island gets a gnarled dead tree on its far (west)
 * side, two low rocks and ferns. Visual only: no colliders, so the challenge plays the same.
 * @returns {{ props: { file: string, item: object, cast: boolean }[], glow: { x: number, y?: number, z: number }[] }}
 */
export function acidPoolDressing() {
  let seed = 0x5eed1a;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const props = [];
  const glow = [];
  const at = (a, r) => [ACID.x + Math.cos(a) * r, ACID.z + Math.sin(a) * r];
  const rock = (x, z, size, height, sink = 0.12) =>
    props.push({
      file: `q_rock_${1 + Math.floor(rand() * 3)}.glb`,
      item: { x, y: -sink, z, ry: rand() * Math.PI * 2, sx: size, sy: height, sz: size * (0.8 + rand() * 0.3), stoneColor: rand() < 0.5 ? 0xb8cae0 : 0xa4b6cc },
      cast: true,
    });
  const tuft = (x, z, fern, tall = 1) => {
    const s = fern ? 0.55 + rand() * 0.35 : 0.75 + rand() * 0.45;
    props.push({
      file: fern ? 'q_fern.glb' : 'q_grass.glb',
      item: { x, y: -0.02, z, ry: rand() * Math.PI * 2, sx: s, sy: s * (fern ? 1 : tall), sz: s },
      cast: false,
    });
  };

  // Shore clusters [angle, distance from the waterline, size]: big ones back on the bank, small
  // ones down at the acid's edge, none in the east (angle 0) take-off strip
  const clusters = [
    [0.95, 0.35, 0.8],
    [1.7, 1.4, 1.45],
    [2.4, 0.1, 0.55],
    [3.05, 0.9, 1.35],
    [3.75, 0.15, 0.7],
    [4.45, 1.6, 1.15],
    [5.1, 0.2, 0.6],
    [5.7, 1.0, 0.95],
  ];
  for (const [a, out, size] of clusters) {
    const r = ACID.radius + out;
    const [x, z] = at(a, r);
    rock(x, z, size, size * 0.62, 0.12 + size * 0.16);
    // One or two smaller companions leaning on it, then pebbles and tufts at its feet
    const companions = size > 0.7 ? 2 : 1;
    for (let i = 0; i < companions; i++) {
      const side = i === 0 ? 1 : -1;
      const [cx, cz] = at(a + side * (0.1 + rand() * 0.06) * (1 + size * 0.2), r + (rand() - 0.6) * 0.5);
      rock(cx, cz, size * (0.38 + rand() * 0.15), size * (0.3 + rand() * 0.12), 0.08);
    }
    for (let i = 0; i < 3 + Math.round(size * 3); i++) {
      const [tx, tz] = at(a + (rand() - 0.5) * 0.32, r + (rand() - 0.2) * 0.9);
      tuft(tx, tz, rand() < 0.45);
    }
    if (size > 0.85) {
      const [gx, gz] = at(a + 0.12, r + 0.55);
      glow.push({ x: gx, z: gz });
    }
  }

  // Reeds in clumps along the waterline, and a few lone pebbles half in the mud
  for (let i = 0; i < 9; i++) {
    const a = 0.75 + (i / 9) * (Math.PI * 2 - 1.5) + (rand() - 0.5) * 0.25;
    for (let k = 0; k < 2 + Math.floor(rand() * 3); k++) {
      const [x, z] = at(a + (rand() - 0.5) * 0.12, ACID.radius - 0.05 + rand() * 0.5);
      tuft(x, z, false, 1.7 + rand() * 0.8);
    }
    const [px, pz] = at(a + 0.2 + rand() * 0.15, ACID.radius + 0.2 + rand() * 1.4);
    rock(px, pz, 0.14 + rand() * 0.12, 0.1 + rand() * 0.06, 0.03);
  }
  const [gx, gz] = at(2.45, ACID.radius + 0.5);
  glow.push({ x: gx, z: gz });

  // The island: a gnarled dead tree on its west side (the stone stays clear in the middle), two
  // low rocks half buried in the mound, ferns and moss tufts round the trunk
  const I = { x: ISLAND.x, z: ISLAND.z };
  props.push({ file: 'q_dead_tree.glb', item: { x: I.x - 0.62, y: 0.04, z: I.z + 0.6, ry: 2.2, rz: 0.1, sx: 0.62, sy: 0.56, sz: 0.62 }, cast: true });
  rock(I.x - 1.05, I.z - 0.35, 0.34, 0.3, 0.02);
  rock(I.x - 0.3, I.z - 0.95, 0.4, 0.26, 0.06);
  rock(I.x + 0.12, I.z - 1.08, 0.17, 0.12, 0.02);
  rock(I.x - 0.55, I.z + 0.9, 0.3, 0.22, 0.04);
  for (const [dx, dz, fern] of [
    [-1.05, -0.2, true],
    [-0.45, 0.5, true],
    [-0.95, 0.65, false],
    [-0.6, -0.5, false],
    [0.05, 0.95, true],
    [-0.1, -0.75, false],
  ])
    tuft(I.x + dx, I.z + dz, fern);
  glow.push({ x: I.x - 0.8, y: 0.12, z: I.z + 0.2 }); // on the mound
  return { props, glow };
}

/** The whole pool, centred on ACID (world space). */
export function buildAcidPool() {
  const g = new THREE.Group();
  g.name = 'acid-pool';
  g.position.set(ACID.x, 0, ACID.z);

  const flat = (mesh, y) => {
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    return mesh;
  };
  const surface = flat(new THREE.Mesh(new THREE.RingGeometry(ISLAND.radius - 0.1, ACID.radius + 0.1, 160, 32), acidSurfaceMaterial()), SURFACE_Y);
  surface.renderOrder = 2;
  const shore = flat(new THREE.Mesh(new THREE.RingGeometry(ACID.radius - 0.6, ACID.bank, 160, 4), shoreMaterial(ACID.radius - 0.6, ACID.bank)), 0.018);
  const islandShore = flat(new THREE.Mesh(new THREE.RingGeometry(0.2, ISLAND.radius + 0.9, 96, 4), shoreMaterial(0.2, ISLAND.radius + 0.9, true)), 0.016);
  shore.renderOrder = islandShore.renderOrder = 1;

  const mound = new THREE.Mesh(islandGeometry(), islandMaterial());
  mound.castShadow = mound.receiveShadow = true;

  const glow = new THREE.PointLight(0x9dff5a, 0.9, 12, 1.8);
  glow.position.y = 0.7;
  g.add(shore, islandShore, surface, mound, glow);
  return g;
}
