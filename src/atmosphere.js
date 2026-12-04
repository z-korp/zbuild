import * as THREE from 'three/webgpu';
import { CAULDRON, PIT, EXIT, LEDGE } from '../shared/level.js';
import { createSkyDome } from './materials.js';

// Bright, warm Peak-style sunlit workshop lighting rig:
// - Crisp golden afternoon skylight + bright airy sandstone bounce (never muddy dark purple)
// - Tight, texel-snapped soft shadows with high normalBias to prevent shadow acne
// - Balanced local practical lights (hearth, live brew, candles, lanterns, acid pit, exit portal)

const SUN_OFFSET = new THREE.Vector3(4.2, 22.0, 8.5);
const SHADOW_EXTENT = 14; // tight 28m x 28m frustum @ 2048^2 (~1.3 cm/texel)
const SHADOW_MAP_SIZE = 2048;

/**
 * Configure renderer tone mapping / colour management and populate `scene` with the full
 * lighting & atmosphere rig. Returns `{ sun, update(timeSec, playerPos, lab) }`.
 */
export function setupAtmosphere(renderer, scene, playerBodyLayer = 1) {
  // Khronos Neutral preserves Peak's vibrant hues with smooth highlight roll-off (no blown-out spots)
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.02;

  // Bright Peak afternoon sky dome + subtle airy daylight depth mist
  scene.background = new THREE.Color(0x88bce8);
  scene.fog = new THREE.Fog(0xbfd4ea, 32, 98);
  const sky = createSkyDome();
  scene.add(sky);

  // 1. Luminous Hemisphere ambient fill: sunlit cream sky above, warm sandstone bounce below
  const hemi = new THREE.HemisphereLight(0xfff8ed, 0xbdb0a2, 1.35);
  scene.add(hemi);

  // 2. Primary key light: warm golden afternoon sun pouring down between the timber trusses
  const sun = new THREE.DirectionalLight(0xfff0d4, 1.65);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.048;
  sun.shadow.radius = 3.0;
  Object.assign(sun.shadow.camera, {
    left: -SHADOW_EXTENT,
    right: SHADOW_EXTENT,
    top: SHADOW_EXTENT,
    bottom: -SHADOW_EXTENT,
    near: 2,
    far: 52,
  });
  sun.shadow.camera.layers.enable(playerBodyLayer);
  sun.position.copy(SUN_OFFSET);
  scene.add(sun, sun.target);

  // 3. Cool airy sky-bounce fill light from the opposite quadrant so shadow faces stay colourful & crisp
  const skyFill = new THREE.DirectionalLight(0xb8daff, 0.65);
  skyFill.position.set(-8, 12, -10);
  scene.add(skyFill);

  // 4. Local practical workshop lights (gentle, natural, zero blown-out hotspots on bright flagstones)
  const hearth = new THREE.PointLight(0xff7f2a, 0.72, 6.2, 1.8);
  hearth.position.set(CAULDRON[0], 0.54, CAULDRON[2] + 0.92);
  scene.add(hearth);

  const hearthBack = new THREE.PointLight(0xff7f2a, 0.55, 5.2, 1.8);
  hearthBack.position.set(CAULDRON[0], 0.54, CAULDRON[2] - 0.92);
  scene.add(hearthBack);

  // Reactive brew glow right over the cauldron mouth (tints smoothly to the current brew colour)
  const brewGlow = new THREE.PointLight(0x9b72ff, 1.0, 4.5, 1.6);
  brewGlow.position.set(CAULDRON[0], 1.52, CAULDRON[2]);
  scene.add(brewGlow);

  // Worktable candles warm pool (west)
  const candleLight = new THREE.PointLight(0xffbe66, 1.2, 5.8, 1.7);
  candleLight.position.set(-4.05, 1.22, 1.04);
  scene.add(candleLight);

  // East lanterns warm pool
  const lanternLight = new THREE.PointLight(0xffc069, 1.3, 6.2, 1.7);
  lanternLight.position.set(3.85, 1.3, 0.98);
  scene.add(lanternLight);

  // Acid pit toxic emerald underglow (casts vivid green bounce on the stone rim & high ledge)
  const acidZ = (PIT.minZ + PIT.maxZ) / 2;
  const acidGlow = new THREE.PointLight(0x5eff2e, 2.5, 9.5, 1.55);
  acidGlow.position.set(0, 0.55, acidZ);
  scene.add(acidGlow);

  // Exit portal golden arcane beacon (pulls the eye through the tunnel toward the finish)
  const exitZ = (EXIT.minZ + EXIT.maxZ) / 2;
  const portalGlow = new THREE.PointLight(0xffd24a, 3.3, 12.5, 1.45);
  portalGlow.position.set(0, LEDGE.max[1] + 2.1, exitZ + 0.6);
  scene.add(portalGlow);

  const texelSize = (SHADOW_EXTENT * 2) / SHADOW_MAP_SIZE;
  const snapped = new THREE.Vector3();

  /** Per-frame update: shadow-snapped sun tracking + subtle organic light flicker & brew glow. */
  function update(elapsedSec, playerPos, lab) {
    const snapStep = texelSize * 8;
    snapped.set(
      Math.round(playerPos.x / snapStep) * snapStep,
      0,
      Math.round(playerPos.z / snapStep) * snapStep
    );
    sun.target.position.copy(snapped);
    sun.position.copy(snapped).add(SUN_OFFSET);
    sun.target.updateMatrixWorld();

    sky.position.set(playerPos.x, 0, playerPos.z);

    const fireWave = Math.sin(elapsedSec * 7.0) * 0.08 + Math.sin(elapsedSec * 12.7) * 0.05;
    hearth.intensity = 0.72 + fireWave;
    hearthBack.intensity = 0.55 + fireWave * 0.6;

    candleLight.intensity = 1.2 + Math.sin(elapsedSec * 5.6 + 1.2) * 0.1;
    lanternLight.intensity = 1.3 + Math.sin(elapsedSec * 4.3 + 2.7) * 0.08;
    acidGlow.intensity = 2.5 + Math.sin(elapsedSec * 2.4) * 0.22;
    portalGlow.intensity = 3.3 + Math.sin(elapsedSec * 2.8) * 0.3;

    if (lab?.brew?.colour) {
      brewGlow.color.copy(lab.brew.colour.value).lerp(new THREE.Color(0xfff4dd), 0.22);
      const swirlBoost = lab.brew.swirl?.value ?? 0;
      const murkBoost = lab.brew.murk?.value ?? 0;
      brewGlow.intensity = 0.95 + murkBoost * 0.4 + swirlBoost * 0.55 + Math.sin(elapsedSec * 3.1) * 0.08;
    }
  }

  return { sun, update };
}
