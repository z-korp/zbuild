import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  ACTIONS,
  Spring1D,
  SpringVec3,
  Viewmodel,
  envelope,
  solveTwoBoneIK,
  viewmodelFov,
} from '../src/viewmodel.js';
import {
  MUSHY_FPS,
  filterArmsOnlyGeometry,
  stripMushyRootMotion,
} from '../src/mushy.js';
import { BASE, body } from '../shared/physics.js';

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

function assertFiniteVec(v, label) {
  assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z), `NaN/Inf in ${label}: ${v.toArray()}`);
}

function assertFiniteQuat(q, label) {
  assert.ok(
    Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w),
    `NaN/Inf quat in ${label}: ${q.toArray()}`
  );
}

test('ACTIONS specify exact snappy FPS timings and valid Grimoire clips on apprenti_fp.glb', async () => {
  const book = await loadGlb('public/models/apprenti_fp.glb');
  const bookClips = new Map(book.animations.map((c) => [c.name, c]));

  assert.equal(ACTIONS.pickup.duration, 0.3);
  assert.equal(ACTIONS.pickup.at, 0.14);
  assert.equal(ACTIONS.grab.duration, 0.3);
  assert.equal(ACTIONS.grab.at, 0.14);
  assert.equal(ACTIONS.throw.duration, 0.36);
  assert.equal(ACTIONS.throw.at, 0.15);
  assert.equal(ACTIONS.drink.duration, 0.95);
  assert.equal(ACTIONS.drink.at, 0.58);
  assert.equal(ACTIONS.punch.duration, 0.3);
  assert.equal(ACTIONS.punch.at, 0.1);
  assert.equal(ACTIONS.punchLeft.duration, 0.3);
  assert.equal(ACTIONS.punchLeft.at, 0.1);
  assert.equal(ACTIONS.stir.duration, 1.2);
  assert.equal(ACTIONS.stir.at, 0.6);

  for (const [name, def] of Object.entries(ACTIONS)) {
    if (def.book) {
      const clip = bookClips.get(def.clip);
      assert.ok(clip, `missing book clip ${def.clip} for action ${name}`);
      assert.ok(def.at > 0 && def.at <= clip.duration + 1e-3, `${name}: invalid at=${def.at}`);
    } else {
      assert.equal(def.src, undefined, `${name}: POV action must not rely on 3P Mixamo clip`);
      assert.ok(def.duration > 0 && def.at > 0 && def.at < def.duration, `${name}: invalid timing`);
    }
  }
  assert.ok(bookClips.has('fp_book_idle'), 'missing fp_book_idle on apprenti_fp.glb');
});

test('3P Mushy helpers (stripMushyRootMotion & filterArmsOnlyGeometry) remain intact on mushy_33anims.glb', async () => {
  const mushy = await loadGlb('public/models/mushy_33anims.glb');
  for (const name of ['Walking', 'Running', 'holding walk']) {
    const raw = mushy.animations.find((c) => c.name === name);
    assert.ok(raw, `missing 3P clip ${name}`);
    const clean = stripMushyRootMotion(raw);
    const track = clean.tracks.find((t) => /Hips\.position$/.test(t.name));
    assert.ok(track, `missing Hips.position track on ${name}`);
    const v = track.values;
    const [x0, y0] = [v[0], v[1]];
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < v.length; i += 3) {
      assert.ok(Math.abs(v[i] - x0) < 1e-6, `${name}: horizontal X drifted`);
      assert.ok(Math.abs(v[i + 1] - y0) < 1e-6, `${name}: horizontal Y drifted`);
      minZ = Math.min(minZ, v[i + 2]);
      maxZ = Math.max(maxZ, v[i + 2]);
    }
    assert.ok(maxZ - minZ > 0.05, `${name}: vertical bounce Z should remain intact`);
  }

  const mesh = mushy.scene.getObjectByName('mesh_char_27');
  assert.ok(mesh && mesh.isSkinnedMesh, 'missing SkinnedMesh mesh_char_27');
  const filtered = filterArmsOnlyGeometry(mesh, 0.78);
  const keptTris = filtered.index.count / 3;
  assert.ok(keptTris > 900 && keptTris < 1200, `expected ~1022 arm triangles, got ${keptTris}`);
  assert.equal(MUSHY_FPS, 30);
});

