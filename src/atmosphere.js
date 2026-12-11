import * as THREE from 'three/webgpu';
import { Fn, uniform, output, vec4, vec3, float, mix, dot, smoothstep, exp, max, positionWorld, positionView, cameraPosition, length, color } from 'three/tsl';
import { CAULDRON } from '../shared/level.js';
import { createNightSkyDome, MOON_DIR } from './materials.js';
import { fx, hearthPulse, onToggle } from './beauty.js';

// Peak-style moonlit Night Forest lighting rig:
// - Crisp silver-blue full moonlight directional key (aligned with sky dome moon) with
//   2048² texel-snapped shadow map around the player, zero shadow acne
// - Readable moon-blue / forest-moss hemisphere fill so trees, trails & characters never turn muddy
// - Soft cool-teal fill rim from the opposite side to sculpt silhouettes cleanly
// - Strong warm amber campfire / cauldron point light at the clearing center acting as both
//   cozy sanctuary illumination and a warm visual beacon visible between the trees from afar
// - Reactive brew glow right above the cauldron mouth

const MOON_OFFSET = MOON_DIR.clone().multiplyScalar(28);
const SHADOW_EXTENT = 20; // 40 m x 40 m frustum around player @ 2048² (~1.95 cm/texel)
const SHADOW_MAP_SIZE = 2048;
const SHADOW_TEXEL = (SHADOW_EXTENT * 2) / SHADOW_MAP_SIZE; // world metres per shadow-map texel
const SHADOW_PCF_RADIUS = 1.5; // PCF Vogel-disk radius, in texels (softer edges, less IGN grain)

