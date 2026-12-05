import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { color, float, fract, sin, cos, time, vec2, vec3, PI, texture, modelPosition } from 'three/tsl';
import {
  CAULDRON,
  CLEARING_RADIUS,
  FOREST_RADIUS,
  INGREDIENT_SPOTS,
  POND,
  CAMP_LOGS,
  TRAILS,
  TREES,
  ROCKS,
  STUMPS,
  distToTrails,
} from '../shared/level.js';
import {
  createForestGroundMaterial,
  createFoliageMaterial,
  createBarkMaterial,
  createMossyRockMaterial,
  createGrassTuftMaterial,
  createBiolumCapMaterial,
  createForestPondMaterial,
  createMoonbeamMaterial,
  createSpotAuraMaterial,
  createFireflyMaterial,
  createEmberMaterial,
  toPeakToon,
  TOON_GRADIENT,
  rimLightNode,
} from './materials.js';

// Modular Night Forest world builder: 100% GPU-instanced trees, rocks, stumps, bioluminescent
// mushrooms, ferns, fireflies, baked curved dirt trails, central campfire sanctuary, and 8
// handcrafted foraging landmarks — designed for locked 60 FPS on WebGPU Retina.

const WORLD_SPAN = 136; // 136 m x 136 m ground plane (-68..+68) so hills fade cleanly into fog

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gentle perimeter hillslope outside the flat playable radius (keeps playable floor at y = 0). */
export function perimeterElevation(x, z) {
  const r = Math.hypot(x, z);
  if (r <= FOREST_RADIUS + 1.0) return 0;
  const t = THREE.MathUtils.smoothstep(r, FOREST_RADIUS + 1.0, 46.5);
  const angle = Math.atan2(z, x);
  const ridge = 1.0 + Math.sin(angle * 5 + 0.6) * 0.28 + Math.cos(angle * 3 - 0.4) * 0.22;
  return t * t * 3.8 * ridge;
}

/** Normalize geometries to matching non-indexed attributes before merging. */
function safeMerge(geos, keepUv = true) {
  const allHaveColor = geos.every((g) => !!g.getAttribute('color'));
  const norm = geos.map((src) => {
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!keepUv && g.getAttribute('uv')) g.deleteAttribute('uv');
    if (!allHaveColor && g.getAttribute('color')) g.deleteAttribute('color');
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && !(keepUv && name === 'uv') && !(allHaveColor && name === 'color')) {
        g.deleteAttribute(name);
      }
    }
    return g;
  });
  const merged = mergeGeometries(norm, false);
  for (const g of norm) g.dispose();
  return merged;
}

/** Bake packed-earth trails (R), lush glades (G), and pond shoreline (B) into a single texture. */
function createTrailTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  const toPx = (wx, wz) => [((wx / WORLD_SPAN) + 0.5) * size, ((wz / WORLD_SPAN) + 0.5) * size];
  const mToPx = (m) => (m / WORLD_SPAN) * size;

  ctx.globalCompositeOperation = 'lighter';

  // Green channel: lush clearing grass & glade rings around each ingredient spot
  const drawRadial = (wx, wz, rInner, rOuter, color) => {
    const [cx, cy] = toPx(wx, wz);
    const g = ctx.createRadialGradient(cx, cy, mToPx(rInner), cx, cy, mToPx(rOuter));
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, mToPx(rOuter), 0, Math.PI * 2);
    ctx.fill();
  };

  drawRadial(0, 0, 3.0, CLEARING_RADIUS + 2.4, 'rgba(0, 235, 0, 0.92)');
  for (const spot of INGREDIENT_SPOTS) {
    drawRadial(spot.pos[0], spot.pos[2], 1.2, 5.2, 'rgba(0, 210, 0, 0.85)');
  }

  // Red channel: packed-earth clearing heart & branching dirt trails
  drawRadial(0, 0, 1.8, 5.8, 'rgba(245, 0, 0, 0.95)');
  for (const spot of INGREDIENT_SPOTS) {
    drawRadial(spot.pos[0], spot.pos[2], 0.8, 2.7, 'rgba(205, 0, 0, 0.82)');
  }

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  TRAILS.forEach((poly, idx) => {
    const main = idx < 8;
    const passes = main
      ? [
          { w: 3.1, a: 0.34 },
          { w: 2.15, a: 0.52 },
          { w: 1.3, a: 0.65 },
        ]
      : [
          { w: 2.2, a: 0.26 },
          { w: 1.35, a: 0.45 },
        ];
    for (const p of passes) {
      ctx.strokeStyle = `rgba(235, 0, 0, ${p.a})`;
      ctx.lineWidth = mToPx(p.w);
      ctx.beginPath();
      poly.forEach(([wx, wz], i) => {
        const [px, py] = toPx(wx, wz);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
  });

  // Blue channel: damp mossy pond shore
  const [px, py] = toPx(POND.x, POND.z);
  ctx.save();
  ctx.translate(px, py);
  ctx.scale(mToPx(POND.rx + 1.4), mToPx(POND.rz + 1.4));
  const pg = ctx.createRadialGradient(0, 0, 0.45, 0, 0, 1.0);
  pg.addColorStop(0, 'rgba(0, 0, 255, 0.95)');
  pg.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Build the sculpted forest ground plane (flat inside playable area, wooded hillside perimeter). */
function buildGround(scene, trailTex) {
  const geo = new THREE.PlaneGeometry(WORLD_SPAN, WORLD_SPAN, 72, 72);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, perimeterElevation(x, z));
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, createForestGroundMaterial(trailTex, WORLD_SPAN));
  mesh.name = 'forest_ground';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.raycast = () => {};
  scene.add(mesh);
}

/** Stylized Peak pine geometry (tapered trunk + 3-tier slightly irregular conical boughs). */
function buildPineGeometries() {
  const trunk = new THREE.CylinderGeometry(0.16, 0.36, 3.3, 7);
  trunk.translate(0, 1.65, 0);

  const tiers = [
    { r: 2.08, h: 2.85, y: 3.05, segs: 8, wobble: 0.14 },
    { r: 1.56, h: 2.65, y: 4.85, segs: 8, wobble: 0.11 },
    { r: 0.98, h: 2.35, y: 6.55, segs: 7, wobble: 0.08 },
  ];
  const crownParts = tiers.map((t, idx) => {
    const cone = new THREE.ConeGeometry(t.r, t.h, t.segs);
    const pos = cone.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < 0) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        const ang = Math.atan2(z, x);
        const bump = 1.0 + Math.sin(ang * 3 + idx * 1.9) * t.wobble;
        const droop = Math.cos(ang * 4 + idx) * 0.12;
        pos.setXYZ(i, x * bump, y + droop, z * bump);
      }
    }
    cone.rotateY(idx * 0.45);
    cone.translate(0, t.y, 0);
    cone.computeVertexNormals();
    return cone;
  });
  const crown = safeMerge(crownParts, false);
  for (const g of crownParts) g.dispose();
  return { trunk, crown };
}

