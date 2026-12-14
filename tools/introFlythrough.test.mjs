import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import {
  INTRO_BEATS,
  INTRO_DURATION,
  IntroFlythrough,
  buildCameraTrack,
  resolveLandmarks,
  sampleFlythrough,
  sampleTimedSpline,
  shouldBypassIntro,
} from '../src/introFlythrough.js';
import { CAULDRON, HOME, PORTAL, STONE_SPOTS } from '../shared/level.js';
import { BASE } from '../shared/physics.js';

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('shouldBypassIntro skips automatically for QA, bench, nointro, midnight, and webdriver unless ?intro=1', () => {
  assert.equal(shouldBypassIntro(''), false);
  assert.equal(shouldBypassIntro('?offline=1'), false);
  assert.equal(shouldBypassIntro('?room=abc'), false);

  assert.equal(shouldBypassIntro('?qa=1'), true);
  assert.equal(shouldBypassIntro('?bench=1'), true);
  assert.equal(shouldBypassIntro('?nointro=1'), true);
  assert.equal(shouldBypassIntro('?intro=0'), true);
  assert.equal(shouldBypassIntro('?intro=false'), true);
  assert.equal(shouldBypassIntro('?flythrough=0'), true);
  assert.equal(shouldBypassIntro('?midnight=1'), true);

  assert.equal(shouldBypassIntro('?offline=1', { webdriver: true }), true);
  assert.equal(shouldBypassIntro('?room=bench123', { webdriver: true }), true);

  // Explicit opt-in overrides webdriver so headless Playwright verification runs the real flow
  assert.equal(shouldBypassIntro('?offline=1&intro=1', { webdriver: true }), false);
  assert.equal(shouldBypassIntro('?flythrough=1', { webdriver: true }), false);
});

test('resolveLandmarks derives every landmark dynamically from level & live scene inputs', () => {
  const customPortal = {
    x: 4,
    z: -14,
    sockets: [
      [1, 1.5, -13.8],
      [4, 7.0, -13.5],
      [7, 1.5, -13.8],
    ],
  };
  const customSpawn = [1.5, 0.2, 6.4];
  const customCauldron = [0.5, 0, -0.5];
  const landmarks = resolveLandmarks({
    portal: customPortal,
    cauldron: customCauldron,
    brewSurface: 1.15,
    spawn: customSpawn,
    eyeHeight: 1.3,
    groundElevation: () => 0.4,
  });

  assert.equal(landmarks.portal.x, 4);
  assert.equal(landmarks.portal.z, -14);
  assert.deepEqual(landmarks.spectre.pos, [4, 0.4, -22.2]);
  assert.deepEqual(landmarks.cauldron, [0.5, 1.15, -0.5]);
  assert.ok(dist3(landmarks.spawnEye, [1.5, 1.5, 6.4]) < 1e-9);
  assert.ok(dist3(landmarks.spawnLook, [1.5, 1.5, -1.6]) < 1e-9);

  // Default level coordinates match shared/level.js exactly
  const defaults = resolveLandmarks();
  assert.equal(defaults.portal.x, PORTAL.x);
  assert.equal(defaults.portal.z, PORTAL.z);
  assert.deepEqual(defaults.island.stone, STONE_SPOTS[0].stone);
  assert.deepEqual(defaults.ledge.stone, STONE_SPOTS[1].stone);
  assert.deepEqual(defaults.burrow.stone, STONE_SPOTS[2].stone);
  assert.equal(defaults.cauldron[0], CAULDRON[0]);
  assert.equal(defaults.cauldron[2], CAULDRON[2]);
  assert.deepEqual(defaults.spawnEye, [HOME[0], HOME[1] + BASE.eye, HOME[2]]);
});

test('timeline progresses cleanly through all 4 beats + handoff with exact captions and continuity', () => {
  assert.equal(INTRO_BEATS.length, 5);
  assert.ok(INTRO_DURATION >= 8.0 && INTRO_DURATION <= 9.5, `expected 8-9s duration, got ${INTRO_DURATION}`);

  const track = buildCameraTrack(resolveLandmarks());

  const b1 = sampleFlythrough(track, 0.9);
  assert.equal(b1.beat.id, 'spectre');
  assert.equal(b1.caption, 'Before Midnight, the Spectre Awakens');
  assert.equal(b1.poseSpectre, true);
  assert.equal(b1.letterboxOpen, true);
  assert.equal(b1.done, false);

  const b2 = sampleFlythrough(track, 2.5);
  assert.equal(b2.beat.id, 'portal');
  assert.equal(b2.caption, 'Restore the Stone Portal');
  assert.equal(b2.poseSpectre, false);
  assert.ok(dist3(b2.lookAt, track.landmarks.portal.center) < 0.05);

  const b3 = sampleFlythrough(track, 4.75);
  assert.equal(b3.beat.id, 'runestones');
  assert.equal(b3.caption, '3 Runestones Hidden Behind Potion Trials');
  assert.equal(b3.poseSpectre, false);

  const b4 = sampleFlythrough(track, 6.55);
  assert.equal(b4.beat.id, 'ingredients');
  assert.equal(b4.caption, 'Forage Ingredients · Brew Blind');
  assert.ok(dist3(b4.lookAt, track.landmarks.ingredients.focus) < 0.1);

  const handoffMid = sampleFlythrough(track, 8.4);
  assert.equal(handoffMid.beat.id, 'handoff');
  assert.equal(handoffMid.caption, '');
  assert.equal(handoffMid.letterboxOpen, false);
  assert.ok(handoffMid.handoffBlend > 0.4 && handoffMid.handoffBlend < 0.6);

  // Verify continuity across Beats 2 -> 3 -> 4 -> Handoff (no teleport snaps at 60 FPS)
  let prev = sampleFlythrough(track, 1.85);
  for (let t = 1.85 + 1 / 60; t <= INTRO_DURATION; t += 1 / 60) {
    const cur = sampleFlythrough(track, t);
    for (const v of [...cur.position, ...cur.lookAt, cur.fov]) {
      assert.ok(Number.isFinite(v), `non-finite value at t=${t}`);
    }
    const stepDist = dist3(prev.position, cur.position);
    assert.ok(stepDist < 1.2, `unexpected jump of ${stepDist.toFixed(2)}m at t=${t.toFixed(2)}`);
    prev = cur;
  }

  // Final handoff lands directly on exact Spawn POV
  const end = sampleFlythrough(track, INTRO_DURATION);
  assert.equal(end.done, true);
  assert.ok(dist3(end.position, track.spawnEye) < 1e-4);
  assert.ok(dist3(end.lookAt, track.spawnLook) < 1e-4);
  assert.ok(Math.abs(end.fov - 75) < 1e-4);
});

