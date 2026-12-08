import * as THREE from 'three/webgpu';
import {
  color,
  vec2,
  vec3,
  float,
  mix,
  smoothstep,
  step,
  sin,
  cos,
  atan,
  pow,
  dot,
  max,
  min,
  abs,
  length,
  fract,
  fwidth,
  floor,
  normalize,
  texture,
  time,
  instanceIndex,
  normalView,
  normalWorld,
  positionViewDirection,
  positionLocal,
  positionWorld,
  cameraPosition,
  uv,
} from 'three/tsl';

// Shared Peak-style stylized toon material system and procedural TSL shaders.
// Bright, luminous shadow floor (no muddy dark purple), warm sunlit plaster & flagstones,
// cohesive rim highlights, and unified shading across CC0 and Blender assets.

/**
 * Anti-aliased 3-band Peak toon ramp: keeps shadow sides bright, colourful and crisp
 * (floor ~0.60, matching the POV hands) with smooth 1-texel band borders.
 */
function createToonGradientMap() {
  const bands = [154, 154, 154, 154, 206, 206, 206, 206, 255, 255, 255, 255];
  const data = new Uint8Array(bands);
  const tex = new THREE.DataTexture(data, bands.length, 1, THREE.RedFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export const TOON_GRADIENT = createToonGradientMap();

/**
 * Subtle stylized Fresnel rim node tinted warm sunlit cream on sky-facing edges and soft
 * airy sky-blue on lower grazing angles.
 */
export function rimLightNode(strength = 0.14, power = 3.0, warmTint = 0xfff0cc, coolTint = 0xb8d6ff) {
  const ndotv = dot(normalView, positionViewDirection).clamp(0, 1);
  const fresnel = pow(ndotv.oneMinus(), float(power));
  const skyFactor = smoothstep(-0.2, 0.75, normalWorld.y);
  const tint = mix(color(coolTint), color(warmTint), skyFactor);
  const stepped = smoothstep(0.2, 0.68, fresnel);
  return tint.mul(stepped).mul(float(strength));
}

// Harmonize cool slate/purple stone in CC0 and Blender assets toward bright sunlit limestone
const STONE_WARMTH = new THREE.Color(1.22, 1.15, 0.96);
const STONE_NAME_RE = /(stone|marble|wall|floor|template|gate|door)/i;

/**
 * Convert any loaded GLTF material into our unified Peak-style MeshToonNodeMaterial.
 * Preserves textures, vertex colours, transparency and double-sidedness while harmonizing
 * cel bands, stone warmth, and clean Fresnel rim highlights.
 */
export function toPeakToon(
  source,
  {
    rim = 0.13,
    rimWarm = 0xfff0cc,
    rimCool = 0xb8d6ff,
    warmStone = true,
    tint = null,
    emissive = null,
    emissiveIntensity = 0,
    liftDark = 0,
  } = {}
) {
  const baseColor = source?.color ? source.color.clone() : new THREE.Color(0xffffff);
  const matName = source?.name ?? '';

  if (warmStone && STONE_NAME_RE.test(matName)) {
    baseColor.multiply(STONE_WARMTH);
    // Keep stone airy and readable, never muddy purple-grey
    baseColor.r = Math.min(baseColor.r, 0.92);
    baseColor.g = Math.min(baseColor.g, 0.9);
    baseColor.b = Math.min(baseColor.b, 0.86);
  }
  if (liftDark > 0) {
    baseColor.lerp(new THREE.Color(0xf4ece0), liftDark);
  }
  if (tint) {
    baseColor.multiply(tint instanceof THREE.Color ? tint : new THREE.Color(tint));
  }

  const mat = new THREE.MeshToonNodeMaterial({
    color: baseColor,
    map: source?.map ?? null,
    vertexColors: !!source?.vertexColors,
    side: source?.side ?? THREE.FrontSide,
    transparent: !!source?.transparent,
    opacity: source?.opacity ?? 1,
    gradientMap: TOON_GRADIENT,
  });
  mat.name = matName;

  const rimNode = rim > 0 ? rimLightNode(rim, 3.0, rimWarm, rimCool) : null;
  const srcEmissive = source?.emissive;
  const hasSrcEmissive = srcEmissive && srcEmissive.r + srcEmissive.g + srcEmissive.b > 1e-4;
  if (emissive && emissiveIntensity > 0) {
    const eNode = color(emissive).mul(float(emissiveIntensity));
    mat.emissiveNode = rimNode ? eNode.add(rimNode) : eNode;
  } else if (hasSrcEmissive) {
    const eScale = emissiveIntensity > 0 ? emissiveIntensity : source.emissiveIntensity ?? 1.0;
    const eNode = color(srcEmissive.clone()).mul(float(eScale));
    mat.emissiveNode = rimNode ? eNode.add(rimNode) : eNode;
  } else if (rimNode) {
    mat.emissiveNode = rimNode;
  }

  return mat;
}

/**
 * Hand-painted Peak flagstone floor shader (replaces the flat orange floor_stone.glb tiles).
 * Neutral warm cream-limestone flagstones with soft mortar joints and subtle per-stone tint
 * so orange hands, dark cauldron, green acid pit, oak furniture and ingredients all pop cleanly.
 */
export function createPeakFlagstoneFloorMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT });
  const x = positionWorld.x;
  const z = positionWorld.z;

  // Staggered flagstone courses (approx 1.15m x 0.95m stones)
  const scaleX = float(0.86);
  const scaleZ = float(1.05);
  const row = floor(z.mul(scaleZ));
  const stagger = fract(row.mul(0.5)).mul(0.5);
  const gx = x.mul(scaleX).add(stagger);
  const gz = z.mul(scaleZ);

  const cellX = floor(gx);
  const cellZ = row;
  const fx = fract(gx);
  const fz = fract(gz);

  // Slight hand-cut wobble on the joints (kept small: big wobble reads as blurry shadow stripes)
  const wobbleX = sin(gz.mul(3.1)).mul(0.008);
  const wobbleZ = cos(gx.mul(2.9)).mul(0.008);
  const edgeX = min(fx.add(wobbleX), fx.oneMinus().sub(wobbleX));
  const edgeZ = min(fz.add(wobbleZ), fz.oneMinus().sub(wobbleZ));
  const edge = min(edgeX, edgeZ);
  // Crisp, screen-space anti-aliased mortar line (~2.5 cm) + a sunlit bevel just inside it
  const aa = fwidth(edge).max(0.0005);
  const mortar = smoothstep(float(0.011).sub(aa), float(0.011).add(aa), edge);
  const bevel = smoothstep(float(0.011).add(aa), float(0.016).add(aa), edge).oneMinus().mul(mortar);

  // Per-flagstone colour: warm sand & cream limestone, with rarer ochre, terracotta and cool slabs
  const h1 = fract(sin(cellX.mul(127.1).add(cellZ.mul(311.7))).mul(43758.5453));
  const h2 = fract(sin(cellX.mul(269.5).add(cellZ.mul(183.3))).mul(43758.5453));

  let tile = mix(color(0xdcc5a0), color(0xeadbc0), step(0.45, h1));
  tile = mix(tile, color(0xd9b993), step(0.82, h2)); // ochre
  tile = mix(tile, color(0xd6a684), step(0.96, h2)); // terracotta
  tile = mix(tile, color(0xc4c0b4), step(0.9, h1).mul(step(h2, 0.5))); // cool grey slab
  const grout = color(0x7e6a56);

  // Hand-painted centre highlight on each flagstone + wall-contact AO
  const innerBevel = smoothstep(0.03, 0.2, edge);
  tile = tile.mul(mix(float(0.94), float(1.02), innerBevel));
  tile = mix(tile, tile.mul(1.08), bevel);
  const wallAO = smoothstep(5.05, 4.25, abs(x));
  tile = tile.mul(mix(float(0.86), float(1.0), wallAO));

  mat.colorNode = mix(grout, tile, mortar);
  mat.emissiveNode = rimLightNode(0.04, 4.0);
  return mat;
}

