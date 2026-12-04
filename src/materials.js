import * as THREE from 'three/webgpu';
import {
  Fn,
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
  length,
  fract,
  floor,
  time,
  uniform,
  normalView,
  normalWorld,
  positionViewDirection,
  positionLocal,
  positionWorld,
  PI,
} from 'three/tsl';

// Shared Peak-style stylized toon material system and procedural TSL shaders.
// Keeps CC0 textured assets and original Blender flat-colour assets visually unified
// with crisp cel bands, subtle warm/cool Fresnel rim light, and grounded contact shading.

/**
 * Anti-aliased 4-band toon ramp: crisp cel plateaus with 1-texel smooth borders so curved
 * low-poly surfaces (cauldron, barrels, arches) stay sharp without jagged stair-stepping.
 */
function createToonGradientMap() {
  const bands = [96, 96, 96, 96, 152, 152, 152, 152, 212, 212, 212, 212, 255, 255, 255, 255];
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
 * Subtle stylized Fresnel rim node tinted warm gold on sky-facing edges and soft twilight
 * violet on lower grazing angles, matching a warm sunlit/candlelit workshop aesthetic.
 */
export function rimLightNode(strength = 0.14, power = 3.2, warmTint = 0xffe2b3, coolTint = 0x9aa8e8) {
  const ndotv = dot(normalView, positionViewDirection).clamp(0, 1);
  const fresnel = pow(ndotv.oneMinus(), float(power));
  const skyFactor = smoothstep(-0.25, 0.75, normalWorld.y);
  const tint = mix(color(coolTint), color(warmTint), skyFactor);
  // Subtle cel-stepped softness so the rim feels hand-painted rather than glossy PBR
  const stepped = smoothstep(0.18, 0.65, fresnel);
  return tint.mul(stepped).mul(float(strength));
}

// Gentle warm-limestone harmonizer applied to cool slate/grey stone across CC0 and Blender assets
const STONE_WARMTH = new THREE.Color(1.07, 1.01, 0.9);
const STONE_NAME_RE = /(stone|marble|wall|floor|template|gate|door)/i;

/**
 * Convert any loaded GLTF material into our unified Peak-style MeshToonNodeMaterial.
 * Preserves textures, vertex colours, transparency and double-sidedness while harmonizing
 * cel bands, stone warmth, and subtle Fresnel rim highlights.
 */
export function toPeakToon(source, { rim = 0.13, warmStone = true, tint = null, emissive = null, emissiveIntensity = 0 } = {}) {
  const baseColor = source?.color ? source.color.clone() : new THREE.Color(0xffffff);
  const matName = source?.name ?? '';

  if (warmStone && STONE_NAME_RE.test(matName)) {
    baseColor.multiply(STONE_WARMTH);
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

  const rimNode = rim > 0 ? rimLightNode(rim) : null;
  if (emissive && emissiveIntensity > 0) {
    const eNode = color(emissive).mul(float(emissiveIntensity));
    mat.emissiveNode = rimNode ? eNode.add(rimNode) : eNode;
  } else if (rimNode) {
    mat.emissiveNode = rimNode;
  }

  return mat;
}

/**
 * Structural stone shader for gameplay walls / blocks (matches wall_stone.glb & obstacle stone
 * seamlessly, replacing raw hazard stripes with stylized hand-painted masonry + grounded AO).
 */
export function createWorkshopStoneMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({ gradientMap: TOON_GRADIENT });
  const y = positionWorld.y;
  const x = positionWorld.x;
  const z = positionWorld.z;

  // Stylized warm-slate masonry courses with staggered vertical mortar joints
  const row = floor(y.mul(1.35));
  const stagger = fract(row.mul(0.5));
  const mortarH = smoothstep(0.03, 0.08, fract(y.mul(1.35)));
  const mortarV = smoothstep(0.025, 0.065, fract(x.add(z).mul(0.65).add(stagger)));
  const mortar = min(mortarH, mortarV);

  // Subtle colour variation per block + warm height gradient + darker grounded base
  const blockHash = fract(sin(row.mul(12.9898).add(floor(x.add(z).mul(0.65).add(stagger)).mul(78.233))).mul(43758.5453));
  const stoneWarm = color(0x7c7484);
  const stoneCool = color(0x635d72);
  const stoneUpper = color(0x524c63);
  const grout = color(0x3f394e);

  const blockTint = mix(stoneCool, stoneWarm, blockHash.mul(0.75));
  const heightBlend = mix(blockTint, stoneUpper, smoothstep(2.0, 9.0, y).mul(0.45));
  const grounded = mix(color(0x463e52), heightBlend, smoothstep(0.0, 0.45, y));

  mat.colorNode = mix(grout, grounded, mortar);
  mat.emissiveNode = rimLightNode(0.05, 3.8);
  return mat;
}

/** Rich dark forged-iron material for the cauldron body (stays dark & crisp under firelight). */
export function createCauldronIronMaterial(hex = 0x2f2a38) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: hex,
    gradientMap: TOON_GRADIENT,
  });
  // Subtle warm ember under-bounce on lower-facing normals + crisp rim on the pot silhouette
  const underBounce = smoothstep(0.15, -0.85, normalWorld.y).mul(smoothstep(1.1, 0.05, positionWorld.y));
  const flicker = sin(time.mul(6.5)).mul(0.08).add(sin(time.mul(11.3)).mul(0.05)).add(0.92);
  const emberGlow = color(0xff7728).mul(underBounce).mul(flicker).mul(0.42);
  mat.emissiveNode = rimLightNode(0.16, 3.0, 0xffd7a3, 0x8e9ad8).add(emberGlow);
  return mat;
}