/** Stylized Peak broadleaf tree geometry (slightly crooked trunk + bulbous multi-puff canopy). */
function buildBroadleafGeometries() {
  const base = new THREE.CylinderGeometry(0.24, 0.38, 2.4, 7);
  base.translate(0, 1.2, 0);
  const upper = new THREE.CylinderGeometry(0.15, 0.24, 2.0, 7);
  upper.rotateZ(0.12);
  upper.translate(-0.12, 3.1, 0.04);
  const branch = new THREE.CylinderGeometry(0.08, 0.14, 1.35, 6);
  branch.rotateZ(-0.62);
  branch.rotateY(0.5);
  branch.translate(0.45, 3.3, 0.22);
  const trunk = safeMerge([base, upper, branch], false);
  base.dispose();
  upper.dispose();
  branch.dispose();

  const puffs = [
    { r: 1.55, pos: [0, 4.65, 0], scale: [1.12, 0.9, 1.05] },
    { r: 1.15, pos: [0.95, 4.3, 0.45], scale: [1.05, 0.85, 1.0] },
    { r: 1.18, pos: [-0.9, 4.4, -0.35], scale: [1.0, 0.88, 1.08] },
    { r: 1.05, pos: [-0.15, 5.45, 0.25], scale: [1.08, 0.82, 0.98] },
  ];
  const crownParts = puffs.map((p) => {
    const g = new THREE.IcosahedronGeometry(p.r, 1);
    g.scale(...p.scale);
    g.translate(...p.pos);
    return g;
  });
  const crown = safeMerge(crownParts, false);
  for (const g of crownParts) g.dispose();
  return { trunk, crown };
}

/** Sculpted mossy Peak boulder geometry with baked moss-top / slate-side vertex colors. */
function buildMossyBoulderGeometry() {
  const geo = new THREE.DodecahedronGeometry(1.0, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const n = 1.0 + Math.sin(x * 3.1 + z * 2.3) * 0.14 + Math.cos(y * 3.7 - x * 2.1) * 0.1;
    x *= n * 1.12;
    z *= n * 0.96;
    y = y < 0 ? y * 0.58 : y * n * 0.92;
    pos.setXYZ(i, x, y + 0.42, z);
  }
  geo.computeVertexNormals();

  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const mossTop = new THREE.Color(0x4b7f5a);
  const slateSide = new THREE.Color(0x556478);
  const slateDark = new THREE.Color(0x3e4b5e);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const ny = norm.getY(i);
    const py = pos.getY(i);
    if (ny > 0.34 && py > 0.32) {
      tmp.copy(slateSide).lerp(mossTop, THREE.MathUtils.smoothstep(ny, 0.34, 0.72));
    } else {
      tmp.copy(slateDark).lerp(slateSide, THREE.MathUtils.clamp(py / 0.85, 0, 1));
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Stylized flared tree stump geometry. */
function buildStumpGeometry() {
  const g = new THREE.CylinderGeometry(0.84, 1.12, 1.0, 8);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < 0) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const flare = 1.0 + Math.sin(Math.atan2(z, x) * 4) * 0.14;
      pos.setXYZ(i, x * flare, y, z * flare);
    }
  }
  g.translate(0, 0.5, 0);
  g.computeVertexNormals();
  return g;
}

