import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { float, fract, sin, cos, time, vec2, vec3, PI, texture, modelPosition, length, positionLocal, mix, color } from 'three/tsl';
import {
  CAULDRON,
  CLEARING_RADIUS,
  FOREST_RADIUS,
  FORAGE_ZONES,
  FORAGE_SPOTS,
  ZONE_PROPS,
  POND,
  TRAILS,
  TREES,
  ROCKS,
  distToTrails,
  inQuestArea,
} from '../shared/level.js';
import {
  MOON_DIR,
  createForestGroundMaterial,
  createNightPondWaterMaterial,
  createFireflyMaterial,
  createQuaterniusFoliageMaterial,
  createQuaterniusBarkMaterial,
  createQuaterniusRockMaterial,
  createNightMistMaterial,
  createVolumetricMoonbeamMaterial,
  createPuddleMaterial,
  createGlowMushroomMaterial,
  createGlowPoolMaterial,
  toPeakToon,
  TOON_GRADIENT,
  rimLightNode,
} from './materials.js';
import { acidPoolDressing } from './acidPool.js';
import { createSubdividedDiscGeometry } from './liquids.js';
import { createGrassField } from './grass.js';
import { grassFootprintsFor, ROCK_MARGIN } from './grassFootprints.js';
import { createPathLeaves } from './pathLeaves.js';
import { createGroundRelief } from './groundRelief.js';
import { onToggle } from './beauty.js';
import { addMoonbeamMotes } from './motes.js';

// CC0 Night Forest environment builder:
// - 17 Quaternius Ultimate Stylized Nature / Stylized Nature MegaKit CC0 GLBs (painted bark,
//   anti-halo alpha-cutout foliage cards with GPU wind sway, mossy boulders, ferns, bushes,
//   wildflowers, and a monumental twisted Elder Oak in the SE Grove)
// - 9 retained Kenney Nature Kit CC0 accent models (flat foraging stones, menhirs,
//   pond lily pads, marsh reeds, woodland mushrooms), harmonized via unified TSL shaders
// - Baked 1024x1024 contact AO + biome ground detail, moonlit TSL pond water, low drifting
//   woodland mist, subtle diagonal volumetric moonbeams, campfire embers, and sparse fireflies.

const WORLD_SPAN = 136;
const loader = new GLTFLoader();
let pathSurface = null;

