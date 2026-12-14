import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ApprenticeKit, TP_ACTION, UPPER_BONE_RE } from '../src/apprentice.js';
import { MUSHY_GLB_URL } from '../src/mushy.js';

function loadGlb(path) {
  const buf = fs.readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.register((parser) => ({
    name: 'NODE_TEXTURE_STUB',
    loadTexture(textureIndex) {
      const def = parser.json.textures?.[textureIndex];
      const img = def ? parser.json.images?.[def.source] : null;
      const tex = new THREE.Texture();
      tex.flipY = false;
      tex.name = def?.name || img?.name || '';
      return Promise.resolve(tex);
    },
  }));
  return new Promise((res, rej) => loader.parse(ab, '', res, rej));
}

function quatAngleDeg(a, b) {
  const dot = Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w));
  return THREE.MathUtils.radToDeg(2 * Math.acos(dot));
}

function measureArmMotion(app, steps, stepFn) {
  const bones = {
    L_Arm: app.model.getObjectByName('mixamorigLeftArm'),
    R_Arm: app.model.getObjectByName('mixamorigRightArm'),
    L_Fore: app.model.getObjectByName('mixamorigLeftForeArm'),
    R_Fore: app.model.getObjectByName('mixamorigRightForeArm'),
  };
  const samples = Object.fromEntries(Object.keys(bones).map((k) => [k, []]));
  for (let i = 0; i < steps; i++) {
    stepFn(i);
    for (const [k, bone] of Object.entries(bones)) {
      samples[k].push(bone.quaternion.clone());
    }
  }
  const swing = {};
  for (const [k, list] of Object.entries(samples)) {
    let maxDeg = 0;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j += 3) {
        const deg = quatAngleDeg(list[i], list[j]);
        if (deg > maxDeg) maxDeg = deg;
      }
    }
    swing[k] = maxDeg;
  }
  return swing;
}

test('a fist hit recoils Mushy away from the impulse, then settles without changing locomotion', async () => {
  const kit = new ApprenticeKit(await loadGlb('public/models/mushy_33anims.glb'));
  const app = kit.create(1.2);
  const root = new THREE.Group();
  root.rotation.y = Math.PI / 2;
  root.add(app.model);
  app.hit(10, 0, 1);
  app.update('walk', 2, false, 1, 1 / 60);
  assert.ok(app.model.rotation.x > 0.15, 'local recoil follows world push direction');
  assert.ok(Math.abs(app.model.rotation.z) < 1e-6);
  for (let i = 0; i < 30; i++) app.update('walk', 2, false, 1, 1 / 60);
  assert.equal(Math.abs(app.model.rotation.x), 0);
  assert.equal(Math.abs(app.model.rotation.z), 0);
  assert.equal(app.current.name, 'walk');
  app.dispose();
});

test('UPPER_BONE_RE captures 100% of Mushy shoulder/arm/forearm/hand/finger tracks with zero dropped tracks', async () => {
  const gltf = await loadGlb('public/models/mushy_33anims.glb');
  const kit = new ApprenticeKit(gltf);
  const rawRun = gltf.animations.find((c) => c.name === 'Fast Run');
  const [lowerRun, upperRun] = kit.clips.find(([l]) => l.name === 'run');
  assert.equal(lowerRun.tracks.length + upperRun.tracks.length, rawRun.tracks.length, 'split must not lose any track');

  const upperNames = new Set(upperRun.tracks.map((t) => t.name.slice(0, t.name.lastIndexOf('.'))));
  for (const side of ['Left', 'Right']) {
    for (const part of ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'HandThumb1', 'HandIndex1', 'HandMiddle1']) {
      const bn = `mixamorig${side}${part}`;
      assert.ok(UPPER_BONE_RE.test(bn), `${bn} must match UPPER_BONE_RE`);
      assert.ok(upperNames.has(bn), `${bn} missing from upper split clip`);
    }
  }
  assert.equal(upperNames.has('mixamorigHips'), false, 'Hips must stay in lower half');
});