test('Spring1D, SpringVec3, and solveTwoBoneIK are numerically exact and unconditionally stable', () => {
  const s = new Spring1D(0, 20, 0.75);
  assert.equal(s.step(1, 0), 0, 'dt=0 must not move spring');
  for (let i = 0; i < 60; i++) s.step(1, 1 / 60);
  assert.ok(Math.abs(s.x - 1) < 0.01, `Spring1D did not converge: ${s.x}`);

  // Large dt stability check (must clamp and never produce NaN)
  const sv = new SpringVec3(0, 0, 0, 24, 0.65);
  sv.impulse(5, -3, 2);
  for (let i = 0; i < 30; i++) sv.step(new THREE.Vector3(1, -2, 3), 0.1);
  assertFiniteVec(sv.value, 'SpringVec3');
  assert.ok(sv.value.distanceTo(new THREE.Vector3(1, -2, 3)) < 0.05);

  // 2-bone IK exact segment lengths across reachable & over-extended targets
  const sh = new THREE.Vector3(0.16, -0.35, 0);
  const pole = new THREE.Vector3(0.45, -0.5, -0.15);
  const elbow = new THREE.Vector3();
  const wrist = new THREE.Vector3();
  const L1 = 0.26;
  const L2 = 0.202;
  for (const tgt of [
    new THREE.Vector3(0.22, -0.18, -0.35),
    new THREE.Vector3(0.05, -0.05, -0.9), // beyond reach -> must clamp cleanly
    new THREE.Vector3(0.16, -0.35, -0.01), // near-zero distance -> must clamp cleanly
  ]) {
    solveTwoBoneIK(sh, tgt, pole, L1, L2, elbow, wrist);
    assertFiniteVec(elbow, 'IK elbow');
    assertFiniteVec(wrist, 'IK wrist');
    assert.ok(Math.abs(sh.distanceTo(elbow) - L1) < 1e-4, 'upper arm length violated');
    assert.ok(Math.abs(elbow.distanceTo(wrist) - L2) < 1e-4, 'forearm length violated');
  }
});

test('Viewmodel initializes sockets, grimoire pages, and pure spring IK (no Mixamo arm mixer)', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  assert.equal(vm.mixer, undefined, 'POV arms must not use a 3P Mixamo AnimationMixer');
  assert.ok(vm.bookMixer, 'Grimoire bookMixer must exist');
  assert.ok(vm.socket, 'missing hand_R_socket carrier');
  assert.ok(vm.rightHandSocket && vm.leftHandSocket, 'missing R/L hand sockets');
  assert.ok(vm.grip, 'missing grip_R socket');
  assert.ok(vm.socket.userData.upright.ingredient, 'missing upright quaternion for ingredient');
  assert.ok(vm.socket.userData.upright.potion, 'missing upright quaternion for potion');
  assert.equal(typeof vm.socket.userData.fitHeld, 'function', 'fitHeld hook must be registered on socket');
  assert.equal(Object.keys(vm.pageMaterials).length, 4, 'all 4 grimoire page materials must exist');
  assert.equal(vm.bookMeshes.length, 11, 'Grimoire parts (covers, corners, emblem, gem, clasp, page block, ribbon) + 4 page meshes must exist');
  const oldHands = vm.bookModel.getObjectByName('Apprenti_FP_Mains');
  assert.equal(oldHands?.visible, false, 'legacy Apprenti_FP_Mains must be hidden');
  assert.ok(vm.stirBowl.z < -0.25 && vm.stirBowl.y < -0.15, `stirBowl should sit ahead & below camera, got ${vm.stirBowl.toArray()}`);
  assert.equal(BASE.eye, 1.26, 'BASE.eye must match Mushy true eye height under cap');
  assert.equal(BASE.walkSpeed, 2.4, 'BASE.walkSpeed must reflect brisk Night Forest clearing speed');
  assert.equal(BASE.runSpeed, 4.6, 'BASE.runSpeed must reflect brisk Night Forest sprint speed');
  assert.ok(Math.abs(body({ scale: 2, gravity: 1, speed: 1 }).eye - 2.52) < 1e-6);
  assert.ok(Math.abs(body({ scale: 0.5, gravity: 1, speed: 1 }).eye - 0.63) < 1e-6);
  assert.ok(Math.abs(body({ scale: 2, gravity: 1, speed: 1 }).moveFactor - Math.SQRT2) < 1e-6);
  assert.ok(Math.abs(body({ scale: 1, gravity: 1, speed: 2 }).moveFactor - 2) < 1e-6);

  for (const clipName of ['fp_book_open', 'fp_book_idle', 'fp_book_flip', 'fp_book_close']) {
    assert.ok(vm.actions[clipName], `missing grimoire clip ${clipName}`);
  }

  // fitHeld scales bulky ingredients & potions cleanly without hand clipping
  const probeIng = new THREE.Group();
  vm.socket.userData.fitHeld(probeIng, 'ingredient', 'amethyst');
  assert.ok(probeIng.scale.x > 0.2 && probeIng.scale.x <= 0.34);
  const probePot = new THREE.Group();
  vm.socket.userData.fitHeld(probePot, 'potion', null);
  assert.ok(probePot.scale.x > 0.22 && probePot.scale.x <= 0.34);
});