/** Floating lily pads in the SW Forest Pond (shared between mesh placement and water meniscus shader). */
const POND_LILIES = [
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

/** Visual relief is shallow and walkable; existing quest/prop colliders still take precedence. */
export const walkableGroundHeight = (x, z) => pathSurface?.(x, z) ?? Math.max(0, groundElevation(x, z));

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gentle perimeter hills, recessed pond and centimetre-scale undulation in the playable soil. */
export function groundElevation(x, z) {
  const nx = (x - POND.x) / POND.rx;
  const nz = (z - POND.z) / POND.rz;
  const pr = Math.hypot(nx, nz);
  if (pr < 0.85) {
    const dip = 1.0 - THREE.MathUtils.smoothstep(pr, 0.25, 0.82);
    return -0.22 * dip;
  }
  const r = Math.hypot(x, z);
  if (r <= FOREST_RADIUS + 1.0) {
    // Keep the hearth, pond shore and quest pieces at their authored heights. Small relief
    // elsewhere breaks up the floor silhouette without creating obstacles or steep slopes.
    const fade = THREE.MathUtils.smoothstep(r, 1.8, 3.2) * THREE.MathUtils.smoothstep(pr, 1.0, 1.3);
    if (inQuestArea(x, z, 0.6)) return 0;
    return fade * (0.032 * Math.sin(x * 1.15 + Math.sin(z * 0.8)) * Math.cos(z * 0.93)
      + 0.016 * Math.sin(z * 2.4 - x * 1.7));
  }
  const t = THREE.MathUtils.smoothstep(r, FOREST_RADIUS + 1.0, 48.0);
  const angle = Math.atan2(z, x);
  const ridge = 1.0 + Math.sin(angle * 5 + 0.6) * 0.28 + Math.cos(angle * 3 - 0.4) * 0.22;
  return t * t * 4.0 * ridge;
}

/** Smooth 1024x1024 anti-aliased trail & biotope mask (R = dirt trails, G = lush glades, B = pond shore). */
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

  // Green channel: lush clearing grass + mossy NW undergrowth & SE oak grove floor
  drawRadial(0, 0, 3.0, CLEARING_RADIUS + 2.8, 'rgba(0, 235, 0, 0.92)');
  drawRadial(FORAGE_ZONES[0].center[0], FORAGE_ZONES[0].center[2], 2.0, 8.2, 'rgba(0, 230, 0, 0.88)');
  drawRadial(FORAGE_ZONES[3].center[0], FORAGE_ZONES[3].center[2], 2.0, 7.6, 'rgba(0, 190, 0, 0.72)');

  // Red channel: smooth packed-earth clearing heart & winding trails
  drawRadial(0, 0, 1.8, 5.9, 'rgba(245, 0, 0, 0.95)');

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
  ctx.scale(mToPx(POND.rx + 2.0), mToPx(POND.rz + 2.0));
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

/**
 * Precomputed 1024x1024 ground detail texture (zero premultiplied-alpha bugs):
 * - R: Baked contact AO shadows underneath every tree (261), boulder (84),
 *      outcrop, and central cauldron ring (1.0 = sunlit open floor, 0.0 = deepest contact)
 * - G: Warm fallen-leaf carpet beneath the SE Ancient Elder Oak & maple/birch groves
 * - B: Cool moonlit granite gravel around the NE Rocky Crag
 */
function createGroundDetailTexture() {
  const size = 1024;
  const toPx = (wx, wz) => [(wx / WORLD_SPAN + 0.5) * size, (wz / WORLD_SPAN + 0.5) * size];
  const mToPx = (m) => (m / WORLD_SPAN) * size;

  // Separate offscreen grayscale channels composited cleanly into RGB
  const makeChannel = (fill) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d');
    x.fillStyle = fill;
    x.fillRect(0, 0, size, size);
    return { c, x };
  };

  // Channel R: Contact AO (starts bright white = 1.0, draws soft dark blobs underneath every prop)
  const ao = makeChannel('#ffffff');
  const stampAo = (wx, wz, rInner, rOuter, alpha) => {
    const [cx, cy] = toPx(wx, wz);
    const g = ao.x.createRadialGradient(cx, cy, mToPx(rInner), cx, cy, mToPx(rOuter));
    g.addColorStop(0, `rgba(0, 0, 0, ${alpha})`);
    g.addColorStop(0.55, `rgba(0, 0, 0, ${alpha * 0.45})`);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ao.x.fillStyle = g;
    ao.x.beginPath();
    ao.x.arc(cx, cy, mToPx(rOuter), 0, Math.PI * 2);
    ao.x.fill();
  };

  // Every tree casts both a tight root contact shadow and a wide soft canopy dapple
  for (const t of TREES) {
    const isOak = Math.hypot(t.x - ZONE_PROPS.ancientOak.x, t.z - ZONE_PROPS.ancientOak.z) < 0.1;
    const rootR = isOak ? 1.5 : 0.42 * t.scale;
    const crownR = isOak ? 5.6 : (t.kind === 'pine' ? 2.6 : 3.0) * t.scale;
    stampAo(t.x, t.z, rootR * 0.4, rootR * 2.2, isOak ? 0.85 : 0.68);
    stampAo(t.x, t.z, rootR, crownR, isOak ? 0.5 : 0.34);
  }
  // Every boulder, crag outcrop, grove stone & flat stone gets grounded contact AO
  for (const rk of ROCKS) {
    stampAo(rk.x, rk.z, rk.radius * 0.45, rk.radius * 1.65, 0.72);
  }
  for (const out of ZONE_PROPS.cragOutcrops) {
    stampAo(out.x, out.z, out.radius * 0.45, out.radius * 1.9, 0.76);
  }
  for (const st of [...ZONE_PROPS.groveStones, ...ZONE_PROPS.flatStones]) {
    stampAo(st.x, st.z, st.radius * 0.45, st.radius * 1.55, 0.56);
  }
  // Cauldron iron hearth contact ring
  stampAo(CAULDRON[0], CAULDRON[2], 0.35, 1.55, 0.58);

  // Channel G: Fallen golden-russet leaves under SE Ancient Oak & broadleaf grove trees
  const leaf = makeChannel('#000000');
  leaf.x.globalCompositeOperation = 'lighter';
  const stampAdd = (ctx, wx, wz, rInner, rOuter, alpha) => {
    const [cx, cy] = toPx(wx, wz);
    const g = ctx.createRadialGradient(cx, cy, mToPx(rInner), cx, cy, mToPx(rOuter));
    g.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, mToPx(rOuter), 0, Math.PI * 2);
    ctx.fill();
  };
  stampAdd(leaf.x, ZONE_PROPS.ancientOak.x, ZONE_PROPS.ancientOak.z, 1.8, 8.8, 0.92);
  TREES.forEach((t, i) => {
    if (!t.perimeter && t.kind !== 'pine' && i % 2 === 0) {
      stampAdd(leaf.x, t.x, t.z, 0.5, 2.8 * t.scale, 0.42);
    }
  });

  // Channel B: Cool stony granite gravel around the NE Moonlit Crag
  const crag = makeChannel('#000000');
  crag.x.globalCompositeOperation = 'lighter';
  stampAdd(crag.x, FORAGE_ZONES[2].center[0], FORAGE_ZONES[2].center[2], 1.6, 7.6, 0.92);
  for (const out of ZONE_PROPS.cragOutcrops) {
    stampAdd(crag.x, out.x, out.z, 0.6, out.radius * 3.0, 0.55);
  }

  // Merge R (AO), G (fallen leaves), B (crag gravel) into one clean opaque CanvasTexture
  const merged = document.createElement('canvas');
  merged.width = merged.height = size;
  const mctx = merged.getContext('2d');
  const aoData = ao.x.getImageData(0, 0, size, size).data;
  const leafData = leaf.x.getImageData(0, 0, size, size).data;
  const cragData = crag.x.getImageData(0, 0, size, size).data;
  const outImg = mctx.createImageData(size, size);
  const dst = outImg.data;
  for (let i = 0; i < dst.length; i += 4) {
    dst[i] = aoData[i];
    dst[i + 1] = leafData[i];
    dst[i + 2] = cragData[i];
    dst[i + 3] = 255;
  }
  mctx.putImageData(outImg, 0, 0);

  const tex = new THREE.CanvasTexture(merged);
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
  const detailTex = createGroundDetailTexture();
  const relief = createGroundRelief(scene, { trailTex, worldSpan: WORLD_SPAN, groundElevation });
  pathSurface = relief.surfaceHeight;
  const geo = new THREE.PlaneGeometry(WORLD_SPAN, WORLD_SPAN, 272, 272);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, groundElevation(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();
  const floor = new THREE.Mesh(geo, createForestGroundMaterial(trailTex, detailTex, WORLD_SPAN, relief));
  floor.name = 'forest_ground';
  floor.receiveShadow = true;
  floor.castShadow = false;
  floor.raycast = () => {};
  scene.add(floor);

  const marshEdgeStones = ZONE_PROPS.flatStones.filter((st) => st.kind === 'mossy');
  const pondWater = new THREE.Mesh(
    createSubdividedDiscGeometry(1.0, 72, 24),
    createNightPondWaterMaterial(POND, MOON_DIR, { lilies: POND_LILIES, stones: marshEdgeStones })
  );
  pondWater.name = 'forest_pond_water';
  pondWater.rotation.x = -Math.PI / 2;
  pondWater.scale.set(POND.rx * 1.02, POND.rz * 1.02, 1);
  pondWater.position.set(POND.x, 0.025, POND.z);
  pondWater.renderOrder = 2;
  pondWater.raycast = () => {};
  scene.add(pondWater);
  return { trailTex, detailTex, relief };
}