/** Stylized crossed low-poly fern / forest grass tuft geometry. */
function buildGrassTuftGeometry() {
  const blades = [];
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI + (i % 2) * 0.2;
    const plane = new THREE.PlaneGeometry(0.32, 0.42, 1, 2);
    const p = plane.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k) + 0.21; // 0..0.42
      const t = y / 0.42;
      const x = p.getX(k) * (1 - t * 0.78);
      const bend = t * t * 0.11;
      p.setXYZ(k, x, y, bend);
    }
    plane.rotateY(ang);
    plane.computeVertexNormals();
    blades.push(plane);
  }
  const merged = safeMerge(blades, false);
  for (const b of blades) b.dispose();
  return merged;
}

/** Populate all instanced trees, boulders, stumps, mushrooms, and grass tufts. */
function buildInstancedForest(scene) {
  const barkMat = createBarkMaterial();
  const pineMat = createFoliageMaterial(0.18);
  const leafMat = createFoliageMaterial(0.16);
  const rockMat = createMossyRockMaterial();
  const grassMat = createGrassTuftMaterial();

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  // --- 1. Pines & Broadleaf trees ---
  const pines = TREES.filter((t) => t.kind === 'pine');
  const broads = TREES.filter((t) => t.kind === 'broadleaf');

  const pineGeo = buildPineGeometries();
  const pineTrunks = new THREE.InstancedMesh(pineGeo.trunk, barkMat, pines.length);
  const pineCrowns = new THREE.InstancedMesh(pineGeo.crown, pineMat, pines.length);
  pineTrunks.castShadow = true;
  pineTrunks.receiveShadow = true;
  pineCrowns.castShadow = true;
  pineCrowns.receiveShadow = false;
  pineTrunks.raycast = pineCrowns.raycast = () => {};

  const pinePalette = [0x1f4f44, 0x265e4d, 0x1d464a, 0x2c664e, 0x225241];
  const barkPalette = [0x82604b, 0x916d56, 0x765643];
  pines.forEach((t, i) => {
    const elev = perimeterElevation(t.x, t.z);
    dummy.position.set(t.x, elev - 0.08, t.z);
    dummy.rotation.set(t.tiltX, t.rotY, t.tiltZ);
    dummy.scale.set(t.scale, t.scale * (0.94 + (i % 5) * 0.045), t.scale);
    dummy.updateMatrix();
    pineTrunks.setMatrixAt(i, dummy.matrix);
    pineCrowns.setMatrixAt(i, dummy.matrix);

    col.setHex(barkPalette[i % barkPalette.length]);
    pineTrunks.setColorAt(i, col);
    col.setHex(pinePalette[i % pinePalette.length]).offsetHSL(t.hueShift * 0.25, 0, t.perimeter ? -0.03 : 0.02);
    pineCrowns.setColorAt(i, col);
  });
  pineTrunks.instanceMatrix.needsUpdate = true;
  pineCrowns.instanceMatrix.needsUpdate = true;
  pineTrunks.instanceColor.needsUpdate = true;
  pineCrowns.instanceColor.needsUpdate = true;
  scene.add(pineTrunks, pineCrowns);

  const broadGeo = buildBroadleafGeometries();
  const broadTrunks = new THREE.InstancedMesh(broadGeo.trunk, barkMat, broads.length);
  const broadCrowns = new THREE.InstancedMesh(broadGeo.crown, leafMat, broads.length);
  broadTrunks.castShadow = true;
  broadTrunks.receiveShadow = true;
  broadCrowns.castShadow = true;
  broadCrowns.receiveShadow = false;
  broadTrunks.raycast = broadCrowns.raycast = () => {};

  const leafPalette = [0x2a614b, 0x336f54, 0x255652, 0x397454];
  broads.forEach((t, i) => {
    const elev = perimeterElevation(t.x, t.z);
    dummy.position.set(t.x, elev - 0.08, t.z);
    dummy.rotation.set(t.tiltX, t.rotY, t.tiltZ);
    dummy.scale.set(t.scale, t.scale * (0.95 + (i % 4) * 0.04), t.scale);
    dummy.updateMatrix();
    broadTrunks.setMatrixAt(i, dummy.matrix);
    broadCrowns.setMatrixAt(i, dummy.matrix);

    col.setHex(barkPalette[(i + 1) % barkPalette.length]);
    broadTrunks.setColorAt(i, col);
    col.setHex(leafPalette[i % leafPalette.length]).offsetHSL(t.hueShift * 0.25, 0, 0.02);
    broadCrowns.setColorAt(i, col);
  });
  broadTrunks.instanceMatrix.needsUpdate = true;
  broadCrowns.instanceMatrix.needsUpdate = true;
  broadTrunks.instanceColor.needsUpdate = true;
  broadCrowns.instanceColor.needsUpdate = true;
  scene.add(broadTrunks, broadCrowns);

  // --- 2. Mossy Boulders ---
  const rockGeo = buildMossyBoulderGeometry();
  const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, ROCKS.length);
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  rockMesh.raycast = () => {};
  ROCKS.forEach((rk, i) => {
    const elev = perimeterElevation(rk.x, rk.z);
    dummy.position.set(rk.x, elev - 0.06, rk.z);
    dummy.rotation.set((i % 3 - 1) * 0.12, rk.rotY, ((i * 7) % 3 - 1) * 0.1);
    dummy.scale.set(rk.radius, rk.height, rk.radius * (0.85 + (rk.variant * 0.12)));
    dummy.updateMatrix();
    rockMesh.setMatrixAt(i, dummy.matrix);
    const tint = 0.88 + (rk.variant * 0.09);
    col.setRGB(tint * 0.96, tint, tint * 1.05);
    rockMesh.setColorAt(i, col);
  });
  rockMesh.instanceMatrix.needsUpdate = true;
  rockMesh.instanceColor.needsUpdate = true;
  scene.add(rockMesh);

  // --- 3. Hollow / Mossy Stumps ---
  const stumpGeo = buildStumpGeometry();
  const stumpMesh = new THREE.InstancedMesh(stumpGeo, barkMat, STUMPS.length);
  stumpMesh.castShadow = true;
  stumpMesh.receiveShadow = true;
  stumpMesh.raycast = () => {};
  STUMPS.forEach((st, i) => {
    dummy.position.set(st.x, -0.02, st.z);
    dummy.rotation.set(0, st.rotY, 0);
    dummy.scale.set(st.radius, st.height, st.radius);
    dummy.updateMatrix();
    stumpMesh.setMatrixAt(i, dummy.matrix);
    col.setHex(barkPalette[i % barkPalette.length]);
    stumpMesh.setColorAt(i, col);
  });
  stumpMesh.instanceMatrix.needsUpdate = true;
  stumpMesh.instanceColor.needsUpdate = true;
  scene.add(stumpMesh);

  // --- 4. Bioluminescent Forest Mushrooms (stems + glowing caps) ---
  const rand = mulberry32(0x91c3a8d1);
  const mushData = [];
  // Clusters around stumps
  for (const st of STUMPS) {
    const n = 2 + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      const a = rand() * Math.PI * 2;
      const d = st.radius + 0.18 + rand() * 0.45;
      mushData.push({ x: st.x + Math.cos(a) * d, z: st.z + Math.sin(a) * d, s: 0.7 + rand() * 0.85, c: Math.floor(rand() * 4) });
    }
  }
  // Fairy ring around Bluecap landmark (index 3)
  const blueSpot = INGREDIENT_SPOTS[3].pos;
  for (let k = 0; k < 18; k++) {
    const a = (k / 18) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const d = 1.05 + rand() * 1.9;
    mushData.push({ x: blueSpot[0] + Math.cos(a) * d, z: blueSpot[2] + Math.sin(a) * d, s: 0.85 + rand() * 1.15, c: k % 2 });
  }
  // Scattered magical mushrooms along mossy tree bases & clearing rim
  for (let k = 0; k < 42; k++) {
    const t = TREES[Math.floor(rand() * Math.min(95, TREES.length))];
    const a = rand() * Math.PI * 2;
    const d = t.trunkRadius + 0.25 + rand() * 0.75;
    mushData.push({ x: t.x + Math.cos(a) * d, z: t.z + Math.sin(a) * d, s: 0.65 + rand() * 0.9, c: Math.floor(rand() * 4) });
  }

  const stemGeo = new THREE.CylinderGeometry(0.032, 0.048, 0.2, 6);
  stemGeo.translate(0, 0.1, 0);
  const capGeo = new THREE.SphereGeometry(0.13, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58);
  capGeo.translate(0, 0.17, 0);

  const stemMat = new THREE.MeshToonNodeMaterial({ color: 0xdce8e0, gradientMap: TOON_GRADIENT });
  const capMat = createBiolumCapMaterial();
  const stemInst = new THREE.InstancedMesh(stemGeo, stemMat, mushData.length);
  const capInst = new THREE.InstancedMesh(capGeo, capMat, mushData.length);
  stemInst.raycast = capInst.raycast = () => {};

  const mushColors = [0x42e2ff, 0x4ef7c2, 0x76adff, 0xb884ff];
  mushData.forEach((m, i) => {
    dummy.position.set(m.x, 0, m.z);
    dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
    dummy.scale.set(m.s, m.s * (0.85 + rand() * 0.45), m.s);
    dummy.updateMatrix();
    stemInst.setMatrixAt(i, dummy.matrix);
    capInst.setMatrixAt(i, dummy.matrix);
    col.setHex(mushColors[m.c % mushColors.length]);
    capInst.setColorAt(i, col);
  });
  stemInst.instanceMatrix.needsUpdate = true;
  capInst.instanceMatrix.needsUpdate = true;
  capInst.instanceColor.needsUpdate = true;
  scene.add(stemInst, capInst);

  // --- 5. Swaying Forest Ferns / Grass Tufts ---
  const grassPositions = [];
  for (let attempt = 0; attempt < 900 && grassPositions.length < 260; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 4.6 + Math.sqrt(rand()) * (FOREST_RADIUS - 5.2);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (distToTrails(x, z) < 1.35) continue;
    const nx = (x - POND.x) / (POND.rx + 0.5);
    const nz = (z - POND.z) / (POND.rz + 0.5);
    if (nx * nx + nz * nz < 1) continue;
    grassPositions.push({ x, z, s: 0.75 + rand() * 0.8, rot: rand() * Math.PI * 2, tint: rand() });
  }
  const tuftGeo = buildGrassTuftGeometry();
  const grassInst = new THREE.InstancedMesh(tuftGeo, grassMat, grassPositions.length);
  grassInst.castShadow = false;
  grassInst.receiveShadow = false;
  grassInst.raycast = () => {};
  const grassPalette = [0x326448, 0x3f7553, 0x2b5743, 0x48825a];
  grassPositions.forEach((g, i) => {
    dummy.position.set(g.x, 0, g.z);
    dummy.rotation.set(0, g.rot, 0);
    dummy.scale.set(g.s, g.s * (0.85 + (i % 3) * 0.14), g.s);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
    col.setHex(grassPalette[Math.floor(g.tint * grassPalette.length) % grassPalette.length]);
    grassInst.setColorAt(i, col);
  });
  grassInst.instanceMatrix.needsUpdate = true;
  grassInst.instanceColor.needsUpdate = true;
  scene.add(grassInst);
}

