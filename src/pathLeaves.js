import * as THREE from 'three/webgpu';
import { TOON_GRADIENT } from './materials.js';
import { canvasSampler, buildExclusions, mulberry32 } from './grass.js';
import { onToggle } from './beauty.js';

// Sparse fallen leaves lying along the trail borders (folio-style ground, `slabs` beauty toggle).
// One InstancedMesh of curled low-poly leaf shapes in muted night autumn tones, gathered in small
// drifts where the painted trail mask fades into the grass, so they read as litter blown to the
// path edge rather than confetti.

const LEAF_COLORS = [0xa06a42, 0xb08a4e, 0x8e4c3a, 0x7f7a48, 0x96603e];
const MAX_LEAVES = 420;

/** Pointed oval leaf, 1 m long along +X in the XZ plane, slightly cupped so it catches the light. */
function leafGeometry() {
  const pts = [];
  const n = 5;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = t - 0.5;
    const w = Math.sin(Math.PI * t) ** 0.8 * 0.24;
    pts.push([x, w]);
  }
  const pos = [0.5, 0.18, 0.035, -0.5, 0.035, 0.0]; // curled tip, stem end
  const idx = [];
  const rib = (t) => (t === 0 ? 1 : t === n ? 0 : null);
  const ribVerts = [];
  for (let i = 0; i <= n; i++) {
    const r = rib(i);
    if (r !== null) {
      ribVerts.push(r);
      continue;
    }
    const [x] = pts[i];
    ribVerts.push(pos.length / 3);
    pos.push(x, 0.065 + 0.12 * (i / n) ** 3, 0); // raised midrib and upturned tip
  }
  const sides = [1, -1].map((sgn) => {
    const ids = [];
    for (let i = 0; i <= n; i++) {
      if (i === 0 || i === n) {
        ids.push(ribVerts[i]);
        continue;
      }
      const [x, w] = pts[i];
      ids.push(pos.length / 3);
      pos.push(x, 0.015 + 0.09 * (i / n) ** 3 + (sgn > 0 ? 0.04 : 0), w * sgn);
    }
    return ids;
  });
  for (const [s, flip] of [[sides[0], false], [sides[1], true]]) {
    for (let i = 0; i < n; i++) {
      const a = ribVerts[i];
      const b = ribVerts[i + 1];
      const c = s[i];
      const d = s[i + 1];
      const quad = [
        [a, c, d],
        [a, d, b],
      ];
      for (const t of quad) {
        if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
        idx.push(...(flip ? t : [t[0], t[2], t[1]]));
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export function createPathLeaves(scene, { trailTex, worldSpan, groundElevation, surfaceHeight = groundElevation }) {
  const trail = canvasSampler(trailTex, worldSpan);
  const excluded = buildExclusions();
  const rand = mulberry32(0x1eaf5);
  const spots = [];
  const step = 0.26;
  const extent = 30;
  // Low-frequency drift field so leaves gather in clumps along the edge instead of a uniform sprinkle
  const drift = (x, z) => Math.sin(x * 0.55 + Math.cos(z * 0.4) * 1.7) * Math.cos(z * 0.47 - Math.sin(x * 0.33) * 1.3);
  for (let x = -extent; x < extent && spots.length < MAX_LEAVES; x += step) {
    for (let z = -extent; z < extent && spots.length < MAX_LEAVES; z += step) {
      const px = x + (rand() - 0.5) * step;
      const pz = z + (rand() - 0.5) * step;
      const keep = rand();
      const t = trail(px, pz, 0);
      if (t < 0.27 || t > 0.55) continue; // the dirt side of the border, where litter is not hidden by grass
      if (Math.hypot(px, pz) < 4.5) continue; // keep the inner cauldron hearth clean
      if (drift(px, pz) < -0.05) continue;
      if (keep > 0.56) continue;
      if (excluded(px, pz)) continue;
      spots.push([px, pz]);
    }
  }

  const material = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT, side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(leafGeometry(), material, spots.length);
  mesh.name = 'path_leaves';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.raycast = () => {};
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  spots.forEach(([x, z], i) => {
    const len = 0.22 + rand() * 0.16;
    e.set((rand() - 0.5) * 0.16, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
    q.setFromEuler(e);
    s.set(len, len * (0.9 + rand() * 0.35), len * (0.85 + rand() * 0.3));
    const baseH = surfaceHeight(x, z);
    v.set(x, baseH + 0.01 + rand() * 0.01, z);
    m.compose(v, q, s);
    mesh.setMatrixAt(i, m);
    c.setHex(LEAF_COLORS[Math.floor(rand() * LEAF_COLORS.length)]).multiplyScalar(0.85 + rand() * 0.25);
    mesh.setColorAt(i, c);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  onToggle('slabs', (on) => (mesh.visible = on));
  return mesh;
}
