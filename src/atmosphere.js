import * as THREE from 'three/webgpu';
import { CAULDRON } from '../shared/level.js';
import { createNightSkyDome, MOON_DIR } from './materials.js';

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
const SHADOW_PCF_RADIUS = 2.0; // PCF Vogel-disk radius, in texels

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
  scene.fog = new THREE.Fog(0x1a3158, 15, 62);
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

  // 5. Reactive brew glow over the cauldron mouth (tints to the current brew colour)
  const brewGlow = new THREE.PointLight(0x9b72ff, 1.7, 7.5, 1.5);
  brewGlow.position.set(CAULDRON[0], 1.58, CAULDRON[2]);
  scene.add(brewGlow);

  const snapped = new THREE.Vector3();
  const brewWarmWhite = new THREE.Color(0xfff4dd);

  /** Per-frame update: texel-snapped moonlight tracking + organic campfire flicker & brew glow. */
  function update(elapsedSec, playerPos, lab) {
    const snapStep = SHADOW_TEXEL * 4;
    snapped.set(Math.round(playerPos.x / snapStep) * snapStep, 0, Math.round(playerPos.z / snapStep) * snapStep);
    moon.target.position.copy(snapped);
    moon.position.copy(snapped).add(MOON_OFFSET);
    moon.target.updateMatrixWorld();

    sky.position.set(playerPos.x, 0, playerPos.z);

    const fireWave = Math.sin(elapsedSec * 6.8) * 0.42 + Math.sin(elapsedSec * 12.7) * 0.24 + Math.sin(elapsedSec * 19.3) * 0.12;
    hearth.intensity = 6.8 + fireWave;
    hearth.color.copy(hearthAmber).lerp(hearthGold, THREE.MathUtils.clamp(0.5 + fireWave * 0.55, 0, 1));
    hearth.position.set(
      CAULDRON[0] + Math.sin(elapsedSec * 9.1) * 0.045,
      1.18 + Math.sin(elapsedSec * 13.4) * 0.035,
      CAULDRON[2] + Math.cos(elapsedSec * 8.3) * 0.045
    );

    if (lab?.brew?.colour) {
      brewGlow.color.copy(lab.brew.colour.value).lerp(brewWarmWhite, 0.2);
      const swirlBoost = lab.brew.swirl?.value ?? 0;
      const murkBoost = lab.brew.murk?.value ?? 0;
      brewGlow.intensity = 1.55 + murkBoost * 0.55 + swirlBoost * 0.8 + Math.sin(elapsedSec * 3.1) * 0.12;
    }
  }

  return { sun: moon, update };
}