/** Central sanctuary clearing: mossy stone ring, rustic camp log seats, and rising ember beacon. */
function buildCentralClearing(scene) {
  const stoneParts = [];
  const baseStone = buildMossyBoulderGeometry();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  // Mossy sanctuary ring stones around radius ~3.95 m (leave wide open trail gaps + south spawn approach)
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2 + 0.18;
    const x = Math.cos(ang) * 3.95;
    const z = Math.sin(ang) * 3.95;
    if (distToTrails(x, z) < 1.25) continue;
    if (z > 2.2 && Math.abs(x) < 2.8) continue;
    const g = baseStone.clone();
    p.set(x, -0.05, z);
    e.set(0.08 * Math.sin(i), ang + 0.4, 0.06 * Math.cos(i));
    q.setFromEuler(e);
    s.set(0.42 + (i % 3) * 0.06, 0.22 + (i % 2) * 0.05, 0.34 + ((i + 1) % 3) * 0.05);
    m.compose(p, q, s);
    g.applyMatrix4(m);
    stoneParts.push(g);
  }
  baseStone.dispose();

  if (stoneParts.length) {
    const stoneRing = new THREE.Mesh(safeMerge(stoneParts, false), createMossyRockMaterial());
    stoneRing.castShadow = true;
    stoneRing.receiveShadow = true;
    stoneRing.raycast = () => {};
    scene.add(stoneRing);
    for (const g of stoneParts) g.dispose();
  }

  // Rustic wooden camp log benches on south-west & south-east edge of the clearing
  const logParts = [];
  for (const log of CAMP_LOGS) {
    const g = new THREE.CylinderGeometry(log.radius * 0.94, log.radius, log.length, 8);
    g.rotateZ(Math.PI / 2);
    p.set(log.x, log.radius * 0.82, log.z);
    e.set(0, log.rotY, 0);
    q.setFromEuler(e);
    s.set(1, 1, 1);
    m.compose(p, q, s);
    g.applyMatrix4(m);
    logParts.push(g);
  }
  const logMat = new THREE.MeshToonNodeMaterial({ color: 0x6f4d36, gradientMap: TOON_GRADIENT });
  logMat.emissiveNode = rimLightNode(0.12, 3.0, 0xffd2a0, 0x5c4636);
  const logsMesh = new THREE.Mesh(safeMerge(logParts, false), logMat);
  logsMesh.castShadow = true;
  logsMesh.receiveShadow = true;
  logsMesh.raycast = () => {};
  scene.add(logsMesh);
  for (const g of logParts) g.dispose();

  // Rising warm campfire ember & smoke beacon column above the cauldron (visible through the trees!)
  addCampfireBeacon(scene, CAULDRON);
}