/**
 * Warm Peak sunlit workshop wall shader: sculpted sandstone ashlar wainscot at the bottom,
 * carved stone rail, and bright sunlit cream-parchment plaster above with subtle painted blocks.
 */
export function createWorkshopStoneMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT });
  const x = positionWorld.x;
  const y = positionWorld.y;
  const z = positionWorld.z;
  const u = x.add(z);

  // Lower stone wainscot (y < 1.38m)
  const wainscotRow = floor(y.mul(2.1));
  const wainscotStagger = fract(wainscotRow.mul(0.5));
  const wU = u.mul(0.9).add(wainscotStagger);
  const wCell = floor(wU);
  const wHash = fract(sin(wainscotRow.mul(41.7).add(wCell.mul(97.3))).mul(43758.5453));
  const wMortarH = smoothstep(0.03, 0.08, fract(y.mul(2.1)));
  const wMortarV = smoothstep(0.025, 0.065, fract(wU));
  const wMortar = min(wMortarH, wMortarV);

  const wainscotA = color(0xbdb09e);
  const wainscotB = color(0xcfc2ae);
  const wainscotGrout = color(0x887b6d);
  const wainscot = mix(wainscotGrout, mix(wainscotA, wainscotB, step(0.48, wHash)), wMortar);

  // Upper warm sunlit plaster with subtle stylized stone-course texture
  const upRow = floor(y.mul(1.05));
  const upStagger = fract(upRow.mul(0.5));
  const upU = u.mul(0.55).add(upStagger);
  const upCell = floor(upU);
  const upHash = fract(sin(upRow.mul(19.3).add(upCell.mul(63.1))).mul(43758.5453));
  const upMortar = min(smoothstep(0.02, 0.055, fract(y.mul(1.05))), smoothstep(0.018, 0.048, fract(upU)));

  const plasterBase = color(0xe7dcc9);
  const plasterWarm = color(0xdfd0b8);
  const plasterStone = color(0xd3c4ae);
  const plasterGrout = color(0xc4b49e);

  let upper = mix(plasterBase, plasterWarm, smoothstep(1.5, 8.5, y).mul(0.6));
  // Occasional exposed hand-painted stone blocks embedded in the plaster
  upper = mix(upper, plasterStone, step(0.76, upHash).mul(0.7));
  upper = mix(plasterGrout, upper, mix(float(0.72), float(1.0), upMortar));

  // Carved light-limestone chair rail separating wainscot from plaster (y = 1.32..1.48)
  const railMask = smoothstep(1.3, 1.34, y).mul(smoothstep(1.5, 1.46, y));
  const wallBody = mix(wainscot, upper, smoothstep(1.36, 1.42, y));
  const withRail = mix(wallBody, color(0xede3d2), railMask);

  // Gentle grounded base contact shadow near y = 0
  const floorAO = smoothstep(0.0, 0.28, y);
  mat.colorNode = withRail.mul(mix(float(0.84), float(1.0), floorAO));
  mat.emissiveNode = rimLightNode(0.05, 3.8);
  return mat;
}

/**
 * Inner walls of the recessed acid pit: wet coursed stone darkening with depth, stained and lit
 * from below by a shimmering toxic-green band just above the acid line (`acidY`).
 */
export function createPitWallMaterial(acidY = -0.46) {
  const mat = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT, side: THREE.BackSide });
  const x = positionWorld.x;
  const y = positionWorld.y;
  const z = positionWorld.z;
  const u = x.add(z);

  const rowH = float(4.2);
  const row = floor(y.mul(rowH));
  const gu = u.mul(1.6).add(fract(row.mul(0.5)).mul(0.5));
  const cell = floor(gu);
  const h = fract(sin(row.mul(57.3).add(cell.mul(13.7))).mul(43758.5453));
  const mortar = min(smoothstep(0.04, 0.1, fract(y.mul(rowH))), smoothstep(0.03, 0.08, fract(gu)));

  const topStone = mix(color(0x9a8a76), color(0x8a7b69), step(0.5, h));
  const wetStone = mix(color(0x3f4f3b), color(0x4b5a42), step(0.5, h));
  const depth = smoothstep(0.0, acidY, y); // 0 at floor level, 1 at the acid line
  let c = mix(topStone, wetStone, depth);
  c = mix(color(0x2a2a24), c, mix(float(0.55), float(1.0), mortar));
  // Bright lip just under the floor edge reads as a clean cut into the flagstones
  c = mix(c, color(0xc9b79c), smoothstep(-0.05, -0.01, y));
  mat.colorNode = c;

  // Toxic glow climbing the walls above the acid, with a slow shimmer
  const shimmer = sin(time.mul(2.2).add(u.mul(3.0))).mul(0.15).add(0.85);
  const glowBand = smoothstep(acidY + 0.42, acidY + 0.02, y).mul(step(acidY - 0.05, y));
  mat.emissiveNode = color(0x46e01f).mul(glowBand.mul(shimmer).mul(0.55));
  return mat;
}

/** Sunlit carved limestone for architectural pilasters, capitals, arch frames & shelves. */
export function createCarvedStoneMaterial(hex = 0xd9cfbe) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: hex,
    gradientMap: TOON_GRADIENT,
  });
  mat.emissiveNode = rimLightNode(0.11, 3.2);
  return mat;
}

/** Warm honey-walnut oak timber for arched roof trusses, wall posts & shelves. */
export function createTimberMaterial(hex = 0x7b4f32) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: hex,
    gradientMap: TOON_GRADIENT,
  });
  mat.emissiveNode = rimLightNode(0.09, 3.4, 0xffe0b2, 0x9bb6de);
  return mat;
}

/** Sunlit clerestory arched window pane shader (warm daylight glow + dark lead mullions, UV-based for merged panes). */
export function createWindowGlowMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  // Pane UV -> local pane coords: lx in [-0.55, 0.55], ly in [-0.875, 0.875]
  const lx = uv().x.sub(0.5).mul(1.1);
  const ly = uv().y.sub(0.5).mul(1.75);
  const skyTint = mix(color(0xffebb8), color(0xbfe4ff), smoothstep(0.15, 0.88, uv().y));

  // Crisp medieval cross lead muntin bars
  const barV = smoothstep(0.025, 0.055, abs(lx));
  const barH1 = smoothstep(0.025, 0.055, abs(ly.sub(0.15)));
  const barH2 = smoothstep(0.025, 0.055, abs(ly.add(0.4)));
  const lead = min(barV, min(barH1, barH2));

  mat.colorNode = mix(color(0x473a35), skyTint.mul(1.08), lead);
  return mat;
}

