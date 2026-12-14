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
  min,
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
  cameraViewMatrix,
  vec4,
  uv,
  mx_noise_float,
  reflect,
  exp,
  modelPosition,
  fwidth,
} from 'three/tsl';
import { fx, hearthFlicker } from './beauty.js';
import { groundDetail } from './groundDetail.js';
import { getDecorTexture, triplanarDecorNode } from './decorTextures.js';
import { getFoliageTexture } from './foliageTextures.js';
import { voronoi2D } from './liquids.js';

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
export function rimLightNode(strength = 0.14, power = 3.0, warmTint = 0xfff0cc, coolTint = 0xb8d6ff, moonRim = 0) {
  const ndotv = dot(normalView, positionViewDirection).clamp(0, 1);
  const fresnel = pow(ndotv.oneMinus(), float(power));
  const skyFactor = smoothstep(-0.2, 0.75, normalWorld.y);
  const tint = mix(color(coolTint), color(warmTint), skyFactor);
  const stepped = smoothstep(0.2, 0.68, fresnel);
  const rim = tint.mul(stepped).mul(float(strength));
  return moonRim > 0 ? rim.add(moonRimNode(moonRim)) : rim;
}

/**
 * Moonlight rim (beauty `rim` toggle): a thin silver edge on the side of a silhouette that faces
 * the moon, strongest when the moon is behind the object (back-lit trees against the sky).
 */
export function moonRimNode(strength = 1) {
  const viewDirW = normalize(cameraPosition.sub(positionWorld));
  const ndotv = dot(normalWorld, viewDirW).abs().clamp(0, 1);
  const edge = smoothstep(0.72, 0.98, ndotv.oneMinus());
  const mDir = vec3(MOON_DIR.x, MOON_DIR.y, MOON_DIR.z);
  const side = dot(normalWorld, mDir).mul(0.5).add(0.5).clamp(0, 1);
  const backlit = dot(viewDirW.negate(), mDir).add(0.2).clamp(0, 1);
  return color(0xb9d2ff).mul(edge.mul(side.mul(side)).mul(backlit).mul(float(0.22 * strength)).mul(fx.rim));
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
    moonRim = 1,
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

  const rimNode = rim > 0 ? rimLightNode(rim, 3.0, rimWarm, rimCool, moonRim) : null;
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

/** Matte forged iron: painted hammer marks, diffuse cel bands, and warm hearth bounce. */
export function createCauldronIronMaterial(hex = 0x1b1d28) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0xffffff,
    gradientMap: TOON_GRADIENT,
  });
  const ironTex = triplanarDecorNode(getDecorTexture('cauldronIron'), 1.35, { space: 'local', sharpness: 3.5 });
  const ironLuma = dot(ironTex, vec3(0.299, 0.587, 0.114));
  // Preserve dark forged-iron silhouette while keeping hammered facets & pewter brush strokes readable
  const ironTint = new THREE.Color(hex).lerp(new THREE.Color(0x707a94), 0.52);
  mat.colorNode = ironTex.mul(color(ironTint)).mul(1.75);

  const underBounce = smoothstep(0.22, -0.78, normalWorld.y).mul(smoothstep(1.12, 0.04, positionWorld.y));
  const flicker = hearthFlicker(sin(time.mul(6.2)).mul(0.08).add(sin(time.mul(10.7)).mul(0.05)).add(0.95));
  const hammeredCatch = mix(float(0.84), float(0.98), smoothstep(0.06, 0.28, ironLuma));
  const emberGlow = color(0xff7422).mul(underBounce).mul(flicker).mul(hammeredCatch).mul(0.42);
  // Firelight licking up the belly from the hearth (src/hearthFire.js): a hard toon band up to the
  // flickering flame height, then a soft warm fade above it
  const fireTop = float(0.46).add(sin(time.mul(7.3)).mul(0.05)).add(sin(time.mul(12.1)).mul(0.03));
  const sideFacing = smoothstep(0.6, -0.1, normalWorld.y);
  const lickBand = step(positionWorld.y, fireTop).mul(0.32).add(smoothstep(fireTop.add(0.3), fireTop, positionWorld.y).mul(0.14));
  const fireLick = color(0xff6a1c).mul(lickBand).mul(sideFacing).mul(flicker).mul(hammeredCatch);
  mat.emissiveNode = emberGlow.add(fireLick);
  return mat;
}

/**
 * Hand-painted carved runestone & mossy rock shader for the ancient Portal Arch (`portal.glb`).
 * Uses object-space triplanar TSL so the UV-less arch mesh gets zero stretching while preserving
 * glowing runes and socket readability. The stone itself stays diffuse, with no synthetic rim.
 */
