import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { color, float, fract, sin, cos, time, vec2, vec3, PI, texture, modelPosition } from 'three/tsl';
import {
  CAULDRON,
  CLEARING_RADIUS,
  FOREST_RADIUS,
  FORAGE_ZONES,
  FORAGE_SPOTS,
  ZONE_PROPS,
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
  createNightPondWaterMaterial,
  createFireflyMaterial,
  toPeakToon,
  TOON_GRADIENT,
  rimLightNode,
} from './materials.js';

// CC0 Night Forest environment builder: mounts 26 verified CC0 1.0 Kenney Nature Kit GLBs
// (/models/forest/) via GPU InstancedMesh (~45 draw calls for 1,100+ sculpted models) over a
// smooth anti-aliased dirt-trail forest floor, moonlit TSL pond water, rising campfire
// embers/smoke beacon, and sparse ambient woodland fireflies.

const WORLD_SPAN = 136;
const loader = new GLTFLoader();

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gentle perimeter hillslope + smooth recessed inner pond basin (flat y = 0 across playable woods). */
export function groundElevation(x, z) {
  const nx = (x - POND.x) / POND.rx;
  const nz = (z - POND.z) / POND.rz;
  const pr = Math.hypot(nx, nz);
  if (pr < 0.85) {
    const dip = 1.0 - THREE.MathUtils.smoothstep(pr, 0.25, 0.82);
    return -0.22 * dip;
  }
  const r = Math.hypot(x, z);
  if (r <= FOREST_RADIUS + 1.0) return 0;
  const t = THREE.MathUtils.smoothstep(r, FOREST_RADIUS + 1.0, 48.0);
  const angle = Math.atan2(z, x);
  const ridge = 1.0 + Math.sin(angle * 5 + 0.6) * 0.28 + Math.cos(angle * 3 - 0.4) * 0.22;
  return t * t * 4.0 * ridge;
}