test('sampleTimedSpline returns exact knot values at knot timestamps and handles edge cases', () => {
  const knots = [
    { t: 0, v: [0, 1, 2] },
    { t: 1, v: [10, 5, -2] },
    { t: 2, v: [20, 2, -6] },
  ];
  assert.deepEqual(sampleTimedSpline(knots, -1), [0, 1, 2]);
  assert.deepEqual(sampleTimedSpline(knots, 0), [0, 1, 2]);
  assert.deepEqual(sampleTimedSpline(knots, 1), [10, 5, -2]);
  assert.deepEqual(sampleTimedSpline(knots, 2), [20, 2, -6]);
  assert.deepEqual(sampleTimedSpline(knots, 5), [20, 2, -6]);
});

test('IntroFlythrough poses spectre only during Beat 1, restores cleanly, and hands off smoothly to Spawn POV', () => {
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.03, 300);
  camera.rotation.order = 'YXZ';
  const player = new THREE.Group();
  player.position.set(HOME[0], HOME[1], HOME[2]);

  const spectreMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  spectreMesh.castShadow = false;
  const spectreRoot = new THREE.Group();
  spectreRoot.add(spectreMesh);
  spectreRoot.visible = false;
  spectreRoot.position.set(0, 0, -40);
  spectreRoot.scale.setScalar(3);
  const spectre = {
    root: spectreRoot,
    meshes: [spectreMesh],
    shadows: false,
    active: false,
    head: null,
  };

  let started = 0;
  let completed = null;
  const intro = new IntroFlythrough({
    camera,
    player,
    spectre,
    onStart: () => started++,
    onComplete: (info) => (completed = info),
  });

  assert.equal(intro.start(), true);
  assert.equal(started, 1);
  assert.equal(intro.active, true);
  assert.equal(intro.posingSpectre, true);
  assert.equal(spectreRoot.visible, true);
  assert.equal(spectreMesh.castShadow, true);

  // Advance past Beat 1 into Beat 2: spectre must be cleanly restored to its pre-flythrough state!
  intro.seek(2.0);
  assert.equal(intro.posingSpectre, false);
  assert.equal(spectreRoot.visible, false);
  assert.equal(spectreRoot.position.z, -40);
  assert.equal(spectreRoot.scale.x, 3);
  assert.equal(spectreMesh.castShadow, false);

  // Step frame-by-frame through the rest of the timeline until natural completion
  for (let i = 0; i < 450 && intro.active; i++) {
    intro.update(1 / 60);
  }
  assert.equal(intro.active, false);
  assert.deepEqual(completed, { skipped: false, lockPointer: false });
  assert.ok(camera.position.distanceTo(new THREE.Vector3(HOME[0], HOME[1] + BASE.eye, HOME[2])) < 1e-4);
  assert.ok(Math.abs(camera.rotation.x) < 1e-4);
  assert.ok(Math.abs(camera.rotation.y) < 1e-4);
  assert.ok(Math.abs(camera.rotation.z) < 1e-4);
  assert.equal(camera.fov, 75);
});

test('IntroFlythrough.skip restores spectre mid-Beat-1, resets camera to spawn POV, and fires onComplete once', () => {
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.03, 300);
  camera.rotation.order = 'YXZ';
  const player = new THREE.Group();
  player.position.set(1, 0, 5);

  const spectreRoot = new THREE.Group();
  spectreRoot.visible = false;
  spectreRoot.position.set(2, 0, -38);
  spectreRoot.scale.setScalar(2.8);
  const spectre = { root: spectreRoot, meshes: [], shadows: false, active: false, head: null };

  const completions = [];
  const intro = new IntroFlythrough({
    camera,
    player,
    spectre,
    onComplete: (info) => completions.push(info),
  });

  intro.start();
  intro.update(0.4); // mid Beat 1 while spectre is posed
  assert.equal(spectreRoot.visible, true);

  assert.equal(intro.skip({ lockPointer: true }), true);
  assert.equal(intro.skip({ lockPointer: true }), false); // idempotent
  assert.equal(intro.active, false);
  assert.equal(intro.posingSpectre, false);
  assert.equal(spectreRoot.visible, false);
  assert.equal(spectreRoot.position.z, -38);
  assert.equal(spectreRoot.scale.x, 2.8);
  assert.deepEqual(completions, [{ skipped: true, lockPointer: true }]);
  assert.ok(camera.position.distanceTo(new THREE.Vector3(1, BASE.eye, 5)) < 1e-4);
  assert.equal(camera.fov, 75);
});