test('chaining idle -> walk -> run -> grab -> hold -> throw -> stir -> drink -> punch -> book -> idle never stacks stale actions', async () => {
  const gltf = await loadGlb('public/models/mushy_33anims.glb');
  const kit = new ApprenticeKit(gltf);
  const app = kit.create(1.2);

  const runningUpper = () => Object.entries(app.upperActions).filter(([, a]) => a.isRunning() || a.weight > 0).map(([k]) => k);
  const runningLoco = () =>
    Object.entries(app.actions)
      .filter(([, p]) => p.lower.isRunning() || p.upper.isRunning() || p.lower.weight > 0 || p.upper.weight > 0)
      .map(([k]) => k);

  const step = (anim, speed, frames) => {
    for (let i = 0; i < frames; i++) app.update(anim, speed, false, 1, 1 / 60);
  };

  // idle -> walk -> run (empty handed: 0 upperActions running, exactly 1 loco pair active)
  step('idle', 0, 20);
  assert.deepEqual(runningUpper(), []);
  assert.deepEqual(runningLoco(), ['idle']);

  step('walk', 1.3, 30);
  assert.deepEqual(runningUpper(), []);
  assert.deepEqual(runningLoco(), ['walk']);

  step('run', 3.0, 30);
  assert.deepEqual(runningUpper(), []);
  assert.deepEqual(runningLoco(), ['run']);

  // grab -> hold ingredient
  app.action('grab');
  app.setPose('ingredient');
  step('idle', 0, 20);
  assert.ok(runningUpper().length <= 2, `during grab crossfade max 2 upper active, got ${runningUpper()}`);
  step('idle', 0, 50); // grab finishes -> settles cleanly into tp_hold_idle ONLY
  assert.deepEqual(runningUpper(), ['tp_hold_idle']);

  // hold walk -> throw -> stir -> drink -> punch -> book -> idle
  step('walk', 1.5, 30);
  assert.deepEqual(runningUpper(), ['tp_hold_walk']);

  app.action('throw');
  app.setPose(null);
  step('idle', 0, 95);
  assert.deepEqual(runningUpper(), [], 'after throw finishes with empty hand, 0 upper actions must remain');

  app.action('stir');
  step('idle', 0, 25);
  assert.deepEqual(runningUpper(), ['tp_stir']);
  assert.equal(app.ladle.visible, true);

  // Mid-drink deferred flask retention check (right-handed mouth tilt!)
  const dummyFlask = new THREE.Group();
  app.hold(dummyFlask, 'potion');
  app.action('drink');
  app.setPose(null);
  app.hold(null); // simulates server clearing belt immediately on drink
  step('idle', 0, 25);
  assert.deepEqual(runningUpper(), ['tp_drink']);
  assert.ok(app.held === dummyFlask && app.held.parent === app.handSocket, 'drink flask must stay on right hand during tp_drink');
  step('idle', 0, 140); // drink finishes -> flask cleared, 0 upper actions
  assert.equal(app.held, null, 'deferred drink flask must clear when tp_drink finishes');
  assert.deepEqual(runningUpper(), []);

  app.action('punch');
  step('idle', 0, 25);
  assert.deepEqual(runningUpper(), ['tp_punch']);
  step('idle', 0, 90);
  assert.deepEqual(runningUpper(), []);

  app.setPose('book');
  step('idle', 0, 30);
  assert.deepEqual(runningUpper(), ['tp_book']);
  assert.equal(app.bookOpen.visible, true);
  // Book socket must sit IN FRONT of Mushy (+Z), not behind her back!
  app.model.updateMatrixWorld(true);
  const bookPos = app.bookSocket.getWorldPosition(new THREE.Vector3());
  assert.ok(bookPos.z > 0.2, `book_socket must be in front of Mushy (+Z), got ${bookPos.toArray()}`);

  // Return to empty idle -> all upper actions stopped, upperWeight === 0
  app.setPose(null);
  step('idle', 0, 60);
  assert.equal(app.upperWeight, 0);
  assert.deepEqual(runningUpper(), []);
  assert.equal(app.bookOpen.visible, false);
  assert.ok(TP_ACTION.stir === 'tp_stir');
});