// --- Unified Quaternius + Kenney Night TSL Material Harmonizer ---------------

const QUATERNIUS_FOLIAGE_SPECS = {
  Leaves_Pine: { tintable: true, swayAmp: 0.02, swayMinY: 1.2, aoMinY: 0.8, aoMaxY: 6.4, aoFloor: 0.56, rimStrength: 0, moonSheen: 0, moonRim: 0, foliageKey: 'pineFoliage', foliageScale: 1.25, foliageGain: 3.15, foliageChroma: 0.55 },
  Leaves_NormalTree: { tintable: true, swayAmp: 0.022, swayMinY: 1.2, aoMinY: 1.0, aoMaxY: 5.8, aoFloor: 0.58, rimStrength: 0, moonSheen: 0, moonRim: 0, foliageKey: 'leafCanopy', foliageScale: 0.5, foliageGain: 2.95, foliageChroma: 0.42 },
  MapleTree_Leaves: { tintable: true, swayAmp: 0.024, swayMinY: 1.2, aoMinY: 1.0, aoMaxY: 5.8, aoFloor: 0.58, rimStrength: 0, moonSheen: 0, moonRim: 0, foliageKey: 'leafCanopy', foliageScale: 0.75, foliageGain: 2.95, foliageChroma: 0.32 },
  BirchTree_Leaves: { tintable: true, swayAmp: 0.026, swayMinY: 1.1, aoMinY: 1.0, aoMaxY: 5.4, aoFloor: 0.62, rimStrength: 0, moonSheen: 0, moonRim: 0, foliageKey: 'leafCanopy', foliageScale: 0.75, foliageGain: 2.95, foliageChroma: 0.42 },
  Leaves_TwistedTree: { tintable: true, swayAmp: 0.018, swayMinY: 2.0, aoMinY: 2.0, aoMaxY: 9.5, aoFloor: 0.58, rimStrength: 0, moonSheen: 0, moonRim: 0, foliageKey: 'leafCanopy', foliageScale: 0.75, foliageGain: 2.95, foliageChroma: 0.18 },
  Bush_Leaves: { tintable: true, swayAmp: 0.032, swayMinY: 0.12, aoMinY: 0.0, aoMaxY: 1.15, aoFloor: 0.62, rimStrength: 0, moonSheen: 0, moonRim: 0, foliageKey: 'leafCanopy', foliageScale: 0.85, foliageGain: 2.95, foliageChroma: 0.42 },
  Fern_Leaves: { tintable: false, colorHex: 0x9ec6b4, swayAmp: 0.048, swayMinY: 0.04, aoMinY: 0.0, aoMaxY: 0.45, aoFloor: 0.68, rimStrength: 0.1, moonSheen: 0.04 },
  Flowers: { tintable: false, colorHex: 0xdce6f2, swayAmp: 0.04, swayMinY: 0.08, aoMinY: 0.0, aoMaxY: 0.8, aoFloor: 0.72, rimStrength: 0.14, moonSheen: 0.06 },
  Grass: { tintable: false, colorHex: 0x68a88c, swayAmp: 0.068, swayMinY: 0.04, aoMinY: 0.0, aoMaxY: 0.55, aoFloor: 0.66, rimStrength: 0.09, moonSheen: 0.04, alphaTest: 0, beauty: false },
};

const QUATERNIUS_BARK_SPECS = {
  Bark_NormalTree: { colorHex: 0xd6c4b4, liftHex: 0x2d221b, liftStrength: 0.24 },
  NormalTree_Bark: { colorHex: 0xc8b8aa, liftHex: 0x2a211c, liftStrength: 0.24 },
  MapleTree_Bark: { colorHex: 0xd2c0b0, liftHex: 0x2c211a, liftStrength: 0.24 },
  Bark_TwistedTree: { colorHex: 0xd4c2b2, liftHex: 0x33251d, liftStrength: 0.26, barkScale: 0.52 },
  BirchTree_Bark: { colorHex: 0xdbe6f0, liftHex: 0x3a485a, liftStrength: 0.22, decorBlend: 0.16 },
};

const KENNEY_ACCENT_PALETTE = {
  leafsDark: { color: 0xffffff, rim: 0.16, rimWarm: 0xaad4ff, rimCool: 0x264e56, tintable: true },
  leafsGreen: { color: 0x3c825a, rim: 0.14, rimWarm: 0xaad8ff, rimCool: 0x274f44, tintable: true },
  grass: { color: 0xffffff, rim: 0.13, rimWarm: 0xa6d2ff, rimCool: 0x285244, tintable: true },
  woodBarkDark: { color: 0x7e5b45, bark: true },
  woodBark: { color: 0x89644b, bark: true },
  woodInner: { color: 0xb28b67, bark: true },
  stone: { color: 0xffffff, rock: true, tintable: true },
  stoneDark: { color: 0x4c5e7c, rock: true },
  colorTan: { color: 0xbba484, rim: 0.12, rimWarm: 0xc8dcf8, rimCool: 0x4e463a },
  colorRed: { color: 0xeed8e8, rim: 0.2, rimWarm: 0xffffff, rimCool: 0x98b4d8, emissive: 0xd0c0e8, emissiveIntensity: 0.22 },
  _defaultMat: { color: 0x82909c, rim: 0.14, rimWarm: 0xb0d2f5, rimCool: 0x364454 },
};

const sharedMatCache = new Map();