export function createPortalArchMaterial(kind = 'stone') {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0xffffff,
    gradientMap: TOON_GRADIENT,
  });

  let texNode;
  let tintHex;
  let liftScale;
  if (kind === 'stoneDark') {
    texNode = triplanarDecorNode(getDecorTexture('portalRunestone'), 0.28, { space: 'local', sharpness: 4.5 });
    tintHex = 0x748fb4;
    liftScale = 1.26;
  } else if (kind === 'rock') {
    texNode = triplanarDecorNode(getDecorTexture('mossyRock'), 0.42, { space: 'local', sharpness: 4.0 });
    tintHex = 0xb8d0e6;
    liftScale = 1.32;
  } else if (kind === 'moss') {
    texNode = triplanarDecorNode(getDecorTexture('forestSoil'), 0.65, { space: 'local', sharpness: 3.0 });
    tintHex = 0x5c9c6c;
    liftScale = 1.35;
  } else {
    texNode = triplanarDecorNode(getDecorTexture('portalRunestone'), 0.24, { space: 'local', sharpness: 4.5 });
    tintHex = 0xc6dcf4;
    liftScale = 1.34;
  }

  // Grounded base AO + faint creeping moss near pillar feet
  const baseFactor = smoothstep(0.0, 1.5, positionLocal.y);
  mat.aoNode = mix(float(0.68), float(1.0), baseFactor);
  let col = texNode.mul(color(tintHex)).mul(float(liftScale));
  if (kind === 'stone' || kind === 'stoneDark') {
    const footMoss = float(1.0).sub(smoothstep(0.1, 1.55, positionLocal.y)).mul(0.32);
    col = mix(col, col.mul(color(0x76a884)), footMoss);
  }
  mat.colorNode = col;

  // A low, view-independent shadow floor keeps matte slate readable at night.
  mat.emissiveNode = color(0x182b44).mul(0.16);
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
export function createForestGroundMaterial(trailTexture, detailTexture = null, worldSpan = 136, relief = null) {
  // Full roughness alone still has grazing specular in Standard materials.
  const mat = new THREE.MeshPhysicalNodeMaterial({ roughness: 1, metalness: 0, specularIntensity: 0, envMapIntensity: 0 });
  const x = positionWorld.x;
  const z = positionWorld.z;
  const mapUV = vec2(x.div(float(worldSpan)).add(0.5), z.div(float(worldSpan)).add(0.5));
  const mask = texture(trailTexture, mapUV);
  const detail = detailTexture ? texture(detailTexture, mapUV) : vec3(1.0, 0.0, 0.0);

  // Multi-scale organic mottling: world-space Perlin patches + rotated isotropic dual-octave detail.
  // No sin(x)*cos(z) checkerboards or axis-aligned value-noise grids anywhere on the floor.
  const worldXZ = vec2(x, z);
  const patch = mx_noise_float(worldXZ.mul(0.20))
    .mul(0.6)
    .add(mx_noise_float(worldXZ.mul(0.47).add(vec2(17.3, -9.1))).mul(0.4))
    .mul(0.5)
    .add(0.5);

  // Two rotated octaves at an irrational scale ratio (0.62 vs 2.15 ≈ 3.47x) break any repeat.
  const { grain: detailMap, slopes: slopeMap } = groundDetail();
  const c1 = float(0.9272), s1 = float(0.3746);   // +22°
  const c2 = float(0.7986), s2 = float(-0.6018);  // -37°
  const uvBroad = vec2(x.mul(c1).sub(z.mul(s1)), x.mul(s1).add(z.mul(c1))).mul(0.62);
  const uvFine = vec2(x.mul(c2).sub(z.mul(s2)), x.mul(s2).add(z.mul(c2))).mul(2.15).add(vec2(0.37, 0.71));
  const grainBroad = texture(detailMap, uvBroad);
  const grainFine = texture(detailMap, uvFine);
  const slopeBroadRaw = texture(slopeMap, uvBroad).rg.sub(0.5).mul(2.0);
  const slopeFineRaw = texture(slopeMap, uvFine).rg.sub(0.5).mul(2.0);
  // Rotate sampled (dH/du, dH/dv) slopes back into world XZ via R^T so lighting stays physically true
  const slopeBroad = vec2(
    slopeBroadRaw.x.mul(c1).add(slopeBroadRaw.y.mul(s1)),
    slopeBroadRaw.y.mul(c1).sub(slopeBroadRaw.x.mul(s1))
  );
  const slopeFine = vec2(
    slopeFineRaw.x.mul(c2).add(slopeFineRaw.y.mul(s2)),
    slopeFineRaw.y.mul(c2).sub(slopeFineRaw.x.mul(s2))
  );
  const soilHeight = grainBroad.r.mul(0.56).add(grainFine.r.mul(0.44));
  const soilSlope = slopeBroad.mul(0.56).add(slopeFine.mul(0.44));
  const fine = grainBroad.r;
  const micro = grainFine.r;
  const needles = grainFine.b;

  // Hand-painted seamless woodland soil texture sampled via two rotated irrational-ratio octaves
  // (breaks any visible repeat while adding tactile gouache brushwork to both moss and packed trails)
  const paintedSoilMap = getDecorTexture('forestSoil');
  const soilPaintA = texture(paintedSoilMap, uvBroad.mul(0.32)).rgb;
  const soilPaintB = texture(paintedSoilMap, uvFine.mul(0.16)).rgb;
  const soilPaint = mix(soilPaintA, soilPaintB, float(0.38));
  const soilPaintLuma = dot(soilPaint, vec3(0.299, 0.587, 0.114));
  const soilDetailFactor = mix(float(0.68), float(1.32), smoothstep(0.08, 0.36, soilPaintLuma));

  const deepNeedles = color(0x1f3833);
  const forestMoss = color(0x2d5442);
  const clearingGrass = color(0x3b6a4c);
  const gladeHighlight = color(0x4b7e57);

  let grass = mix(deepNeedles, forestMoss, smoothstep(0.3, 0.64, patch));
  grass = mix(grass, clearingGrass, smoothstep(0.64, 0.88, patch).mul(0.68));
  grass = mix(grass, gladeHighlight, mask.g.mul(0.78));
  // Blend painterly forest floor brushwork & organic moss-fleck grain
  grass = mix(grass, grass.mul(soilPaint.mul(2.15).add(0.28)), float(0.46));
  grass = grass.mul(mix(float(0.94), float(1.06), smoothstep(0.25, 0.75, fine.mul(0.6).add(needles.mul(0.4)))));

  // Fallen golden-russet leaves around the SE Ancient Elder Oak & maple/birch groves (detail.g)
  const leafCarpetA = color(0x6e4f36);
  const leafCarpetB = color(0x8a613a);
  const leaves = mix(leafCarpetA, leafCarpetB, smoothstep(0.32, 0.74, micro.mul(0.65).add(fine.mul(0.35))));
  const leafMask = smoothstep(0.14, 0.72, detail.g.add(fine.sub(0.5).mul(0.16)));
  grass = mix(grass, leaves, leafMask.mul(0.68));

  // Cool moonlit granite gravel in the NE Crag (detail.b)
  const cragSlate = mix(color(0x4b5c74), color(0x60748e), smoothstep(0.30, 0.74, micro.mul(0.55).add(fine.mul(0.45))));
  const cragMask = smoothstep(0.16, 0.74, detail.b.add(fine.sub(0.5).mul(0.14)));
  grass = mix(grass, cragSlate, cragMask.mul(0.76));

  // The slabs are actual instanced meshes. This shader only supplies the soil below them;
  // retaining the crisp trail border and the painted-ground comparison toggle.
  const painted = pathDirtNode(x, z, mask.r);
  const slabs = pathSoilNode(x, z, mask.r);
  const path = {
    color: mix(painted.color, slabs.color, fx.slabs),
    edge: mix(painted.edge, slabs.edge, fx.slabs),
  };
  // Enrich worn dirt paths & clearing earth with painterly gouache stroke modulation (keeps warm earth tone clean)
  const pathPainted = path.color.mul(mix(float(1.0), soilDetailFactor, float(0.84)));
  let ground = mix(grass, pathPainted, path.edge);

  // Dark damp mossy mud & pebbles around the tranquil pond bank
  const pondBank = smoothstep(0.14, 0.66, mask.b);
  const dampShore = mix(color(0x183033), color(0x28474a), smoothstep(0.35, 0.78, fine));
  ground = mix(ground, dampShore, pondBank.mul(0.78));

  // Baked contact AO from all 261 trees, 84 rocks, outcrops & cauldron (detail.r)
  // Soft floor at 0.50 so shadows feel richly grounded without ever turning muddy black!
  const bakedAO = mix(float(0.52), float(1.0), detail.r.clamp(0.0, 1.0));
  ground = ground.mul(bakedAO);
  if (relief) {
    const contact = texture(relief.contactTexture, vec2(x, z).div(relief.contactSpan).add(0.5)).r;
    ground = ground.mul(mix(float(1), contact, fx.slabs));
  }

  // Tactile albedo & normal relief: crisp on packed-earth paths, gentler & velvety off-path
  const albedoAmp = mix(float(0.055), float(0.10), path.edge);
  ground = ground.mul(float(1.0).add(soilHeight.sub(0.5).mul(albedoAmp.mul(2.0))));

  // Warm flickering campfire hearth glow spilling onto the clearing earth
  const distCenter = length(vec2(x, z));
  const hearthWarmth = smoothstep(8.2, 1.1, distCenter);
  const firePulse = sin(time.mul(6.4)).mul(0.04).add(sin(time.mul(11.1)).mul(0.025)).add(1.0);
  ground = mix(ground, ground.mul(vec3(1.24, 1.06, 0.87)), hearthWarmth.mul(0.75));
  // Compensate PBR Lambertian N·L (0.42 under the low moon) to preserve the luminous night palette
  ground = ground.mul(1.28);

  mat.colorNode = ground;
  const slopeStrength = mix(float(0.34), float(0.58), path.edge);
  const soilPertView = cameraViewMatrix.mul(vec4(soilSlope.x.mul(slopeStrength), float(0), soilSlope.y.mul(slopeStrength), float(0))).xyz;
  mat.normalNode = normalView.add(soilPertView).normalize();
  const hearthEmissive = color(0xff7d2a).mul(smoothstep(6.2, 0.8, distCenter).mul(0.12).mul(firePulse));
  mat.emissiveNode = hearthEmissive;
  return mat;
}