test('3P arm & forearm quaternions animate with clear amplitude on walk, run, grab, stir, drink, punch, and hold', async () => {
  const gltf = await loadGlb('public/models/mushy_33anims.glb');
  const kit = new ApprenticeKit(gltf);

  // 1. Walk arm swing
  {
    const app = kit.create(0.2);
    for (let i = 0; i < 25; i++) app.update('walk', 1.3, false, 1, 1 / 60);
    const s = measureArmMotion(app, 65, () => app.update('walk', 1.3, false, 1, 1 / 60));
    assert.ok(Math.max(s.L_Arm, s.R_Arm) > 18, `walk arm swing too small: ${JSON.stringify(s)}`);
  }

  // 2. Run arm swing (Fast Run has huge energetic arm pump!)
  {
    const app = kit.create(0.4);
    for (let i = 0; i < 25; i++) app.update('run', 3.1, false, 1, 1 / 60);
    const s = measureArmMotion(app, 45, () => app.update('run', 3.1, false, 1, 1 / 60));
    assert.ok(s.R_Arm > 55 && s.L_Arm > 60, `run arm swing should be full-amplitude: ${JSON.stringify(s)}`);
  }

  // 3. One-shot arm motions: grab, stir, drink, punch
  const oneShotChecks = [
    { name: 'grab', minDeg: 30, frames: 45 },
    { name: 'stir', minDeg: 35, frames: 90 },
    { name: 'drink', minDeg: 35, frames: 80 },
    { name: 'punch', minDeg: 25, frames: 55 },
  ];
  for (const tc of oneShotChecks) {
    const app = kit.create(0.6);
    app.action(tc.name);
    const s = measureArmMotion(app, tc.frames, () => app.update('idle', 0, false, 1, 1 / 60));
    const peak = Math.max(s.L_Arm, s.R_Arm, s.L_Fore, s.R_Fore);
    assert.ok(peak > tc.minDeg, `${tc.name} arm motion too small (${peak.toFixed(1)}deg): ${JSON.stringify(s)}`);
  }

  // 4. Hold pose presents right hand clearly forward & up (+Z > 0.25, Y > 0.7) vs hanging idle
  {
    const app = kit.create(0.8);
    app.update('idle', 0, false, 1, 1 / 60);
    app.model.updateMatrixWorld(true);
    const idleR = app.handSocket.getWorldPosition(new THREE.Vector3());

    app.setPose('ingredient');
    for (let i = 0; i < 45; i++) app.update('idle', 0, false, 1, 1 / 60);
    app.model.updateMatrixWorld(true);
    const holdR = app.handSocket.getWorldPosition(new THREE.Vector3());
    assert.ok(holdR.z > idleR.z + 0.2, `hold should lift right hand clearly forward: idle=${idleR.toArray()} hold=${holdR.toArray()}`);
    assert.ok(holdR.y > 0.68, `hold right hand should sit at readable chest height: y=${holdR.y.toFixed(2)}`);
  }
});