test('envelope and viewmodelFov (Giant/Tiny FOV decoupling & Grimoire zoom)', () => {
  assert.equal(envelope(0, 0.1, 0.3, 0.7, 0.9), 0);
  assert.equal(envelope(0.1, 0.1, 0.3, 0.7, 0.9), 0);
  assert.equal(envelope(0.5, 0.1, 0.3, 0.7, 0.9), 1);
  assert.equal(envelope(0.9, 0.1, 0.3, 0.7, 0.9), 0);
  const mid = envelope(0.2, 0.1, 0.3, 0.7, 0.9);
  assert.ok(mid > 0.45 && mid < 0.55);

  assert.ok(Math.abs(viewmodelFov(16 / 10, 1) - 75) < 1e-6);
  assert.ok(Math.abs(viewmodelFov(16 / 9, 1) - 75) < 1e-6);
  assert.ok(Math.abs(viewmodelFov(16 / 10, 0.62) - 50.89) < 0.05);
  assert.ok(Math.abs(viewmodelFov(1, 1) - 78) < 1e-6);
  assert.ok(viewmodelFov(0.6, 1) > 100);
});

test('restClip selects logical resting states and non-book actions cleanly close an open grimoire', async () => {
  const restClip = Viewmodel.prototype.restClip;
  assert.equal(restClip.call({ bookOpen: true, held: null }, 0, false, true), 'fp_book_idle');
  assert.equal(restClip.call({ bookOpen: false, held: 'ingredient' }, 0, false, true), 'hold');
  assert.equal(restClip.call({ bookOpen: false, held: 'ingredient' }, 1.2, false, true), 'hold_walk');
  assert.equal(restClip.call({ bookOpen: false, held: 'potion' }, 0, false, true), 'hold_potion');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 0, false, false), 'jump');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 1.2, false, true), 'walk');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 3.1, true, true), 'sprint');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 0, false, true), 'idle');

  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  for (const name of ['stir', 'drink', 'throw', 'pickup', 'grab', 'punch']) {
    vm.openBook();
    assert.equal(vm.bookOpen, true);
    vm.act(name);
    assert.equal(vm.bookOpen, false, `${name} should close bookOpen`);
    assert.equal(vm.zoom, 1, `${name} should reset zoom`);
  }
  vm.openBook();
  vm.flipPage(() => {});
  assert.equal(vm.bookOpen, true, 'bookFlip must keep grimoire open');
});

