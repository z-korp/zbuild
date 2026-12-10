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
  time,
  vec2,
  vec3,
} from 'three/tsl';
import { ACID, STONE_SPOTS } from '../shared/level.js';
import { TOON_GRADIENT, createQuaterniusBarkMaterial, createQuaterniusRockMaterial, rimLightNode } from './materials.js';

// The acid pool of the portal quest, built in code: a toxic pool sunk in the forest floor (no
// rim, no plinth), its glowing wet shore, and a low mossy island with roots and a few rocks.
// The model acid_island.glb only keeps its shore rocks (src/portalQuest.js hides the rest).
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
  m.colorNode = mix(color(0x3a2f25), color(0x3c6a33), mossy).mul(n.mul(0.3).add(0.82));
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

/** Roots creeping from the island's crown down into the acid. */
function roots() {
  const bark = createQuaterniusBarkMaterial(null, { colorHex: 0x5b4434, liftStrength: 0.12, rimStrength: 0.06, aoMaxY: 0.4 });
  const g = new THREE.Group();
  [0.4, 1.9, 3.3, 4.6, 5.6].forEach((a, i) => {
    const dir = (r, y) => new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    const curve = new THREE.CatmullRomCurve3([dir(0.35, 0.26), dir(0.95, 0.24), dir(1.45, 0.08), dir(1.85 + (i % 2) * 0.25, -0.12)]);
    const root = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.055 - (i % 2) * 0.012, 6), bark);
    root.castShadow = root.receiveShadow = true;
    g.add(root);
  });
  return g;
}

/** A few small matte mossy rocks on the island. */
function islandRocks() {
  const rock = createQuaterniusRockMaterial(null, { colorHex: 0x8d9caa, rimStrength: 0.06, sheen: 0 });
  const g = new THREE.Group();
  [
    [0.95, 0.9, 0.34],
    [2.6, 1.05, 0.26],
    [4.1, 0.85, 0.3],
    [5.3, 1.15, 0.2],
  ].forEach(([a, r, s]) => {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 1), rock);
    m.position.set(Math.cos(a) * r, 0.12, Math.sin(a) * r);
    m.scale.set(1.2, 0.6, 1);
    m.rotation.set(a, a * 2, 0);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  });
  return g;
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
  g.add(shore, islandShore, surface, mound, roots(), islandRocks(), glow);
  return g;
}
