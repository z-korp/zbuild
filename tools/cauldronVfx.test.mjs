import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { CauldronVfx } from '../src/cauldronVfx.js';
import { CAULDRON } from '../shared/level.js';
import { addHearthFire } from '../src/hearthFire.js';

test('CauldronVfx mounts all TSL/GPU layers, cleans legacy cauldron sprites, and stays NaN-free', () => {
  const scene = new THREE.Scene();

  // Simulate legacy unnamed campfire beacon sprite over cauldron + a distant named sprite that must survive
  const legacySprite = new THREE.Sprite(new THREE.SpriteNodeMaterial());
  legacySprite.position.set(CAULDRON[0] + 0.1, 1.4, CAULDRON[2] - 0.1);
  scene.add(legacySprite);

  const keepSprite = new THREE.Sprite(new THREE.SpriteNodeMaterial());
  keepSprite.name = 'keep_me';
  keepSprite.position.set(CAULDRON[0], 1.4, CAULDRON[2]);
  scene.add(keepSprite);

  const farSprite = new THREE.Sprite(new THREE.SpriteNodeMaterial());
  farSprite.position.set(CAULDRON[0] + 6, 1.4, CAULDRON[2]);
  scene.add(farSprite);

  const vfx = new CauldronVfx(scene, null);

  assert.equal(legacySprite.parent, null, 'legacy unnamed cauldron beacon sprite should be detached');
  assert.equal(keepSprite.parent, scene, 'named sprites near cauldron must be preserved');
  assert.equal(farSprite.parent, scene, 'distant sprites must be preserved');

  const expectedLayers = [
    'cauldron_steam_billows',
    'cauldron_surface_bubbles',
    'cauldron_bubble_rings',
    'cauldron_splash_droplets',
    'cauldron_potion_sparks',
    'cauldron_rim_glow',
    'cauldron_mouth_glow',
    'cauldron_ground_glow',
    'cauldron_burst_particles',
    'cauldron_burst_ring',
    'cauldron_burst_ring_echo',
    'cauldron_burst_spire',
    'cauldron_splash_ring',
  ];
  const names = new Set(vfx.root.children.map((c) => c.name));
  assert.ok(!names.has('cauldron_steam_ribbons'), 'curling smoke ribbons should stay removed');
  assert.ok(!names.has('cauldron_colored_wisps'), 'round glowing wisps should stay removed');
  for (const name of expectedLayers) {
    assert.ok(names.has(name), `missing layer: ${name}`);
  }

  // Step through idle -> pour splash -> brewing -> stirring -> potion complete burst
  const idleCol = new THREE.Color(0x5e4b7a);
  const brewCol = new THREE.Color(0x38d8c8);

  vfx.update(0.016, idleCol, 0, 0);
  const idleIntensity = vfx.rimLight.intensity;
  assert.ok(Number.isFinite(idleIntensity) && idleIntensity > 0);

  vfx.triggerSplash(0x2d9cff);
  assert.equal(vfx.uSplashId.value, 1);
  vfx.update(0.016, brewCol, 0.67, 0);
  const splashIntensity = vfx.rimLight.intensity;
  assert.ok(splashIntensity > idleIntensity, 'rimLight should intensify on splash & brewing');

  vfx.update(0.016, brewCol, 1.0, 0.9);
  assert.ok(vfx.uSwirlPhase.value > 0);

  vfx.triggerBrewComplete(0x38d8c8);
  assert.equal(vfx.uBurstId.value, 1);
  vfx.update(0.016, brewCol, 1.0, 1.0);
  assert.ok(vfx.uBurst.value > 0.85, 'burst envelope should peak right after triggerBrewComplete');
  assert.ok(vfx.rimLight.intensity > splashIntensity, 'rimLight should flash on potion complete');

  // Verify smooth decay over 2 seconds with zero NaNs
  for (let i = 0; i < 120; i++) vfx.update(1 / 60, brewCol, 0, 0);
  assert.ok(Number.isFinite(vfx.rimLight.intensity));
  assert.ok(vfx.uBurst.value < 0.02, 'burst envelope should decay smoothly');
  assert.ok(Number.isFinite(vfx.uSteamTime.value) && Number.isFinite(vfx.uBubbleTime.value));
});

test('addHearthFire mounts flames, heat glow, embers and ground glow at the pit', () => {
  const scene = new THREE.Scene();
  const fire = addHearthFire(scene, CAULDRON);
  assert.equal(fire.parent, scene);
  assert.equal(fire.position.x, CAULDRON[0]);
  assert.equal(fire.position.z, CAULDRON[2]);
  const names = fire.children.map((c) => c.name).sort();
  assert.deepEqual(names, ['hearth_embers', 'hearth_flames', 'hearth_ground_glow', 'hearth_heat_glow']);
  const flames = fire.getObjectByName('hearth_flames');
  assert.ok(flames.isInstancedMesh && flames.count >= 8, 'flames are one instanced draw call');
  assert.ok(flames.material.alphaTest > 0, 'flame toon bands are alpha-tested, not blended');
});