/** Rich dark forged-iron material for the cauldron body (crisp cel bands + warm hearth bounce). */
export function createCauldronIronMaterial(hex = 0x1b1d28) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: hex,
    gradientMap: TOON_GRADIENT,
  });
  const underBounce = smoothstep(0.22, -0.78, normalWorld.y).mul(smoothstep(1.12, 0.04, positionWorld.y));
  const flicker = sin(time.mul(6.2)).mul(0.08).add(sin(time.mul(10.7)).mul(0.05)).add(0.95);
  const emberGlow = color(0xff7422).mul(underBounce).mul(flicker).mul(0.42);
  mat.emissiveNode = rimLightNode(0.18, 3.1, 0xb8d8ff, 0x3b4860).add(emberGlow);
  return mat;
}

/** Animated stylized toon flame material for the hearth fire (shared single shader, spatial phase). */
export function createFlameMaterial(innerHex = 0xfff5b5, outerHex = 0xff6e1a) {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
  });
  const phase = positionLocal.x.mul(5.3).add(positionLocal.z.mul(7.1));
  const t = time.mul(5.8).add(phase);
  const h = positionLocal.y.div(0.45).clamp(0, 1);
  const swayX = sin(t.mul(1.3).add(h.mul(4.0))).mul(0.05).mul(h);
  const swayZ = cos(t.mul(1.1).add(h.mul(3.5))).mul(0.05).mul(h);
  const stretch = sin(t.mul(1.9)).mul(0.08).add(1.0);
  mat.positionNode = vec3(positionLocal.x.add(swayX), positionLocal.y.mul(stretch), positionLocal.z.add(swayZ));

  const band = smoothstep(0.12, 0.85, h);
  const c = mix(color(innerHex), color(outerHex), step(0.42, band).mul(0.65).add(band.mul(0.35)));
  mat.colorNode = c.mul(sin(t.mul(2.1)).mul(0.08).add(1.08));
  return mat;
}

/** Glowing ember bed material for the bonfire coals. */
export function createEmberMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial();
  const pulse = sin(time.mul(3.7).add(positionLocal.x.mul(7.0))).mul(cos(time.mul(2.9).add(positionLocal.z.mul(6.0))));
  const c = mix(color(0xd93c14), color(0xffad38), smoothstep(-0.6, 0.7, pulse));
  mat.colorNode = c.mul(1.1);
  return mat;
}

/** Warm lantern/candle core glow material. */
export function createWarmGlowMaterial(hex = 0xffd778, intensity = 1.25, speed = 4.0) {
  const mat = new THREE.MeshBasicNodeMaterial();
  const flicker = sin(time.mul(speed)).mul(0.06).add(sin(time.mul(speed * 1.73)).mul(0.03)).add(1.0);
  mat.colorNode = color(hex).mul(float(intensity)).mul(flicker);
  return mat;
}

/** Translucent juicy toad-slime jelly material. */
export function createSlimeJellyMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0x56d147,
    transparent: true,
    opacity: 0.86,
    gradientMap: TOON_GRADIENT,
  });
  mat.emissiveNode = color(0x2d8724).mul(0.24).add(rimLightNode(0.34, 2.3, 0xd4ff96, 0x62e078));
  return mat;
}

/** Translucent crystal jar glass (e.g. Newt Eye) so the golden eye inside reads cleanly. */
export function createJarGlassMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0xdcf2ff,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    gradientMap: TOON_GRADIENT,
  });
  mat.emissiveNode = rimLightNode(0.48, 2.1, 0xffffff, 0xb8e0ff);
  return mat;
}

/**
 * Animated energy ring material for exit_portal.glb's `Portal_Ring` mesh.
 * Uses 3D local coordinates (Portal_Ring has no UVs) to sweep golden runes around the arch.
 */
export function createPortalRingMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const relX = positionLocal.x;
  const relY = positionLocal.y.sub(2.0);
  const angle = atan(relY, relX);
  const wave1 = sin(angle.mul(6.0).sub(time.mul(3.2))).mul(0.5).add(0.5);
  const wave2 = sin(angle.mul(12.0).add(time.mul(2.1))).mul(0.5).add(0.5);
  const pulse = sin(time.mul(2.8)).mul(0.1).add(1.0);

  const deepGold = color(0xd98714);
  const brightGold = color(0xffe05c);
  const whiteGold = color(0xfff9d6);

  let c = mix(deepGold, brightGold, smoothstep(0.25, 0.7, wave1));
  c = mix(c, whiteGold, step(0.75, wave1.mul(0.6).add(wave2.mul(0.4))));
  mat.colorNode = c.mul(pulse).mul(1.12);
  return mat;
}

/**
 * Swirling Peak-style cel-shaded magical portal vortex disc mounted inside the exit portal ring.
 */
export function createPortalVortexMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const p = positionLocal.xy;
  const r = length(p).div(1.48).clamp(0, 1);
  const angle = atan(p.y, p.x);

  const spiralAngle = angle.add(r.oneMinus().mul(4.5)).sub(time.mul(1.9));
  const spiral = sin(spiralAngle.mul(4.0)).mul(0.5).add(0.5);
  const ripple = sin(r.mul(14.0).sub(time.mul(3.4))).mul(0.5).add(0.5);
  const bandVal = spiral.mul(0.62).add(ripple.mul(0.38));

  const core = color(0xf2fffb);
  const mid = color(0x3ee6d2);
  const outer = color(0x1679a8);
  const arcaneAccent = color(0xffd45e);
  const rimGlow = color(0xffe08a);

  let c = mix(outer, mid, step(0.34, bandVal));
  c = mix(c, core, step(0.72, bandVal));
  // Golden sparkle ribbon near the outer swirl (echoes the gold ring)
  const sparkle = step(0.88, sin(spiralAngle.mul(8.0).add(time.mul(2.5))).mul(0.5).add(0.5)).mul(smoothstep(0.35, 0.82, r));
  c = mix(c, arcaneAccent, sparkle.mul(0.45));
  c = mix(core, c, smoothstep(0.06, 0.36, r));
  c = mix(c, rimGlow, smoothstep(0.78, 0.96, r));

  const fadeEdge = smoothstep(1.0, 0.86, r);
  const shimmer = sin(time.mul(3.0).add(r.mul(6.0))).mul(0.05).add(0.9);
  mat.colorNode = c.mul(1.3); // HDR: the white-teal core feeds the bloom
  mat.opacityNode = fadeEdge.mul(shimmer);
  return mat;
}

/** Glowing golden arcane rune circle on the exit platform floor. */
export function createExitRunePadMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const p = positionLocal.xy;
  const r = length(p);
  const angle = atan(p.y, p.x);

  const ringOuter = smoothstep(0.06, 0.0, abs(r.sub(2.35)));
  const ringInner = smoothstep(0.05, 0.0, abs(r.sub(1.95)));
  const ticks = step(0.55, sin(angle.mul(16.0).add(time.mul(0.6)))).mul(smoothstep(0.14, 0.02, abs(r.sub(2.15))));
  const softFill = smoothstep(2.4, 0.6, r).mul(0.16);

  const mask = max(max(ringOuter, ringInner), ticks).add(softFill).clamp(0, 1);
  const pulse = sin(time.mul(2.4)).mul(0.12).add(0.88);
  mat.colorNode = color(0xffd452).mul(pulse);
  mat.opacityNode = mask.mul(0.78);
  return mat;
}