/** Smooth 1024x1024 anti-aliased trail & biotope mask (zero jagged edges). */
function createTrailTexture() {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  const toPx = (wx, wz) => [(wx / WORLD_SPAN + 0.5) * size, (wz / WORLD_SPAN + 0.5) * size];
  const mToPx = (m) => (m / WORLD_SPAN) * size;

  ctx.globalCompositeOperation = 'lighter';

  const drawRadial = (wx, wz, rInner, rOuter, rgba) => {
    const [cx, cy] = toPx(wx, wz);
    const g = ctx.createRadialGradient(cx, cy, mToPx(rInner), cx, cy, mToPx(rOuter));
    g.addColorStop(0, rgba);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, mToPx(rOuter), 0, Math.PI * 2);
    ctx.fill();
  };

  // Green channel: lush clearing grass + mossy undergrowth & oak grove floor
  drawRadial(0, 0, 3.0, CLEARING_RADIUS + 2.6, 'rgba(0, 235, 0, 0.92)');
  drawRadial(FORAGE_ZONES[0].center[0], FORAGE_ZONES[0].center[2], 2.0, 7.8, 'rgba(0, 225, 0, 0.85)');
  drawRadial(FORAGE_ZONES[3].center[0], FORAGE_ZONES[3].center[2], 2.0, 7.2, 'rgba(0, 185, 0, 0.72)');

  // Red channel: smooth packed-earth clearing heart, soft winding trails, subtle stony crag patch
  drawRadial(0, 0, 1.8, 5.8, 'rgba(245, 0, 0, 0.95)');
  drawRadial(FORAGE_ZONES[2].center[0], FORAGE_ZONES[2].center[2], 1.5, 6.4, 'rgba(130, 0, 0, 0.52)');

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  TRAILS.forEach((poly, idx) => {
    const main = idx < 4;
    const passes = main
      ? [
          { w: 3.4, a: 0.22 },
          { w: 2.5, a: 0.36 },
          { w: 1.7, a: 0.48 },
          { w: 1.1, a: 0.55 },
        ]
      : [
          { w: 2.3, a: 0.18 },
          { w: 1.5, a: 0.3 },
          { w: 0.95, a: 0.36 },
        ];
    for (const p of passes) {
      ctx.strokeStyle = `rgba(230, 0, 0, ${p.a})`;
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

  // Blue channel: damp mossy pond basin & shore
  const [px, py] = toPx(POND.x, POND.z);
  ctx.save();
  ctx.translate(px, py);
  ctx.scale(mToPx(POND.rx + 1.8), mToPx(POND.rz + 1.8));
  const pg = ctx.createRadialGradient(0, 0, 0.42, 0, 0, 1.0);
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
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Build the smooth organic forest floor mesh + shimmering moonlit pond water. */
function buildGroundAndPond(scene) {
  const trailTex = createTrailTexture();
  const geo = new THREE.PlaneGeometry(WORLD_SPAN, WORLD_SPAN, 96, 96);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, groundElevation(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();
  const floor = new THREE.Mesh(geo, createForestGroundMaterial(trailTex, WORLD_SPAN));
  floor.name = 'forest_ground';
  floor.receiveShadow = true;
  floor.castShadow = false;
  floor.raycast = () => {};
  scene.add(floor);

  const pondWater = new THREE.Mesh(new THREE.CircleGeometry(1.0, 44), createNightPondWaterMaterial(POND));
  pondWater.name = 'forest_pond_water';
  pondWater.rotation.x = -Math.PI / 2;
  pondWater.scale.set(POND.rx * 1.02, POND.rz * 1.02, 1);
  pondWater.position.set(POND.x, 0.025, POND.z);
  pondWater.raycast = () => {};
  scene.add(pondWater);
}

// --- Cohesive Peak Night Toon Material Harmonizer for Kenney CC0 GLBs ---------

const NIGHT_PALETTE = {
  leafsDark: { color: 0xffffff, rim: 0.16, rimWarm: 0xaad4ff, rimCool: 0x264e56, tintable: true },
  leafsGreen: { color: 0x3b8058, rim: 0.14, rimWarm: 0xaad8ff, rimCool: 0x274f44, tintable: true },
  grass: { color: 0xffffff, rim: 0.13, rimWarm: 0xa6d2ff, rimCool: 0x285244, tintable: true },
  woodBarkDark: { color: 0x7c5943, rim: 0.15, rimWarm: 0xb6d6ff, rimCool: 0x4b382d, lift: 0x281e18 },
  woodBark: { color: 0x876249, rim: 0.15, rimWarm: 0xb6d6ff, rimCool: 0x4b382d, lift: 0x281e18 },
  woodInner: { color: 0xaf8864, rim: 0.12, rimWarm: 0xc2d8ff, rimCool: 0x5c4738 },
  stone: { color: 0xffffff, rim: 0.17, rimWarm: 0xbadbff, rimCool: 0x344a62, tintable: true },
  stoneDark: { color: 0x485876, rim: 0.2, rimWarm: 0xbedeff, rimCool: 0x2b3a54 },
  dirt: { color: 0x566068, rim: 0.12, rimWarm: 0xa0c4e8, rimCool: 0x2d3840 },
  colorTan: { color: 0xbba484, rim: 0.12, rimWarm: 0xc8dcf8, rimCool: 0x4e463a },
  _defaultMat: { color: 0x82909c, rim: 0.14, rimWarm: 0xb0d2f5, rimCool: 0x364454 },
  colorRed: { color: 0xeed8e8, rim: 0.2, rimWarm: 0xffffff, rimCool: 0x98b4d8, emissive: 0xd0c0e8, emissiveIntensity: 0.22 },
};

const sharedMatCache = new Map();

function harmonizeNightMaterial(source, overrideColor = null) {
  const rawName = source?.name ?? '';
  const norm = rawName.replace(/\.\d+$/, '');
  const key = `${norm}:${overrideColor ?? ''}:${source?.map?.uuid ?? ''}`;
  if (sharedMatCache.has(key)) return sharedMatCache.get(key);

  let mat;
  if (source?.map) {
    // Textured Kenney asset (e.g. pine-crooked.glb colormap): harmonize into moonlit Peak palette
    mat = toPeakToon(source, {
      rim: 0.16,
      rimWarm: 0xb2d8ff,
      rimCool: 0x2e4a58,
      warmStone: false,
      tint: overrideColor ?? 0x96b2c6,
    });
  } else {
    const spec = NIGHT_PALETTE[norm] ?? NIGHT_PALETTE._defaultMat;
    const baseHex = overrideColor ?? (spec.tintable ? 0xffffff : spec.color);
    mat = new THREE.MeshToonNodeMaterial({
      color: baseHex,
      gradientMap: TOON_GRADIENT,
      side: source?.side ?? THREE.FrontSide,
    });
    let em = rimLightNode(spec.rim, 2.8, spec.rimWarm, spec.rimCool);
    if (spec.lift) {
      // Gentle shadow floor lift so dark bark stays crisp and legible in moonlit woods
      em = em.add(color(spec.lift).mul(0.24));
    }
    if (spec.emissive && spec.emissiveIntensity) {
      mat = toPeakToon(
        { color: new THREE.Color(baseHex), name: norm, side: source?.side },
        {
          rim: spec.rim,
          rimWarm: spec.rimWarm,
          rimCool: spec.rimCool,
          warmStone: false,
          emissive: spec.emissive,
          emissiveIntensity: spec.emissiveIntensity,
        }
      );
    } else {
      mat.emissiveNode = em;
    }
  }
  sharedMatCache.set(key, mat);
  return mat;
}

const glbCache = new Map();
function loadForestGlb(file) {
  if (!glbCache.has(file)) {
    glbCache.set(file, loader.loadAsync(`/models/forest/${file}`));
  }
  return glbCache.get(file);
}

/**
 * Mount an array of transforms for a normalized CC0 GLB as GPU InstancedMesh(es) — one per
 * material sub-mesh — with per-instance color tinting on tintable materials (foliage, grass, stone).
 */
async function mountInstancedAsset(parent, file, items, opts = {}) {
  if (!items.length) return;
  const {
    castShadow = true,
    receiveShadow = true,
    foliageReceiveShadow = false,
    defaultTint = 0x2b6a56,
    stoneTint = 0x6f84a0,
    overrideMaterials = null,
  } = opts;

  const { scene: root } = await loadForestGlb(file);
  root.updateMatrixWorld(true);

  const parts = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    parts.push({ geo: o.geometry, mat: o.material, localMatrix: o.matrixWorld.clone() });
  });

  const dummy = new THREE.Object3D();
  const mat4 = new THREE.Matrix4();
  const col = new THREE.Color();

  for (const part of parts) {
    const normName = (part.mat?.name ?? '').replace(/\.\d+$/, '');
    const spec = NIGHT_PALETTE[normName];
    const isFoliage = normName === 'leafsDark' || normName === 'leafsGreen' || normName === 'grass';
    const isStone = normName === 'stone';
    const override = overrideMaterials?.[normName] ?? null;
    const mat = override ?? harmonizeNightMaterial(part.mat);

    const inst = new THREE.InstancedMesh(part.geo, mat, items.length);
    inst.name = `cc0:${file}:${normName}`;
    inst.castShadow = castShadow;
    inst.receiveShadow = isFoliage ? foliageReceiveShadow : receiveShadow;
    inst.raycast = () => {};

    const useInstanceColor = !override && !!spec?.tintable;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.x, it.y ?? 0, it.z);
      dummy.rotation.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0);
      dummy.scale.set(it.sx ?? it.s ?? 1, it.sy ?? it.s ?? 1, it.sz ?? it.s ?? 1);
      dummy.updateMatrix();
      mat4.multiplyMatrices(dummy.matrix, part.localMatrix);
      inst.setMatrixAt(i, mat4);

      if (useInstanceColor) {
        if (isStone) col.setHex(it.stoneColor ?? stoneTint);
        else col.setHex(it.color ?? defaultTint);
        inst.setColorAt(i, col);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    parent.add(inst);
  }
}

/** Populate all 750+ CC0 forest assets via GPU InstancedMesh into `group`. */
async function populateCc0Forest(group) {
  const rand = mulberry32(0x9a4b7e21);
  const buckets = new Map();
  const push = (file, item) => {
    let arr = buckets.get(file);
    if (!arr) {
      arr = [];
      buckets.set(file, arr);
    }
    arr.push(item);
  };

  // --- 1. Trees (all 261 trees from shared/level.js across 8 cohesive Kenney CC0 models) ---
  const pineFiles = [
    'tree_pineTallA_detailed.glb',
    'tree_pineTallB_detailed.glb',
    'tree_pineDefaultA.glb',
    'tree_pineRoundA.glb',
  ];
  const oakFiles = ['tree_oak_dark.glb', 'tree_detailed_dark.glb', 'tree_plateau_dark.glb', 'tree_thin_dark.glb'];
  const pineColors = [0x215b50, 0x276853, 0x1e5058, 0x2c6e56, 0x235948];
  const oakColors = [0x2b6a4f, 0x357858, 0x275f54, 0x3c7d5a];

  const oak = ZONE_PROPS.ancientOak;
  TREES.forEach((t, i) => {
    const elev = groundElevation(t.x, t.z);
    // Ancient Elder Oak in SE Grove
    if (Math.hypot(t.x - oak.x, t.z - oak.z) < 0.1) {
      push('tree_fat_darkh.glb', {
        x: t.x,
        y: elev - 0.08,
        z: t.z,
        rx: t.tiltX,
        ry: t.rotY,
        rz: t.tiltZ,
        sx: 1.55,
        sy: 1.65,
        sz: 1.55,
        color: 0x2d6d52,
      });
      return;
    }

    const nearPondOrCrag =
      Math.hypot(t.x - POND.x, t.z - POND.z) < 9.5 || Math.hypot(t.x - 15.8, t.z + 12.6) < 9.5;
    if (!t.perimeter && nearPondOrCrag && i % 5 === 0) {
      push('tree_thin_dark.glb', {
        x: t.x,
        y: elev - 0.06,
        z: t.z,
        rx: t.tiltX * 0.8,
        ry: t.rotY,
        rz: t.tiltZ * 0.8,
        s: t.scale * 1.02,
        color: 0x265d54,
      });
      return;
    }

    if (t.kind === 'pine') {
      const file = pineFiles[i % pineFiles.length];
      const baseC = new THREE.Color(pineColors[i % pineColors.length]).offsetHSL(
        t.hueShift * 0.22,
        0,
        t.perimeter ? -0.025 : 0.015
      );
      push(file, {
        x: t.x,
        y: elev - 0.08,
        z: t.z,
        rx: t.tiltX,
        ry: t.rotY,
        rz: t.tiltZ,
        sx: t.scale * 1.08,
        sy: t.scale * (0.94 + (i % 5) * 0.045),
        sz: t.scale * 1.08,
        color: baseC.getHex(),
      });
    } else {
      const file = oakFiles[i % oakFiles.length];
      const baseC = new THREE.Color(oakColors[i % oakColors.length]).offsetHSL(t.hueShift * 0.2, 0, 0.015);
      push(file, {
        x: t.x,
        y: elev - 0.08,
        z: t.z,
        rx: t.tiltX,
        ry: t.rotY,
        rz: t.tiltZ,
        sx: t.scale * 1.02,
        sy: t.scale * (0.95 + (i % 4) * 0.045),
        sz: t.scale * 1.02,
        color: baseC.getHex(),
      });
    }
  });

  // --- 2. Forest Boulders & Perimeter Crags (shared/level.js ROCKS) ---
  const rockFiles = ['rock_largeA.glb', 'rock_largeB.glb', 'stone_largeA.glb'];
  ROCKS.forEach((rk, i) => {
    const elev = groundElevation(rk.x, rk.z);
    const perimeter = Math.hypot(rk.x, rk.z) > FOREST_RADIUS;
    const file = perimeter && i % 2 === 0 ? 'rock_tallA.glb' : rockFiles[rk.variant % rockFiles.length];
    const scaleXZ = rk.radius * 0.95;
    const scaleY = file === 'rock_tallA.glb' ? rk.height * 0.65 : rk.height * 1.15;
    push(file, {
      x: rk.x,
      y: elev - 0.04,
      z: rk.z,
      ry: rk.rotY,
      sx: scaleXZ,
      sy: scaleY,
      sz: scaleXZ * (0.9 + (rk.variant % 3) * 0.08),
      color: 0x3b7654,
      stoneColor: i % 2 === 0 ? 0x677c98 : 0x586b86,
    });
  });

  // --- 3. Central Clearing Stone Ring & Camp Logs ---
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2 + 0.18;
    const x = Math.cos(ang) * 4.05;
    const z = Math.sin(ang) * 4.05;
    if (distToTrails(x, z) < 1.35) continue;
    if (z > 2.2 && Math.abs(x) < 2.9) continue;
    push(i % 2 === 0 ? 'rock_largeA.glb' : 'stone_smallFlatA.glb', {
      x,
      y: -0.02,
      z,
      ry: ang + 0.4,
      sx: 0.56 + (i % 3) * 0.09,
      sy: i % 2 === 0 ? 0.52 : 0.95,
      sz: 0.52 + ((i + 1) % 3) * 0.08,
      color: 0x3d7d57,
      stoneColor: 0x768ba6,
    });
  }

  for (const log of [...CAMP_LOGS, ...ZONE_PROPS.fallenLogs]) {
    push('log_large.glb', {
      x: log.x,
      y: -0.03,
      z: log.z,
      ry: log.rotY,
      sx: log.length / 2.6,
      sy: 0.52,
      sz: 0.52,
    });
  }

  // --- 4. Tree Stumps (NW Undergrowth & scattered forest stumps — exact top height for Bluecaps!) ---
  STUMPS.forEach((st, i) => {
    const isZoneStump = i < ZONE_PROPS.stumps.length;
    const file = isZoneStump || i % 3 !== 0 ? 'stump_roundDetailed.glb' : 'stump_oldTall.glb';
    const nativeH = file === 'stump_roundDetailed.glb' ? 0.65 : 0.95;
    const nativeR = file === 'stump_roundDetailed.glb' ? 0.57 : 0.26;
    push(file, {
      x: st.x,
      y: 0,
      z: st.z,
      ry: st.rotY,
      sx: st.radius / nativeR,
      sy: st.height / nativeH,
      sz: st.radius / nativeR,
    });
  });

  // --- 5. Ecological Zone Landmarks (NE Menhirs/Crag, SW Pond Stones & Lilies, SE Grove Rocks) ---
  for (const st of ZONE_PROPS.flatStones) {
    // stone_smallFlatA.glb native dims: [1.4, 0.18, 1.21] -> scale Y exactly to st.height so items rest flush!
    const stoneColor = st.kind === 'granite' ? 0x869db8 : st.kind === 'warm' ? 0x7b6058 : 0x567378;
    push('stone_smallFlatA.glb', {
      x: st.x,
      y: 0,
      z: st.z,
      ry: st.rotY,
      sx: (st.radius * 2.0) / 1.35,
      sy: st.height / 0.18,
      sz: (st.radius * 1.9) / 1.21,
      stoneColor,
    });
  }

  // NE Moonlit Rocky Crag: Moonstone Menhirs (statue_obelisk) + dark basalt/granite spires
  ZONE_PROPS.cragOutcrops.forEach((out, idx) => {
    if (out.kind === 'basalt') {
      const file = idx < 2 ? 'statue_obelisk.glb' : 'stone_tallA.glb';
      const nativeH = file === 'statue_obelisk.glb' ? 3.2 : 2.4;
      push(file, {
        x: out.x,
        y: -0.04,
        z: out.z,
        rx: idx === 0 ? 0.06 : -0.05,
        ry: out.rotY,
        rz: idx === 1 ? 0.05 : -0.04,
        sx: file === 'statue_obelisk.glb' ? 1.15 : out.radius * 0.9,
        sy: (out.height * (file === 'statue_obelisk.glb' ? 1.45 : 1.05)) / nativeH,
        sz: file === 'statue_obelisk.glb' ? 1.15 : out.radius * 0.9,
        stoneColor: file === 'statue_obelisk.glb' ? 0x8aaad0 : 0x4f617e,
      });
    } else {
      push('rock_tallA.glb', {
        x: out.x,
        y: -0.04,
        z: out.z,
        ry: out.rotY,
        sx: out.radius * 0.9,
        sy: (out.height * 1.15) / 2.2,
        sz: out.radius * 0.9,
        color: 0x3b7256,
        stoneColor: 0x7c92ae,
      });
    }
  });

  // Extra moonstone menhir framing the northern side of the NE crag
  push('statue_obelisk.glb', {
    x: 13.6,
    y: -0.04,
    z: -15.3,
    rx: 0.04,
    ry: 0.7,
    rz: -0.05,
    sx: 1.05,
    sy: 0.95,
    sz: 1.05,
    stoneColor: 0x88aad0,
  });

  // SE Ancient Oak Grove weathered warm boulders
  for (const st of ZONE_PROPS.groveStones) {
    push('rock_largeB.glb', {
      x: st.x,
      y: -0.03,
      z: st.z,
      ry: st.rotY,
      sx: st.radius * 1.15,
      sy: st.height * 1.15,
      sz: st.radius * 1.05,
      color: 0x467650,
    });
  }

  // SW Forest Pond: Kenney CC0 lily pads floating cleanly on the moonlit water surface
  const pondLilies = [
    { dx: -1.4, dz: -0.8, rot: 0.4, s: 1.12, big: true },
    { dx: 1.1, dz: -1.2, rot: 2.1, s: 0.95, big: false },
    { dx: -0.4, dz: 1.1, rot: 3.8, s: 1.2, big: true },
    { dx: 1.6, dz: 0.65, rot: 5.2, s: 1.0, big: true },
    { dx: -2.1, dz: 0.6, rot: 1.2, s: 0.9, big: false },
    { dx: 0.35, dz: -0.15, rot: 4.4, s: 1.05, big: true },
    { dx: -0.9, dz: 0.25, rot: 2.8, s: 0.85, big: false },
    { dx: 0.85, dz: 1.35, rot: 0.9, s: 0.9, big: false },
    { dx: -1.8, dz: -1.3, rot: 4.9, s: 0.82, big: false },
  ];
  for (const l of pondLilies) {
    push(l.big ? 'lily_large.glb' : 'lily_small.glb', {
      x: POND.x + l.dx,
      y: 0.03,
      z: POND.z + l.dz,
      ry: l.rot,
      s: l.s,
    });
  }

  // --- 6. Undergrowth: Bushes, Ferns, Grass Tufts, Marsh Reeds, Subtle Woodland Mushrooms ---
  const nearForage = (x, z, d) => FORAGE_SPOTS.some((s) => Math.hypot(x - s.pos[0], z - s.pos[2]) < d);
  const inPond = (x, z, pad = 0) => {
    const nx = (x - POND.x) / (POND.rx + pad);
    const nz = (z - POND.z) / (POND.rz + pad);
    return nx * nx + nz * nz < 1;
  };

  // Stylized CC0 bushes along clearing border, trail edges & tree bases
  const bushColors = [0x2a694c, 0x337555, 0x265f50, 0x387c58];
  let bushCount = 0;
  for (let attempt = 0; attempt < 420 && bushCount < 48; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 7.4 + Math.sqrt(rand()) * (FOREST_RADIUS - 8.2);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (distToTrails(x, z) < 2.1) continue;
    if (nearForage(x, z, 1.55)) continue;
    if (inPond(x, z, 0.9)) continue;
    const sc = 0.72 + rand() * 0.65;
    push('plant_bushDetailed.glb', {
      x,
      y: groundElevation(x, z) - 0.03,
      z,
      ry: rand() * Math.PI * 2,
      s: sc,
      color: bushColors[bushCount % bushColors.length],
    });
    bushCount++;
  }

  // Lush woodland ferns (grass_leafsLarge) & forest grass (grass_large)
  const fernColors = [0x31704f, 0x3c7e58, 0x2a624a, 0x43875e];
  let fernCount = 0;
  for (let attempt = 0; attempt < 750 && fernCount < 165; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 4.8 + Math.sqrt(rand()) * (FOREST_RADIUS - 5.4);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (distToTrails(x, z) < 1.55) continue;
    if (nearForage(x, z, 0.85)) continue;
    if (inPond(x, z, 0.45)) continue;
    const file = fernCount % 3 === 0 ? 'grass_large.glb' : 'grass_leafsLarge.glb';
    push(file, {
      x,
      y: groundElevation(x, z) - 0.01,
      z,
      ry: rand() * Math.PI * 2,
      s: 0.65 + rand() * 0.65,
      color: fernColors[fernCount % fernColors.length],
    });
    fernCount++;
  }

  // Extra lush ferns in the NW Mossy Undergrowth zone
  for (let i = 0; i < 24; i++) {
    const a = rand() * Math.PI * 2;
    const d = 1.4 + rand() * 5.0;
    const x = FORAGE_ZONES[0].center[0] + Math.cos(a) * d;
    const z = FORAGE_ZONES[0].center[2] + Math.sin(a) * d;
    if (nearForage(x, z, 0.7)) continue;
    push('grass_leafsLarge.glb', {
      x,
      y: -0.01,
      z,
      ry: rand() * Math.PI * 2,
      s: 0.75 + rand() * 0.55,
      color: fernColors[i % fernColors.length],
    });
  }

  // Tall marsh reeds (plant_flatTall) ringing the SW Forest Pond banks
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2 + (rand() - 0.5) * 0.16;
    const rx = POND.rx + 0.18 + rand() * 0.9;
    const rz = POND.rz + 0.18 + rand() * 0.9;
    const x = POND.x + Math.cos(a) * rx;
    const z = POND.z + Math.sin(a) * rz;
    if (nearForage(x, z, 0.65)) continue;
    push(i % 3 === 0 ? 'grass_large.glb' : 'plant_flatTall.glb', {
      x,
      y: -0.02,
      z,
      ry: rand() * Math.PI * 2,
      sx: 0.75 + rand() * 0.45,
      sy: 0.85 + rand() * 0.6,
      sz: 0.75 + rand() * 0.45,
      color: i % 2 === 0 ? 0x397a54 : 0x2f6c4e,
    });
  }

  // Subtle earthy woodland mushroom clusters tucked near stumps & tree roots (zero neon)
  STUMPS.forEach((st, i) => {
    const a = st.rotY + 0.7;
    const d = st.radius + 0.28;
    const x = st.x + Math.cos(a) * d;
    const z = st.z + Math.sin(a) * d;
    if (!nearForage(x, z, 0.6)) {
      push('mushroom_tanGroup.glb', { x, y: 0, z, ry: i * 1.4, s: 0.75 + (i % 3) * 0.18 });
    }
  });

  // Mount every bucket in parallel as GPU InstancedMeshes!
  const tasks = [];
  for (const [file, items] of buckets.entries()) {
    const isTree = file.startsWith('tree_');
    const isRockOrStump =
      file.startsWith('rock_') ||
      file.startsWith('stone_') ||
      file.startsWith('statue_') ||
      file.startsWith('stump_') ||
      file.startsWith('log_');
    const isBush = file.startsWith('plant_bush');
    tasks.push(
      mountInstancedAsset(group, file, items, {
        castShadow: isTree || isRockOrStump || isBush,
        receiveShadow: isRockOrStump || isTree,
        foliageReceiveShadow: false,
      })
    );
  }
  await Promise.all(tasks);
  group.userData.ready = true;
}