test('punch alternates cleanly between right and left arms with opposite guard', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 10);
  const actNames = [];
  vm.onAct = (n) => actNames.push(n);

  // First punch -> right arm strikes forward (-Z), left stays back in guard
  vm.act('punch');
  for (let i = 0; i < 6; i++) vm.update(cam, 1 / 60, 0, true, false); // t = 0.10s impact
  const rPos1 = vm.armR.hand.getWorldPosition(new THREE.Vector3());
  const lPos1 = vm.armL.hand.getWorldPosition(new THREE.Vector3());
  assert.ok(rPos1.z < lPos1.z - 0.12, `Right punch should extend right hand forward: R.z=${rPos1.z}, L.z=${lPos1.z}`);

  // Let punch finish
  for (let i = 0; i < 25; i++) vm.update(cam, 1 / 60, 0, true, false);

  // Second punch -> left arm strikes forward (-Z), right stays back in guard
  vm.act('punch');
  for (let i = 0; i < 6; i++) vm.update(cam, 1 / 60, 0, true, false); // t = 0.10s impact
  const rPos2 = vm.armR.hand.getWorldPosition(new THREE.Vector3());
  const lPos2 = vm.armL.hand.getWorldPosition(new THREE.Vector3());
  assert.ok(lPos2.z < rPos2.z - 0.12, `Left punch should extend left hand forward: L.z=${lPos2.z}, R.z=${rPos2.z}`);
  assert.deepEqual(actNames, ['punch', 'punchLeft']);
});

test('all actions & locomotion trajectories stay NaN-free, shoulder-hidden, crosshair-clean, with exact `at` callbacks', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 10);
  const shR = vm.armR.upper;
  const shL = vm.armL.upper;
  const handR = vm.armR.hand;
  const handL = vm.armL.hand;

  const checkFrame = (label, checkCrosshairClear = false) => {
    for (const b of [vm.armR.shoulder, shR, vm.armR.fore, handR, vm.armL.shoulder, shL, vm.armL.fore, handL]) {
      assertFiniteVec(b.position, `${label}:${b.name}.pos`);
      assertFiniteQuat(b.quaternion, `${label}:${b.name}.quat`);
    }
    // Neither shoulder may EVER enter the POV frustum
    for (const sh of [shR, shL]) {
      const sp = sh.getWorldPosition(new THREE.Vector3());
      const ndc = sp.clone().project(vm.camera);
      const visible = sp.z < -0.02 && Math.abs(ndc.x) < 1.0 && Math.abs(ndc.y) < 1.0;
      assert.equal(visible, false, `${label}: shoulder ${sh.name} entered frustum sp=${sp.toArray()} ndc=${ndc.toArray()}`);
    }
    if (checkCrosshairClear) {
      for (const h of [handR, handL]) {
        const hp = h.getWorldPosition(new THREE.Vector3());
        const ndc = hp.clone().project(vm.camera);
        const blocksCrosshair = Math.abs(ndc.x) < 0.28 && Math.abs(ndc.y) < 0.28;
        assert.equal(blocksCrosshair, false, `${label}: ${h.name} crossed center crosshair ndc=${ndc.toArray()}`);
      }
    }
  };

  // 1. Idle, Walk, Sprint, Jump/Landing — crosshair 100% clear, smooth spring response
  for (let i = 0; i < 30; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    checkFrame(`idle:${i}`, true);
  }
  for (let i = 0; i < 40; i++) {
    vm.update(cam, 1 / 60, 2.6, true, false);
    checkFrame(`walk:${i}`, true);
  }
  let minRz = Infinity;
  let maxRz = -Infinity;
  for (let i = 0; i < 60; i++) {
    vm.update(cam, 1 / 60, 5.6, true, true);
    checkFrame(`sprint:${i}`, true);
    const rz = handR.getWorldPosition(new THREE.Vector3()).z;
    minRz = Math.min(minRz, rz);
    maxRz = Math.max(maxRz, rz);
  }
  assert.ok(maxRz - minRz > 0.06, `sprint arms should pump visibly: range=${(maxRz - minRz).toFixed(3)}`);

  // Jump takeoff + landing bounce
  for (let i = 0; i < 18; i++) {
    vm.update(cam, 1 / 60, 2.0, false, false);
    checkFrame(`air:${i}`, true);
  }
  for (let i = 0; i < 20; i++) {
    vm.update(cam, 1 / 60, 2.0, true, false);
    checkFrame(`land:${i}`, true);
  }

  // 2. Every one-shot FPS action: verify exact `at` callback timing + full IK trajectory
  const oneShots = [
    { name: 'pickup', target: new THREE.Vector3(0.05, -0.5, -1.1) },
    { name: 'grab', target: new THREE.Vector3(0.1, -0.1, -1.0) },
    { name: 'throw' },
    { name: 'drink' },
    { name: 'punch' },
    { name: 'punch' }, // exercises punchLeft on 2nd call
    { name: 'stir' },
  ];

  for (const tc of oneShots) {
    let firedAt = null;
    if (tc.name === 'drink') vm.setHeld('potion');
    else if (tc.name === 'throw') vm.setHeld('ingredient');
    else vm.setHeld(null);

    const expectedAt = ACTIONS[tc.name === 'punch' && vm.punchLeft ? 'punchLeft' : tc.name].at;
    const expectedDur = ACTIONS[tc.name === 'punch' && vm.punchLeft ? 'punchLeft' : tc.name].duration;
    let elapsed = 0;
    vm.act(tc.name, {
      target: tc.target,
      at: () => {
        firedAt = elapsed;
        if (tc.name === 'pickup' || tc.name === 'grab') vm.setHeld('ingredient');
        if (tc.name === 'throw' || tc.name === 'drink') vm.setHeld(null);
      },
    });
    const steps = Math.ceil((expectedDur + 0.15) * 60);
    for (let i = 0; i < steps; i++) {
      elapsed += 1 / 60;
      vm.update(cam, 1 / 60, 0, true, false);
      checkFrame(`${tc.name}:${i}`, false);
    }
    assert.ok(firedAt !== null, `${tc.name}: at callback never fired`);
    assert.ok(
      Math.abs(firedAt - expectedAt) <= 1 / 60 + 1e-4,
      `${tc.name}: at fired at ${firedAt.toFixed(3)}s, expected ${expectedAt}s`
    );
    assert.equal(vm.oneShot, null, `${tc.name}: oneShot did not finish cleanly`);
    assert.equal(vm.cameraPitch, 0, `${tc.name}: cameraPitch did not settle back to 0`);
  }

  // 3. Grimoire open -> idle -> flip -> close with both Mushy hands visible on corners + Giant/Tiny world FOV invariance
  cam.fov = 110; // simulate Giant/Speed world FOV surge
  vm.openBook();
  for (let i = 0; i < 100; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    checkFrame(`bookOpen:${i}`, false);
  }
  assert.equal(vm.model.visible, true, 'Mushy hands must stay visible holding the Grimoire');
  assert.ok(vm.camera.fov < 58, `Grimoire zoom FOV (${vm.camera.fov}) must stay decoupled from world cam.fov=110`);

  let flipped = false;
  vm.flipPage(() => {
    flipped = true;
  });
  for (let i = 0; i < 75; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    checkFrame(`bookFlip:${i}`, false);
  }
  assert.equal(flipped, true, 'bookFlip landed callback must fire');

  vm.closeBook();
  for (let i = 0; i < 95; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    checkFrame(`bookClose:${i}`, false);
  }
  assert.equal(vm.bookOpen, false);
});