/**
 * Cheerful Peak golden-afternoon sky dome: crisp cerulean zenith, airy sky-blue mid,
 * warm sunlit peach-gold horizon, and drifting stylized cel cumulus clouds.
 */
export function createSkyDome() {
  const geo = new THREE.SphereGeometry(120, 32, 20);
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const dirY = positionLocal.y.div(120).clamp(-0.2, 1.0);

  const horizon = color(0xffe1b5);
  const midSky = color(0x8bc2f0);
  const zenith = color(0x4b7fd4);

  const lower = mix(horizon, midSky, smoothstep(0.0, 0.34, dirY));
  const sky = mix(lower, zenith, smoothstep(0.28, 0.85, dirY));

  // Fluffy organic Peak-style cel clouds projected on the upper sky plane (no radial seams)
  const skyUV = positionLocal.xz.div(positionLocal.y.max(float(18.0))).mul(2.4);
  const drift = skyUV.add(vec2(time.mul(0.015), time.mul(-0.01)));
  const c1 = sin(drift.x.mul(1.7).add(cos(drift.y.mul(1.4)))).mul(0.5).add(0.5);
  const c2 = cos(drift.y.mul(2.3).sub(sin(drift.x.mul(1.9)).mul(0.8))).mul(0.5).add(0.5);
  const c3 = sin(drift.x.add(drift.y).mul(3.1)).mul(0.5).add(0.5);
  const cloudVal = c1.mul(0.45).add(c2.mul(0.35)).add(c3.mul(0.2));
  const cloudMask = smoothstep(0.16, 0.34, dirY).mul(smoothstep(0.62, 0.72, cloudVal));
  const withClouds = mix(sky, color(0xfffaf2), cloudMask.mul(0.68));

  mat.colorNode = withClouds;
  const dome = new THREE.Mesh(geo, mat);
  dome.renderOrder = -10;
  dome.raycast = () => {};
  return dome;
}

/** Stylized cozy woven rug runner material leading from the door rug toward the cauldron. */
export function createRunnerRugMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT });
  const u = positionLocal.x; // [-0.8, 0.8]
  const v = positionLocal.y; // [-1.05, 1.05]
  const borderX = smoothstep(0.58, 0.62, abs(u));
  const borderY = smoothstep(0.84, 0.88, abs(v));
  const border = max(borderX, borderY);
  const trimX = smoothstep(0.032, 0.0, abs(abs(u).sub(0.52))).mul(step(abs(v), 0.8));
  const trimY = smoothstep(0.032, 0.0, abs(abs(v).sub(0.78))).mul(step(abs(u), 0.54));
  const diamond = smoothstep(0.04, 0.0, abs(abs(u).add(abs(v.mul(0.5))).sub(0.32)));

  const plum = color(0x873658);
  const terracotta = color(0xc95a38);
  const gold = color(0xf2be54);

  let c = mix(plum, terracotta, border);
  c = mix(c, gold, max(max(trimX, trimY), diamond.mul(0.85)));
  mat.colorNode = c;
  mat.emissiveNode = rimLightNode(0.04, 4.0);
  return mat;
}

// ============================================================================
// Night Forest Peak-style stylized shaders
// ============================================================================

/** Moon direction shared by the Night Sky Dome and the directional moonlight rig. */
export const MOON_DIR = new THREE.Vector3(-0.26, 0.42, -0.87).normalize();

/**
 * Stylized Peak/Firewatch moonlit night sky dome: deep twilight-indigo zenith, subtle
 * diagonal Milky Way band, luminous periwinkle-teal horizon mist (keeps pine silhouettes
 * razor-crisp), realistic-stylized cratered full moon with soft lunar corona, rich multi-layer
 * twinkling starfield, and drifting moonlit clouds.
 */
