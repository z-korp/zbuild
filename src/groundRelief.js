import * as THREE from 'three/webgpu';
import {
  cameraViewMatrix,
  color,
  float,
  length,
  mix,
  normalView,
  positionLocal,
  positionWorld,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { TREES } from '../shared/level.js';
import { canvasSampler, buildExclusions, mulberry32 } from './grass.js';
import { grassFootprintsFor, ROCK_MARGIN } from './grassFootprints.js';
import { TOON_GRADIENT } from './materials.js';
import { groundDetail } from './groundDetail.js';
import { getDecorTexture } from './decorTextures.js';
import { onToggle } from './beauty.js';

const CONTACT_SPAN = 68;
const VARIANTS = 6;
// Lifted moonlit slate & warm limestone tones calibrated for PBR under the low night moon.
const STONE_COLORS = [0xb4b0bc, 0xa8acb8, 0xb8ad9e, 0x9caab6, 0xa6b2a6, 0xb0a8b4];
const PEBBLE_COLORS = [0x9c9aa6, 0x8e929e, 0xa4998c, 0x87969e, 0x929b92];
const ROOT_COLORS = [0x684f3c, 0x5c4434, 0x735842];

/**
 * Embedded 3D flagstone geometry:
 * - Deep buried skirt (y = -0.10) so tilt never exposes a floating edge
 * - Crisp flat-shaded beveled side facets that catch moonlight and hearth glow
 * - Gently crowned, smooth-shaded top face (no pyramid pinwheel artifact)
 */
export function slabGeometry(seed, variantIndex) {
  const rand = mulberry32(seed);
  const n = variantIndex % 2 === 0 ? 8 : 9;
  // Slightly different silhouettes across variants (broad flagstones vs subtly elongated slabs)
  const stretchX = 0.92 + (variantIndex % 3) * 0.08;
  const stretchZ = 1.06 - (variantIndex % 3) * 0.07;
  const outline = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.16;
    // Slight harmonic irregularity so stones read as hand-dressed / weathered, not regular polygons
    const r = (0.43 + rand() * 0.065 + Math.sin(a * 2 + seed) * 0.024) * (1 - Math.abs(Math.sin(a * 3 + seed)) * 0.04);
    return [Math.cos(a) * r * stretchX, Math.sin(a) * r * stretchZ];
  });

  const positions = [];
  const normals = [];
  const colors = [];
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const pushTri = (a, b, c, shade, na = null, nb = null, nc = null) => {
    positions.push(...a, ...b, ...c);
    if (na && nb && nc) {
      normals.push(...na, ...nb, ...nc);
    } else {
      va.set(...a);
      vb.set(...b);
      vc.set(...c);
      e1.subVectors(vb, va);
      e2.subVectors(vc, va);
      fn.crossVectors(e1, e2).normalize();
      normals.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    }
    const [sa, sb, sc] = Array.isArray(shade) ? shade : [shade, shade, shade];
    colors.push(sa, sa, sa, sb, sb, sb, sc, sc, sc);
  };

  // Embedded height profile: ~6.8cm shoulder rising gently to 7.1cm center (buried down to -10cm)
  const topY = 0.066 + (rand() - 0.5) * 0.008;
  const rings = [
    [0.98, -0.10],
    [1.0, 0.008],
    [0.855, topY],
  ];
  const point = (i, ring) => [outline[i][0] * rings[ring][0], rings[ring][1], outline[i][1] * rings[ring][0]];
  const topNormal = (p) => {
    // Soft dome normal on the top cap so lighting glides smoothly across the face without pie slices
    const len = Math.hypot(p[0], p[2]);
    const nx = len > 1e-4 ? (p[0] / len) * 0.055 : 0;
    const nz = len > 1e-4 ? (p[2] / len) * 0.055 : 0;
    const inv = 1 / Math.hypot(nx, 1, nz);
    return [nx * inv, inv, nz * inv];
  };
  const center = [0, topY + 0.003, 0];
  const centerN = [0, 1, 0];

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // Lower buried skirt (darkened into contact AO)
    pushTri(point(i, 0), point(i, 1), point(j, 1), [0.36, 0.58, 0.58]);
    pushTri(point(i, 0), point(j, 1), point(j, 0), [0.36, 0.58, 0.36]);

    // Flat-shaded bevel side faces: crisp rim highlights from moon & campfire
    const bevelShade = 0.80 + rand() * 0.10;
    pushTri(point(i, 1), point(i, 2), point(j, 2), [bevelShade * 0.84, bevelShade, bevelShade]);
    pushTri(point(i, 1), point(j, 2), point(j, 1), [bevelShade * 0.84, bevelShade, bevelShade * 0.84]);

    // Smooth-shaded, uniformly lit top face (micro-detail comes from albedo & normal relief)
    const pi = point(i, 2);
    const pj = point(j, 2);
    pushTri(pi, center, pj, [0.97, 1.0, 0.97], topNormal(pi), centerN, topNormal(pj));

    // Underside cap
    pushTri(point(j, 0), [0, -0.10, 0], point(i, 0), 0.35);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/** Curved 2-segment night-grass tuft matching the palette of PR #22 grass.js. */