test('left arm stays smoothly stowed below viewport while holding (idle/walk/sprint/jump) and 1-hand actions, then rises cleanly on empty idle', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 10);
  const leftHand = vm.armL.hand;
  const leftTip = vm.model.getObjectByName('mixamorigLeftHandIndex4_end') ?? vm.armL.fingers.Index3.bone;

  const assertLeftOffscreen = (label) => {
    for (const node of [leftHand, leftTip]) {
      const wp = node.getWorldPosition(new THREE.Vector3());
      const ndc = wp.clone().project(vm.camera);
      const inView = wp.z < -0.02 && Math.abs(ndc.x) < 1.0 && ndc.y > -1.02 && ndc.y < 1.0;
      assert.equal(inView, false, `${label}: ${node.name} popped into view wp=${wp.toArray().map((n) => n.toFixed(3))} ndc=${ndc.toArray().map((n) => n.toFixed(3))}`);
    }
  };

  for (const kind of ['ingredient', 'potion']) {
    vm.setHeld(kind);
    // Let spring stow smoothly
    for (let i = 0; i < 45; i++) vm.update(cam, 1 / 60, 0, true, false);
    assertLeftOffscreen(`hold-${kind}-idle`);

    // Hold-walk across full stride cycle
    for (let i = 0; i < 60; i++) {
      vm.update(cam, 1 / 60, 2.8, true, false);
      assertLeftOffscreen(`hold-${kind}-walk:${i}`);
    }
    // Hold-sprint across full stride cycle
    for (let i = 0; i < 60; i++) {
      vm.update(cam, 1 / 60, 5.8, true, true);
      assertLeftOffscreen(`hold-${kind}-sprint:${i}`);
    }
    // Hold-jump takeoff + airborne + landing bounce
    for (let i = 0; i < 20; i++) {
      vm.update(cam, 1 / 60, 4.0, false, true);
      assertLeftOffscreen(`hold-${kind}-air:${i}`);
    }
    for (let i = 0; i < 25; i++) {
      vm.update(cam, 1 / 60, 4.0, true, true);
      assertLeftOffscreen(`hold-${kind}-land:${i}`);
    }
  }

  // Single-handed drink & stir also keep left hand stowed off-screen
  vm.setHeld('potion');
  vm.act('drink');
  for (let i = 0; i < 45; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    assertLeftOffscreen(`drink:${i}`);
  }
  vm.oneShot = null;
  vm.act('stir');
  for (let i = 0; i < 65; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    assertLeftOffscreen(`stir:${i}`);
  }

  // Releasing item lets left arm glide smoothly back up into relaxed empty-handed idle
  vm.oneShot = null;
  vm.setHeld(null);
  for (let i = 0; i < 60; i++) vm.update(cam, 1 / 60, 0, true, false);
  const tipIdle = leftTip.getWorldPosition(new THREE.Vector3()).project(vm.camera);
  assert.ok(tipIdle.y > -1.0 && tipIdle.y < -0.35, `left hand should return to bottom-left on empty idle: ndc.y=${tipIdle.y.toFixed(3)}`);
});

