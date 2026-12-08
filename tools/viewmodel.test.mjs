import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ACTIONS, REST_CLIPS, envelope, viewmodelFov, Viewmodel } from '../src/viewmodel.js';
import { ApprenticeKit, LOCO_SOURCES, TP_ACTION_DEFS, TP_POSE_DEFS } from '../src/apprentice.js';
import {
  MUSHY_FPS,
  filterArmsOnlyGeometry,
  prepareMushyClip,
  stripMushyRootMotion,
} from '../src/mushy.js';

const EXPECTED_GAME_CLIPS = [
  'game_idle',
  'game_walk',
  'game_run',
  'game_jump',
  'game_hold',
  'game_hold_walk',
  'game_grab',
  'game_pickup',
  'game_throw',
  'game_drink',
  'game_stir',
  'game_punch_R',
  'game_punch_L',
  'game_book_hold',
];

function loadGlb(path) {
  const buf = fs.readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
}

test('mushy_33anims.glb exposes all 14 game_* clips and native sockets (hand_R_socket, grip_R, hand_L_socket)', async () => {
  const mushy = await loadGlb('public/models/mushy_33anims.glb');
  const names = new Set(mushy.animations.map((c) => c.name));
  assert.equal(mushy.animations.length, 14, `expected 14 game_* clips, got ${mushy.animations.length}`);
  for (const name of EXPECTED_GAME_CLIPS) {
    assert.ok(names.has(name), `missing clip ${name} in mushy_33anims.glb`);
  }
  for (const sock of ['hand_R_socket', 'grip_R', 'hand_L_socket']) {
    const node = mushy.scene.getObjectByName(sock);
    assert.ok(node, `missing native socket ${sock} in mushy_33anims.glb`);
  }
});

test('ACTIONS timings satisfy 0 < at <= clip.duration at timeScale 1.0 on mushy_33anims.glb and apprenti_fp.glb', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const mushyClips = new Map(mushy.animations.map((c) => [c.name, c]));
  const bookClips = new Map(book.animations.map((c) => [c.name, c]));

  for (const [name, def] of Object.entries(ACTIONS)) {
    if (def.book) {
      const clip = bookClips.get(def.clip);
      assert.ok(clip, `missing book clip ${def.clip} for action ${name}`);
      assert.ok(def.at > 0, `${name}: at (${def.at}) must be > 0`);
      assert.ok(def.at <= clip.duration + 1e-3, `${name}: at (${def.at}) exceeds clip duration (${clip.duration})`);
    } else {
      const src = mushyClips.get(def.src);
      assert.ok(src, `missing game_* clip ${def.src} for action ${name}`);
      assert.equal(def.timeScale, 1.0, `${name}: expected native timeScale 1.0`);
      const clip = prepareMushyClip(src, { name: def.clip });
      assert.ok(def.at > 0, `${name}: at (${def.at}) must be > 0`);
      assert.ok(def.at <= clip.duration + 1e-3, `${name}: at (${def.at}) exceeds duration (${clip.duration})`);
    }
  }
  assert.equal(ACTIONS.punch.clip, 'game_punch_R');
  assert.equal(ACTIONS.punchLeft.clip, 'game_punch_L');
});

test('all resting clips (1P + 3P) map to authored game_* clips and grimoire clip exists', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const mushyNames = new Set(mushy.animations.map((c) => c.name));
  for (const [key, def] of Object.entries(REST_CLIPS)) {
    assert.ok(mushyNames.has(def.src), `missing resting clip "${def.src}" for ${key}`);
  }
  for (const [key, def] of Object.entries(LOCO_SOURCES)) {
    assert.ok(mushyNames.has(def.src), `missing 3P loco clip "${def.src}" for ${key}`);
  }
  for (const [key, def] of Object.entries(TP_ACTION_DEFS)) {
    assert.ok(mushyNames.has(def.src), `missing 3P action clip "${def.src}" for ${key}`);
  }
  for (const [key, def] of Object.entries(TP_POSE_DEFS)) {
    assert.ok(mushyNames.has(def.src), `missing 3P pose clip "${def.src}" for ${key}`);
  }
  assert.ok(book.animations.some((c) => c.name === 'fp_book_idle'), 'missing fp_book_idle on apprenti_fp.glb');
});

test('all 14 game_* clips have zero horizontal hips drift and preserve vertical bounce on locomotion', async () => {
  const mushy = await loadGlb('public/models/mushy_33anims.glb');
  for (const raw of mushy.animations) {
    const track = raw.tracks.find((t) => /Hips\.position$/.test(t.name));
    assert.ok(track, `missing Hips.position track on ${raw.name}`);
    const v = track.values;
    const [x0, y0] = [v[0], v[1]];
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < v.length; i += 3) {
      assert.ok(Math.abs(v[i] - x0) < 1e-4, `${raw.name}: horizontal X drifted`);
      assert.ok(Math.abs(v[i + 1] - y0) < 1e-4, `${raw.name}: horizontal Y (+Z fwd) drifted`);
      minZ = Math.min(minZ, v[i + 2]);
      maxZ = Math.max(maxZ, v[i + 2]);
    }
    if (['game_walk', 'game_run', 'game_hold_walk', 'game_jump'].includes(raw.name)) {
      assert.ok(maxZ - minZ > 0.05, `${raw.name}: vertical bounce Z should remain intact`);
    }
    // stripMushyRootMotion remains idempotent
    const clean = stripMushyRootMotion(raw);
    const cleanTrack = clean.tracks.find((t) => /Hips\.position$/.test(t.name));
    assert.ok(cleanTrack);
  }
});