function harmonizeNightMaterial(source, fileHint = '') {
  const rawName = source?.name ?? '';
  const norm = rawName.replace(/\.\d+$/, '');
  const isQuaternius = fileHint.startsWith('q_');
  const isObelisk = fileHint === 'statue_obelisk.glb';
  const cacheKey = isQuaternius ? `q:${norm}` : isObelisk ? `k:obelisk:${norm}` : `k:${norm}:${source?.map?.uuid ?? ''}`;
  if (sharedMatCache.has(cacheKey)) return sharedMatCache.get(cacheKey);

  let mat;
  if (isQuaternius && QUATERNIUS_FOLIAGE_SPECS[norm]) {
    const spec = QUATERNIUS_FOLIAGE_SPECS[norm];
    if (source?.map) source.map.colorSpace = THREE.SRGBColorSpace;
    mat = createQuaterniusFoliageMaterial(source?.map ?? null, spec);
    mat.userData.tintable = !!spec.tintable;
    mat.userData.isFoliage = true;
  } else if (isQuaternius && QUATERNIUS_BARK_SPECS[norm]) {
    const spec = QUATERNIUS_BARK_SPECS[norm];
    if (source?.map) source.map.colorSpace = THREE.SRGBColorSpace;
    mat = createQuaterniusBarkMaterial(source?.map ?? null, spec);
  } else if (isQuaternius && norm === 'Rocks') {
    if (source?.map) source.map.colorSpace = THREE.SRGBColorSpace;
    mat = createQuaterniusRockMaterial(source?.map ?? null, { colorHex: 0xffffff });
    mat.userData.tintable = true;
    mat.userData.isStone = true;
  } else {
    const spec = KENNEY_ACCENT_PALETTE[norm] ?? KENNEY_ACCENT_PALETTE._defaultMat;
    if (spec.bark) {
      mat = createQuaterniusBarkMaterial(null, { colorHex: spec.color, liftHex: 0x2b2019, liftStrength: 0.22, aoMaxY: 0.9 });
    } else if (spec.rock) {
      mat = createQuaterniusRockMaterial(null, {
        colorHex: spec.tintable ? 0xffffff : spec.color,
        decorKey: isObelisk ? 'portalRunestone' : 'mossyRock',
        decorBlend: isObelisk ? 0.92 : 0.88,
        triplanarScale: isObelisk ? 0.56 : 0.54,
        triplanarSpace: isObelisk ? 'local' : 'world',
      });
      mat.userData.tintable = !!spec.tintable;
      mat.userData.isStone = true;
    } else if (spec.emissive && spec.emissiveIntensity) {
      mat = toPeakToon(
        { color: new THREE.Color(spec.color), name: norm, side: source?.side },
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
      const baseHex = spec.tintable ? 0xffffff : spec.color;
      mat = new THREE.MeshToonNodeMaterial({
        color: baseHex,
        gradientMap: TOON_GRADIENT,
        side: source?.side ?? THREE.FrontSide,
      });
      mat.emissiveNode = rimLightNode(spec.rim ?? 0.14, 2.8, spec.rimWarm ?? 0xb0d4ff, spec.rimCool ?? 0x284c52, 1);
      mat.userData.tintable = !!spec.tintable;
      mat.userData.isFoliage = norm === 'leafsDark' || norm === 'leafsGreen' || norm === 'grass';
    }
  }
  sharedMatCache.set(cacheKey, mat);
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
 * material sub-mesh — with per-instance color tinting on tintable materials (foliage & rocks).
 */
async function mountInstancedAsset(parent, file, items, opts = {}) {
  if (!items.length) return;
  const {
    castShadow = true,
    receiveShadow = true,
    foliageReceiveShadow = false,
    defaultTint = 0x2f755d,
    stoneTint = 0xcad8e8,
    footprints,
  } = opts;

  const { scene: root } = await loadForestGlb(file);
  root.updateMatrixWorld(true);
  if (file === 'q_grass.glb' || file === 'q_fern.glb') {
    await footprints.ready();
    const box = new THREE.Box3().setFromObject(root);
    // Include the complete model width plus the foliage shader's maximum breeze sway.
    const radius = Math.hypot(Math.max(Math.abs(box.min.x), Math.abs(box.max.x)), Math.max(Math.abs(box.min.z), Math.abs(box.max.z)));
    const sway = Math.hypot(1.28, 0.85) * 0.068 * Math.max(0, box.max.y - 0.04);
    items = items.filter((it) => !footprints.excludes(it.x, it.z,
      ROCK_MARGIN + (radius + sway) * Math.max(it.sx ?? it.s ?? 1, it.sz ?? it.s ?? 1)));
    if (!items.length) return;
  }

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
    const mat = harmonizeNightMaterial(part.mat, file);
    const isFoliage = !!mat.userData.isFoliage;
    const isStone = !!mat.userData.isStone;
    const useInstanceColor = !!mat.userData.tintable;

    const inst = new THREE.InstancedMesh(part.geo, mat, items.length);
    inst.name = `cc0:${file}:${normName}`;
    inst.castShadow = castShadow;
    inst.receiveShadow = isFoliage ? foliageReceiveShadow : receiveShadow;
    inst.raycast = () => {};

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
    if (/^(q_rock|stone_|statue_)/.test(file)) footprints.addMesh(inst);
  }
}

/** Populate all Quaternius + Kenney CC0 forest assets via GPU InstancedMesh into `group`. */
async function populateCc0Forest(group, footprints) {
  const rand = mulberry32(0x9a4b7e21);
  // Keyed by `${shadowFlag}|${file}` so perimeter trees skip shadow casting for locked 60 FPS!
  const buckets = new Map();
  const push = (file, item, castShadow = true) => {
    const key = `${castShadow ? '1' : '0'}|${file}`;
    let entry = buckets.get(key);
    if (!entry) {
      entry = { file, castShadow, items: [] };
      buckets.set(key, entry);
    }
    entry.items.push(item);
  };

  // --- 1. Trees (all 261 trees from shared/level.js using Quaternius Stylized Nature CC0) ---
  const interiorPines = ['q_pine_1.glb', 'q_pine_3.glb', 'q_pine_4.glb', 'q_pine_5.glb'];
  const perimeterPines = ['q_pine_4.glb', 'q_pine_4.glb', 'q_pine_3.glb', 'q_pine_1.glb'];
  const broadleafFiles = ['q_common_tree.glb', 'q_maple_1.glb', 'q_birch_1.glb'];

  const pineColors = [0x1c5c4e, 0x226853, 0x18515c, 0x266f57, 0x1d5b4b];
  const mapleColors = [0x266a4e, 0x307857, 0x205f54, 0x387d5a];
  const groveWarmColors = [0x92643e, 0x805739, 0x3b7250];
  const birchColors = [0x4c8568, 0x589070, 0x69885d];

  const oak = ZONE_PROPS.ancientOak;
  TREES.forEach((t, i) => {
    const elev = groundElevation(t.x, t.z);
    const cast = !t.perimeter;

    // Monumental Ancient Elder Oak in SE Grove (single hero Twisted Tree instance!)
    if (Math.hypot(t.x - oak.x, t.z - oak.z) < 0.1) {
      push(
        'q_twisted_oak.glb',
        {
          x: t.x,
          y: elev - 0.1,
          z: t.z,
          rx: t.tiltX * 0.5,
          ry: t.rotY,
          rz: t.tiltZ * 0.5,
          sx: 1.02,
          sy: 1.04,
          sz: 1.02,
          color: 0xa46c44,
        },
        true
      );
      return;
    }

    // Gnarled dead trees framing the eerie SW Pond & NE Crag
    const nearPondOrCrag =
      Math.hypot(t.x - POND.x, t.z - POND.z) < 9.5 || Math.hypot(t.x - 15.8, t.z + 12.6) < 9.5;
    if (!t.perimeter && nearPondOrCrag && i % 4 === 0) {
      push(
        'q_dead_tree.glb',
        {
          x: t.x,
          y: elev - 0.06,
          z: t.z,
          rx: t.tiltX * 0.85,
          ry: t.rotY,
          rz: t.tiltZ * 0.85,
          s: t.scale * 1.08,
        },
        true
      );
      return;
    }

    if (t.kind === 'pine') {
      const pool = t.perimeter ? perimeterPines : interiorPines;
      const file = pool[i % pool.length];
      const baseC = new THREE.Color(pineColors[i % pineColors.length]).offsetHSL(
        t.hueShift * 0.2,
        0,
        t.perimeter ? -0.02 : 0.02
      );
      push(
        file,
        {
          x: t.x,
          y: elev - 0.1,
          z: t.z,
          rx: t.tiltX,
          ry: t.rotY,
          rz: t.tiltZ,
          sx: t.scale * 0.94,
          sy: t.scale * (0.9 + (i % 5) * 0.04),
          sz: t.scale * 0.94,
          color: baseC.getHex(),
        },
        cast
      );
    } else {
      const file = t.perimeter ? 'q_common_tree.glb' : broadleafFiles[i % broadleafFiles.length];
      const inGrove = Math.hypot(t.x - oak.x, t.z - oak.z) < 11.5;
      let palette = mapleColors;
      if (file === 'q_birch_1.glb') palette = birchColors;
      else if (inGrove && file === 'q_maple_1.glb') palette = groveWarmColors;
      const baseC = new THREE.Color(palette[i % palette.length]).offsetHSL(t.hueShift * 0.18, 0, 0.02);
      push(
        file,
        {
          x: t.x,
          y: elev - 0.08,
          z: t.z,
          rx: t.tiltX,
          ry: t.rotY,
          rz: t.tiltZ,
          sx: t.scale * 0.96,
          sy: t.scale * (0.94 + (i % 4) * 0.045),
          sz: t.scale * 0.96,
          color: baseC.getHex(),
        },
        cast
      );
    }
  });

  // --- 2. Forest Boulders & Perimeter Crags (Quaternius painted mossy Rocks!) ---
  const rockFiles = ['q_rock_1.glb', 'q_rock_2.glb', 'q_rock_3.glb'];
  ROCKS.forEach((rk, i) => {
    const elev = groundElevation(rk.x, rk.z);
    const perimeter = Math.hypot(rk.x, rk.z) > FOREST_RADIUS;
    const file = rockFiles[rk.variant % rockFiles.length];
    const scaleXZ = rk.radius * 0.96;
    const scaleY = perimeter ? rk.height * 1.15 : rk.height * 0.85;
    push(
      file,
      {
        x: rk.x,
        y: elev - 0.06,
        z: rk.z,
        ry: rk.rotY,
        sx: scaleXZ,
        sy: scaleY,
        sz: scaleXZ * (0.9 + (rk.variant % 3) * 0.08),
        stoneColor: i % 2 === 0 ? 0xd2e0ee : 0xb8cae0,
      },
      !perimeter
    );
  });

  // --- 3. Central Clearing Stone Ring ---
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2 + 0.18;
    const x = Math.cos(ang) * 4.05;
    const z = Math.sin(ang) * 4.05;
    if (distToTrails(x, z) < 1.35) continue;
    if (z > 2.2 && Math.abs(x) < 2.9) continue;
    const useFlat = i % 3 === 1;
    push(
      useFlat ? 'stone_smallFlatA.glb' : rockFiles[i % rockFiles.length],
      {
        x,
        y: -0.04,
        z,
        ry: ang + 0.4,
        sx: useFlat ? 0.56 : 0.44 + (i % 3) * 0.06,
        sy: useFlat ? 0.95 : 0.34 + (i % 2) * 0.08,
        sz: useFlat ? 0.52 : 0.42 + ((i + 1) % 3) * 0.05,
        stoneColor: useFlat ? 0x7c92ae : 0xd2deea,
      },
      true
    );
  }

  // --- 5. Ecological Zone Landmarks (NE Menhirs/Crag, SW Pond Stones & Lilies, SE Grove Rocks) ---
  for (const st of ZONE_PROPS.flatStones) {
    // stone_smallFlatA.glb native dims: [1.4, 0.18, 1.21] -> scale Y exactly to st.height so items rest flush!
    const stoneColor = st.kind === 'granite' ? 0x8ca4c0 : st.kind === 'warm' ? 0x886b60 : 0x5d7a7f;
    push(
      'stone_smallFlatA.glb',
      {
        x: st.x,
        y: 0,
        z: st.z,
        ry: st.rotY,
        sx: (st.radius * 2.0) / 1.35,
        sy: st.height / 0.18,
        sz: (st.radius * 1.9) / 1.21,
        stoneColor,
      },
      true
    );
  }

  // NE Moonlit Rocky Crag: Moonstone Menhirs (statue_obelisk) + tall painted mossy crag rocks
  ZONE_PROPS.cragOutcrops.forEach((out, idx) => {
    if (out.kind === 'basalt' && idx < 2) {
      push(
        'statue_obelisk.glb',
        {
          x: out.x,
          y: -0.04,
          z: out.z,
          rx: idx === 0 ? 0.06 : -0.05,
          ry: out.rotY,
          rz: idx === 1 ? 0.05 : -0.04,
          sx: 1.15,
          sy: (out.height * 1.45) / 3.2,
          sz: 1.15,
          stoneColor: 0x90b2da,
        },
        true
      );
    } else {
      push(
        rockFiles[idx % rockFiles.length],
        {
          x: out.x,
          y: -0.06,
          z: out.z,
          ry: out.rotY,
          sx: out.radius * 0.92,
          sy: out.height * 0.92,
          sz: out.radius * 0.88,
          stoneColor: out.kind === 'basalt' ? 0x9ab2d4 : 0xc6d8ec,
        },
        true
      );
    }
  });

  // Extra moonstone menhir framing the northern side of the NE crag
  push(
    'statue_obelisk.glb',
    {
      x: 13.6,
      y: -0.04,
      z: -15.3,
      rx: 0.04,
      ry: 0.7,
      rz: -0.05,
      sx: 1.05,
      sy: 0.95,
      sz: 1.05,
      stoneColor: 0x8eb0d8,
    },
    true
  );

  // SE Ancient Oak Grove weathered warm mossy boulders
  ZONE_PROPS.groveStones.forEach((st, idx) => {
    push(
      rockFiles[idx % rockFiles.length],
      {
        x: st.x,
        y: -0.05,
        z: st.z,
        ry: st.rotY,
        sx: st.radius * 1.05,
        sy: st.height * 0.85,
        sz: st.radius * 0.98,
        stoneColor: 0xd6cfc2,
      },
      true
    );
  });

  // SW Forest Pond: Kenney CC0 lily pads floating cleanly on the moonlit water surface
  for (const l of POND_LILIES) {
    push(
      l.big ? 'lily_large.glb' : 'lily_small.glb',
      {
        x: POND.x + l.dx,
        y: 0.036,
        z: POND.z + l.dz,
        ry: l.rot,
        s: l.s,
      },
      false
    );
  }

  // --- 6. Quaternius Undergrowth: Bushes, Painted Ferns, Grass Tufts, Wildflowers, Reeds ---
  const nearForage = (x, z, d) => FORAGE_SPOTS.some((s) => Math.hypot(x - s.pos[0], z - s.pos[2]) < d);
  const inPond = (x, z, pad = 0) => {
    const nx = (x - POND.x) / (POND.rx + pad);
    const nz = (z - POND.z) / (POND.rz + pad);
    return nx * nx + nz * nz < 1;
  };

  // Stylized Quaternius bushes (with occasional flowering bushes) along clearing edge & trails
  const bushColors = [0x226348, 0x2b7052, 0x1e594d, 0x327856];
  let bushCount = 0;
  for (let attempt = 0; attempt < 460 && bushCount < 54; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 7.4 + Math.sqrt(rand()) * (FOREST_RADIUS - 8.2);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (distToTrails(x, z) < 2.15) continue;
    if (nearForage(x, z, 1.55)) continue;
    if (inPond(x, z, 0.95)) continue;
    if (inQuestArea(x, z)) continue;
    const sc = 0.72 + rand() * 0.56;
    const file = bushCount % 4 === 0 ? 'q_bush_flowers.glb' : 'q_bush.glb';
    push(
      file,
      {
        x,
        y: groundElevation(x, z) - 0.04,
        z,
        ry: rand() * Math.PI * 2,
        s: sc,
        color: bushColors[bushCount % bushColors.length],
      },
      false
    );
    bushCount++;
  }

  // Painted Quaternius woodland ferns & stylized grass tufts
  let fernCount = 0;
  for (let attempt = 0; attempt < 820 && fernCount < 170; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 4.6 + Math.sqrt(rand()) * (FOREST_RADIUS - 5.2);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (distToTrails(x, z) < 1.5) continue;
    if (nearForage(x, z, 0.85)) continue;
    if (inPond(x, z, 0.45)) continue;
    if (inQuestArea(x, z)) continue;
    const isFern = fernCount % 3 !== 0;
    push(
      isFern ? 'q_fern.glb' : 'q_grass.glb',
      {
        x,
        y: groundElevation(x, z) - 0.02,
        z,
        ry: rand() * Math.PI * 2,
        s: isFern ? 0.52 + rand() * 0.42 : 0.65 + rand() * 0.55,
      },
      false
    );
    fernCount++;
  }

  // Extra lush Quaternius ferns in the NW Mossy Undergrowth zone
  for (let i = 0; i < 24; i++) {
    const a = rand() * Math.PI * 2;
    const d = 1.4 + rand() * 5.0;
    const x = FORAGE_ZONES[0].center[0] + Math.cos(a) * d;
    const z = FORAGE_ZONES[0].center[2] + Math.sin(a) * d;
    if (nearForage(x, z, 0.75) || inQuestArea(x, z)) continue;
    push(
      'q_fern.glb',
      {
        x,
        y: -0.02,
        z,
        ry: rand() * Math.PI * 2,
        s: 0.6 + rand() * 0.42,
      },
      false
    );
  }

  // Subtle Quaternius woodland wildflower clumps along clearing rim & SE grove
  let flowerCount = 0;
  for (let attempt = 0; attempt < 260 && flowerCount < 28; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 5.4 + rand() * 14.0;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (distToTrails(x, z) < 1.45) continue;
    if (nearForage(x, z, 1.1)) continue;
    if (inPond(x, z, 0.8)) continue;
    if (inQuestArea(x, z)) continue;
    push(
      'q_flower.glb',
      {
        x,
        y: groundElevation(x, z) - 0.01,
        z,
        ry: rand() * Math.PI * 2,
        s: 0.72 + rand() * 0.48,
      },
      false
    );
    flowerCount++;
  }

  // Lush Quaternius pond reeds (tall grass tufts + ferns + wildflowers) ringing the SW Pond banks
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2 + (rand() - 0.5) * 0.16;
    const rx = POND.rx + 0.16 + rand() * 0.95;
    const rz = POND.rz + 0.16 + rand() * 0.95;
    const x = POND.x + Math.cos(a) * rx;
    const z = POND.z + Math.sin(a) * rz;
    if (nearForage(x, z, 0.65)) continue;
    const isFern = i % 4 === 1;
    push(
      isFern ? 'q_fern.glb' : 'q_grass.glb',
      {
        x,
        y: -0.02,
        z,
        ry: rand() * Math.PI * 2,
        sx: isFern ? 0.68 + rand() * 0.35 : 0.9 + rand() * 0.55,
        sy: isFern ? 0.72 + rand() * 0.35 : 1.35 + rand() * 0.85,
        sz: isFern ? 0.68 + rand() * 0.35 : 0.9 + rand() * 0.55,
      },
      false
    );
  }

  // Portal quest: the acid pool's shore rocks, reeds and island tree, from this same kit
  for (const { file, item, cast } of acidPoolDressing().props) push(file, item, cast);

  // Mount every bucket in parallel as GPU InstancedMeshes!
  const tasks = [];
  for (const { file, castShadow, items } of buckets.values()) {
    const isSolid =
      file.startsWith('q_rock') ||
      file.startsWith('stone_') ||
      file.startsWith('statue_') ||
      file.startsWith('q_pine') ||
      file.startsWith('q_common') ||
      file.startsWith('q_maple') ||
      file.startsWith('q_birch') ||
      file.startsWith('q_dead') ||
      file.startsWith('q_twisted');
    const task = mountInstancedAsset(group, file, items, {
      castShadow,
      receiveShadow: isSolid,
      foliageReceiveShadow: false,
      footprints,
    });
    if (/^(q_rock|stone_|statue_)/.test(file)) footprints.waitFor(task);
    tasks.push(task);
  }
  await Promise.all(tasks);
  group.userData.ready = true;
}

