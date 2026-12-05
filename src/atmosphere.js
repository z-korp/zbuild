import * as THREE from 'three/webgpu';
import { CAULDRON, PIT, EXIT, LEDGE } from '../shared/level.js';
import { createSkyDome } from './materials.js';

// Peak-style sunlit workshop lighting rig (key / fill / bounce / rim):
// - Warm golden sun raking through the open roof: one crisp, readable shadow direction
// - Cool sky + warm ground hemisphere and a warm bounce: shadow sides stay coloured and legible
// - Cool rim from deep in the hall so silhouettes detach from the cream walls
// - 2048² texel-snapped shadow map in a tight frustum around the player, biased against acne
// - Minimal practical lights (hearth, brew, acid pit, exit portal)

// Late-afternoon sun from the east-south-east: long shadows that model the forms
const SUN_OFFSET = new THREE.Vector3(9.5, 17.0, 6.5);
const SHADOW_EXTENT = 12; // 24 m x 24 m frustum around the player @ 2048² (~1.17 cm/texel)
const SHADOW_MAP_SIZE = 2048;

/**
 * Configure renderer tone mapping / colour management and populate `scene` with the full
 * lighting & atmosphere rig. Returns `{ sun, update(timeSec, playerPos, lab) }`.
 */
export function setupAtmosphere(renderer, scene, playerBodyLayer = 1) {
  // Khronos Neutral keeps Peak's saturated hues with a smooth highlight roll-off
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;

  // Afternoon sky dome + airy depth mist
  scene.background = new THREE.Color(0x88bce8);
  scene.fog = new THREE.Fog(0xc9d9ea, 30, 95);
  const sky = createSkyDome();
  scene.add(sky);

  // 1. Ambient: cool sky blue from above, warm sandstone from below. Faces in shadow keep a clean
  //    blue-to-peach ramp instead of collapsing into a dark purple mush.
  const hemi = new THREE.HemisphereLight(0xd4e6ff, 0xf0c296, 1.2);
  scene.add(hemi);

  // 2. Key: warm golden sun
  const sun = new THREE.DirectionalLight(0xffe2b2, 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  // No acne on flutes, mouldings and pedestals: small depth bias + ~3 texel normal offset
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 2.0;
  Object.assign(sun.shadow.camera, {
    left: -SHADOW_EXTENT,
    right: SHADOW_EXTENT,
    top: SHADOW_EXTENT,
    bottom: -SHADOW_EXTENT,
    near: 4,
    far: 48,
  });
  sun.shadow.camera.layers.enable(playerBodyLayer);
  sun.position.copy(SUN_OFFSET);
  scene.add(sun, sun.target);

  // 3. Warm bounce: sunlight reflected off the flagstones back onto the shadow sides
  const bounce = new THREE.DirectionalLight(0xffc896, 0.6);
  bounce.position.set(-SUN_OFFSET.x, 3.0, -SUN_OFFSET.z);
  scene.add(bounce, bounce.target);

  // 4. Cool rim from deep in the hall (pit / portal side), detaches silhouettes from the walls
  const rim = new THREE.DirectionalLight(0xaed4ff, 0.8);
  rim.position.set(-3.5, 7.5, -14);
  scene.add(rim, rim.target);

  // 5. Local practical lights (only gameplay focal points: hearth, brew, acid pit, portal)
  const hearth = new THREE.PointLight(0xff7f2a, 1.4, 6.5, 1.7);
  hearth.position.set(CAULDRON[0], 0.56, CAULDRON[2] + 0.4);
  scene.add(hearth);

  // Reactive brew glow over the cauldron mouth (tints to the current brew colour)
  const brewGlow = new THREE.PointLight(0x9b72ff, 1.0, 4.5, 1.6);
  brewGlow.position.set(CAULDRON[0], 1.52, CAULDRON[2]);
  scene.add(brewGlow);

  // Acid pit: toxic green light rising out of the basin onto its walls and the ledge face
  const acidZ = (PIT.minZ + PIT.maxZ) / 2;
  const acidGlow = new THREE.PointLight(0x5eff2e, 3.2, 9.5, 1.5);
  acidGlow.position.set(0, 0.1, acidZ);
  scene.add(acidGlow);

  // Exit portal beacon (pulls the eye through the tunnel toward the finish)
  const exitZ = (EXIT.minZ + EXIT.maxZ) / 2;
  const portalGlow = new THREE.PointLight(0x7af0e6, 3.4, 11, 1.5);
  portalGlow.position.set(0, LEDGE.max[1] + 2.1, exitZ + 0.8);
  scene.add(portalGlow);

  const texelSize = (SHADOW_EXTENT * 2) / SHADOW_MAP_SIZE;
  const snapped = new THREE.Vector3();
  const brewWarmWhite = new THREE.Color(0xfff4dd);

  /** Per-frame update: texel-snapped sun tracking + organic light flicker & brew glow. */
  function update(elapsedSec, playerPos, lab) {
    // Snap the shadow frustum to whole texels so shadow edges never swim as the player moves
    const snapStep = texelSize * 4;
    snapped.set(Math.round(playerPos.x / snapStep) * snapStep, 0, Math.round(playerPos.z / snapStep) * snapStep);
    sun.target.position.copy(snapped);
    sun.position.copy(snapped).add(SUN_OFFSET);
    sun.target.updateMatrixWorld();

    sky.position.set(playerPos.x, 0, playerPos.z);

    const fireWave = Math.sin(elapsedSec * 7.0) * 0.1 + Math.sin(elapsedSec * 12.7) * 0.06;
    hearth.intensity = 1.4 + fireWave;
    acidGlow.intensity = 3.2 + Math.sin(elapsedSec * 2.4) * 0.3;
    portalGlow.intensity = 3.4 + Math.sin(elapsedSec * 2.8) * 0.35;

    if (lab?.brew?.colour) {
      brewGlow.color.copy(lab.brew.colour.value).lerp(brewWarmWhite, 0.22);
      const swirlBoost = lab.brew.swirl?.value ?? 0;
      const murkBoost = lab.brew.murk?.value ?? 0;
      brewGlow.intensity = 0.95 + murkBoost * 0.4 + swirlBoost * 0.55 + Math.sin(elapsedSec * 3.1) * 0.08;
    }
  }

  return { sun, update };
}