test('3P held ingredients & potions float cleanly above right palm with bob/spin and suppress levitation during drink & stir', async () => {
  const gltf = await loadGlb('public/models/mushy_33anims.glb');
  const kit = new ApprenticeKit(gltf);
  const app = kit.create(0.9);

  const ing = new THREE.Group();
  app.hold(ing, 'ingredient');
  app.setPose('ingredient');
  for (let i = 0; i < 65; i++) app.update('idle', 0, false, 1, 1 / 60);

  assert.ok(app.levBlend > 0.9, `expected levBlend near 1 while holding, got ${app.levBlend.toFixed(3)}`);
  assert.equal(app.levFx.visible, true, '3P levitation motes/glow must be visible while holding');

  let minGap = Infinity;
  let maxGap = -Infinity;
  app.model.updateMatrixWorld(true);
  const q0 = ing.getWorldQuaternion(new THREE.Quaternion());
  let maxSpinDeg = 0;
  for (let i = 0; i < 150; i++) {
    app.update('idle', 0, false, 1, 1 / 60);
    app.model.updateMatrixWorld(true);
    const handW = app.handSocket.getWorldPosition(new THREE.Vector3());
    const ingW = ing.getWorldPosition(new THREE.Vector3());
    const gapY = ingW.y - handW.y;
    minGap = Math.min(minGap, gapY);
    maxGap = Math.max(maxGap, gapY);
    const q = ing.getWorldQuaternion(new THREE.Quaternion());
    maxSpinDeg = Math.max(maxSpinDeg, quatAngleDeg(q, q0));
  }
  assert.ok(minGap >= 0.065, `3P held ingredient must clearly float above right palm: minGap=${minGap.toFixed(4)}`);
  assert.ok(maxGap - minGap >= 0.022, `3P held ingredient should visibly bob: range=${(maxGap - minGap).toFixed(4)}`);
  assert.ok(maxSpinDeg >= 45, `3P held ingredient should gently spin: maxSpinDeg=${maxSpinDeg.toFixed(1)}`);

  // Drink must snap levitation off cleanly, raise right hand to mouth height, and tilt flask toward face
  const flask = new THREE.Group();
  app.hold(flask, 'potion');
  app.setPose('potion');
  for (let i = 0; i < 30; i++) app.update('idle', 0, false, 1, 1 / 60);
  app.action('drink');
  for (let i = 0; i < 28; i++) app.update('idle', 0, false, 1, 1 / 60);
  assert.equal(app.levBlend, 0, '3P levBlend must snap to 0 during tp_drink');
  assert.equal(app.levFx.visible, false, '3P levFx must hide during tp_drink');
  assert.equal(app.held.parent, app.handSocket);
  app.model.updateMatrixWorld(true);
  const drinkHandW = app.armR.hand.getWorldPosition(new THREE.Vector3());
  assert.ok(drinkHandW.y > 0.98, `3P drink must raise right hand to mouth height: y=${drinkHandW.y.toFixed(3)}`);
  const flaskUp = new THREE.Vector3(0, 1, 0).applyQuaternion(flask.getWorldQuaternion(new THREE.Quaternion())).normalize();
  assert.ok(flaskUp.z < -0.5, `3P drink flask cork (+Y) must tilt back (-Z) toward Mushy face: flaskUp=${flaskUp.toArray().map((n) => n.toFixed(2))}`);

  // Stir must hide levFx while gripping ladle
  app.action('stir');
  for (let i = 0; i < 20; i++) app.update('idle', 0, false, 1, 1 / 60);
  assert.equal(app.ladle.visible, true);
  assert.equal(app.levFx.visible, false);
});

test('3P held arm stays cleanly raised palm-up while RUNNING under repeated 20Hz setPose calls, and Grimoire raises both hands', async () => {
  const gltf = await loadGlb('public/models/mushy_33anims.glb');
  const kit = new ApprenticeKit(gltf);
  const app = kit.create(0.3);

  const pumpkin = new THREE.Group();
  app.hold(pumpkin, 'ingredient');
  app.setPose('ingredient');
  // Simulate 1.2s of sprinting at 4.6 m/s while receiving 20 Hz WS setPose('ingredient') calls!
  for (let i = 0; i < 72; i++) {
    if (i % 3 === 0) app.setPose('ingredient');
    app.update('run', 4.6, false, 1, 1 / 60, -0.15);
  }
  assert.equal(app.upperName, 'tp_hold_walk', '20Hz setPose must NEVER ping-pong tp_hold_walk back to tp_hold_idle');
  app.model.updateMatrixWorld(true);
  const rHand = app.armR.hand.getWorldPosition(new THREE.Vector3());
  const sockW = app.handSocket.getWorldPosition(new THREE.Vector3());
  const itemW = pumpkin.getWorldPosition(new THREE.Vector3());
  assert.ok(rHand.z > 0.28 && rHand.y > 0.8, `3P held right hand must stay raised forward while running: ${rHand.toArray().map((n) => n.toFixed(3))}`);
  assert.ok(itemW.y - sockW.y >= 0.07, `3P held item must stay levitating above palm while running: gap=${(itemW.y - sockW.y).toFixed(3)}`);
  assert.equal(app.levFx.visible, true);

  // Grimoire pose raises BOTH left & right hands cleanly in front of chest
  app.setPose('book');
  for (let i = 0; i < 45; i++) app.update('idle', 0, false, 1, 1 / 60, 0);
  app.model.updateMatrixWorld(true);
  const bR = app.armR.hand.getWorldPosition(new THREE.Vector3());
  const bL = app.armL.hand.getWorldPosition(new THREE.Vector3());
  assert.ok(bR.z > 0.28 && bR.y > 0.86, `3P book right hand must be raised in front of chest: ${bR.toArray().map((n) => n.toFixed(3))}`);
  assert.ok(bL.z > 0.28 && bL.y > 0.86, `3P book left hand must be raised in front of chest: ${bL.toArray().map((n) => n.toFixed(3))}`);
});