export function createNightSkyDome(moonDir = MOON_DIR) {
  const geo = new THREE.SphereGeometry(150, 40, 28);
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const dir = normalize(positionLocal);
  const dirY = dir.y.clamp(-0.2, 1.0);

  const horizon = color(0x28456e);
  const lowSky = color(0x162c52);
  const midSky = color(0x0d1b3a);
  const zenith = color(0x060d20);

  let sky = mix(horizon, lowSky, smoothstep(0.0, 0.15, dirY));
  sky = mix(sky, midSky, smoothstep(0.12, 0.46, dirY));
  sky = mix(sky, zenith, smoothstep(0.42, 0.92, dirY));

  // Subtle sweeping diagonal Milky Way glow across the upper night sky
  const mwCoord = dir.x.mul(0.68).add(dir.z.mul(0.46)).sub(dir.y.mul(0.56));
  const mwBand = smoothstep(0.42, 0.0, abs(mwCoord)).mul(smoothstep(0.12, 0.42, dirY));
  const mwCloud = sin(dir.x.mul(7.0).add(dir.z.mul(5.5))).mul(cos(dir.y.mul(6.2).sub(dir.x.mul(4.8)))).mul(0.5).add(0.5);
  const mwGlow = mwBand.mul(mwCloud.mul(0.55).add(0.45));
  sky = sky.add(color(0x3a5d9a).mul(mwGlow).mul(0.24));

  // Full moon with tangent-space circular maria & craters (no diagonal stripe artifacts!)
  const mDir = vec3(moonDir.x, moonDir.y, moonDir.z);
  const upRef = new THREE.Vector3(0, 1, 0);
  const mRightVec = new THREE.Vector3().crossVectors(upRef, moonDir).normalize();
  const mUpVec = new THREE.Vector3().crossVectors(moonDir, mRightVec).normalize();
  const mRight = vec3(mRightVec.x, mRightVec.y, mRightVec.z);
  const mUp = vec3(mUpVec.x, mUpVec.y, mUpVec.z);

  const moonDot = dot(dir, mDir).clamp(-1.0, 1.0);
  // Angular radius ~4.9° -> cos(0.085) ≈ 0.9964
  const moonDisc = smoothstep(0.9961, 0.9968, moonDot);
  const moonHaloTight = pow(max(moonDot, float(0.0)), float(56.0));
  const moonHaloMid = pow(max(moonDot, float(0.0)), float(16.0));
  const moonHaloWide = pow(max(moonDot, float(0.0)), float(4.8));

  // Moon-local disc UV in [-1, 1]
  const mRadius = float(0.084);
  const mx = dot(dir, mRight).div(mRadius);
  const my = dot(dir, mUp).div(mRadius);
  const mr = length(vec2(mx, my)).clamp(0.0, 1.4);

  // Hand-placed circular lunar maria & subtle craters (crisp, readable inside soft corona)
  const c1 = smoothstep(0.54, 0.12, length(vec2(mx.add(0.26), my.sub(0.18)))); // Mare Imbrium
  const c2 = smoothstep(0.46, 0.1, length(vec2(mx.sub(0.22), my.sub(0.08))));  // Mare Serenitatis / Tranquillitatis
  const c3 = smoothstep(0.38, 0.08, length(vec2(mx.sub(0.34), my.add(0.26)))); // Mare Fecunditatis
  const c4 = smoothstep(0.5, 0.14, length(vec2(mx.add(0.34), my.add(0.18))));  // Oceanus Procellarum
  const c5 = smoothstep(0.24, 0.05, length(vec2(mx.sub(0.04), my.add(0.42)))); // Tycho crater basin
  const maria = max(max(c1.mul(0.9), c2.mul(0.84)), max(c3.mul(0.7), max(c4.mul(0.78), c5.mul(0.58))));
  // Soft spherical limb darkening + tuned brightness (~1.06) so craters never blow out in bloom
  const limb = smoothstep(1.04, 0.44, mr);
  const moonBright = color(0xfff7e4);
  const moonMaria = color(0x95b2d6);
  const moonRimTint = color(0xd0e4fb);
  let moonFace = mix(moonBright, moonMaria, maria.mul(0.68));
  moonFace = mix(moonRimTint, moonFace, limb).mul(1.08);

  sky = sky.add(color(0x3660a8).mul(moonHaloWide).mul(0.32));
  sky = sky.add(color(0x70a4e2).mul(moonHaloMid).mul(0.26));
  sky = sky.add(color(0xc8e4ff).mul(moonHaloTight).mul(0.46));

  // Layer 1: Bright twinkling primary stars
  const starUV = dir.xz.div(max(dir.y.add(0.16), float(0.24))).mul(42.0);
  const starCell = floor(starUV);
  const starF = fract(starUV).sub(0.5);
  const sh1 = fract(sin(dot(starCell, vec2(127.1, 311.7))).mul(43758.5453));
  const sh2 = fract(sin(dot(starCell, vec2(269.5, 183.3))).mul(43758.5453));
  const sh3 = fract(sin(dot(starCell, vec2(419.2, 371.9))).mul(43758.5453));
  const starOffset = vec2(sh2.sub(0.5), sh3.sub(0.5)).mul(0.55);
  const starDist = length(starF.sub(starOffset));
  const starDot = smoothstep(0.135, 0.02, starDist).mul(step(0.91, sh1));
  const twinkle = sin(time.mul(sh2.mul(2.8).add(1.3)).add(sh3.mul(18.0))).mul(0.36).add(0.64);
  const starMask = smoothstep(0.06, 0.22, dirY).mul(smoothstep(0.986, 0.94, moonDot));
  const starTint = mix(color(0xcce4ff), color(0xfff0c8), step(0.62, sh2));
  sky = sky.add(starTint.mul(starDot.mul(twinkle).mul(starMask).mul(0.98)));

  // Layer 2: Finer distant star dust (concentrated along the Milky Way)
  const dustUV = dir.xz.div(max(dir.y.add(0.18), float(0.26))).mul(88.0);
  const dustCell = floor(dustUV);
  const dustF = fract(dustUV).sub(0.5);
  const dh1 = fract(sin(dot(dustCell, vec2(93.7, 241.3))).mul(43758.5453));
  const dh2 = fract(sin(dot(dustCell, vec2(311.1, 157.9))).mul(43758.5453));
  const dustDot = smoothstep(0.12, 0.02, length(dustF)).mul(step(0.92, dh1));
  const dustBoost = mwBand.mul(0.55).add(0.35);
  sky = sky.add(color(0xaecfff).mul(dustDot.mul(starMask).mul(dustBoost).mul(0.62)));

  // Soft moonlit Peak-style drifting high clouds catching silver light near the moon
  const cloudUV = dir.xz.div(max(dir.y.add(0.28), float(0.34))).mul(2.0);
  const drift = cloudUV.add(vec2(time.mul(0.007), time.mul(-0.004)));
  const cA = sin(drift.x.mul(1.8).add(cos(drift.y.mul(1.5)))).mul(0.5).add(0.5);
  const cB = cos(drift.y.mul(2.4).sub(sin(drift.x.mul(2.1)).mul(0.75))).mul(0.5).add(0.5);
  const cloudVal = cA.mul(0.56).add(cB.mul(0.44));
  const cloudMask = smoothstep(0.12, 0.34, dirY).mul(smoothstep(0.67, 0.79, cloudVal));
  const cloudCol = mix(color(0x213b66), color(0x88b6eb), moonHaloWide.mul(0.88));
  sky = mix(sky, cloudCol, cloudMask.mul(0.38));

  // Crisp cratered full moon over sky & clouds
  sky = mix(sky, moonFace, moonDisc);

  mat.colorNode = sky;
  const dome = new THREE.Mesh(geo, mat);
  dome.renderOrder = -10;
  dome.raycast = () => {};
  return dome;
}

/**
 * Hand-painted Peak/Valheim moonlit forest ground shader with baked contact AO:
 * - `trailTexture` (RGB): R = packed-earth dirt trails / clearing center, G = lush mossy glades, B = damp pond shore
 * - `detailTexture` (RGB): R = precomputed contact AO under every tree/rock/stump/cauldron (0.35..1.0),
 *   G = fallen golden-russet oak/maple leaf carpet, B = cool moonlit crag gravel
 */