/** Soft rising embers + subtle hearth smoke above the cauldron to help orient from afar. */
function addCampfireBeacon(scene, [cx, , cz]) {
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

  const smokeCanvas = document.createElement('canvas');
  smokeCanvas.width = smokeCanvas.height = 64;
  const mctx = smokeCanvas.getContext('2d');
  const mg = mctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  mg.addColorStop(0, 'rgba(255, 185, 110, 0.52)');
  mg.addColorStop(0.55, 'rgba(205, 130, 85, 0.22)');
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
  smokeMat.opacityNode = texture(smokeTex).a.mul(sin(sPhase.mul(PI)).mul(0.28));
  smokeMat.scaleNode = vec2(sPhase.mul(2.6).add(0.9));

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const puff = new THREE.Sprite(smokeMat);
    puff.position.set(cx + Math.cos(a) * 0.25, 1.8 + i * 0.3, cz + Math.sin(a) * 0.25);
    puff.raycast = () => {};
    scene.add(puff);
  }
}

/** Sparse, natural ambient woodland fireflies drifting evenly across the woods (never marking spots). */
function buildAmbientFireflies(scene) {
  const rand = mulberry32(0x7c3b219f);
  const count = 65;
  const geo = new THREE.OctahedronGeometry(1.0, 0);
  const mat = createFireflyMaterial();
  const inst = new THREE.InstancedMesh(geo, mat, count);
  inst.name = 'ambient_fireflies';
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.raycast = () => {};

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const ambientColors = [0xffe882, 0xd4f788, 0xbae8cc, 0xffd878];
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = 4.2 + Math.sqrt(rand()) * (FOREST_RADIUS - 4.5);
    dummy.position.set(Math.cos(a) * r, 0.85 + rand() * 3.2, Math.sin(a) * r);
    dummy.rotation.set(0, i * 0.5, 0);
    dummy.scale.setScalar(0.036 + rand() * 0.032);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    col.setHex(ambientColors[i % ambientColors.length]).multiplyScalar(1.18);
    inst.setColorAt(i, col);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.instanceColor.needsUpdate = true;
  scene.add(inst);
}

/**
 * Build the complete CC0 Night Forest environment into `scene`.
 */
export function buildNightForest(scene) {
  buildGroundAndPond(scene);
  const cc0Group = new THREE.Group();
  cc0Group.name = 'cc0_forest';
  cc0Group.userData.ready = false;
  scene.add(cc0Group);
  populateCc0Forest(cc0Group).catch((err) => console.error('cc0 forest:', err));
  addCampfireBeacon(scene, CAULDRON);
  buildAmbientFireflies(scene);
}