/** Animated stylized toon flame material for the hearth fire under the cauldron. */
export function createFlameMaterial(innerHex = 0xfff099, outerHex = 0xff6b1a, phaseOffset = 0) {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
  });
  const t = time.mul(5.8).add(float(phaseOffset));
  const h = positionLocal.y.clamp(0, 1);
  // Gentle tip sway + licking pulse
  const swayX = sin(t.mul(1.3).add(h.mul(4.0))).mul(0.055).mul(h);
  const swayZ = cos(t.mul(1.1).add(h.mul(3.5))).mul(0.055).mul(h);
  const stretch = sin(t.mul(1.9)).mul(0.08).add(1.0);
  mat.positionNode = vec3(positionLocal.x.add(swayX), positionLocal.y.mul(stretch), positionLocal.z.add(swayZ));

  const band = smoothstep(0.12, 0.85, h);
  const c = mix(color(innerHex), color(outerHex), step(0.42, band).mul(0.65).add(band.mul(0.35)));
  mat.colorNode = c.mul(sin(t.mul(2.1)).mul(0.1).add(1.12));
  return mat;
}

/** Glowing ember bed material for the bonfire coals. */
export function createEmberMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial();
  const pulse = sin(time.mul(3.7).add(positionLocal.x.mul(7.0))).mul(cos(time.mul(2.9).add(positionLocal.z.mul(6.0))));
  const c = mix(color(0xd93814), color(0xffaa33), smoothstep(-0.6, 0.7, pulse));
  mat.colorNode = c.mul(1.15);
  return mat;
}

/** Warm lantern/candle flame glow material. */
export function createWarmGlowMaterial(hex = 0xffcf6b, intensity = 1.25, speed = 4.2) {
  const mat = new THREE.MeshBasicNodeMaterial();
  const flicker = sin(time.mul(speed)).mul(0.07).add(sin(time.mul(speed * 1.73)).mul(0.04)).add(1.0);
  mat.colorNode = color(hex).mul(float(intensity)).mul(flicker);
  return mat;
}

/** Translucent juicy toad-slime jelly material. */
export function createSlimeJellyMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0x62cc52,
    transparent: true,
    opacity: 0.84,
    gradientMap: TOON_GRADIENT,
  });
  mat.emissiveNode = color(0x2f7d24).mul(0.25).add(rimLightNode(0.3, 2.4, 0xc8ff88, 0x56d66b));
  return mat;
}

/** Translucent crystal jar glass (e.g. Newt Eye) so the eye inside reads cleanly. */
export function createJarGlassMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0xd8eef8,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    gradientMap: TOON_GRADIENT,
  });
  mat.emissiveNode = rimLightNode(0.45, 2.2, 0xffffff, 0xb8dcff);
  return mat;
}

/**
 * Animated energy ring material for exit_portal.glb's `Portal_Ring` mesh.
 * Uses 3D local coordinates (since Portal_Ring has no UVs) to sweep golden runes & pulses around the arch.
 */