export function createForestGroundMaterial(trailTexture, detailTexture = null, worldSpan = 136) {
  const mat = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT });
  const x = positionWorld.x;
  const z = positionWorld.z;
  const mapUV = vec2(x.div(float(worldSpan)).add(0.5), z.div(float(worldSpan)).add(0.5));
  const mask = texture(trailTexture, mapUV);
  const detail = detailTexture ? texture(detailTexture, mapUV) : vec3(1.0, 0.0, 0.0);

  // Multi-scale painterly mottling: moss patches, pine-needle streaks, fine dirt pebbles
  const p1 = sin(x.mul(0.32).add(cos(z.mul(0.28)))).mul(0.5).add(0.5);
  const p2 = cos(z.mul(0.51).sub(sin(x.mul(0.45)))).mul(0.5).add(0.5);
  const patch = p1.mul(0.58).add(p2.mul(0.42));
  const fine = sin(x.mul(3.6).add(z.mul(2.8))).mul(cos(z.mul(4.1).sub(x.mul(3.2)))).mul(0.5).add(0.5);
  const micro = sin(x.mul(8.3).sub(z.mul(7.1))).mul(cos(x.mul(6.7).add(z.mul(9.2)))).mul(0.5).add(0.5);
  const needles = sin(x.mul(13.5).add(z.mul(5.2))).mul(0.5).add(0.5);

  const deepNeedles = color(0x1f3833);
  const forestMoss = color(0x2d5442);
  const clearingGrass = color(0x3b6a4c);
  const gladeHighlight = color(0x4b7e57);

  let grass = mix(deepNeedles, forestMoss, smoothstep(0.3, 0.64, patch));
  grass = mix(grass, clearingGrass, smoothstep(0.64, 0.88, patch).mul(0.68));
  grass = mix(grass, gladeHighlight, mask.g.mul(0.78));
  // Subtle pine-needle & painted moss-fleck grain
  grass = grass.mul(mix(float(0.92), float(1.07), smoothstep(0.3, 0.75, fine.mul(0.65).add(needles.mul(0.35)))));

  // Fallen golden-russet leaves around the SE Ancient Elder Oak & maple/birch groves (detail.g)
  const leafCarpetA = color(0x6e4f36);
  const leafCarpetB = color(0x8a613a);
  const leaves = mix(leafCarpetA, leafCarpetB, smoothstep(0.35, 0.78, micro));
  const leafMask = smoothstep(0.14, 0.72, detail.g.add(fine.sub(0.5).mul(0.18)));
  grass = mix(grass, leaves, leafMask.mul(0.68));

  // Cool moonlit granite gravel in the NE Crag (detail.b)
  const cragSlate = mix(color(0x4b5c74), color(0x627690), smoothstep(0.3, 0.78, micro));
  const cragMask = smoothstep(0.16, 0.74, detail.b.add(fine.sub(0.5).mul(0.16)));
  grass = mix(grass, cragSlate, cragMask.mul(0.76));

  // Packed-earth dirt trail (organic painterly grain with non-grid rotated octaves, zero polka dots)
  const g1 = sin(x.mul(1.7).add(z.mul(2.3)).add(sin(z.mul(1.1).sub(x.mul(0.9))))).mul(0.5).add(0.5);
  const g2 = cos(x.mul(4.1).sub(z.mul(2.9)).add(cos(x.mul(2.7).add(z.mul(3.4))))).mul(0.5).add(0.5);
  const earthGrain = g1.mul(0.6).add(g2.mul(0.4));
  const dirtDark = color(0x554435);
  const dirtMid = color(0x6e5a44);
  const dirtWarm = color(0x826c52);
  let dirt = mix(dirtDark, dirtMid, smoothstep(0.24, 0.74, patch));
  dirt = mix(dirt, dirtWarm, smoothstep(0.48, 0.86, earthGrain).mul(0.32));

  // Blend grass -> dirt along trail mask with painterly organic edge
  const trailEdge = smoothstep(0.22, 0.68, mask.r.add(fine.sub(0.5).mul(0.12)));
  let ground = mix(grass, dirt, trailEdge);

  // Dark damp mossy mud & pebbles around the tranquil pond bank
  const pondBank = smoothstep(0.14, 0.66, mask.b);
  const dampShore = mix(color(0x183033), color(0x28474a), smoothstep(0.45, 0.85, fine));
  ground = mix(ground, dampShore, pondBank.mul(0.78));

  // Baked contact AO from all 261 trees, 84 rocks, 15 stumps, logs, outcrops & cauldron (detail.r)
  // Soft floor at 0.50 so shadows feel richly grounded without ever turning muddy black!
  const bakedAO = mix(float(0.48), float(1.0), detail.r.clamp(0.0, 1.0));
  ground = ground.mul(bakedAO);

  // Warm flickering campfire hearth glow spilling onto the clearing earth
  const distCenter = length(vec2(x, z));
  const hearthWarmth = smoothstep(8.2, 1.1, distCenter);
  const firePulse = sin(time.mul(6.4)).mul(0.04).add(sin(time.mul(11.1)).mul(0.025)).add(1.0);
  ground = mix(ground, ground.mul(vec3(1.22, 1.05, 0.86)), hearthWarmth.mul(0.72));

  mat.colorNode = ground;
  const hearthEmissive = color(0xff7d2a).mul(smoothstep(6.2, 0.8, distCenter).mul(0.12).mul(firePulse));
  const shoreGlint = color(0x7ab4df).mul(pondBank.mul(0.04));
  mat.emissiveNode = rimLightNode(0.038, 4.0, 0xa2c8ff, 0x26444a).add(hearthEmissive).add(shoreGlint);
  return mat;
}

/**
 * Quaternius CC0 Stylized Foliage TSL shader (WebGPU alphaTest cutout, zero white halos):
 * - alphaTest: 0.45, transparent: false, depthWrite: true, DoubleSide
 * - GPU vertex wind sway via float(instanceIndex) + positionLocal (zero positionWorld cycles)
 * - Vertical canopy depth shading via aoNode (deeper inner/lower base -> moonlit crowns)
 * - Cool silver-blue moonlight top sheen + warm flickering campfire glow near the central clearing
 */
export function createQuaterniusFoliageMaterial(
  sourceMap,
  {
    colorHex = 0xffffff,
    swayAmp = 0.022,
    swayMinY = 0.9,
    aoMinY = 0.6,
    aoMaxY = 5.6,
    aoFloor = 0.56,
    rimStrength = 0.16,
    moonSheen = 0.085,
    windSpeed = 1.35,
    alphaTest = 0.45,
  } = {}
) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: colorHex,
    map: sourceMap ?? null,
    alphaTest,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
    gradientMap: TOON_GRADIENT,
  });

  // Safe GPU instanced breeze sway + gentle leaf flutter
  if (swayAmp > 0) {
    const phase = float(instanceIndex).mul(1.731);
    const hWeight = max(positionLocal.y.sub(float(swayMinY)), float(0.0));
    const gust = sin(time.mul(float(windSpeed)).add(phase));
    const flutter = sin(time.mul(float(windSpeed * 2.3)).add(phase.mul(1.7)).add(positionLocal.x.mul(1.8))).mul(0.28);
    const swayX = gust.add(flutter).mul(float(swayAmp)).mul(hWeight);
    const swayZ = cos(time.mul(float(windSpeed * 0.84)).add(phase.mul(1.27))).mul(float(swayAmp * 0.85)).mul(hWeight);
    mat.positionNode = vec3(positionLocal.x.add(swayX), positionLocal.y, positionLocal.z.add(swayZ));
  }

  // Vertical canopy AO gradient: richer shadowed interior/lower boughs -> bright moonlit crowns
  const crownHeight = smoothstep(float(aoMinY), float(aoMaxY), positionLocal.y);
  mat.aoNode = mix(float(aoFloor), float(1.0), crownHeight);

  // Moonlight crown lift + cool rim + gentle warm campfire edge kiss near clearing (0, 0)
  const moonTop = smoothstep(0.15, 0.9, normalWorld.y).mul(crownHeight.mul(0.7).add(0.3)).mul(float(moonSheen));
  const distFire = length(positionWorld.xz);
  const fireReach = smoothstep(10.5, 4.0, distFire);
  const fireFlicker = sin(time.mul(6.6)).mul(0.08).add(sin(time.mul(11.9)).mul(0.05)).add(0.98);
  const warmBounce = color(0xff7422).mul(fireReach).mul(fireFlicker).mul(0.085);

  mat.emissiveNode = rimLightNode(rimStrength, 2.9, 0x8cc8ff, 0x1d4048)
    .add(color(0x5b98cf).mul(moonTop))
    .add(warmBounce);
  return mat;
}

/**
 * Quaternius CC0 Stylized Bark TSL shader: preserves hand-painted furrowed bark textures,
 * adds readable night shadow floor lift, cool moonlit rim, and warm hearth glow near clearing.
 */
export function createQuaterniusBarkMaterial(
  sourceMap = null,
  { colorHex = 0xd8c6b6, liftHex = 0x2a201a, liftStrength = 0.22, rimStrength = 0.16, aoMaxY = 2.6 } = {}
) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: colorHex,
    map: sourceMap ?? null,
    gradientMap: TOON_GRADIENT,
  });

  // Grounded base AO near trunk roots
  mat.aoNode = mix(float(0.66), float(1.0), smoothstep(0.0, float(aoMaxY), positionLocal.y));

  const distFire = length(positionWorld.xz);
  const fireReach = smoothstep(14.5, 3.4, distFire);
  const fireFlicker = sin(time.mul(6.5)).mul(0.08).add(sin(time.mul(11.4)).mul(0.05)).add(0.98);
  const warmBounce = color(0xff802c).mul(fireReach).mul(fireFlicker).mul(0.24);

  mat.emissiveNode = rimLightNode(rimStrength, 2.8, 0xb8daff, 0x4c3d32)
    .add(color(liftHex).mul(float(liftStrength)))
    .add(warmBounce);
  return mat;
}