/**
 * Hand-painted moonlit packed earth for the trails and the clearing (Peak-like: large soft colour
 * patches, no high-frequency detail). World-space Perlin noise only, so it never tiles.
 * `trail` is the painted trail mask (1 on the worn centre, fading into the grass).
 * Returns the diffuse dirt `color` and grass-to-dirt blend `edge`.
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

  const earthCool = color(0x696078); // moonlit slate-violet
  const earthMid = color(0x90725a);
  const earthWarm = color(0xb8946b); // dry ochre on the worn centre
  let dirt = mix(earthMid, earthCool, smoothstep(0.42, 0.6, tint).mul(0.85));
  dirt = mix(dirt, earthWarm, smoothstep(0.45, 0.62, soil).mul(packed.mul(0.6).add(0.25)));
  dirt = dirt.mul(mix(float(0.9), float(1.05), soil));

  // Gentle darkening and a hint of moss where the path meets the grass
  const border = float(1).sub(smoothstep(0.3, 0.85, edge));
  dirt = mix(dirt, dirt.mul(color(0x8fa595)), border.mul(0.55));

  return { color: dirt, edge };
}

/** Packed soil with the original crisp folio grass border; stone volume lives in groundRelief.js. */
function pathSoilNode(x, z, trail) {
  const p = vec2(x, z);
  const broad = mx_noise_float(p.mul(0.13)).mul(0.65).add(mx_noise_float(p.mul(0.31).add(vec2(9.1, 3.7))).mul(0.35));
  const tint = mx_noise_float(p.mul(0.19).add(vec2(-13.0, 29.0))).mul(0.5).add(0.5);

  // Crisp, slightly wavering grass border (a narrow band instead of the painted airbrush blur)
  const edgeField = trail.add(broad.mul(0.08));
  const edgeAA = fwidth(edgeField).max(0.004);
  const edge = smoothstep(float(0.3).sub(edgeAA), float(0.3).add(edgeAA), edgeField);
  const packed = smoothstep(0.5, 0.9, trail);

  // Packed earth between the stones: warm & cool soil tones calibrated for PBR moonlight
  let dirt = mix(color(0x8c7059), color(0x6b6077), smoothstep(0.4, 0.62, tint).mul(0.8));
  dirt = mix(dirt, color(0xa88664), smoothstep(0.1, 0.5, broad).mul(packed).mul(0.48));
  // Thin darker band along the grass line, like a worn lip under the blades
  const lip = float(1).sub(smoothstep(0.3, 0.42, edgeField));
  dirt = mix(dirt, dirt.mul(color(0x6f7f78)), lip.mul(0.6));

  return { color: dirt, edge };
}