test('Grimoire hands have ZERO skinned-vertex intersections across 100% of bookOpen, bookIdle, bookFlip, and bookClose frames', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 10);
  const mesh = vm.model.getObjectByName('mesh_char_27');
  const used = [...new Set(mesh.geometry.index.array)];
  const coverL = vm.bookCoverL;
  const coverR = vm.bookCoverR;
  const pageFlip = vm.bookPageFlip;
  const v = new THREE.Vector3();
  const pL = new THREE.Vector3();
  const pR = new THREE.Vector3();
  const invL = new THREE.Matrix4();
  const invR = new THREE.Matrix4();

  const auditPhase = (label, steps, checkFlip = false) => {
    for (let s = 0; s < steps; s++) {
      vm.update(cam, 1 / 60, 0, true, false);
      if (!vm.bookMeshes[0].visible) continue;
      mesh.skeleton.update();
      invL.copy(coverL.matrixWorld).invert();
      invR.copy(coverR.matrixWorld).invert();

      let fMinX = Infinity, fMaxX = -Infinity, fMinY = Infinity, fMaxY = -Infinity, fMinZ = Infinity, fMaxZ = -Infinity;
      if (checkFlip) {
        pageFlip.skeleton.update();
        const fp = pageFlip.geometry.attributes.position;
        for (let i = 0; i < fp.count; i++) {
          v.fromBufferAttribute(fp, i);
          pageFlip.applyBoneTransform(i, v);
          v.applyMatrix4(pageFlip.matrixWorld);
          if (v.x < fMinX) fMinX = v.x;
          if (v.x > fMaxX) fMaxX = v.x;
          if (v.y < fMinY) fMinY = v.y;
          if (v.y > fMaxY) fMaxY = v.y;
          if (v.z < fMinZ) fMinZ = v.z;
          if (v.z > fMaxZ) fMaxZ = v.z;
        }
      }

      const pos = mesh.geometry.attributes.position;
      for (const vi of used) {
        v.fromBufferAttribute(pos, vi);
        mesh.applyBoneTransform(vi, v);
        v.applyMatrix4(mesh.matrixWorld);

        pL.copy(v).applyMatrix4(invL);
        assert.equal(
          pL.x >= -0.18 && pL.x <= -0.002 && pL.y >= 0 && pL.y <= 0.25 && pL.z >= -0.022 && pL.z <= 0.003,
          false,
          `${label} frame ${s}: hand vertex clipped CoverL at ${pL.toArray().map((n) => n.toFixed(3))}`
        );

        pR.copy(v).applyMatrix4(invR);
        assert.equal(
          pR.x >= 0.002 && pR.x <= 0.18 && pR.y >= 0 && pR.y <= 0.25 && pR.z >= -0.022 && pR.z <= 0.003,
          false,
          `${label} frame ${s}: hand vertex clipped CoverR at ${pR.toArray().map((n) => n.toFixed(3))}`
        );

        if (checkFlip && (fMaxX - fMinX > 0.02 || fMaxZ - fMinZ > 0.02)) {
          assert.equal(
            v.x >= fMinX && v.x <= fMaxX && v.y >= fMinY && v.y <= fMaxY && v.z >= fMinZ - 0.004 && v.z <= fMaxZ + 0.004,
            false,
            `${label} frame ${s}: hand vertex clipped PageFlip at ${v.toArray().map((n) => n.toFixed(3))}`
          );
        }
      }
    }
  };

  vm.openBook();
  auditPhase('bookOpen', 92);
  auditPhase('bookIdle', 60);
  vm.flipPage(() => {});
  auditPhase('bookFlip', 66, true);
  vm.closeBook();
  auditPhase('bookClose', 90);
});