/**
 * Low drifting nocturnal mist layers floating softly between distant trunks and over the
 * SW marsh banks (1 single InstancedMesh draw call, kept cleanly away from the central clearing).
 */
function addWoodlandMist(scene) {
  const rand = mulberry32(0x4a82f109);
  const specs = [];

  // Ring of dreamy woodland mist ribbons between mid & outer trees (r = 15..35 m)
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2 + (rand() - 0.5) * 0.2;
    const r = 16.0 + rand() * 18.5;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    specs.push({
      x,
      y: groundElevation(x, z) + 1.15 + rand() * 0.75,
      z,
      ry: a + Math.PI * 0.5 + (rand() - 0.5) * 0.45,
      sx: 9.5 + rand() * 6.5,
      sy: 2.3 + rand() * 1.1,
    });
  }
  // Low misty veil hugging the tranquil SW Forest Pond banks
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const x = POND.x + Math.cos(a) * (POND.rx + 1.2);
    const z = POND.z + Math.sin(a) * (POND.rz + 1.2);
    specs.push({
      x,
      y: 0.85 + (i % 2) * 0.35,
      z,
      ry: a + Math.PI * 0.5,
      sx: 6.2 + rand() * 2.5,
      sy: 1.7 + rand() * 0.5,
    });
  }

  const geo = new THREE.PlaneGeometry(1.0, 1.0);
  const mat = createNightMistMaterial();
  const inst = new THREE.InstancedMesh(geo, mat, specs.length);
  inst.name = 'woodland_mist';
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.renderOrder = 2;
  inst.raycast = () => {};

  const dummy = new THREE.Object3D();
  specs.forEach((s, i) => {
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(0, s.ry, 0);
    dummy.scale.set(s.sx, s.sy, 1);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  });
  inst.instanceMatrix.needsUpdate = true;
  scene.add(inst);
}

