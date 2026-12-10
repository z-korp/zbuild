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
  pow,
  dot,
  max,
  abs,
  length,
  fract,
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
  mx_noise_float,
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
 * - `detailTexture` (RGB): R = precomputed contact AO under every tree/rock/cauldron (0.35..1.0),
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

  // Packed-earth trails and clearing: world-space noise, no tiling (see pathDirtNode)
  const path = pathDirtNode(x, z, mask.r);
  let ground = mix(grass, path.color, path.edge);

  // Dark damp mossy mud & pebbles around the tranquil pond bank
  const pondBank = smoothstep(0.14, 0.66, mask.b);
  const dampShore = mix(color(0x183033), color(0x28474a), smoothstep(0.45, 0.85, fine));
  ground = mix(ground, dampShore, pondBank.mul(0.78));

  // Baked contact AO from all 261 trees, 84 rocks, outcrops & cauldron (detail.r)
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
  mat.emissiveNode = rimLightNode(0.038, 4.0, 0xa2c8ff, 0x26444a)
    .add(hearthEmissive)
    .add(shoreGlint)
    .add(path.moonSheen.mul(float(1).sub(pondBank)));
  return mat;
}

/**
 * Hand-painted moonlit packed earth for the trails and the clearing (Peak-like: large soft colour
 * patches, no high-frequency detail). World-space Perlin noise only, so it never tiles.
 * `trail` is the painted trail mask (1 on the worn centre, fading into the grass).
 * Returns the dirt `color`, the grass-to-dirt blend `edge` and a faint cool `moonSheen` (emissive)
 * that keeps the packed centre readable under moonlight instead of crushing to black.
 */
function pathDirtNode(x, z, trail) {
  const p = vec2(x, z);

  // Two low octaves: soft patches several metres wide
  const broad = mx_noise_float(p.mul(0.13)).mul(0.65).add(mx_noise_float(p.mul(0.31).add(vec2(9.1, 3.7))).mul(0.35));
  const soil = broad.mul(0.5).add(0.5);

  // Softly wavering edge so the dirt does not trace the painted stroke exactly
  const edge = smoothstep(0.2, 0.62, trail.add(broad.mul(0.1)));
  const packed = smoothstep(0.5, 0.95, trail.add(broad.mul(0.06))); // worn walking line

  // Second, independent low-frequency field picks warm or cool patches
  const tint = mx_noise_float(p.mul(0.19).add(vec2(-13.0, 29.0))).mul(0.5).add(0.5);

  const earthCool = color(0x5a5266); // moonlit slate-violet
  const earthMid = color(0x80654f);
  const earthWarm = color(0xa8865f); // dry ochre on the worn centre
  let dirt = mix(earthMid, earthCool, smoothstep(0.42, 0.6, tint).mul(0.85));
  dirt = mix(dirt, earthWarm, smoothstep(0.45, 0.62, soil).mul(packed.mul(0.6).add(0.25)));
  dirt = dirt.mul(mix(float(0.9), float(1.05), soil));

  // Gentle darkening and a hint of moss where the path meets the grass
  const border = float(1).sub(smoothstep(0.3, 0.85, edge));
  dirt = mix(dirt, dirt.mul(color(0x8fa595)), border.mul(0.55));

  const moonSheen = color(0x8a90a6).mul(packed.mul(0.07)).mul(edge);
  return { color: dirt, edge, moonSheen };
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