/** Soft rising embers + warm beacon glow above the cauldron so players always find home in the woods. */
function addCampfireBeacon(scene, [cx, , cz]) {
  // 1. Rising golden sparks / embers up to ~13 m high (single shared TSL SpriteNodeMaterial)
  const sparkCanvas = document.createElement('canvas');
  sparkCanvas.width = sparkCanvas.height = 32;
  const sctx = sparkCanvas.getContext('2d');
  const sg = sctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  sg.addColorStop(0, 'rgba(255, 245, 200, 1)');
  sg.addColorStop(0.45, 'rgba(255, 155, 55, 0.85)');
  sg.addColorStop(1, 'rgba(255, 95, 20, 0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 32, 32);
  const sparkTex = new THREE.CanvasTexture(sparkCanvas);
  sparkTex.colorSpace = THREE.SRGBColorSpace;

  const sparkMat = new THREE.SpriteNodeMaterial({
    map: sparkTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const seed = modelPosition.x.mul(7.3).add(modelPosition.z.mul(11.1)).add(modelPosition.y.mul(3.7));
  const speed = float(0.11).add(fract(seed.mul(0.37)).mul(0.07));
  const phase = fract(time.mul(speed).add(seed));
  const swirlR = phase.mul(0.85).add(0.22);
  sparkMat.positionNode = vec3(
    sin(time.mul(1.2).add(seed).add(phase.mul(5.0))).mul(swirlR),
    phase.mul(12.5),
    cos(time.mul(1.05).add(seed).add(phase.mul(4.5))).mul(swirlR)
  );
  sparkMat.opacityNode = texture(sparkTex).a.mul(sin(phase.mul(PI)).mul(0.95));
  sparkMat.scaleNode = vec2(sin(phase.mul(PI)).mul(0.18).add(0.08));

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = 0.2 + (i % 4) * 0.14;
    const sp = new THREE.Sprite(sparkMat);
    sp.position.set(cx + Math.cos(a) * r, 0.9 + (i % 5) * 0.4, cz + Math.sin(a) * r);
    sp.raycast = () => {};
    scene.add(sp);
  }

  // 2. Soft warm hearth smoke wisps curling above the clearing (helps locate the cauldron at range)
  const smokeCanvas = document.createElement('canvas');
  smokeCanvas.width = smokeCanvas.height = 64;
  const mctx = smokeCanvas.getContext('2d');
  const mg = mctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  mg.addColorStop(0, 'rgba(255, 185, 110, 0.55)');
  mg.addColorStop(0.55, 'rgba(205, 130, 85, 0.24)');
  mg.addColorStop(1, 'rgba(120, 90, 90, 0)');
  mctx.fillStyle = mg;
  mctx.fillRect(0, 0, 64, 64);
  const smokeTex = new THREE.CanvasTexture(smokeCanvas);
  smokeTex.colorSpace = THREE.SRGBColorSpace;

  const smokeMat = new THREE.SpriteNodeMaterial({
    map: smokeTex,
    transparent: true,
    depthWrite: false,
  });
  const sSeed = modelPosition.x.mul(5.1).add(modelPosition.z.mul(8.9)).add(modelPosition.y.mul(2.3));
  const sPhase = fract(time.mul(0.075).add(sSeed));
  smokeMat.positionNode = vec3(
    sin(time.mul(0.55).add(sSeed)).mul(sPhase.mul(1.1).add(0.2)),
    sPhase.mul(11.0),
    cos(time.mul(0.48).add(sSeed)).mul(sPhase.mul(1.1).add(0.2))
  );
  smokeMat.opacityNode = texture(smokeTex).a.mul(sin(sPhase.mul(PI)).mul(0.32));
  smokeMat.scaleNode = vec2(sPhase.mul(2.8).add(0.95));

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const puff = new THREE.Sprite(smokeMat);
    puff.position.set(cx + Math.cos(a) * 0.25, 1.8 + i * 0.3, cz + Math.sin(a) * 0.25);
    puff.raycast = () => {};
    scene.add(puff);
  }
}

/** Build the 8 distinct handcrafted landmarks + ground aura rings for the foraging spots. */
function buildIngredientLandmarks(scene) {
  const rockGeo = buildMossyBoulderGeometry();
  const stumpGeo = buildStumpGeometry();
  const rockMat = createMossyRockMaterial();
  const barkMat = new THREE.MeshToonNodeMaterial({ color: 0x86634d, gradientMap: TOON_GRADIENT });
  barkMat.emissiveNode = rimLightNode(0.2, 2.6, 0xb8d8ff, 0x5d4b3f).add(color(0x2e231c).mul(0.28));
  const basaltMat = toPeakToon(
    { color: new THREE.Color(0x3a3a52), name: 'Basalt' },
    { rim: 0.26, warmStone: false, emissive: 0x52448a, emissiveIntensity: 0.14 }
  );
  const runeStoneMat = toPeakToon(
    { color: new THREE.Color(0x7c8ea8), name: 'Runestone' },
    { rim: 0.28, warmStone: false, emissive: 0x7cb8ff, emissiveIntensity: 0.16 }
  );

  const mossyPlinthGeos = [];
  const stumpPlinthGeos = [];
  const basaltGeos = [];
  const runeGeos = [];
  const flowerGeos = [];

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  const push = (list, base, pos, rot, scale) => {
    const g = base.clone();
    p.fromArray(pos);
    e.set(rot[0], rot[1], rot[2]);
    q.setFromEuler(e);
    s.fromArray(scale);
    m.compose(p, q, s);
    g.applyMatrix4(m);
    list.push(g);
  };

  for (const spot of INGREDIENT_SPOTS) {
    const [sx, , sz] = spot.pos;
    const plinthH = spot.itemY - 0.14;

    // Soft pulsing ground aura ring under every foraging spot (mid-range visual clue in the woods)
    const aura = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), createSpotAuraMaterial(spot.auraColor));
    aura.rotation.x = -Math.PI / 2;
    aura.position.set(sx, 0.03, sz);
    aura.raycast = () => {};
    scene.add(aura);

    switch (spot.landmark) {
      case 'meadow': {
        // Mandrake: low mossy stone + wildflower patch
        push(mossyPlinthGeos, rockGeo, [sx, -0.02, sz], [0, 0.4, 0], [0.46, plinthH * 0.72, 0.44]);
        const petal = new THREE.OctahedronGeometry(0.11, 0);
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          const r = 1.0 + (k % 3) * 0.55;
          push(flowerGeos, petal, [sx + Math.cos(a) * r, 0.16, sz + Math.sin(a) * r], [0.2, a, 0.1], [1.1, 0.65, 1.1]);
        }
        petal.dispose();
        break;
      }
      case 'stump': {
        // Newt Eye: gnarled hollow ancient stump
        push(stumpPlinthGeos, stumpGeo, [sx, -0.02, sz], [0, 0.8, 0], [0.44, plinthH, 0.44]);
        push(stumpPlinthGeos, stumpGeo, [sx - 1.5, -0.02, sz + 1.2], [0.05, 1.9, -0.04], [0.34, 0.42, 0.34]);
        break;
      }
      case 'runestone': {
        // Moon Dust: carved runestone slab + 3 standing monoliths + additive silver moonbeam!
        const slab = new THREE.CylinderGeometry(0.56, 0.68, plinthH, 7);
        slab.translate(0, plinthH * 0.5, 0);
        push(runeGeos, slab, [sx, 0, sz], [0, 0.3, 0], [1, 1, 1]);
        slab.dispose();

        const pillar = new THREE.CylinderGeometry(0.24, 0.42, 2.7, 6);
        pillar.translate(0, 1.35, 0);
        const stones = [
          [-2.1, -1.3, 0.08, 0.4, -0.1, 1.05],
          [2.0, -1.4, -0.06, 2.1, 0.09, 0.92],
          [0.2, -2.5, 0.1, 1.1, 0.04, 1.18],
        ];
        for (const [dx, dz, rx, ry, rz, sc] of stones) {
          push(runeGeos, pillar, [sx + dx, -0.05, sz + dz], [rx, ry, rz], [sc, sc, sc]);
        }
        pillar.dispose();

        const beamGeo = new THREE.CylinderGeometry(1.15, 2.5, 16, 18, 1, true);
        const beam = new THREE.Mesh(beamGeo, createMoonbeamMaterial());
        beam.position.set(sx, 7.8, sz);
        beam.raycast = () => {};
        scene.add(beam);
        break;
      }
      case 'mushroom': {
        // Bluecap: mossy stump plinth (surrounded by the bioluminescent fairy ring built in instanced mushrooms)
        push(stumpPlinthGeos, stumpGeo, [sx, -0.02, sz], [0, 1.3, 0], [0.42, plinthH, 0.42]);
        break;
      }
      case 'crag': {
        // Phoenix Feather: elevated terraced rocky overlook
        push(mossyPlinthGeos, rockGeo, [sx, -0.02, sz], [0, 1.1, 0], [0.55, plinthH * 0.9, 0.52]);
        push(mossyPlinthGeos, rockGeo, [sx + 1.65, -0.05, sz - 0.9], [0.1, 0.3, -0.08], [1.1, 1.25, 0.95]);
        push(mossyPlinthGeos, rockGeo, [sx + 1.4, -0.05, sz + 1.2], [-0.08, 2.0, 0.06], [0.9, 0.85, 1.05]);
        break;
      }
      case 'basalt': {
        // Black Salt: hexagonal dark basalt crystal columns
        const colGeo = new THREE.CylinderGeometry(0.32, 0.38, 1.0, 6);
        colGeo.translate(0, 0.5, 0);
        push(basaltGeos, colGeo, [sx, 0, sz], [0, 0.2, 0], [1.15, plinthH, 1.15]);
        const pillars = [
          [1.45, 0.95, 0.14, 0.5, -0.18, 0.95, 1.75],
          [1.85, -0.45, -0.12, 1.3, 0.15, 1.1, 2.2],
          [0.8, 1.7, 0.16, 2.4, 0.08, 0.85, 1.35],
          [-1.3, 1.35, -0.14, 0.9, -0.12, 0.8, 1.15],
        ];
        for (const [dx, dz, rx, ry, rz, w, h] of pillars) {
          push(basaltGeos, colGeo, [sx + dx, -0.04, sz + dz], [rx, ry, rz], [w, h, w]);
        }
        colGeo.dispose();
        break;
      }
      case 'pond': {
        // Toad Slime: flat mossy shore rock right next to the tranquil moonlit forest pond
        push(mossyPlinthGeos, rockGeo, [sx, -0.04, sz], [0, 0.5, 0], [0.52, plinthH * 0.65, 0.48]);
        const pondWater = new THREE.Mesh(new THREE.CircleGeometry(1.0, 32), createForestPondMaterial());
        pondWater.rotation.x = -Math.PI / 2;
        pondWater.scale.set(POND.rx, POND.rz, 1);
        pondWater.position.set(POND.x, 0.035, POND.z);
        pondWater.raycast = () => {};
        scene.add(pondWater);

        // Floating lily pads on the pond
        const padGeos = [];
        const basePad = new THREE.CircleGeometry(0.36, 12, 0.25, Math.PI * 1.84);
        basePad.rotateX(-Math.PI / 2);
        const pads = [
          [-1.2, -0.7, 0.4, 1.0],
          [0.9, -1.1, 2.1, 0.82],
          [-0.4, 1.1, 3.8, 1.15],
          [1.4, 0.6, 5.2, 0.9],
          [-1.9, 0.5, 1.2, 0.78],
        ];
        for (const [dx, dz, rot, sc] of pads) {
          push(padGeos, basePad, [POND.x + dx, 0.055, POND.z + dz], [0, rot, 0], [sc, 1, sc]);
        }
        basePad.dispose();
        const padMat = new THREE.MeshToonNodeMaterial({ color: 0x3b8a58, gradientMap: TOON_GRADIENT });
        padMat.emissiveNode = rimLightNode(0.14, 2.8, 0xa8e8c8, 0x265242);
        const padMesh = new THREE.Mesh(safeMerge(padGeos, false), padMat);
        padMesh.raycast = () => {};
        scene.add(padMesh);
        for (const g of padGeos) g.dispose();
        break;
      }
      case 'embers': {
        // Ember Root: charred stone plinth + warm glowing cinder coal ring
        push(basaltGeos, rockGeo, [sx, -0.02, sz], [0, 0.7, 0], [0.46, plinthH * 0.76, 0.44]);
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + 0.3;
          const r = 1.25 + (k % 2) * 0.35;
          push(basaltGeos, rockGeo, [sx + Math.cos(a) * r, -0.04, sz + Math.sin(a) * r], [0.1, a, -0.1], [0.42, 0.35, 0.38]);
        }
        const emberDisc = new THREE.Mesh(new THREE.CircleGeometry(1.12, 16), createEmberMaterial());
        emberDisc.rotation.x = -Math.PI / 2;
        emberDisc.position.set(sx, 0.04, sz);
        emberDisc.raycast = () => {};
        scene.add(emberDisc);
        break;
      }
    }
  }

  rockGeo.dispose();
  stumpGeo.dispose();

  const mount = (geos, mat, cast = true, recv = true) => {
    if (!geos.length) return;
    const mesh = new THREE.Mesh(safeMerge(geos, false), mat);
    mesh.castShadow = cast;
    mesh.receiveShadow = recv;
    mesh.raycast = () => {};
    scene.add(mesh);
    for (const g of geos) g.dispose();
  };

  mount(mossyPlinthGeos, rockMat, true, true);
  mount(stumpPlinthGeos, barkMat, true, true);
  mount(basaltGeos, basaltMat, true, true);
  mount(runeGeos, runeStoneMat, true, true);

  if (flowerGeos.length) {
    const flowerMat = new THREE.MeshBasicNodeMaterial({ color: 0xb8ff7a });
    mount(flowerGeos, flowerMat, false, false);
  }
}