/**
 * Subtle diagonal additive volumetric moonbeams aligned with MOON_DIR, slanting softly
 * into the clearing canopy opening, over the SW Forest Pond, and past the NE Menhirs.
 */
function addVolumetricMoonbeams(scene) {
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion().setFromUnitVectors(up, MOON_DIR);

  const shafts = [
    // Soft moonlight filtering into the northern edge of the central clearing
    { x: -1.8, z: -4.2, rTop: 1.15, rBot: 2.4, h: 16.0, opacity: 0.09 },
    // Dreamy moonlight shaft pouring diagonally onto the SW Forest Pond center
    { x: POND.x - 0.8, z: POND.z + 0.2, rTop: 1.35, rBot: 2.6, h: 17.5, opacity: 0.13 },
    // Faint silver moonbeam grazing the NE Moonstone Menhirs
    { x: 16.0, z: -13.2, rTop: 1.15, rBot: 2.3, h: 16.5, opacity: 0.1 },
  ];

  for (let i = 0; i < shafts.length; i++) {
    const s = shafts[i];
    const geo = new THREE.CylinderGeometry(s.rTop, s.rBot, s.h, 20, 1, true);
    const mesh = new THREE.Mesh(geo, createVolumetricMoonbeamMaterial(s.opacity));
    mesh.name = `moonbeam_${i}`;
    mesh.quaternion.copy(quat);
    // Anchor bottom cleanly at ground level (s.x, 0, s.z) while slanting upward toward MOON_DIR
    mesh.position.set(
      s.x + MOON_DIR.x * (s.h * 0.5),
      MOON_DIR.y * (s.h * 0.5) - 0.6,
      s.z + MOON_DIR.z * (s.h * 0.5)
    );
    mesh.renderOrder = 3;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.raycast = () => {};
    scene.add(mesh);
  }
  return shafts;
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

/** Points beside the trails, alternating sides, every `every` polyline points from `start`. */
function trailSidePoints(offset, start, every) {
  const out = [];
  TRAILS.forEach((poly, ti) => {
    for (let i = start + (ti % 2); i < poly.length - 1; i += every) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[i + 1];
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const side = (i + ti) % 2 ? 1 : -1;
      out.push({ x: ax + (-(bz - az) / len) * offset * side, z: az + ((bx - ax) / len) * offset * side, ti, i });
    }
  });
  return out;
}