function seamTuftGeometry() {
  const rand = mulberry32(0x70f75);
  const positions = [];
  const colors = [];
  const cRoot = new THREE.Color(0x0d1d17);
  const cMid = new THREE.Color(0x274f3d);
  const cTip = new THREE.Color(0x568e68);

  const pushVert = (x, y, z, col) => {
    positions.push(x, y, z);
    colors.push(col.r, col.g, col.b);
  };

  for (let i = 0; i < 5; i++) {
    const yaw = (i / 5) * Math.PI * 2 + (rand() - 0.5) * 0.6;
    const ox = (rand() - 0.5) * 0.045;
    const oz = (rand() - 0.5) * 0.045;
    const h = 0.12 + rand() * 0.095;
    const lean = h * (0.28 + rand() * 0.25);
    const w0 = 0.026 + rand() * 0.01;
    const w1 = w0 * 0.56;
    const wx = Math.cos(yaw);
    const wz = Math.sin(yaw);
    const fx = -wz;
    const fz = wx;

    const p0L = [ox - wx * w0, -0.015, oz - wz * w0];
    const p0R = [ox + wx * w0, -0.015, oz + wz * w0];
    const mX = ox + fx * lean * 0.35;
    const mZ = oz + fz * lean * 0.35;
    const p1L = [mX - wx * w1, h * 0.52, mZ - wz * w1];
    const p1R = [mX + wx * w1, h * 0.52, mZ + wz * w1];
    const tip = [ox + fx * lean, h, oz + fz * lean];

    pushVert(...p0L, cRoot); pushVert(...p0R, cRoot); pushVert(...p1L, cMid);
    pushVert(...p0R, cRoot); pushVert(...p1R, cMid); pushVert(...p1L, cMid);
    pushVert(...p1L, cMid); pushVert(...p1R, cMid); pushVert(...tip, cTip);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Low velvety moss cluster (4 overlapping micro-pads) hugging stone corners and seams. */
function mossCushionGeometry() {
  const dark = new THREE.Color(0x163125);
  const mid = new THREE.Color(0x28543d);
  const top = new THREE.Color(0x447852);
  const tmp = new THREE.Color();
  const positions = [];
  const colors = [];

  const puffs = [
    [0, 0, 0.72, 0.24],
    [0.44, 0.22, 0.48, 0.19],
    [-0.38, 0.28, 0.44, 0.18],
    [0.08, -0.40, 0.42, 0.16],
  ];
  const base = new THREE.IcosahedronGeometry(1, 1).toNonIndexed();
  const bp = base.attributes.position;
  for (const [ox, oz, rad, h] of puffs) {
    for (let i = 0; i < bp.count; i++) {
      let x = bp.getX(i);
      let y = bp.getY(i);
      let z = bp.getZ(i);
      const bump = 0.88 + 0.16 * Math.sin(x * 4.1 + z * 3.3 + ox * 7);
      x = ox + x * rad * bump;
      z = oz + z * rad * bump;
      y = y < 0 ? y * 0.08 - 0.04 : Math.pow(y, 0.7) * h * bump;
      positions.push(x, y, z);
      const t = THREE.MathUtils.clamp((y + 0.02) / (h + 0.02), 0, 1);
      tmp.copy(dark).lerp(mid, Math.min(1, t * 1.45)).lerp(top, Math.max(0, (t - 0.45) / 0.55));
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }
  base.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Gnarled tapered exposed root arcing out of the earth and dipping back underground. */
function rootGeometry(seed) {
  const rand = mulberry32(seed);
  const bend = (rand() - 0.5) * 0.18;
  const arch = 0.042 + rand() * 0.022;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.55, -0.055, 0),
    new THREE.Vector3(-0.28, arch * 0.85, bend * 0.7),
    new THREE.Vector3(0.0, arch, -bend * 0.4),
    new THREE.Vector3(0.28, arch * 0.65, bend * 0.5),
    new THREE.Vector3(0.55, -0.05, bend),
  ]);
  const tubular = 10;
  const radial = 6;
  const geo = new THREE.TubeGeometry(curve, tubular, 0.036, radial, false);
  const pos = geo.attributes.position;
  // Taper thickness along length so the root emerges thick near the trunk and narrows into the soil
  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular;
    const center = curve.getPointAt(t);
    const taper = 1.25 - t * 0.72;
    for (let j = 0; j <= radial; j++) {
      const idx = i * (radial + 1) + j;
      const vx = pos.getX(idx) - center.x;
      const vy = pos.getY(idx) - center.y;
      const vz = pos.getZ(idx) - center.z;
      pos.setXYZ(idx, center.x + vx * taper, center.y + vy * taper * 0.82, center.z + vz * taper);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function instances(group, name, geometry, material, list, shadows = false) {
  const mesh = new THREE.InstancedMesh(geometry, material, list.length);
  mesh.name = name;
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  mesh.raycast = () => {};
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  list.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.rx ?? 0, p.yaw, p.rz ?? 0);
    dummy.scale.set(...p.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, tint.setHex(p.color ?? 0xffffff));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  group.add(mesh);
  return mesh;
}

/** Index the upward-facing triangles once so feet follow the actual bevels, including tilt. */
export function createSurfaceSampler(meshes, groundElevation, isEnabled) {
  const cells = new Map();
  const matrix = new THREE.Matrix4();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const mesh of meshes) {
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      for (let k = 0; k < p.count; k += 3) {
        a.fromBufferAttribute(p, k).applyMatrix4(matrix);
        b.fromBufferAttribute(p, k + 1).applyMatrix4(matrix);
        c.fromBufferAttribute(p, k + 2).applyMatrix4(matrix);
        const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
        // Positive projected area is the underside; near-vertical walls cannot support feet.
        if (det >= -1e-6) continue;
        const tri = { ax: a.x, az: a.z, ay: a.y, bx: b.x, bz: b.z, by: b.y, cx: c.x, cz: c.z, cy: c.y, det };
        for (let x = Math.floor(Math.min(a.x, b.x, c.x)); x <= Math.floor(Math.max(a.x, b.x, c.x)); x++) {
          for (let z = Math.floor(Math.min(a.z, b.z, c.z)); z <= Math.floor(Math.max(a.z, b.z, c.z)); z++) {
            const key = `${x},${z}`;
            if (!cells.has(key)) cells.set(key, []);
            cells.get(key).push(tri);
          }
        }
      }
    }
  }
  return (x, z) => {
    // Preserve the existing y=0 pond/quest collision floor, including shallow soil troughs.
    let height = Math.max(0, groundElevation(x, z));
    if (!isEnabled()) return height;
    for (const t of cells.get(`${Math.floor(x)},${Math.floor(z)}`) ?? []) {
      const u = ((t.bz - t.cz) * (x - t.cx) + (t.cx - t.bx) * (z - t.cz)) / t.det;
      const v = ((t.cz - t.az) * (x - t.cx) + (t.ax - t.cx) * (z - t.cz)) / t.det;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) {
        height = Math.max(height, u * t.ay + v * t.by + (1 - u - v) * t.cy);
      }
    }
    return height;
  };
}