test('1P held ingredients & potions levitate above Mushy open palm with bob/spin/FX and suppress cleanly during drink, stir, and throw', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 10);

  // 1. Ingredient levitation: clear vertical gap above open palm-up hand, relaxed fingers, bob + spin + arcane FX
  const ing = new THREE.Group();
  vm.socket.userData.fitHeld(ing, 'ingredient', 'pumpkin');
  vm.socket.add(ing);
  vm.setHeld('ingredient');
  for (let i = 0; i < 65; i++) vm.update(cam, 1 / 60, 0, true, false);

  const handQ = vm.armR.hand.getWorldQuaternion(new THREE.Quaternion());
  const palmDir = new THREE.Vector3(0, 0, 1).applyQuaternion(handQ).normalize();
  assert.ok(palmDir.y > 0.78, `open palm should face upward underneath item: palmDir=${palmDir.toArray().map((n) => n.toFixed(3))}`);
  assert.ok(vm._evalR.thumbCurl < 0.35 && vm._evalR.indexCurl < 0.35, `fingers should stay relaxed/open, got ${vm._evalR.thumbCurl}, ${vm._evalR.indexCurl}`);
  assert.equal(vm.levFx.visible, true, 'arcane palm glow & motes must be visible while levitating');

  let minGap = Infinity;
  let maxGap = -Infinity;
  const q0 = ing.getWorldQuaternion(new THREE.Quaternion());
  let maxSpinDeg = 0;
  for (let i = 0; i < 150; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    const sockW = vm.rightHandSocket.getWorldPosition(new THREE.Vector3());
    const itemW = ing.getWorldPosition(new THREE.Vector3());
    const gapY = itemW.y - sockW.y;
    minGap = Math.min(minGap, gapY);
    maxGap = Math.max(maxGap, gapY);
    const q = ing.getWorldQuaternion(new THREE.Quaternion());
    const dot = Math.min(1, Math.abs(q.dot(q0)));
    maxSpinDeg = Math.max(maxSpinDeg, THREE.MathUtils.radToDeg(2 * Math.acos(dot)));

    // Floating item must not obstruct center crosshair
    const ndc = itemW.clone().project(vm.camera);
    assert.equal(Math.abs(ndc.x) < 0.24 && Math.abs(ndc.y) < 0.24, false, `levitating item encroached on crosshair: ndc=${ndc.toArray()}`);
  }
  assert.ok(minGap >= 0.04, `levitating ingredient gap too small: minGap=${minGap.toFixed(4)}`);
  assert.ok(maxGap - minGap >= 0.018, `levitating ingredient should bob smoothly: range=${(maxGap - minGap).toFixed(4)}`);
  assert.ok(maxSpinDeg >= 40, `levitating ingredient should gently spin: maxSpinDeg=${maxSpinDeg.toFixed(1)}`);

  // 2. Potion light levitation -> crisp drink transition tilting cork ~95deg toward mouth with FX hidden
  vm.socket.remove(ing);
  const flask = new THREE.Group();
  vm.socket.userData.fitHeld(flask, 'potion', null);
  vm.socket.add(flask);
  vm.setHeld('potion');
  for (let i = 0; i < 65; i++) vm.update(cam, 1 / 60, 0, true, false);
  const potGap = flask.getWorldPosition(new THREE.Vector3()).y - vm.rightHandSocket.getWorldPosition(new THREE.Vector3()).y;
  assert.ok(potGap >= 0.03, `potion should lightly levitate at rest: potGap=${potGap.toFixed(4)}`);
  assert.equal(vm.levFx.visible, true);

  vm.act('drink');
  for (let i = 0; i < 27; i++) vm.update(cam, 1 / 60, 0, true, false); // t = 0.45s mid-gulp
  assert.equal(vm.levFx.visible, false, 'arcane glow must hide during drink');
  assert.ok(vm.levBlend.x < 0.08, `levBlend should drop to 0 during drink, got ${vm.levBlend.x.toFixed(3)}`);
  const flaskUp = new THREE.Vector3(0, 1, 0).applyQuaternion(flask.getWorldQuaternion(new THREE.Quaternion())).normalize();
  assert.ok(flaskUp.z > 0.72, `flask cork (+Y) should tip decisively toward mouth (+Z) during drink: flaskUp=${flaskUp.toArray().map((n) => n.toFixed(3))}`);

  // 3. Stir hides levitation FX & socket while gripping ladle firmly
  vm.act('stir');
  for (let i = 0; i < 20; i++) vm.update(cam, 1 / 60, 0, true, false);
  assert.equal(vm.ladle.visible, true);
  assert.equal(vm.socket.visible, false);
  assert.equal(vm.levFx.visible, false);

  // 4. POV Mushy arms preserve embedded texture_25 map in SRGBColorSpace with pure #ffffff base color
  //    and clamp fingertip UVs cleanly inside the peach limb island (zero black atlas bleed!)
  const povMesh = vm.model.getObjectByName('mesh_char_27');
  assert.ok(povMesh?.isSkinnedMesh, 'missing POV SkinnedMesh mesh_char_27');
  assert.ok(povMesh.material.map, '1P POV Mushy arms must preserve embedded baseColorTexture map');
  assert.equal(povMesh.material.map.name, 'texture_25');
  assert.equal(povMesh.material.map.colorSpace, THREE.SRGBColorSpace, '1P POV texture must use SRGBColorSpace');
  assert.equal(povMesh.material.color.getHex(), 0xffffff, '1P POV base color multiplier must stay pure #ffffff');
  const uv = povMesh.geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (u >= 0.15 && u <= 0.195 && v >= 0.91 && v <= 0.96) {
      assert.ok(u <= 0.1801, `limb UV overshoot into black atlas padding: u=${u}, v=${v}`);
    }
  }
});