test('filterArmsOnlyGeometry strips head/torso/legs and keeps only arm & hand triangles', async () => {
  const mushy = await loadGlb('public/models/mushy_33anims.glb');
  const mesh = mushy.scene.getObjectByName('mesh_char_27');
  assert.ok(mesh && mesh.isSkinnedMesh, 'missing SkinnedMesh mesh_char_27');
  const totalTris = mesh.geometry.index.count / 3;
  const filtered = filterArmsOnlyGeometry(mesh, 0.85);
  const keptTris = filtered.index.count / 3;
  assert.ok(keptTris > 850 && keptTris < 1150, `expected ~995 arm triangles, got ${keptTris} (of ${totalTris})`);
  const bones = mesh.skeleton.bones;
  const si = filtered.attributes.skinIndex;
  const sw = filtered.attributes.skinWeight;
  for (let t = 0; t < filtered.index.count; t++) {
    const vi = filtered.index.getX(t);
    let w = 0;
    for (let k = 0; k < 4; k++) {
      if (/^mixamorig:?(Left|Right)(Arm|ForeArm|Hand)/.test(bones[si.getComponent(vi, k)]?.name ?? '')) {
        w += sw.getComponent(vi, k);
      }
    }
    assert.ok(w >= 0.85 - 1e-5, `kept vertex ${vi} has arm weight ${w} < 0.85`);
  }
});

test('Viewmodel uses native hand_R_socket & grip_R, alternates R/L punches, drinks right-handed, and holds Grimoire with game_book_hold', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.03, 100);

  // Native sockets preserved untouched (child mounts carry unitScale)
  assert.ok(vm.rightHandSocket?.isBone && vm.rightHandSocket.name === 'hand_R_socket', 'expected native hand_R_socket bone');
  assert.ok(vm.gripSocket?.isBone && vm.gripSocket.name === 'grip_R', 'expected native grip_R bone');
  assert.ok(vm.leftHandSocket?.isBone && vm.leftHandSocket.name === 'hand_L_socket', 'expected native hand_L_socket bone');
  assert.equal(vm.socket.parent, vm.rightHandMount, 'carrier must sit under rightHandMount');
  assert.equal(vm.rightHandMount.parent, vm.rightHandSocket, 'rightHandMount must sit under native hand_R_socket');
  assert.equal(vm.grip.parent, vm.gripSocket, 'grip mount must sit under native grip_R');
  assert.equal(typeof vm.socket.userData.fitHeld, 'function', 'expected fitHeld calibrator on socket');
  assert.ok(vm.socket.userData.upright.ingredient && vm.socket.userData.upright.potion);

  // Grimoire meshes & hidden legacy hands
  assert.equal(Object.keys(vm.pageMaterials).length, 4, 'all 4 grimoire page materials must exist');
  assert.equal(vm.bookMeshes.length, 5, 'Grimoire + 4 page meshes must exist');
  const oldHands = vm.bookModel.getObjectByName('Apprenti_FP_Mains');
  assert.equal(oldHands?.visible, false, 'legacy Apprenti_FP_Mains must be hidden');
  assert.ok(vm.stirBowl.z < -0.2, `stirBowl should sit ahead of camera, got ${vm.stirBowl.toArray()}`);

  for (const key of Object.keys(REST_CLIPS)) {
    assert.ok(vm.actions[key], `missing rest action ${key}`);
  }
  for (const def of Object.values(ACTIONS)) {
    assert.ok(vm.actions[def.clip], `missing action clip ${def.clip}`);
  }

  // Right / Left alternating punches
  vm.act('punch');
  assert.equal(vm.oneShot.name, 'punch');
  assert.equal(vm.oneShot.def.clip, 'game_punch_R');
  vm.act('punch');
  assert.equal(vm.oneShot.name, 'punchLeft');
  assert.equal(vm.oneShot.def.clip, 'game_punch_L');
  vm.act('punch');
  assert.equal(vm.oneShot.name, 'punch');
  assert.equal(vm.oneShot.def.clip, 'game_punch_R');

  // game_drink keeps the flask on right hand (hand_R_socket), NO left-hand swap!
  vm.setHeld('potion');
  vm.act('drink');
  vm.update(cam, 0.016, 0, true, false);
  assert.equal(vm.oneShot.def.clip, 'game_drink');
  assert.equal(vm.socket.parent, vm.rightHandMount, 'drink must keep flask on right hand_R_socket');
  assert.equal(vm.socket.visible, true);

  // Grimoire keeps Mushy POV arms visible and plays game_book_hold
  vm.oneShot = null;
  vm.openBook();
  vm.update(cam, 0.016, 0, true, false);
  assert.equal(vm.bookOpen, true);
  assert.equal(vm.model.visible, true, 'Mushy POV arms must remain visible while reading the Grimoire');
  assert.equal(vm.current, vm.actions.game_book_hold, 'Mushy POV arms must play game_book_hold while reading');
  assert.equal(vm.socket.visible, false, 'held prop socket hides while holding the Grimoire');
  assert.ok(vm.bookMeshes.every((m) => m.visible), 'Grimoire + pages must be visible');
});