/**
 * Quaternius CC0 Painted Mossy Rock TSL shader: preserves painted mossy boulder texture,
 * adds cool moonlit top specular/rim, grounded base AO, and warm campfire bounce near clearing.
 */
export function createQuaterniusRockMaterial(
  sourceMap = null,
  { colorHex = 0xcad8e6, rimStrength = 0.19 } = {}
) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: colorHex,
    map: sourceMap ?? null,
    gradientMap: TOON_GRADIENT,
  });

  mat.aoNode = mix(float(0.62), float(1.0), smoothstep(0.0, 0.85, positionLocal.y));

  const topSheen = smoothstep(0.45, 0.92, normalWorld.y).mul(0.08);
  const distFire = length(positionWorld.xz);
  const fireReach = smoothstep(12.5, 3.0, distFire);
  const fireFlicker = sin(time.mul(6.5)).mul(0.08).add(sin(time.mul(11.4)).mul(0.05)).add(0.98);
  const warmBounce = color(0xff8230).mul(fireReach).mul(fireFlicker).mul(0.22);

  mat.emissiveNode = rimLightNode(rimStrength, 2.7, 0xbedeff, 0x324a64)
    .add(color(0x88b8e8).mul(topSheen))
    .add(color(0x1f2d3e).mul(0.18))
    .add(warmBounce);
  return mat;
}

/**
 * Soft drifting low nocturnal mist cards floating between distant woodland trunks.
 * Pure procedural radial + wisp fade (zero hard quad borders, subtle Firewatch/Valheim depth).
 */
export function createNightMistMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const p = uv().sub(0.5).mul(2.0);
  const radial = smoothstep(1.0, 0.18, length(p));
  const vFade = smoothstep(0.0, 0.34, uv().y).mul(smoothstep(1.0, 0.38, uv().y));
  const phase = float(instanceIndex).mul(2.71);
  const w1 = sin(uv().x.mul(5.2).add(time.mul(0.18)).add(phase)).mul(0.5).add(0.5);
  const w2 = cos(uv().x.mul(8.4).sub(time.mul(0.13)).add(uv().y.mul(3.1))).mul(0.5).add(0.5);
  const wisp = w1.mul(0.6).add(w2.mul(0.4));

  // Gentle horizontal breath so mist drifts lazily between trees
  const driftX = sin(time.mul(0.22).add(phase)).mul(0.55);
  mat.positionNode = vec3(positionLocal.x.add(driftX), positionLocal.y, positionLocal.z);

  const mistCol = mix(color(0x284775), color(0x6c9bd0), wisp.mul(0.55).add(uv().y.mul(0.25)));
  mat.colorNode = mistCol;
  mat.opacityNode = radial.mul(vFade).mul(wisp.mul(0.45).add(0.55)).mul(0.145);
  return mat;
}

/**
 * Subtle diagonal additive volumetric moonlight shaft filtering through the forest canopy
 * (used sparingly over the central clearing and tranquil SW forest pond).
 */
export function createVolumetricMoonbeamMaterial(opacity = 0.125) {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const ndotv = abs(dot(normalView, positionViewDirection)).clamp(0.0, 1.0);
  const edgeSoft = pow(ndotv, float(3.2));
  const vertFade = smoothstep(0.06, 0.36, uv().y).mul(smoothstep(1.0, 0.28, uv().y));
  const shafts = sin(uv().x.mul(18.8495).add(time.mul(0.32))).mul(0.2).add(0.8);
  const dust = sin(uv().y.mul(14.0).sub(time.mul(0.45)).add(uv().x.mul(9.0))).mul(0.12).add(0.88);
  mat.colorNode = mix(color(0x74aceb), color(0xcce6ff), uv().y.mul(0.65));
  mat.opacityNode = edgeSoft.mul(vertFade).mul(shafts).mul(dust).mul(float(opacity));
  return mat;
}

/** Stylized Peak pine & broadleaf foliage with subtle GPU wind sway & cool moonlit rim. */
export function createFoliageMaterial(rimStrength = 0.17) {
  const mat = new THREE.MeshToonNodeMaterial({ color: 0xffffff, gradientMap: TOON_GRADIENT });
  const swayPhase = float(instanceIndex).mul(1.73);
  const swayAmt = max(positionLocal.y.sub(1.2), float(0.0)).mul(0.018);
  const swayX = sin(time.mul(1.35).add(swayPhase)).mul(swayAmt);
  const swayZ = cos(time.mul(1.1).add(swayPhase.mul(1.3))).mul(swayAmt);
  mat.positionNode = vec3(positionLocal.x.add(swayX), positionLocal.y, positionLocal.z.add(swayZ));

  const moonTop = smoothstep(0.15, 0.9, normalWorld.y).mul(0.07);
  mat.emissiveNode = rimLightNode(rimStrength, 2.7, 0x9fd0ff, 0x2a5458).add(color(0x6ea6dc).mul(moonTop));
  return mat;
}

/** Warm readable cedar & oak bark for instanced tree trunks and hollow stumps. */
export function createBarkMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({ color: 0xffffff, gradientMap: TOON_GRADIENT });
  mat.emissiveNode = rimLightNode(0.18, 2.7, 0xb8d8ff, 0x5d4b3f).add(color(0x2e231c).mul(0.28));
  return mat;
}

/** Vertex-colored Peak mossy boulders (mossy emerald crowns over moonlit cool slate sides). */
export function createMossyRockMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0xffffff,
    vertexColors: true,
    gradientMap: TOON_GRADIENT,
  });
  mat.emissiveNode = rimLightNode(0.14, 2.9, 0xaad4ff, 0x355066);
  return mat;
}

/** Gentle swaying forest grass/fern tufts (instanced, zero shadow cost). */
export function createGrassTuftMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    gradientMap: TOON_GRADIENT,
  });
  const phase = float(instanceIndex).mul(2.17);
  const bend = positionLocal.y.clamp(0.0, 1.0);
  const sway = sin(time.mul(2.1).add(phase)).mul(0.065).mul(bend);
  mat.positionNode = vec3(positionLocal.x.add(sway), positionLocal.y, positionLocal.z.add(sway.mul(0.5)));
  mat.emissiveNode = rimLightNode(0.09, 3.0, 0x8bc2ff, 0x264d42);
  return mat;
}

/** Bioluminescent mushroom cap material (feeds quarter-res bloom subtly at night). */
export function createBiolumCapMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({ color: 0xffffff, gradientMap: TOON_GRADIENT });
  const pulse = sin(time.mul(2.2).add(positionWorld.x.mul(0.9)).add(positionWorld.z.mul(1.1))).mul(0.14).add(0.86);
  mat.emissiveNode = color(0x3ad6ff).mul(pulse.mul(0.62)).add(rimLightNode(0.24, 2.4, 0xc8f8ff, 0x46b8ff));
  return mat;
}