export function createPortalRingMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  // Portal_Ring spans x=[-1.61, 1.61], y=[0.39, 3.61] -> centre at (0, 2.0)
  const relX = positionLocal.x;
  const relY = positionLocal.y.sub(2.0);
  const angle = atan(relY, relX);
  const wave1 = sin(angle.mul(6.0).sub(time.mul(3.2))).mul(0.5).add(0.5);
  const wave2 = sin(angle.mul(12.0).add(time.mul(2.1))).mul(0.5).add(0.5);
  const pulse = sin(time.mul(2.8)).mul(0.12).add(1.0);

  const deepGold = color(0xd98a16);
  const brightGold = color(0xffe066);
  const whiteGold = color(0xfff7cc);

  let c = mix(deepGold, brightGold, smoothstep(0.25, 0.7, wave1));
  c = mix(c, whiteGold, step(0.76, wave1.mul(0.6).add(wave2.mul(0.4))));
  mat.colorNode = c.mul(pulse).mul(1.18);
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
  const p = positionLocal.xy; // disc of radius 1.48 centred at (0, 0)
  const r = length(p).div(1.48).clamp(0, 1);
  const angle = atan(p.y, p.x);

  // Swirling stylized golden-amber & soft arcane-violet ribbons
  const spiralAngle = angle.add(r.oneMinus().mul(4.2)).sub(time.mul(1.85));
  const spiral = sin(spiralAngle.mul(4.0)).mul(0.5).add(0.5);
  const ripple = sin(r.mul(14.0).sub(time.mul(3.4))).mul(0.5).add(0.5);
  const bandVal = spiral.mul(0.62).add(ripple.mul(0.38));

  const core = color(0xfff1a8);
  const mid = color(0xffbd2e);
  const outer = color(0xd96214);
  const rimGlow = color(0xffe066);

  let c = mix(outer, mid, step(0.36, bandVal));
  c = mix(c, core, step(0.74, bandVal));
  // Bright serene core + luminous ring edge
  c = mix(core, c, smoothstep(0.06, 0.38, r));
  c = mix(c, rimGlow, smoothstep(0.78, 0.96, r));

  const fadeEdge = smoothstep(1.0, 0.86, r);
  const shimmer = sin(time.mul(3.0).add(r.mul(6.0))).mul(0.06).add(0.88);
  mat.colorNode = c.mul(1.08);
  mat.opacityNode = fadeEdge.mul(shimmer);
  return mat;
}

/**
 * Tasteful glowing golden rune circle on the exit platform floor (replaces the flat neon yellow slab).
 */
export function createExitRunePadMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const p = positionLocal.xy; // plane centred at 0
  const r = length(p);
  const angle = atan(p.y, p.x);

  const ringOuter = smoothstep(0.06, 0.0, r.sub(2.35).abs());
  const ringInner = smoothstep(0.05, 0.0, r.sub(1.95).abs());
  const ticks = step(0.55, sin(angle.mul(16.0).add(time.mul(0.6)))).mul(smoothstep(0.14, 0.02, r.sub(2.15).abs()));
  const softFill = smoothstep(2.4, 0.6, r).mul(0.18);

  const mask = max(max(ringOuter, ringInner), ticks).add(softFill).clamp(0, 1);
  const pulse = sin(time.mul(2.4)).mul(0.14).add(0.88);
  mat.colorNode = color(0xffd45c).mul(pulse);
  mat.opacityNode = mask.mul(0.72);
  return mat;
}

/**
 * Stylized warm sky dome gradient (replaces flat dark void above the open workshop walls).
 * Warm golden-apricot horizon fading gracefully into rich dusk-periwinkle twilight overhead.
 */
export function createSkyDome() {
  const geo = new THREE.SphereGeometry(120, 32, 20);
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const dirY = positionLocal.y.div(120).clamp(-0.2, 1.0);

  const horizon = color(0xf2b580);
  const midSky = color(0x6e5f96);
  const zenith = color(0x2d3258);

  const lower = mix(horizon, midSky, smoothstep(0.02, 0.36, dirY));
  const sky = mix(lower, zenith, smoothstep(0.32, 0.85, dirY));
  // Subtle stylized clouds/glow band near the horizon
  const angle = atan(positionLocal.z, positionLocal.x);
  const cloudBand = smoothstep(0.06, 0.22, dirY).mul(smoothstep(0.38, 0.16, dirY));
  const cloudWave = sin(angle.mul(5.0).add(time.mul(0.04))).mul(cos(angle.mul(3.0).sub(time.mul(0.03)))).mul(0.5).add(0.5);
  const withClouds = mix(sky, color(0xffd7a8), cloudBand.mul(step(0.58, cloudWave)).mul(0.24));

  mat.colorNode = withClouds;
  const dome = new THREE.Mesh(geo, mat);
  dome.renderOrder = -10;
  dome.raycast = () => {};
  return dome;
}

/** Warm timber material for ceiling rafters & architectural framing beams. */
export function createTimberMaterial() {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0x5c3c28,
    gradientMap: TOON_GRADIENT,
  });
  mat.emissiveNode = rimLightNode(0.07, 3.5, 0xffd29e, 0x6c618a);
  return mat;
}