test('3P Mushy preserves embedded texture_25 baseColorTexture in SRGBColorSpace with pure #ffffff base multiplier', async () => {
  const gltf = await loadGlb('public/models/mushy_33anims.glb');
  assert.equal(gltf.animations.length, 33, 'mushy_33anims.glb must preserve all 33 animations');
  assert.ok(MUSHY_GLB_URL.includes('?v=textured-ae72219'), `MUSHY_GLB_URL must include cache-bust query: ${MUSHY_GLB_URL}`);

  const kit = new ApprenticeKit(gltf);
  const app = kit.create(2.1);
  const mesh = app.model.getObjectByName('mesh_char_27');
  assert.ok(mesh?.isSkinnedMesh, 'missing SkinnedMesh mesh_char_27');
  assert.ok(mesh.material.map, '3P Mushy material must preserve embedded baseColorTexture map');
  assert.equal(mesh.material.map.name, 'texture_25');
  assert.equal(mesh.material.map.colorSpace, THREE.SRGBColorSpace, '3P Mushy texture must use SRGBColorSpace');
  assert.equal(mesh.material.color.getHex(), 0xffffff, '3P Mushy base color multiplier must stay pure #ffffff');
});

test('Mushy eyes and mouth carry the faceInk mask, and nothing else does', async () => {
  const gltf = await loadGlb('public/models/mushy_33anims.glb');
  const kit = new ApprenticeKit(gltf);
  const mesh = kit.create(0.4).model.getObjectByName('mesh_char_27');
  const ink = mesh.geometry.getAttribute('faceInk');
  assert.ok(ink, 'mesh_char_27 must carry the faceInk attribute');
  const pos = mesh.geometry.getAttribute('position');
  let count = 0;
  for (let i = 0; i < ink.count; i++) {
    if (!ink.getX(i)) continue;
    count++;
    // Face features sit at the top front of the stalk (raw Armature space: y forward, z down)
    assert.ok(pos.getY(i) > 0.8 && pos.getZ(i) < -8.3 && pos.getZ(i) > -8.9, `faceInk vertex ${i} is off the face`);
  }
  assert.equal(count, 2 * 76 + 18 + 2 * 41, 'two eyes (76 vertices each) and a three-piece mouth');
  assert.ok(mesh.material.colorNode && mesh.material.emissiveNode, 'Mushy material must mask colour and emissive');
});

test('3P second palm holds the recipe during walking and actions and clears when inventory empties', async () => {
  const kit = new ApprenticeKit(await loadGlb('public/models/mushy_33anims.glb'));
  const app = kit.create(1.2);
  const right = new THREE.Group(), left = new THREE.Group();
  app.hold(right, 'ingredient', left);
  app.setPose('ingredient');
  for (let i = 0; i < 90; i++) app.update('walk', 2, false, 1, 1 / 60);
  assert.equal(left.parent, app.leftHandSocket);
  const l = left.getWorldPosition(new THREE.Vector3()), r = right.getWorldPosition(new THREE.Vector3());
  assert.ok(l.x > 0.1 && r.x < -0.1, 'items occupy opposite palms');
  assert.ok(l.y > 0.7 && l.z > 0.2, `left palm raised: ${l.toArray()}`);
  app.action('stir');
  app.update('idle', 0, false, 1, 1 / 60);
  assert.equal(left.visible, false);
  app.hold(null);
  assert.equal(left.parent, null);
  assert.equal(right.parent, null);
  app.dispose();
});