test('both POV palms cradle three items through locomotion and pouring, hiding together for the book', async () => {
  const [mushy, book] = await Promise.all([loadGlb('public/models/mushy_33anims.glb'), loadGlb('public/models/apprenti_fp.glb')]);
  const vm = new Viewmodel(mushy, book);
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 100);
  vm.setHeld('ingredient', 3);
  for (const speed of [0, 2.4, 4.6]) {
    for (let i = 0; i < 90; i++) vm.update(camera, 1 / 60, speed, true, speed > 3);
    assert.equal(vm.leftSocket.visible, true);
    const left = vm.leftSocket.getWorldPosition(new THREE.Vector3()).project(vm.camera);
    const right = vm.socket.getWorldPosition(new THREE.Vector3()).project(vm.camera);
    assert.ok(left.x < -0.15 && left.x > -0.9 && left.y < -0.2 && left.y > -1, `left palm ${left.toArray()}`);
    assert.ok(right.x > 0.15 && right.x < 0.9 && right.y < -0.2 && right.y > -1, `right palm ${right.toArray()}`);
  }
  vm.act('throw');
  for (let i = 0; i < 10; i++) vm.update(camera, 1 / 60, 0, true, false);
  assert.ok(vm.leftSocket.getWorldPosition(new THREE.Vector3()).project(vm.camera).y > -1, 'left ingredient remains on screen during pour');
  vm.openBook();
  for (let i = 0; i < 150; i++) vm.update(camera, 1 / 60, 0, true, false);
  assert.equal(vm.socket.visible, false);
  assert.equal(vm.leftSocket.visible, false);
});