/**
 * Quaternius CC0 Stylized Foliage TSL shader (WebGPU alphaTest cutout, zero white halos):
 * - alphaTest: 0.45, transparent: false, depthWrite: true, DoubleSide
 * - Optional matte Nano Banana 3 hand-painted gouache foliage brushwork (`foliageKey`) preserving
 *   source alpha cutouts, per-instance species tinting, and strictly matte diffuse shading (zero shine)
 * - GPU vertex wind sway via float(instanceIndex) + positionLocal (zero positionWorld cycles)
 * - Vertical canopy depth shading via aoNode (deeper inner/lower base -> moonlit crowns)
 * - Gentle warm flickering campfire bounce near the central clearing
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
    moonRim = null,
    windSpeed = 1.35,
    alphaTest = 0.45,
    beauty = true,
    foliageKey = null,
    foliageScale = 1.0,
    foliageBlend = 0.94,
    foliageGain = 3.0,
    foliageChroma = 0.45,
    foliageContrast = 1.12,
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

  if (foliageKey) {
    const paintedMap = getFoliageTexture(foliageKey);
    // Per-instance UV offset breaks tile repetition across neighbouring trees & bushes
    const instUvOffset = vec2(
      fract(float(instanceIndex).mul(0.371)),
      fract(float(instanceIndex).mul(0.619))
    );
    const painted = texture(paintedMap, uv().mul(float(foliageScale)).add(instUvOffset)).rgb;
    const paintedLuma = dot(painted, vec3(0.299, 0.587, 0.114));
    // Broad soft canopy mottling gives large tree crowns organic gouache depth without noise
    const macroNoise = mx_noise_float(
      positionLocal.xz.mul(0.45).add(vec2(positionLocal.y.mul(0.28), float(instanceIndex).mul(1.13)))
    )
      .mul(0.5)
      .add(0.5);
    const macroMod = mix(float(0.86), float(1.12), macroNoise);
    // Blend neutral luminance brushwork with subtle painterly chroma so instance colors stay true,
    // with a gentle midtone contrast curve and strict matte ceiling (zero glossy hotspots)
    const rawDetail = mix(vec3(paintedLuma), painted, float(foliageChroma)).mul(float(foliageGain));
    const detailRgb = pow(rawDetail.div(0.72).max(0.01), float(foliageContrast))
      .mul(0.72)
      .mul(macroMod)
      .clamp(0.2, 1.08);

    const tintCol = color(colorHex);
    if (sourceMap) {
      const src = texture(sourceMap, uv());
      mat.colorNode = mix(src.rgb, detailRgb, float(foliageBlend)).mul(tintCol);
      mat.opacityNode = src.a;
    } else {
      mat.colorNode = detailRgb.mul(tintCol);
    }
    mat.userData.matte = true;
  }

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

  // Gentle warm campfire bounce near the clearing (0, 0) + optional rim/sheen (disabled on matte foliage)
  const distFire = length(positionWorld.xz);
  const fireReach = smoothstep(10.5, 4.0, distFire);
  const legacyFlicker = sin(time.mul(6.6)).mul(0.08).add(sin(time.mul(11.9)).mul(0.05)).add(0.98);
  const fireFlicker = beauty ? hearthFlicker(legacyFlicker) : legacyFlicker;
  const warmBounce = color(0xff7422).mul(fireReach).mul(fireFlicker).mul(foliageKey ? 0.065 : 0.085);

  const effectiveMoonRim = moonRim !== null ? moonRim : beauty ? 1 : 0;
  let emissive = warmBounce;
  if (rimStrength > 0 || effectiveMoonRim > 0) {
    emissive = emissive.add(rimLightNode(rimStrength, 2.9, 0x8cc8ff, 0x1d4048, effectiveMoonRim));
  }
  if (moonSheen > 0) {
    const moonTop = smoothstep(0.15, 0.9, normalWorld.y).mul(crownHeight.mul(0.7).add(0.3)).mul(float(moonSheen));
    emissive = emissive.add(color(0x5b98cf).mul(moonTop));
  }
  mat.emissiveNode = emissive;
  return mat;
}

/**
 * Quaternius CC0 Stylized Bark TSL shader enhanced with hand-painted enchanted woodland bark:
 * projects seamless vertical bark grain cleanly via triplanar TSL, adds readable night shadow
 * floor lift and diffuse warm hearth bounce near the clearing, without a glossy rim.
 */