/** Instanced flagstones, seam moss & grass, pebbles and exposed roots, all seeded once at world build. */
export function createGroundRelief(scene, { trailTex, worldSpan, groundElevation }) {
  const group = new THREE.Group();
  group.name = 'ground_relief';
  const trail = canvasSampler(trailTex, worldSpan);
  const excluded = buildExclusions();
  const rand = mulberry32(0x570ae);
  const slabs = Array.from({ length: VARIANTS }, () => []);
  const placedSlabs = [];
  const tufts = [];
  const mossPads = [];
  const pebbles = [];
  const roots = [];

  // High-res (2048²) baked contact AO around every slab, cobble, and exposed root:
  // ~3.3 cm/texel over the playable woods, zero coplanar decals, zero shadow acne.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const px = canvas.width / CONTACT_SPAN;
  const contact = (x, z, yaw, sx, sz, strength) => {
    ctx.save();
    ctx.translate((x / CONTACT_SPAN + 0.5) * canvas.width, (z / CONTACT_SPAN + 0.5) * canvas.height);
    ctx.rotate(-yaw);
    ctx.scale(sx * px, sz * px);
    // Tight crevice socket hugging ~6–9cm around the stone rim (no blurry wide aura)
    const gradient = ctx.createRadialGradient(0, 0, 0.34, 0, 0, 0.57);
    gradient.addColorStop(0, `rgba(0,0,0,${strength})`);
    gradient.addColorStop(0.68, `rgba(0,0,0,${strength * 0.72})`);
    gradient.addColorStop(0.88, `rgba(0,0,0,${strength * 0.22})`);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(-0.6, -0.6, 1.2, 1.2);
    ctx.restore();
  };

  // Spatial hash for fast overlap avoidance & grass-through-slab exclusion
  const hashCell = 2;
  const slabGrid = new Map();
  const recordSlab = (entry) => {
    placedSlabs.push(entry);
    const gx = Math.floor(entry.x / hashCell);
    const gz = Math.floor(entry.z / hashCell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const key = `${gx + dx},${gz + dz}`;
        if (!slabGrid.has(key)) slabGrid.set(key, []);
        slabGrid.get(key).push(entry);
      }
    }
  };
  const overlapsSlab = (x, z, r, gap = 0.08) => {
    const list = slabGrid.get(`${Math.floor(x / hashCell)},${Math.floor(z / hashCell)}`);
    if (!list) return false;
    for (const s of list) {
      const minD = s.r + r + gap;
      if ((x - s.x) ** 2 + (z - s.z) ** 2 < minD * minD) return true;
    }
    return false;
  };
  const footprintExcluded = (x, z, r) =>
    excluded(x, z) ||
    [[r, 0], [-r, 0], [0, r], [0, -r]].some(([dx, dz]) => excluded(x + dx, z + dz));

  const addSlab = (x, z, sx, sz, sy, yaw, aoStrength = 0.72) => {
    const radius = Math.max(sx, sz) * 0.46;
    if (footprintExcluded(x, z, radius)) return false;
    if (overlapsSlab(x, z, radius, 0.07)) return false;
    const y = groundElevation(x, z) + (rand() - 0.5) * 0.012;
    const variant = Math.floor(rand() * VARIANTS);
    const item = {
      x,
      y,
      z,
      yaw,
      rx: (rand() - 0.5) * 0.075,
      rz: (rand() - 0.5) * 0.075,
      scale: [sx, sy, sz],
      color: STONE_COLORS[Math.floor(rand() * STONE_COLORS.length)],
    };
    slabs[variant].push(item);
    recordSlab({ x, z, r: radius, sx, sz, yaw });
    contact(x, z, yaw, sx, sz, aoStrength);
    return true;
  };

  // Pass 1: Organic cobbled hearth apron around the cauldron (two staggered circular rings)
  for (const [ringR, count, sMin, sMax] of [
    [2.32, 13, 0.72, 0.98],
    [3.38, 18, 0.78, 1.12],
  ]) {
    for (let i = 0; i < count; i++) {
      if (rand() > 0.86) continue;
      const a = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.24;
      const rr = ringR + (rand() - 0.5) * 0.36;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      if (trail(x, z, 0) < 0.45) continue;
      const sx = sMin + rand() * (sMax - sMin);
      const sz = sx * (0.72 + rand() * 0.28);
      const sy = 0.94 + rand() * 0.30;
      addSlab(x, z, sx, sz, sy, -a + (rand() - 0.5) * 0.45, 0.74);
    }
  }

  // Pass 2: Main trail flagstones (staggered hex-like spacing with organic jitter, no visible grid)
  const cell = 0.86;
  for (let iz = -34; iz <= 34; iz++) {
    const rowShift = (iz & 1) * 0.5;
    for (let ix = -34; ix <= 34; ix++) {
      const x = (ix + rowShift + (rand() - 0.5) * 0.56) * cell;
      const z = (iz + (rand() - 0.5) * 0.56) * cell;
      const r = Math.hypot(x, z);
      if (r < 3.7 || r > 29.5) continue;
      const t = trail(x, z, 0);
      const density = THREE.MathUtils.smoothstep(t, 0.48, 0.78) * 0.72;
      if (rand() > density) continue;
      const large = rand() < 0.38;
      const sx = large ? 0.86 + rand() * 0.30 : 0.60 + rand() * 0.26;
      const sz = sx * (0.68 + rand() * 0.28);
      const sy = 0.94 + rand() * 0.32;
      addSlab(x, z, sx, sz, sy, rand() * Math.PI * 2, 0.72);
    }
  }

  // Pass 3: Smaller companion cobbles nestled beside main slabs for natural size variety
  const mainCount = placedSlabs.length;
  for (let i = 0; i < mainCount; i++) {
    if (rand() > 0.45) continue;
    const s = placedSlabs[i];
    const a = rand() * Math.PI * 2;
    const dist = s.r + 0.26 + rand() * 0.16;
    const cx = s.x + Math.cos(a) * dist;
    const cz = s.z + Math.sin(a) * dist;
    if (trail(cx, cz, 0) < 0.42 || Math.hypot(cx, cz) < 1.9) continue;
    const sx = 0.34 + rand() * 0.18;
    const sz = sx * (0.72 + rand() * 0.32);
    const sy = 0.78 + rand() * 0.24;
    addSlab(cx, cz, sx, sz, sy, rand() * Math.PI * 2, 0.58);
  }

  // Pass 4: Seam grass tufts, velvety moss cushions, and pebble clusters hugging slab edges
  for (const s of placedSlabs) {
    const rCenter = Math.hypot(s.x, s.z);
    const tCenter = trail(s.x, s.z, 0);
    // Seam grass tufts (fewer right next to the hot campfire, richer along trail edges)
    const tuftCount = rCenter < 2.8 ? (rand() < 0.45 ? 1 : 0) : (rand() < 0.45 ? 3 : 2);
    for (let j = 0; j < tuftCount; j++) {
      const a = rand() * Math.PI * 2;
      const lx = Math.cos(a) * s.sx * 0.47;
      const lz = Math.sin(a) * s.sz * 0.47;
      let tx = s.x + lx * Math.cos(s.yaw) + lz * Math.sin(s.yaw);
      let tz = s.z - lx * Math.sin(s.yaw) + lz * Math.cos(s.yaw);
      if (excluded(tx, tz)) continue;
      // Move only the tuft out beyond the irregular rim; keep the original random stream
      // for moss, pebbles and roots. The complete mask is checked after all rocks load.
      const dx = Math.cos(a) * (s.sx * 0.06 + 0.24);
      const dz = Math.sin(a) * (s.sz * 0.06 + 0.24);
      tx += dx * Math.cos(s.yaw) + dz * Math.sin(s.yaw);
      tz += -dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw);
      const sc = (0.72 + rand() * 0.48) * (tCenter < 0.65 ? 1.15 : 0.92);
      tufts.push({ x: tx, y: groundElevation(tx, tz) - 0.004, z: tz, yaw: a + rand() * 1.4, scale: [sc, sc, sc] });
    }

    // Low velvety moss cushions tucked into slab corners/seams
    const mossCount = rCenter < 2.6 ? (rand() < 0.3 ? 1 : 0) : (rand() < 0.65 ? 2 : 1);
    for (let j = 0; j < mossCount; j++) {
      const a = rand() * Math.PI * 2;
      const lx = Math.cos(a) * s.sx * 0.45;
      const lz = Math.sin(a) * s.sz * 0.45;
      const mx = s.x + lx * Math.cos(s.yaw) + lz * Math.sin(s.yaw);
      const mz = s.z - lx * Math.sin(s.yaw) + lz * Math.cos(s.yaw);
      if (excluded(mx, mz)) continue;
      const ms = 0.08 + rand() * 0.075;
      mossPads.push({
        x: mx,
        y: groundElevation(mx, mz) - 0.003,
        z: mz,
        yaw: rand() * Math.PI * 2,
        scale: [ms * (0.9 + rand() * 0.4), ms * (0.85 + rand() * 0.35), ms * (0.9 + rand() * 0.4)],
      });
    }

    // Small pebble cluster nestled in soil seams near some slabs
    if (rand() < 0.52) {
      const a = rand() * Math.PI * 2;
      const baseX = s.x + Math.cos(a) * (s.r + 0.06 + rand() * 0.14);
      const baseZ = s.z + Math.sin(a) * (s.r + 0.06 + rand() * 0.14);
      const nPeb = 2 + Math.floor(rand() * 3);
      for (let k = 0; k < nPeb; k++) {
        const px0 = baseX + (rand() - 0.5) * 0.22;
        const pz0 = baseZ + (rand() - 0.5) * 0.22;
        if (excluded(px0, pz0) || overlapsSlab(px0, pz0, 0.02, -0.02)) continue;
        const ps = 0.024 + rand() ** 1.8 * 0.052;
        pebbles.push({
          x: px0,
          y: groundElevation(px0, pz0) + ps * 0.14,
          z: pz0,
          yaw: rand() * Math.PI * 2,
          rx: (rand() - 0.5) * 0.35,
          rz: (rand() - 0.5) * 0.35,
          scale: [ps * (0.9 + rand() * 0.45), ps * 0.52, ps * (0.75 + rand() * 0.45)],
          color: PEBBLE_COLORS[Math.floor(rand() * PEBBLE_COLORS.length)],
        });
      }
    }
  }

  // Pass 5: Exposed gnarled roots radiating from near-trail trees onto path shoulders
  const rootLists = [[], []];
  const pushRoot = (rx, rz, yaw, len, thick) => {
    const entry = {
      x: rx,
      y: groundElevation(rx, rz),
      z: rz,
      yaw,
      scale: [len, thick, thick],
      color: ROOT_COLORS[Math.floor(rand() * ROOT_COLORS.length)],
    };
    roots.push(entry);
    rootLists[roots.length & 1].push(entry);
    contact(rx, rz, yaw, len * 1.15, 0.22 * thick, 0.56);
    if (rand() < 0.65) {
      const ms = 0.075 + rand() * 0.06;
      mossPads.push({
        x: rx + (rand() - 0.5) * 0.22,
        y: groundElevation(rx, rz) - 0.003,
        z: rz + (rand() - 0.5) * 0.22,
        yaw: rand() * Math.PI * 2,
        scale: [ms, ms * 0.85, ms],
      });
    }
  };
  for (const tree of TREES) {
    if (tree.perimeter) continue;
    let placedForTree = 0;
    for (let k = 0; k < 12 && roots.length < 64 && placedForTree < 2; k++) {
      const a = (k / 12) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const dist = (tree.trunkRadius ?? 0.4) + 1.05 + rand() * 1.75;
      const rx = tree.x + Math.cos(a) * dist;
      const rz = tree.z + Math.sin(a) * dist;
      const t = trail(rx, rz, 0);
      if (t < 0.18 || t > 0.62 || Math.hypot(rx, rz) < 3.8) continue;
      if ([-0.45, 0, 0.45].some((d) => excluded(rx + Math.cos(a) * d, rz + Math.sin(a) * d))) continue;
      if (overlapsSlab(rx, rz, 0.2, 0.04)) continue;
      pushRoot(rx, rz, -a, 0.85 + rand() * 0.72, 0.85 + rand() * 0.5);
      placedForTree++;
    }
  }

  // Pass 6: Shoulder pebbles & additional exposed root knuckles along trail borders
  for (let i = 0; i < 4800; i++) {
    const x = (rand() - 0.5) * 58;
    const z = (rand() - 0.5) * 58;
    const t = trail(x, z, 0);
    if (t < 0.22 || t > 0.68 || Math.hypot(x, z) < 2.2 || excluded(x, z)) continue;
    if (overlapsSlab(x, z, 0.05, 0.0)) continue;
    const s = 0.026 + rand() ** 2 * 0.064;
    pebbles.push({
      x,
      y: groundElevation(x, z) + s * 0.14,
      z,
      yaw: rand() * Math.PI * 2,
      rx: (rand() - 0.5) * 0.3,
      rz: (rand() - 0.5) * 0.3,
      scale: [s * (0.85 + rand() * 0.5), s * 0.54, s * (0.7 + rand() * 0.55)],
      color: PEBBLE_COLORS[Math.floor(rand() * PEBBLE_COLORS.length)],
    });
    if (roots.length < 76 && rand() < 0.28 && t < 0.48 && Math.hypot(x, z) > 4.4) {
      // Orient root roughly from the grass edge into the path shoulder using local trail gradient
      const gx = trail(x + 0.4, z, 0) - trail(x - 0.4, z, 0);
      const gz = trail(x, z + 0.4, 0) - trail(x, z - 0.4, 0);
      const a = Math.atan2(gz, gx) + (rand() - 0.5) * 0.7;
      const yaw = -a;
      if ([-0.45, 0.45].some((d) => excluded(x + Math.cos(a) * d, z + Math.sin(a) * d))) continue;
      if (overlapsSlab(x, z, 0.22, 0.04)) continue;
      pushRoot(x, z, yaw, 0.78 + rand() * 0.62, 0.8 + rand() * 0.45);
    }
  }

  // Matte materials: isotropic rotated dual-octave normal slopes retain surface relief.
  const { grain: detailMap, slopes: slopeMap } = groundDetail();
  const wx = positionWorld.x;
  const wz = positionWorld.z;
  const sc1 = float(0.9455), ss1 = float(0.3256);   // +19°
  const sc2 = float(0.8290), ss2 = float(-0.5592);  // -34°
  const suvA = vec2(wx.mul(sc1).sub(wz.mul(ss1)), wx.mul(ss1).add(wz.mul(sc1))).mul(1.05);
  const suvB = vec2(wx.mul(sc2).sub(wz.mul(ss2)), wx.mul(ss2).add(wz.mul(sc2))).mul(2.85).add(vec2(0.37, 0.71));
  const grainA = texture(detailMap, suvA);
  const grainB = texture(detailMap, suvB);
  const slopeARaw = texture(slopeMap, suvA).ba.sub(0.5).mul(2.0);
  const slopeBRaw = texture(slopeMap, suvB).ba.sub(0.5).mul(2.0);
  const slopeA = vec2(slopeARaw.x.mul(sc1).add(slopeARaw.y.mul(ss1)), slopeARaw.y.mul(sc1).sub(slopeARaw.x.mul(ss1)));
  const slopeB = vec2(slopeBRaw.x.mul(sc2).add(slopeBRaw.y.mul(ss2)), slopeBRaw.y.mul(sc2).sub(slopeBRaw.x.mul(ss2)));
  const stoneHeight = grainA.g.mul(0.62).add(grainB.g.mul(0.38));
  const stoneSlope = slopeA.mul(0.62).add(slopeB.mul(0.38));
  const hearthWarmth = smoothstep(8.4, 1.2, length(positionWorld.xz));

  const stone = new THREE.MeshPhysicalNodeMaterial({ vertexColors: true, roughness: 1, metalness: 0, specularIntensity: 0, envMapIntensity: 0 });
  const stonePertView = cameraViewMatrix.mul(vec4(stoneSlope.x.mul(0.52), float(0), stoneSlope.y.mul(0.52), float(0))).xyz;
  stone.normalNode = normalView.add(stonePertView).normalize();
  const mossCreep = smoothstep(0.036, -0.02, positionLocal.y).mul(grainA.b).mul(0.52);
  const flagstonePaint = texture(getDecorTexture('flagstone'), suvA.mul(0.76)).rgb;
  // Slightly accentuate the painted slate cracks & gouache grain so stones read crisply up close
  const flagstoneCrisp = flagstonePaint.sub(0.32).mul(1.38).add(0.42).clamp(0.18, 1.35);
  let stoneTint = mix(vec3(1.0), flagstoneCrisp.mul(1.32), float(0.9));
  stoneTint = mix(stoneTint, stoneTint.mul(color(0x5b7c5a)), mossCreep);
  stoneTint = stoneTint.mul(mix(float(0.90), float(1.10), stoneHeight));
  stoneTint = mix(stoneTint, stoneTint.mul(vec3(1.18, 1.04, 0.88)), hearthWarmth.mul(0.62));
  stone.colorNode = stoneTint;
  stone.emissiveNode = color(0xff7d2a).mul(hearthWarmth.mul(0.065));

  const stoneMeshes = slabs.map((list, i) =>
    instances(group, `path_slabs_${i}`, slabGeometry(0xabc0 + i * 17, i), stone, list, true)
  );
  const pebbleMesh = instances(group, 'path_pebbles', new THREE.IcosahedronGeometry(1, 0), stone, pebbles);
  const footprints = grassFootprintsFor(scene);
  for (const mesh of [...stoneMeshes, pebbleMesh]) if (mesh) footprints.addMesh(mesh);

  // Seam grass tufts harmonized with PR #22 grass.js
  const tuftMat = new THREE.MeshToonNodeMaterial({
    gradientMap: TOON_GRADIENT,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  tuftMat.emissiveNode = color(0xff7d2a).mul(hearthWarmth.mul(0.04));
  const tuftGeo = seamTuftGeometry();
  const p = tuftGeo.attributes.position;
  let tuftRadius = 0;
  for (let i = 0; i < p.count; i++) tuftRadius = Math.max(tuftRadius, Math.hypot(p.getX(i), p.getZ(i)));
  const ready = footprints.ready().then(() => {
    const clear = tufts.filter((t) => !footprints.excludes(t.x, t.z, ROCK_MARGIN + tuftRadius * t.scale[0]));
    instances(group, 'path_seam_grass', tuftGeo, tuftMat, clear);
    group.userData.counts.tufts = clear.length;
  });

  // Velvety moss cushions hugging slab corners & seams
  const mossMat = new THREE.MeshToonNodeMaterial({
    gradientMap: TOON_GRADIENT,
    vertexColors: true,
  });
  mossMat.emissiveNode = color(0xff7d2a).mul(hearthWarmth.mul(0.03));
  instances(group, 'path_seam_moss', mossCushionGeometry(), mossMat, mossPads);

  // Exposed gnarled roots with hand-painted enchanted bark & micro-relief
  const bark = new THREE.MeshPhysicalNodeMaterial({ roughness: 1, metalness: 0, specularIntensity: 0, envMapIntensity: 0 });
  const rootBarkPaint = texture(getDecorTexture('enchantedBark'), vec2(uv().y.mul(1.2), uv().x.mul(2.4))).rgb;
  bark.colorNode = rootBarkPaint.mul(1.55);
  const barkSlope = texture(slopeMap, positionWorld.xz.mul(3.4)).ba.sub(0.5).mul(2.0);
  bark.normalNode = normalView.add(cameraViewMatrix.mul(vec4(barkSlope.x.mul(0.45), float(0), barkSlope.y.mul(0.45), float(0))).xyz).normalize();
  rootLists.forEach((list, i) => {
    if (list.length) instances(group, `path_roots_${i}`, rootGeometry(0x7007 + i * 31), bark, list);
  });

  group.userData.counts = {
    slabs: placedSlabs.length,
    tufts: tufts.length,
    moss: mossPads.length,
    pebbles: pebbles.length,
    roots: roots.length,
  };
  scene.add(group);
  onToggle('slabs', (on) => {
    group.visible = on;
  });

  const contactTexture = new THREE.CanvasTexture(canvas);
  contactTexture.flipY = false;
  contactTexture.needsUpdate = true;

  // Retain the original coarse rejection to keep the seeded field stable; the full mesh
  // footprints (including rim, tilt and blade reach) are checked before any tuft is spawned.
  const onSlab = (x, z) => {
    const list = slabGrid.get(`${Math.floor(x / hashCell)},${Math.floor(z / hashCell)}`);
    if (!list) return false;
    for (const s of list) {
      const r = s.r * 0.88;
      if ((x - s.x) ** 2 + (z - s.z) ** 2 < r * r) return true;
    }
    return false;
  };

  return {
    contactTexture,
    ready,
    contactSpan: CONTACT_SPAN,
    onSlab,
    surfaceHeight: createSurfaceSampler(stoneMeshes, groundElevation, () => group.visible),
  };
}