/** Peaceful moonlit forest pond surface (cel-banded ripples + silver moon shimmer, non-toxic). */
export function createForestPondMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, opacity: 0.9 });
  const p = uv().sub(0.5).mul(2.0);
  const r = length(p);
  const w1 = sin(p.x.mul(7.5).add(time.mul(1.2))).mul(cos(p.y.mul(6.2).sub(time.mul(0.95)))).mul(0.5).add(0.5);
  const ring = sin(r.mul(14.0).sub(time.mul(1.6))).mul(0.5).add(0.5);
  const wave = w1.mul(0.6).add(ring.mul(0.4));

  const deepWater = color(0x12324c);
  const midWater = color(0x1f5370);
  const shimmer = color(0x8cd8e6);
  const foam = color(0xcaf2f8);

  let c = mix(deepWater, midWater, step(0.42, wave));
  c = mix(c, shimmer, step(0.82, wave).mul(smoothstep(0.92, 0.25, r)));
  const shore = smoothstep(0.84, 0.96, r).mul(step(0.45, w1));
  c = mix(c, foam, shore.mul(0.55));
  mat.colorNode = c.mul(1.06);
  mat.opacityNode = smoothstep(1.0, 0.88, r).mul(0.88);
  return mat;
}

/** Soft additive silver moonbeam descending onto the Moon Dust runestone shrine. */
export function createMoonbeamMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const ndotv = abs(dot(normalView, positionViewDirection)).clamp(0.0, 1.0);
  const edgeFade = pow(ndotv, float(1.7));
  const vertFade = smoothstep(0.0, 0.14, uv().y).mul(smoothstep(1.0, 0.22, uv().y));
  const shimmer = sin(time.mul(1.4).add(uv().x.mul(12.56))).mul(0.12).add(0.88);
  mat.colorNode = color(0xaed6ff).mul(shimmer);
  mat.opacityNode = edgeFade.mul(vertFade).mul(0.24);
  return mat;
}

/** Soft pulsing ground glow aura beneath each forest foraging spot (medium-range beckon). */
export function createSpotAuraMaterial(hex = '#8be04e') {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const p = uv().sub(0.5).mul(2.0);
  const r = length(p);
  const pulse = sin(time.mul(2.3)).mul(0.14).add(0.86);
  const softCore = smoothstep(1.0, 0.08, r).mul(0.32);
  const ring = smoothstep(0.14, 0.0, abs(r.sub(0.68))).mul(0.68);
  const mask = max(softCore, ring).mul(smoothstep(1.0, 0.84, r));
  mat.colorNode = color(hex).mul(1.22).mul(pulse);
  mat.opacityNode = mask.mul(0.62);
  return mat;
}

/**
 * Animated moonlit night pond water shader for Blender `Forest_Pond_Water`:
 * world-space organic ripples, subtle Fresnel twilight reflection, soft perturbed-normal
 * moon reflection path (organic shimmer, zero harsh square highlight), and feathered banks.
 */
export function createNightPondWaterMaterial(pond = { x: -16.2, z: 16.0, rx: 3.9, rz: 3.1 }, moonDir = MOON_DIR) {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const wx = positionWorld.x;
  const wz = positionWorld.z;
  const rx = wx.sub(float(pond.x)).div(float(pond.rx));
  const rz = wz.sub(float(pond.z)).div(float(pond.rz));
  const r = length(vec2(rx, rz)).clamp(0.0, 1.25);

  // Two gentle scrolling ripple octaves + subtle concentric breathing
  const t1 = time.mul(0.85);
  const t2 = time.mul(0.62);
  const waveA = sin(wx.mul(2.4).add(t1)).mul(cos(wz.mul(2.1).sub(t2)));
  const waveB = sin(wx.mul(4.1).sub(wz.mul(3.3)).add(time.mul(1.15))).mul(0.5);
  const rings = sin(r.mul(14.0).sub(time.mul(1.35))).mul(0.25);
  const rippleVal = waveA.mul(0.55).add(waveB.mul(0.35)).add(rings).mul(0.5).add(0.5);

  // Perturbed water surface normal for soft organic moon shimmer & Fresnel sky bounce
  const nx = cos(wx.mul(2.4).add(t1)).mul(0.075).add(cos(wx.mul(4.1).sub(wz.mul(3.3)).add(time.mul(1.15))).mul(0.045));
  const nz = sin(wz.mul(2.1).sub(t2)).mul(0.075).sub(cos(wx.mul(4.1).sub(wz.mul(3.3)).add(time.mul(1.15))).mul(0.035));
  const waterN = normalize(vec3(nx, float(1.0), nz));

  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const mDir = vec3(moonDir.x, moonDir.y, moonDir.z);
  const halfVec = normalize(mDir.add(viewDir));
  const ndotv = dot(waterN, viewDir).clamp(0.0, 1.0);
  const ndoth = dot(waterN, halfVec).clamp(0.0, 1.0);

  // Deep velvety night pond base + gentle cel-blended ripple bands
  const deepWater = color(0x0b223a);
  const midWater = color(0x163f5f);
  const lightWater = color(0x276282);
  let water = mix(deepWater, midWater, smoothstep(0.28, 0.7, rippleVal));
  water = mix(water, lightWater, smoothstep(0.68, 0.92, rippleVal).mul(0.45));

  // Soft Fresnel sky reflection at grazing viewing angles
  const fresnel = pow(ndotv.oneMinus(), float(2.8));
  water = mix(water, color(0x3a6496), fresnel.mul(0.52));

  // Organic broken moonlight reflection across ripples (soft smoothstep falloff, no square glint)
  const moonSpecWide = pow(ndoth, float(14.0)).mul(smoothstep(0.95, 0.2, r));
  const moonSpecSparkle = pow(ndoth, float(48.0)).mul(smoothstep(0.35, 0.85, rippleVal)).mul(smoothstep(0.92, 0.15, r));
  water = water.add(color(0x8ec4f4).mul(moonSpecWide).mul(0.34));
  water = water.add(color(0xd8eeff).mul(moonSpecSparkle).mul(0.58));

  // Subtle silvery-foam shore caress along the pond rim
  const shoreBand = smoothstep(0.76, 0.94, r).mul(smoothstep(1.06, 0.95, r));
  const shoreFoam = shoreBand.mul(smoothstep(0.35, 0.78, rippleVal));
  water = mix(water, color(0x98cedc), shoreFoam.mul(0.42));

  mat.colorNode = water;
  // Slightly translucent near edges so Blender's sculpted M_Pond_Bed reads cleanly underneath
  const depthAlpha = mix(float(0.88), float(0.64), smoothstep(0.55, 1.02, r));
  mat.opacityNode = depthAlpha.mul(smoothstep(1.12, 0.94, r));
  return mat;
}

/** GPU-animated glowing forest firefly material (used by InstancedMesh with per-instance colors). */
export function createFireflyMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const seed = float(instanceIndex).mul(2.399);
  const bobX = sin(time.mul(1.25).add(seed)).mul(0.32);
  const bobY = sin(time.mul(1.8).add(seed.mul(1.4))).mul(0.22);
  const bobZ = cos(time.mul(1.1).add(seed.mul(0.9))).mul(0.32);
  mat.positionNode = positionLocal.add(vec3(bobX, bobY, bobZ));
  const blink = sin(time.mul(2.9).add(seed.mul(2.1))).mul(0.42).add(0.58);
  mat.opacityNode = blink.mul(0.92);
  return mat;
}