export function createQuaterniusBarkMaterial(
  sourceMap = null,
  {
    colorHex = 0xd8c6b6,
    liftHex = 0x2a201a,
    liftStrength = 0.22,
    aoMaxY = 2.6,
    decorBlend = 0.85,
    barkScale = 1.15,
    triplanarSpace = 'local',
  } = {}
) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0xffffff,
    gradientMap: TOON_GRADIENT,
  });

  const paintedBark = triplanarDecorNode(getDecorTexture('enchantedBark'), barkScale, {
    space: triplanarSpace,
    sharpness: 4.0,
  }).mul(1.55);
  const tintCol = color(colorHex);
  if (sourceMap) {
    const srcCol = texture(sourceMap, uv()).rgb;
    mat.colorNode = mix(srcCol, paintedBark, float(decorBlend)).mul(tintCol);
  } else {
    mat.colorNode = mix(vec3(1.0), paintedBark, float(decorBlend)).mul(tintCol);
  }

  // Grounded base AO near trunk roots
  mat.aoNode = mix(float(0.66), float(1.0), smoothstep(0.0, float(aoMaxY), positionLocal.y));

  const distFire = length(positionWorld.xz);
  const fireReach = smoothstep(14.5, 3.4, distFire);
  const fireFlicker = hearthFlicker(sin(time.mul(6.5)).mul(0.08).add(sin(time.mul(11.4)).mul(0.05)).add(0.98));
  const warmBounce = color(0xff802c).mul(fireReach).mul(fireFlicker).mul(0.24);

  mat.emissiveNode = color(liftHex).mul(float(liftStrength)).add(warmBounce);
  return mat;
}

/**
 * Quaternius CC0 Painted Mossy Rock TSL shader enhanced with seamless hand-painted triplanar stone:
 * supports both natural mossy granite (`mossyRock`) and carved ancient runestone (`portalRunestone`),
 * preserving per-instance tinting, base AO, and diffuse warm campfire bounce.
 * Toon lighting has no specular lobe; omit synthetic Fresnel rims and top sheen as well.
 */
export function createQuaterniusRockMaterial(
  sourceMap = null,
  {
    colorHex = 0xcad8e6,
    decorKey = 'mossyRock',
    decorBlend = 0.76,
    triplanarScale = 0.44,
    triplanarSpace = 'world',
  } = {}
) {
  const mat = new THREE.MeshToonNodeMaterial({
    color: 0xffffff,
    gradientMap: TOON_GRADIENT,
  });

  const paintedRock = triplanarDecorNode(getDecorTexture(decorKey), triplanarScale, {
    space: triplanarSpace,
    sharpness: 4.0,
  }).mul(1.38);
  const tintCol = color(colorHex);
  if (sourceMap) {
    const srcCol = texture(sourceMap, uv()).rgb;
    mat.colorNode = mix(srcCol, paintedRock, float(decorBlend)).mul(tintCol);
  } else {
    mat.colorNode = mix(vec3(1.0), paintedRock, float(decorBlend)).mul(tintCol);
  }

  mat.aoNode = mix(float(0.62), float(1.0), smoothstep(0.0, 0.85, positionLocal.y));

  const distFire = length(positionWorld.xz);
  const fireReach = smoothstep(12.5, 3.0, distFire);
  const fireFlicker = hearthFlicker(sin(time.mul(6.5)).mul(0.08).add(sin(time.mul(11.4)).mul(0.05)).add(0.98));
  const warmBounce = color(0xff8230).mul(fireReach).mul(fireFlicker).mul(0.22);

  mat.emissiveNode = color(0x1f2d3e).mul(0.18).add(warmBounce);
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
  // The beauty height fog already pools mist near the ground: thin the cards so it never doubles up
  mat.opacityNode = radial.mul(vFade).mul(wisp.mul(0.45).add(0.55)).mul(0.145).mul(mix(float(1), float(0.6), fx.fog));
  return mat;
}

/**
 * Subtle diagonal additive volumetric moonlight shaft filtering through the forest canopy
 * (used sparingly over the central clearing and tranquil SW forest pond).
 */
