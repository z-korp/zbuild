import * as THREE from 'three/webgpu';
import { CAULDRON, PIT, EXIT, LEDGE } from '../shared/level.js';
import { createSkyDome } from './materials.js';

// Workshop lighting rig, sky dome, subtle atmospheric fog, shadow-snapped key sun,
// and gently flickering local warm/magical point lights for a cohesive Peak aesthetic.

const SUN_OFFSET = new THREE.Vector3(7.5, 17.5, 6.5);
const SHADOW_EXTENT = 16; // half-size of orthographic frustum (32m x 32m covers lab + nearby obstacles)
const SHADOW_MAP_SIZE = 2048;

/**
 * Configure renderer tone mapping / colour management and populate `scene` with the full
 * lighting & atmosphere rig. Returns `{ sun, update(timeSec, playerPos, lab) }`.
 */
export function setupAtmosphere(renderer, scene, playerBodyLayer = 1) {
  // Colour management & Khronos Neutral tone mapping preserve Peak's vibrant hues without pastel desaturation
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.04;

  // Atmospheric backdrop: dusk-warm horizon sky dome + gentle depth fog
  scene.background = new THREE.Color(0x463d63);
  scene.fog = new THREE.Fog(0x483f62, 24, 74);
  const sky = createSkyDome();
  scene.add(sky);

  // 1. Hemisphere ambient fill: warm golden skylight above, rich twilight-plum bounce below
  const hemi = new THREE.HemisphereLight(0xffe8c8, 0x4c4266, 1.15);
  scene.add(hemi);

  // 2. Primary key light (warm golden sun streaming into the tall alchemist tower)
  const sun = new THREE.DirectionalLight(0xffdfa8, 2.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.038;
  sun.shadow.radius = 2.4;
  Object.assign(sun.shadow.camera, {
    left: -SHADOW_EXTENT,
    right: SHADOW_EXTENT,
    top: SHADOW_EXTENT,
    bottom: -SHADOW_EXTENT,
    near: 1,
    far: 55,
  });
  sun.shadow.camera.layers.enable(playerBodyLayer);
  sun.position.copy(SUN_OFFSET);
  scene.add(sun, sun.target);

  // 3. Soft cool rim/back fill light so shadowed walls, pedestals and props stay crisp & readable
  const rimFill = new THREE.DirectionalLight(0xa3c1ff, 0.5);
  rimFill.position.set(-9, 10, -14);
  scene.add(rimFill);

  // 4. Local practical workshop lights
  // Hearth fire under the cauldron (warm amber, offset clear of the iron belly for an even firelight wash)
  const hearth = new THREE.PointLight(0xff7a26, 2.0, 9.0, 1.65);
  hearth.position.set(CAULDRON[0], 0.34, CAULDRON[2] + 0.96);
  scene.add(hearth);

  // Soft hearth bounce on the far side of the cauldron
  const hearthBack = new THREE.PointLight(0xff7a26, 1.45, 7.2, 1.75);
  hearthBack.position.set(CAULDRON[0], 0.34, CAULDRON[2] - 0.96);
  scene.add(hearthBack);

  // Reactive brew glow right over the cauldron mouth (tints with the current potion colour)
  const brewGlow = new THREE.PointLight(0x9b72ff, 1.25, 4.8, 1.6);
  brewGlow.position.set(CAULDRON[0], 1.5, CAULDRON[2]);
  scene.add(brewGlow);

  // Worktable candlelight (west side, lighting grimoire/skull/scroll + nearby pedestals)
  const candleLight = new THREE.PointLight(0xffad47, 1.9, 7.2, 1.7);
  candleLight.position.set(-4.15, 1.22, 0.95);
  scene.add(candleLight);

  // East lanterns warm pool (lighting barrels/crates + Phoenix Feather / Black Salt pedestals)
  const lanternLight = new THREE.PointLight(0xffb54c, 2.0, 7.5, 1.7);
  lanternLight.position.set(3.8, 1.28, 0.95);
  scene.add(lanternLight);

  // Warm sconce fill near the arched back door, bookcases and rug
  const entryWarm = new THREE.PointLight(0xffbe73, 1.8, 10.5, 1.6);
  entryWarm.position.set(0, 3.2, 10.2);
  scene.add(entryWarm);

  // Acid pit toxic emerald underglow (spills green bounce on the stone rim and high ledge)
  const acidZ = (PIT.minZ + PIT.maxZ) / 2;
  const acidGlow = new THREE.PointLight(0x6eff2a, 2.9, 10.5, 1.55);
  acidGlow.position.set(0, 0.55, acidZ);
  scene.add(acidGlow);

  // Exit portal golden arcane beacon (pulls the eye through the tunnel toward the finish)
  const exitZ = (EXIT.minZ + EXIT.maxZ) / 2;
  const portalGlow = new THREE.PointLight(0xffd04a, 4.2, 13.0, 1.45);
  portalGlow.position.set(0, LEDGE.max[1] + 2.1, exitZ + 0.6);
  scene.add(portalGlow);

  const texelSize = (SHADOW_EXTENT * 2) / SHADOW_MAP_SIZE;
  const snapped = new THREE.Vector3();

  /** Per-frame update: shadow-snapped sun tracking + gentle organic light flicker & brew glow. */
  function update(elapsedSec, playerPos, lab) {
    // Snap shadow target to coarse texel increments to prevent shadow swimming while walking
    const snapStep = texelSize * 8;
    snapped.set(
      Math.round(playerPos.x / snapStep) * snapStep,
      0,
      Math.round(playerPos.z / snapStep) * snapStep
    );
    sun.target.position.copy(snapped);
    sun.position.copy(snapped).add(SUN_OFFSET);
    sun.target.updateMatrixWorld();

    // Keep sky dome centred on the player horizontally so it never clips
    sky.position.set(playerPos.x, 0, playerPos.z);

    // Subtle cozy organic light flickers (low amplitude so it feels warm, never strobing)
    const fireWave = Math.sin(elapsedSec * 7.2) * 0.14 + Math.sin(elapsedSec * 13.1) * 0.08;
    hearth.intensity = 2.0 + fireWave;
    hearthBack.intensity = 1.45 + fireWave * 0.7;

    candleLight.intensity = 1.9 + Math.sin(elapsedSec * 5.6 + 1.2) * 0.14 + Math.sin(elapsedSec * 11.4) * 0.06;
    lanternLight.intensity = 2.0 + Math.sin(elapsedSec * 4.3 + 2.7) * 0.1;
    acidGlow.intensity = 2.9 + Math.sin(elapsedSec * 2.4) * 0.24;
    portalGlow.intensity = 4.2 + Math.sin(elapsedSec * 2.8) * 0.35;

    // Tint the cauldron overhead glow smoothly to match the brew's live colour & stirring energy
    if (lab?.brew?.colour) {
      brewGlow.color.copy(lab.brew.colour.value).lerp(new THREE.Color(0xfff0d4), 0.18);
      const swirlBoost = lab.brew.swirl?.value ?? 0;
      const murkBoost = lab.brew.murk?.value ?? 0;
      brewGlow.intensity = 1.1 + murkBoost * 0.45 + swirlBoost * 0.55 + Math.sin(elapsedSec * 3.1) * 0.1;
    }
  }

  return { sun, update };
}