/** Single GPU-animated InstancedMesh for ambient forest fireflies + local ingredient spot fireflies. */
function buildFireflies(scene) {
  const rand = mulberry32(0x7c3b219f);
  const flies = [];

  // Ambient warm golden-lime woodland fireflies drifting between the trees & clearing
  const ambientColors = [0xffe878, 0xc8ff78, 0x9ef5d8, 0xffd268];
  for (let i = 0; i < 90; i++) {
    const a = rand() * Math.PI * 2;
    const r = 3.5 + Math.sqrt(rand()) * (FOREST_RADIUS - 3.5);
    flies.push({
      x: Math.cos(a) * r,
      y: 0.75 + rand() * 3.2,
      z: Math.sin(a) * r,
      s: 0.045 + rand() * 0.045,
      color: ambientColors[i % ambientColors.length],
      boost: 1.45,
    });
  }

  // Local glowing fireflies clustered around each of the 8 ingredient spots (mid-range discovery cue!)
  for (const spot of INGREDIENT_SPOTS) {
    const [sx, , sz] = spot.pos;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + rand() * 0.4;
      const r = 0.65 + rand() * 1.9;
      flies.push({
        x: sx + Math.cos(a) * r,
        y: 0.6 + rand() * 2.1,
        z: sz + Math.sin(a) * r,
        s: 0.055 + rand() * 0.04,
        color: spot.auraColor,
        boost: 1.65,
      });
    }
  }

  const geo = new THREE.OctahedronGeometry(1.0, 0);
  const mat = createFireflyMaterial();
  const inst = new THREE.InstancedMesh(geo, mat, flies.length);
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.raycast = () => {};

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  flies.forEach((f, i) => {
    dummy.position.set(f.x, f.y, f.z);
    dummy.rotation.set(0, i * 0.5, 0);
    dummy.scale.setScalar(f.s);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    col.set(f.color).multiplyScalar(f.boost);
    inst.setColorAt(i, col);
  });
  inst.instanceMatrix.needsUpdate = true;
  inst.instanceColor.needsUpdate = true;
  scene.add(inst);
}

/**
 * Build the complete Night Forest environment into `scene`.
 * Total environment footprint: ~25 draw calls, 100% GPU-instanced/merged.
 */
export function buildNightForest(scene) {
  const trailTex = createTrailTexture();
  buildGround(scene, trailTex);
  buildInstancedForest(scene);
  buildCentralClearing(scene);
  buildIngredientLandmarks(scene);
  buildFireflies(scene);
}