export function createVolumetricMoonbeamMaterial(opacity = 0.125) {
  const mat = new THREE.MeshBasicNodeMaterial({
    fog: false, // additive: fog would add the haze colour over the whole shaft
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
 * Stylized moonlit night pond water shader in pure WebGPU TSL:
 * - Smooth animated vertex ripples (tapered softly at the banks so it never clips soil/lilies)
 * - Dual-layer animated Voronoi stylized caustics (Wind-Waker / Peak web lattice + subsurface depth)
 * - Deep midnight-indigo center transitioning smoothly to translucent turquoise-cyan shallows
 * - Crisp animated moonlit shoreline foam lace + pulsing bank lap-waves + lily-pad & rock meniscus rings
 * - Fresnel moonlit sky reflection (respecting `fx.reflect`) and crisp dancing moonlight diamond sparkles
 */
export function createNightPondWaterMaterial(
  pond = { x: -16.2, z: 16.0, rx: 3.9, rz: 3.1 },
  moonDir = MOON_DIR,
  { lilies = [], stones = [] } = {}
) {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Local disc coordinates (plane rotated -90° around X, scaled by rx, rz in XY, 1 in Z)
  const localR = length(positionLocal.xy);
  const t = time;

  // Smooth organic vertex ripples tapered cleanly to 0 near the pond rim so banks never clip
  const worldApproxX = positionLocal.x.mul(float(pond.rx)).add(float(pond.x));
  const worldApproxZ = positionLocal.y.negate().mul(float(pond.rz)).add(float(pond.z));
  const waveTaper = smoothstep(0.92, 0.42, localR);
  const vWave = sin(worldApproxX.mul(1.85).add(worldApproxZ.mul(0.95)).add(t.mul(1.15)))
    .mul(0.0055)
    .add(cos(worldApproxX.mul(1.1).sub(worldApproxZ.mul(2.15)).sub(t.mul(0.92))).mul(0.0045));
  mat.positionNode = positionLocal.add(vec3(0, 0, vWave.mul(waveTaper)));

  const wx = positionWorld.x;
  const wz = positionWorld.z;
  const wp = vec2(wx, wz);

  // Organic warped radial shore coordinate so the shoreline feels hand-painted, not a rigid ellipse
  const rx = wx.sub(float(pond.x)).div(float(pond.rx));
  const rz = wz.sub(float(pond.z)).div(float(pond.rz));
  const rRaw = length(vec2(rx, rz)).clamp(0.0, 1.25);
  const edgeWarp = mx_noise_float(vec3(wp.mul(0.75), t.mul(0.06))).mul(0.085);
  const r = rRaw.add(edgeWarp).clamp(0.0, 1.25);

  // Organic fluid domain warp so Voronoi caustics flow like liquid light webs (zero rigid polygons)
  const driftA = mx_noise_float(vec3(wp.mul(0.52).add(vec2(t.mul(0.08), t.mul(-0.06))), t.mul(0.11)));
  const driftB = mx_noise_float(vec3(wp.mul(0.52).sub(vec2(t.mul(0.06), t.mul(0.07))).add(vec2(4.1, -2.7)), t.mul(0.11)));
  const driftFine = mx_noise_float(vec3(wp.mul(1.35).add(vec2(t.mul(-0.09), t.mul(0.07))), t.mul(0.16)));
  const pw = wp.add(vec2(driftA, driftB).mul(0.68)).add(vec2(driftFine, driftFine.negate()).mul(0.18));

  const vorA = voronoi2D(pw.mul(1.08).add(vec2(t.mul(0.09), t.mul(-0.06))), t.mul(0.62));
  const vorB = voronoi2D(pw.mul(1.92).add(vec2(t.mul(-0.11), t.mul(0.085))).add(vec2(2.9, -4.3)), t.mul(0.92));
  const causticA = smoothstep(0.17, 0.018, vorA.y.sub(vorA.x));
  const causticB = smoothstep(0.16, 0.016, vorB.y.sub(vorB.x));
  const causticCross = causticA.mul(causticB);

  // Fine surface wave pattern for ripples & normal perturbation
  const waveA = sin(wx.mul(2.3).add(wz.mul(1.1)).add(t.mul(1.05)));
  const waveB = cos(wx.mul(1.6).sub(wz.mul(2.7)).sub(t.mul(0.85)));
  const rippleVal = waveA.mul(0.35).add(waveB.mul(0.35)).add(causticA.mul(0.55)).mul(0.5).add(0.45).clamp(0.0, 1.0);

  // Perturbed water surface normal combining wave slope + stylized Voronoi caustic facets
  const nx = cos(wx.mul(2.3).add(wz.mul(1.1)).add(t.mul(1.05)))
    .mul(0.085)
    .add(causticA.sub(0.5).mul(0.11))
    .add(causticB.sub(0.5).mul(0.06));
  const nz = sin(wx.mul(1.6).sub(wz.mul(2.7)).sub(t.mul(0.85)))
    .mul(0.085)
    .sub(causticA.sub(0.5).mul(0.09))
    .add(causticB.sub(0.5).mul(0.06));
  const waterN = normalize(vec3(nx, float(1.0), nz));

  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const mDir = vec3(moonDir.x, moonDir.y, moonDir.z);
  const halfVec = normalize(mDir.add(viewDir));
  const ndotv = dot(waterN, viewDir).clamp(0.0, 1.0);
  const ndoth = dot(waterN, halfVec).clamp(0.0, 1.0);

  // Rich stylized depth ramp: deep midnight-indigo center -> nocturnal cerulean -> translucent turquoise shallows
  const shallow = smoothstep(0.46, 0.96, r);
  const deepIndigo = color(0x051833);
  const midCerulean = color(0x0e3b62);
  const shallowTurquoise = color(0x1e7d98);
  const causticAqua = color(0x66dff0);
  const causticDeep = color(0x1f6b94);

  let water = mix(deepIndigo, midCerulean, smoothstep(0.15, 0.72, r.mul(0.8).add(vorA.x.mul(0.28))));
  water = mix(water, shallowTurquoise, shallow.mul(0.82));

  // Stylized dual-layer aquatic caustics (subsurface indigo-cyan web + crisp luminous surface lattice)
  const depthVis = smoothstep(1.02, 0.25, r);
  water = mix(water, causticDeep, causticB.mul(0.38).mul(depthVis));
  water = mix(water, causticAqua, causticA.mul(mix(float(0.32), float(0.56), shallow)).mul(smoothstep(1.02, 0.78, r)));
  water = water.add(color(0xaef6ff).mul(causticCross.mul(0.38).mul(smoothstep(1.0, 0.55, r))));

  // Soft Fresnel moonlit sky reflection at grazing viewing angles + analytic sky/moon reflection (`fx.reflect`)
  const fresnel = pow(ndotv.oneMinus(), float(2.6));
  water = mix(water, color(0x3a6fa8), fresnel.mul(0.48));
  const fineN = normalize(
    waterN.add(
      vec3(
        sin(wx.mul(18.0).add(wz.mul(6.0)).add(t.mul(1.8))).mul(0.06),
        0,
        cos(wz.mul(16.0).sub(wx.mul(5.0)).sub(t.mul(1.5))).mul(0.06)
      )
    )
  );
  water = water.add(waterReflection(fineN, viewDir, 0.95).mul(smoothstep(1.02, 0.62, r)).mul(fx.reflect));

  // Crisp dancing moonlight specular glints (wide moon path + razor-sharp diamond sparkles on crests)
  const fakeSpec = float(1).sub(fx.reflect.mul(0.48));
  const moonSpecWide = pow(ndoth, float(18.0)).mul(smoothstep(0.98, 0.18, r));
  const moonSparkle = pow(ndoth, float(76.0))
    .mul(smoothstep(0.18, 0.68, causticA.mul(0.8).add(rippleVal.mul(0.45))))
    .mul(smoothstep(0.96, 0.12, r));
  water = water.add(color(0x8ec8f8).mul(moonSpecWide).mul(0.32).mul(fakeSpec));
  water = water.add(color(0xedf8ff).mul(moonSparkle).mul(1.35));

  // Crisp Wind-Waker / Peak-style moonlit shoreline foam bands hugging the pond bank
  const shoreNoise = mx_noise_float(vec3(wp.mul(2.1), t.mul(0.28))).mul(0.5).add(0.5);
  const foamLace = causticB.mul(0.58).add(shoreNoise.mul(0.56));
  // Primary crisp frothy foam collar right along the bank edge
  const bankCollar = smoothstep(0.84, 0.94, r)
    .mul(smoothstep(1.05, 0.95, r))
    .mul(smoothstep(0.32, 0.58, foamLace));
  // Gentle animated lap-ripple band pulsing lazily inward/outward in the shallows
  const lapWave = sin(r.mul(28.0).sub(t.mul(1.85)).add(driftA.mul(2.4))).mul(0.5).add(0.5);
  const bankLap = smoothstep(0.78, 0.92, lapWave)
    .mul(smoothstep(0.68, 0.9, r))
    .mul(smoothstep(0.98, 0.9, r))
    .mul(smoothstep(0.3, 0.56, foamLace));

  // Delicate, noise-broken water-tension meniscus & concentric ripples around floating lily pads and shore rocks
  let obsFoam = float(0.0);
  const lilyBreak = smoothstep(0.22, 0.68, shoreNoise.mul(0.75).add(causticB.mul(0.35)));
  for (const l of lilies) {
    const rad = l.big ? 0.34 * l.s : 0.23 * l.s;
    const dl = length(wp.sub(vec2(pond.x + l.dx, pond.z + l.dz))).sub(float(rad));
    const tightRing = smoothstep(0.11, 0.0, abs(dl)).mul(lilyBreak.mul(0.45).add(0.4)).mul(0.48);
    const ripplePulse = sin(dl.mul(17.0).sub(t.mul(1.75)).add(driftA.mul(1.6))).mul(0.5).add(0.5);
    const haloRing = smoothstep(0.84, 0.95, ripplePulse)
      .mul(smoothstep(0.46, 0.06, dl))
      .mul(smoothstep(-0.02, 0.04, dl))
      .mul(lilyBreak)
      .mul(0.38);
    obsFoam = obsFoam.max(tightRing.max(haloRing));
  }
  for (const st of stones) {
    const ds = length(wp.sub(vec2(st.x, st.z))).sub(float(st.radius * 0.95));
    const stoneCollar = smoothstep(0.24, 0.0, abs(ds)).mul(smoothstep(0.32, 0.6, foamLace)).mul(0.82);
    const stoneLap = smoothstep(0.78, 0.93, sin(ds.mul(14.0).sub(t.mul(1.85)).add(driftA.mul(1.8))).mul(0.5).add(0.5))
      .mul(smoothstep(0.66, 0.1, ds))
      .mul(smoothstep(-0.02, 0.08, ds))
      .mul(lilyBreak)
      .mul(0.46);
    obsFoam = obsFoam.max(stoneCollar.max(stoneLap));
  }

  const totalFoam = bankCollar.max(bankLap.mul(0.72)).max(obsFoam.mul(smoothstep(1.04, 0.85, r))).clamp(0.0, 1.0);
  const foamColor = color(0xcff3ff).mul(1.06);
  water = mix(water, foamColor, totalFoam.mul(0.82));

  mat.colorNode = water;
  // Deep center is richer & more opaque; shallows stay softly translucent so the recessed pond bed reads cleanly underneath
  const depthAlpha = mix(float(0.92), float(0.68), smoothstep(0.48, 0.96, r).mul(totalFoam.oneMinus()));
  mat.opacityNode = depthAlpha.mul(smoothstep(1.08, 0.93, r));
  return mat;
}

/**
 * Night sky radiance seen in a reflection: horizon-to-zenith gradient, the moon disc and its
 * halo (the sky is at infinity, so a reflected direction lookup is an exact planar reflection).
 */
function moonSkyRadiance(dir) {
  const y = dir.y.clamp(0, 1);
  const sky = mix(color(0x2b4a74), color(0x0c1a38), smoothstep(0.0, 0.55, y));
  const mDot = dot(dir, vec3(MOON_DIR.x, MOON_DIR.y, MOON_DIR.z)).clamp(0, 1);
  const disc = smoothstep(0.9945, 0.9968, mDot);
  const halo = pow(mDot, float(64.0)).mul(0.4).add(pow(mDot, float(12.0)).mul(0.14));
  return sky.add(color(0xfff1d8).mul(disc).mul(2.2)).add(color(0x9cc6ff).mul(halo));
}

/** Fresnel-weighted reflection of the moonlit sky for a water surface normal. */
export function waterReflection(waterN, viewDir, strength = 1) {
  const ndotv = dot(waterN, viewDir).clamp(0.0, 1.0);
  const fresnel = pow(ndotv.oneMinus(), float(5.0)).mul(0.96).add(0.04);
  const reflected = reflect(viewDir.negate(), waterN);
  return moonSkyRadiance(reflected).mul(fresnel).mul(float(strength));
}

/**
 * Stylized moonlit rain puddle on the trails (beauty `reflect`):
 * translucent twilight water mirror with gentle concentric wind/drop ripples, subtle Voronoi
 * moon-sky sheen even at steep downward angles, and a crisp silver-blue wet meniscus rim.
 */
export function createPuddleMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const seed = modelPosition.x.mul(1.37).add(modelPosition.z.mul(2.11));
  const p = positionLocal.xy;
  const ang = p.y.atan(p.x);
  const wobble = sin(ang.mul(3.0).add(seed)).mul(0.11).add(sin(ang.mul(7.0).sub(seed.mul(1.7))).mul(0.055));
  const r = length(p).add(wobble);

  const wx = positionWorld.x;
  const wz = positionWorld.z;
  const dropPhase = fract(time.mul(0.38).add(seed.mul(0.73)));
  const dropR = length(p.sub(vec2(sin(seed).mul(0.24), cos(seed.mul(1.3)).mul(0.24))));
  const dropRing = smoothstep(0.09, 0.0, abs(dropR.sub(dropPhase.mul(0.65)))).mul(smoothstep(1.0, 0.2, dropPhase));

  const nx = sin(wx.mul(7.5).add(time.mul(1.1)).add(seed)).mul(0.032).add(dropRing.mul(0.05));
  const nz = cos(wz.mul(6.8).sub(time.mul(0.9))).mul(0.032).sub(dropRing.mul(0.05));
  const waterN = normalize(vec3(nx, float(1.0), nz));
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndotv = dot(waterN, viewDir).clamp(0.0, 1.0);
  const reflected = reflect(viewDir.negate(), waterN);

  // Boosted twilight sky-mirror floor so downward glances catch moonlit sky instead of turning black
  const skyMirror = moonSkyRadiance(reflected);
  const reflWeight = pow(ndotv.oneMinus(), float(2.6)).mul(0.68).add(0.32);
  const puddleTint = mix(color(0x0f2542), color(0x1c4066), smoothstep(0.15, 0.85, r));
  let col = mix(puddleTint, skyMirror, reflWeight);
  col = col.add(color(0x98d2ff).mul(dropRing.mul(0.26)));

  // Delicate wet meniscus highlight right along the organic puddle contour
  const meniscus = smoothstep(0.88, 0.78, r).mul(smoothstep(0.7, 0.79, r));
  col = col.add(color(0x88c4ee).mul(meniscus.mul(0.12)));

  mat.colorNode = col;
  const wetRim = smoothstep(0.96, 0.74, r);
  mat.opacityNode = wetRim.mul(mix(float(0.78), float(0.56), smoothstep(0.45, 0.88, r)));
  return mat;
}

/**
 * Bioluminescent mushroom cap (beauty `glow`): soft cyan glow from the top of the cap, slow
 * per-cluster breathing; above the bloom threshold only at the crest of the pulse.
 */
export function createGlowMushroomMaterial(part = 'cap') {
  const isCap = part === 'cap';
  const mat = new THREE.MeshToonNodeMaterial({ color: isCap ? 0x1f4d52 : 0x8fa9a6, gradientMap: TOON_GRADIENT });
  const phase = float(instanceIndex).mul(2.39);
  const breathe = sin(time.mul(0.55).add(phase)).mul(0.5).add(0.5).mul(0.7).add(0.45);
  const viewDirW = normalize(cameraPosition.sub(positionWorld));
  const fres = pow(dot(normalWorld, viewDirW).abs().oneMinus(), float(2.0));
  // Gills (cap underside) and the cap rim carry the light; the cap top stays dark and matte
  const gills = smoothstep(0.1, -0.7, normalWorld.y);
  const glowCol = color(0x4fe3cf);
  mat.emissiveNode = isCap
    ? glowCol.mul(gills.mul(1.15).add(fres.mul(0.55)).add(0.06)).mul(breathe)
    : glowCol.mul(smoothstep(0.05, 0.22, positionLocal.y).mul(0.32).add(0.04)).mul(breathe);
  return mat;
}

/** Soft additive light pool on the ground under a glowing mushroom cluster (fake bounce). */
export function createGlowPoolMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const phase = float(instanceIndex).mul(2.39);
  const breathe = sin(time.mul(0.55).add(phase)).mul(0.5).add(0.5);
  const d = length(uv().sub(0.5)).mul(2.0);
  const falloff = exp(d.mul(d).mul(-4.0)).mul(smoothstep(1.0, 0.7, d));
  mat.colorNode = color(0x37c9b8).mul(falloff).mul(breathe.mul(0.35).add(0.3)).mul(0.5);
  return mat;
}

/** GPU-animated glowing forest firefly material (used by InstancedMesh with per-instance colors). */
export function createFireflyMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    fog: false,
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