/**
 * Beauty `glow`: sparse bioluminescent mushroom clusters along the trail edges (Kenney CC0
 * mushroom group, instanced) with a soft additive light pool on the ground, guiding the player
 * from the clearing towards each biotope. Three draw calls in total.
 */
async function addGlowMushrooms(scene) {
  const group = new THREE.Group();
  group.name = 'beauty_glow_mushrooms';
  onToggle('glow', (on) => (group.visible = on));
  scene.add(group);
  const spots = trailSidePoints(1.7, 3, 3)
    .filter((p) => Math.hypot(p.x, p.z) > CLEARING_RADIUS - 2 && !FORAGE_SPOTS.some((s) => Math.hypot(p.x - s.pos[0], p.z - s.pos[2]) < 1.4))
    .concat(acidPoolDressing().glow);
  const { scene: root } = await loadForestGlb('mushroom_tanGroup.glb');
  root.updateMatrixWorld(true);
  const dummy = new THREE.Object3D();
  const m4 = new THREE.Matrix4();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const isCap = /tan/i.test(o.material?.name ?? '');
    const inst = new THREE.InstancedMesh(o.geometry, createGlowMushroomMaterial(isCap ? 'cap' : 'stem'), spots.length);
    inst.name = `beauty_glow_mushroom_${isCap ? 'cap' : 'stem'}`;
    inst.castShadow = false;
    inst.raycast = () => {};
    spots.forEach((p, i) => {
      dummy.position.set(p.x, p.y ?? groundElevation(p.x, p.z), p.z);
      dummy.rotation.set(0, i * 2.3, 0);
      dummy.scale.setScalar(0.85 + (i % 3) * 0.15);
      dummy.updateMatrix();
      inst.setMatrixAt(i, m4.multiplyMatrices(dummy.matrix, o.matrixWorld));
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  });
  const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), createGlowPoolMaterial(), spots.length);
  pools.name = 'beauty_glow_pools';
  pools.renderOrder = 1;
  pools.raycast = () => {};
  spots.forEach((p, i) => {
    dummy.position.set(p.x, (p.y ?? groundElevation(p.x, p.z)) + 0.015, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1.6);
    dummy.updateMatrix();
    pools.setMatrixAt(i, dummy.matrix);
  });
  pools.instanceMatrix.needsUpdate = true;
  group.add(pools);
}