test('ApprenticeKit 3P rig wires all 14 game_* clips and keeps held props on native hand_R_socket during drink', async () => {
  const mushy = await loadGlb('public/models/mushy_33anims.glb');
  const kit = new ApprenticeKit(mushy);
  const body = kit.create(0.5);

  assert.equal(body.handSocket.name, 'hand_R_socket');
  assert.equal(body.gripSocket.name, 'grip_R');
  assert.ok(body.upperActions.tp_punch && body.upperActions.tp_punchLeft);
  assert.ok(body.upperActions.tp_drink && body.upperActions.tp_stir && body.upperActions.tp_book);

  const flask = new THREE.Group();
  body.hold(flask, 'potion');
  body.setPose('potion');
  body.action('drink');
  body.update('idle', 0, false, 1, 0.05);
  assert.equal(flask.parent, body.handSocket, '3P drink must keep potion on native hand_R_socket');
  assert.equal(flask.visible, true);
});

test('envelope returns smooth [0, 1] profile with exact endpoints', () => {
  assert.equal(envelope(0, 0.1, 0.3, 0.7, 0.9), 0);
  assert.equal(envelope(0.1, 0.1, 0.3, 0.7, 0.9), 0);
  assert.equal(envelope(0.5, 0.1, 0.3, 0.7, 0.9), 1);
  assert.equal(envelope(0.9, 0.1, 0.3, 0.7, 0.9), 0);
  const mid = envelope(0.2, 0.1, 0.3, 0.7, 0.9);
  assert.ok(mid > 0.45 && mid < 0.55);
});

test('Viewmodel.prototype.restClip selects the expected game_* resting clip for each state', () => {
  const restClip = Viewmodel.prototype.restClip;
  assert.equal(restClip.call({ bookOpen: true, held: null }, 0, false, true), 'fp_book_idle');
  assert.equal(restClip.call({ bookOpen: false, held: 'ingredient' }, 0, false, true), 'game_hold');
  assert.equal(restClip.call({ bookOpen: false, held: 'ingredient' }, 1.2, false, true), 'game_hold_walk');
  assert.equal(restClip.call({ bookOpen: false, held: 'potion' }, 0, false, true), 'game_hold_potion');
  assert.equal(restClip.call({ bookOpen: false, held: 'potion' }, 1.2, false, true), 'game_hold_walk');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 0, false, false), 'game_jump');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 1.2, false, true), 'game_walk');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 3.1, true, true), 'game_run');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 0, false, true), 'game_idle');
});

test('viewmodelFov stays fixed at 75 deg base (with 78 deg H floor) regardless of world FOV surges', () => {
  assert.ok(Math.abs(viewmodelFov(16 / 10, 1) - 75) < 1e-6);
  assert.ok(Math.abs(viewmodelFov(16 / 9, 1) - 75) < 1e-6);
  assert.ok(Math.abs(viewmodelFov(16 / 10, 0.62) - 50.89) < 0.05);
  assert.ok(Math.abs(viewmodelFov(1, 1) - 78) < 1e-6);
  assert.ok(viewmodelFov(0.6, 1) > 100);
});

test('non-book actions cleanly close an open grimoire while bookFlip keeps it open', () => {
  const stubAction = () => ({
    stopped: false,
    reset() { return this; },
    play() { return this; },
    crossFadeFrom() { return this; },
    stop() { this.stopped = true; },
  });
  for (const name of ['stir', 'drink', 'throw', 'pickup', 'grab', 'punch']) {
    const closeAction = stubAction();
    const vm = {
      bookOpen: true,
      zoom: 0.62,
      punchLeft: false,
      oneShot: null,
      current: null,
      currentBook: null,
      actions: {
        [ACTIONS[name].clip]: stubAction(),
        fp_book_close: closeAction,
      },
      flush() {},
      aimAt() { return null; },
    };
    Viewmodel.prototype.act.call(vm, name);
    assert.equal(vm.bookOpen, false, `${name} should close bookOpen`);
    assert.equal(vm.zoom, 1, `${name} should reset zoom`);
    assert.equal(closeAction.stopped, true, `${name} should stop fp_book_close`);
  }
  const vmBook = {
    bookOpen: true,
    zoom: 0.62,
    punchLeft: false,
    oneShot: null,
    current: null,
    currentBook: null,
    actions: { [ACTIONS.bookFlip.clip]: stubAction(), fp_book_close: stubAction() },
    flush() {},
    aimAt() { return null; },
  };
  Viewmodel.prototype.act.call(vmBook, 'bookFlip');
  assert.equal(vmBook.bookOpen, true);
  assert.equal(vmBook.zoom, 0.62);
  assert.equal(MUSHY_FPS, 30);
});