/** Smooth 1D value noise in [-1, 1] (organic flame flicker, no frame-to-frame jitter). */
function noise1(x) {
  const i = Math.floor(x);
  const f = x - i;
  const h = (n) => {
    const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const u = f * f * (3 - 2 * f);
  return (h(i) * (1 - u) + h(i + 1) * u) * 2 - 1;
}
const fbm1 = (x) => noise1(x) * 0.62 + noise1(x * 2.13 + 17.3) * 0.26 + noise1(x * 4.71 + 41.9) * 0.12;

/**
 * Midnight dread (0..1), raised by the game-over sequence (src/main.js): the fog closes in, dark
 * and cold, a few metres around the player. A uniform, so it never recompiles a material.
 */
export const dread = uniform(0);

/**
 * Scene fog. Legacy: linear range fog 15..62 m. Beauty: exponential aerial haze that fades the
 * far woods into the horizon sky colour and desaturates them, plus a thin ground mist that pools
 * in the first metre above the floor. `fx.fog` blends between both without recompiling.
 */
function createFogNode() {
  return Fn(() => {
    const toCam = positionWorld.sub(cameraPosition);
    const dist = length(toCam);
    const legacy = smoothstep(15, 62, positionView.z.negate());
    const legacyColour = color(0x1a3158);

    const aerial = float(1).sub(exp(dist.mul(-0.017))).mul(0.85);
    const height = max(positionWorld.y, 0);
    const groundMist = exp(height.mul(-3.2)).mul(smoothstep(5, 26, dist)).mul(0.26);
    const beauty = float(1).sub(float(1).sub(aerial).mul(float(1).sub(groundMist)));
    const hazeColour = mix(color(0x1b3359), color(0x2c4a74), groundMist.div(beauty.max(1e-3)).mul(0.8));

    const f = mix(legacy, beauty, fx.fog);
    const c = mix(legacyColour, hazeColour, fx.fog);
    // Aerial perspective: distant colours lose saturation before they reach the haze colour
    const luma = dot(output.rgb, vec3(0.2126, 0.7152, 0.0722));
    const desat = mix(output.rgb, vec3(luma), aerial.mul(0.4).mul(fx.fog));
    const night = vec4(mix(desat, c, f), output.a);
    // Midnight: a thick, dark violet haze from ~3 m, swallowing the clearing; light enough that
    // the black spectre stands out against it
    const wall = smoothstep(3, 16, dist).mul(dread).mul(0.92);
    return vec4(mix(night.rgb, color(0x2a2340), wall), output.a);
  })();
}

/**
 * Configure renderer tone mapping / colour management and populate `scene` with the
 * Night Forest lighting & atmosphere rig. Returns `{ sun, update(timeSec, playerPos, lab) }`.
 */
export function setupAtmosphere(renderer, scene, playerBodyLayer = 1) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.12;

  // Deep moonlit night indigo background + layered atmospheric mist separating pine depths
  scene.background = new THREE.Color(0x132546);
  scene.fogNode = createFogNode();
  const sky = createNightSkyDome(MOON_DIR);
  scene.add(sky);

  // 1. Hemisphere ambient: luminous moonlit sky-blue above, rich mossy forest floor below.
  //    Keeps Quaternius painted bark, trails & foliage cleanly readable everywhere at night.
  const hemi = new THREE.HemisphereLight(0x8ebaff, 0x335548, 1.22);
  scene.add(hemi);

  // 2. Key: crisp silver-blue full moonlight
  const moon = new THREE.DirectionalLight(0xd2e6ff, 1.85);
  moon.castShadow = true;
  moon.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  // Acne-free without peter-panning: PCF compares the receiver's depth against texels up to
  // `radius` (+ half a texel of rasterisation) away, where a slanted surface sits deeper by
  // distance * tan(angle). Pushing the lookup out along the normal by that same footprint
  // clears it at every angle (clearance n / cos vs error d * sin / cos, so n >= d), even under
  // this low, grazing moon. The normal offset only moves the receiver's lookup, never the
  // caster, so contact shadows stay attached; the depth bias stays tiny for the same reason.
  moon.shadow.radius = SHADOW_PCF_RADIUS;
  moon.shadow.normalBias = SHADOW_TEXEL * (SHADOW_PCF_RADIUS + 1.5);
  moon.shadow.bias = -0.0002;
  Object.assign(moon.shadow.camera, {
    left: -SHADOW_EXTENT,
    right: SHADOW_EXTENT,
    top: SHADOW_EXTENT,
    bottom: -SHADOW_EXTENT,
    near: 4,
    far: 70,
  });
  moon.shadow.camera.layers.enable(playerBodyLayer);
  moon.position.copy(MOON_OFFSET);
  scene.add(moon, moon.target);

  // 3. Soft cool-teal counter-fill so shadow sides of trees & boulders keep crisp Peak bands
  const rim = new THREE.DirectionalLight(0x6398cc, 0.55);
  rim.position.set(-MOON_OFFSET.x * 0.7, 9.0, -MOON_OFFSET.z * 0.7);
  scene.add(rim, rim.target);

  // 4. Warm amber campfire / cauldron hearth light (central sanctuary + long-range orientation glow)
  const hearth = new THREE.PointLight(0xff8a2b, 6.8, 25, 1.32);
  hearth.position.set(CAULDRON[0], 1.18, CAULDRON[2]);
  scene.add(hearth);
  const hearthAmber = new THREE.Color(0xff7820);
  const hearthGold = new THREE.Color(0xffa042);
  const hearthEmber = new THREE.Color(0xff6a1c);
  let beautyLight = false;
  onToggle('light', (on) => {
    beautyLight = on;
    // Beauty: warmer, wider pool with physical falloff so the clearing reads as the focal point
    hearth.distance = on ? 28 : 25;
    hearth.decay = on ? 1.9 : 1.32;
    if (!on) hearthPulse.value = 1;
  });

  // 5. Reactive brew glow over the cauldron mouth (tints to the current brew colour)
  const brewGlow = new THREE.PointLight(0x9b72ff, 1.7, 7.5, 1.5);
  brewGlow.position.set(CAULDRON[0], 1.58, CAULDRON[2]);
  scene.add(brewGlow);

  const snapped = new THREE.Vector3();
  const brewWarmWhite = new THREE.Color(0xfff4dd);

  const brewTint = new THREE.Color();
  /**
   * Beauty cauldron light: slow breathing + faster licks from layered value noise (never per-frame
   * random), colour drifting ember to gold with the flame, a light tint of the current brew, and
   * a small wander of the light source. Fake hearth bounce in materials follows `hearthPulse`.
   */
  function updateBeautyHearth(t, lab) {
    const slow = fbm1(t * 0.9);
    const lick = fbm1(t * 5.3 + 8.1);
    const pulse = 1 + slow * 0.1 + lick * 0.075;
    hearthPulse.value = pulse;
    hearth.intensity = 9.5 * pulse;
    hearth.color.copy(hearthEmber).lerp(hearthGold, THREE.MathUtils.clamp(0.45 + slow * 0.35 + lick * 0.3, 0, 1));
    if (lab?.brew?.colour) {
      brewTint.copy(lab.brew.colour.value);
      hearth.color.lerp(brewTint, 0.06);
    }
    hearth.position.set(
      CAULDRON[0] + fbm1(t * 1.7 + 3.3) * 0.06,
      1.22 + lick * 0.04,
      CAULDRON[2] + fbm1(t * 1.5 + 9.7) * 0.06
    );
  }

  /** Per-frame update: texel-snapped moonlight tracking + organic campfire flicker & brew glow. */
  function update(elapsedSec, playerPos, lab) {
    const snapStep = SHADOW_TEXEL * 4;
    snapped.set(Math.round(playerPos.x / snapStep) * snapStep, 0, Math.round(playerPos.z / snapStep) * snapStep);
    moon.target.position.copy(snapped);
    moon.position.copy(snapped).add(MOON_OFFSET);
    moon.target.updateMatrixWorld();

    sky.position.set(playerPos.x, 0, playerPos.z);

    if (beautyLight) updateBeautyHearth(elapsedSec, lab);
    else {
      const fireWave = Math.sin(elapsedSec * 6.8) * 0.42 + Math.sin(elapsedSec * 12.7) * 0.24 + Math.sin(elapsedSec * 19.3) * 0.12;
      hearth.intensity = 6.8 + fireWave;
      hearth.color.copy(hearthAmber).lerp(hearthGold, THREE.MathUtils.clamp(0.5 + fireWave * 0.55, 0, 1));
      hearth.position.set(
        CAULDRON[0] + Math.sin(elapsedSec * 9.1) * 0.045,
        1.18 + Math.sin(elapsedSec * 13.4) * 0.035,
        CAULDRON[2] + Math.cos(elapsedSec * 8.3) * 0.045
      );
    }

    if (lab?.brew?.colour) {
      brewGlow.color.copy(lab.brew.colour.value).lerp(brewWarmWhite, 0.2);
      const swirlBoost = lab.brew.swirl?.value ?? 0;
      const murkBoost = lab.brew.murk?.value ?? 0;
      brewGlow.intensity = 1.55 + murkBoost * 0.55 + swirlBoost * 0.8 + Math.sin(elapsedSec * 3.1) * 0.12;
    }
  }

  return { sun: moon, update };
}