/** Beauty `reflect`: a few shallow rain puddles on the trails, mirroring the moon and sky. */
function addTrailPuddles(scene) {
  const group = new THREE.Group();
  group.name = 'beauty_puddles';
  onToggle('reflect', (on) => (group.visible = on));
  const mat = createPuddleMaterial();
  const geo = new THREE.CircleGeometry(1, 40);
  const spots = [
    [0, 6, 0.95, 0.55],
    [1, 8, 0.8, 0.5],
    [2, 5, 1.05, 0.62],
    [3, 9, 0.75, 0.48],
    [4, 7, 0.9, 0.5],
  ];
  for (const [ti, i, sx, sz] of spots) {
    const [ax, az] = TRAILS[ti][i];
    const [bx, bz] = TRAILS[ti][i + 1];
    const m = new THREE.Mesh(geo, mat);
    m.name = `beauty_puddle_${ti}`;
    m.rotation.set(-Math.PI / 2, 0, Math.atan2(bz - az, bx - ax));
    m.scale.set(sx, sz, 1);
    const py = Math.max(
      groundElevation(ax, az),
      groundElevation(ax + sx * 0.5, az),
      groundElevation(ax - sx * 0.5, az),
      groundElevation(ax, az + sz * 0.5),
      groundElevation(ax, az - sz * 0.5)
    );
    m.position.set(ax, py + 0.012, az);
    m.renderOrder = 1;
    m.raycast = () => {};
    group.add(m);
  }
  scene.add(group);
}

/**
 * Build the complete CC0 Night Forest environment into `scene`.
 */
export function buildNightForest(scene, { grassQuality = 'high', onGrassQuality } = {}) {
  const { trailTex, detailTex, relief } = buildGroundAndPond(scene);
  const grass = createGrassField(scene, {
    trailTex,
    detailTex,
    worldSpan: WORLD_SPAN,
    groundElevation,
    onSlab: relief.onSlab,
    quality: grassQuality,
    onQuality: onGrassQuality,
  });
  createPathLeaves(scene, {
    trailTex,
    worldSpan: WORLD_SPAN,
    groundElevation,
    surfaceHeight: relief.surfaceHeight,
  });
  const cc0Group = new THREE.Group();
  cc0Group.name = 'cc0_forest';
  cc0Group.userData.ready = false;
  scene.add(cc0Group);
  // The boot screen waits for the woods; a missing tree file is reported by the loading manager
  const ready = Promise.all([populateCc0Forest(cc0Group, grassFootprintsFor(scene)), grass.ready, relief.ready])
    .catch((err) => console.error('cc0 forest:', err));
  addWoodlandMist(scene);
  const beams = addVolumetricMoonbeams(scene);
  addMoonbeamMotes(scene, beams);
  addGlowMushrooms(scene).catch((err) => console.error('glow mushrooms:', err));
  addTrailPuddles(scene);
  addCampfireBeacon(scene, CAULDRON);
  buildAmbientFireflies(scene);
  return { grass, ready };
}
