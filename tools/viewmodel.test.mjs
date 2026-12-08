import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ACTIONS, REST_CLIPS, envelope, viewmodelFov, Viewmodel } from '../src/viewmodel.js';
import {
  MUSHY_FPS,
  filterArmsOnlyGeometry,
  prepareMushyClip,
  stripMushyRootMotion,
} from '../src/mushy.js';

function loadGlb(path) {
  const buf = fs.readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
}

test('ACTIONS timings satisfy 0 < at <= clip.duration on mushy_33anims.glb and apprenti_fp.glb', async () => {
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
      assert.ok(src, `missing Mixamo clip ${def.src} for action ${name}`);
      const clip = prepareMushyClip(src, {
        name: def.clip,
        startFrame: def.startFrame,
        endFrame: def.endFrame,
      });
      assert.ok(def.at > 0, `${name}: at (${def.at}) must be > 0`);
      assert.ok(def.at <= clip.duration + 1e-3, `${name}: at (${def.at}) exceeds prepared duration (${clip.duration})`);
    }
  }
});

test('all required resting clips exist on mushy_33anims.glb and grimoire clip on apprenti_fp.glb', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const mushyNames = new Set(mushy.animations.map((c) => c.name));
  for (const [key, def] of Object.entries(REST_CLIPS)) {
    assert.ok(mushyNames.has(def.src), `missing resting Mixamo clip "${def.src}" for ${key}`);
  }
  assert.ok(book.animations.some((c) => c.name === 'fp_book_idle'), 'missing fp_book_idle on apprenti_fp.glb');
});

test('stripMushyRootMotion pins horizontal hips X/Y while preserving vertical Z bounce', async () => {
  const mushy = await loadGlb('public/models/mushy_33anims.glb');
  for (const name of ['Walking', 'Running', 'holding walk']) {
    const raw = mushy.animations.find((c) => c.name === name);
    assert.ok(raw, `missing ${name}`);
    const clean = stripMushyRootMotion(raw);
    const track = clean.tracks.find((t) => /Hips\.position$/.test(t.name));
    assert.ok(track, `missing Hips.position track on ${name}`);
    const v = track.values;
    const [x0, y0] = [v[0], v[1]];
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < v.length; i += 3) {
      assert.ok(Math.abs(v[i] - x0) < 1e-6, `${name}: horizontal X drifted`);
      assert.ok(Math.abs(v[i + 1] - y0) < 1e-6, `${name}: horizontal Y (+Z fwd) drifted`);
      minZ = Math.min(minZ, v[i + 2]);
      maxZ = Math.max(maxZ, v[i + 2]);
    }
    assert.ok(maxZ - minZ > 0.05, `${name}: vertical bounce Z should remain intact`);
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
  // Every kept vertex must have >= 0.85 weight on arm/hand bones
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

test('Viewmodel initializes sockets, grimoire pages, and Mixamo actions cleanly', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  assert.ok(vm.socket, 'missing hand_R_socket carrier');
  assert.ok(vm.rightHandSocket && vm.leftHandSocket, 'missing R/L hand sockets');
  assert.ok(vm.grip, 'missing grip_R socket');
  assert.ok(vm.socket.userData.upright.ingredient, 'missing upright quaternion for ingredient');
  assert.ok(vm.socket.userData.upright.potion, 'missing upright quaternion for potion');
  assert.equal(Object.keys(vm.pageMaterials).length, 4, 'all 4 grimoire page materials must exist');
  assert.equal(vm.bookMeshes.length, 5, 'Grimoire + 4 page meshes must exist');
  const oldHands = vm.bookModel.getObjectByName('Apprenti_FP_Mains');
  assert.equal(oldHands?.visible, false, 'legacy Apprenti_FP_Mains must be hidden');
  assert.ok(vm.stirBowl.z < -0.2, `stirBowl should sit ahead of camera, got ${vm.stirBowl.toArray()}`);
  for (const key of Object.keys(REST_CLIPS)) {
    assert.ok(vm.actions[key], `missing action ${key}`);
  }
  for (const def of Object.values(ACTIONS)) {
    assert.ok(vm.actions[def.clip], `missing action clip ${def.clip}`);
  }
});

test('envelope returns smooth [0, 1] profile with exact endpoints', () => {
  assert.equal(envelope(0, 0.1, 0.3, 0.7, 0.9), 0);
  assert.equal(envelope(0.1, 0.1, 0.3, 0.7, 0.9), 0);
  assert.equal(envelope(0.5, 0.1, 0.3, 0.7, 0.9), 1);
  assert.equal(envelope(0.9, 0.1, 0.3, 0.7, 0.9), 0);
  const mid = envelope(0.2, 0.1, 0.3, 0.7, 0.9);
  assert.ok(mid > 0.45 && mid < 0.55);
});

test('Viewmodel.prototype.restClip selects the expected resting clip for each state', () => {
  const restClip = Viewmodel.prototype.restClip;
  assert.equal(restClip.call({ bookOpen: true, held: null }, 0, false, true), 'fp_book_idle');
  assert.equal(restClip.call({ bookOpen: false, held: 'ingredient' }, 0, false, true), 'mushy_hold');
  assert.equal(restClip.call({ bookOpen: false, held: 'ingredient' }, 1.2, false, true), 'mushy_hold_walk');
  assert.equal(restClip.call({ bookOpen: false, held: 'potion' }, 0, false, true), 'mushy_hold_potion');
  assert.equal(restClip.call({ bookOpen: false, held: 'potion' }, 1.2, false, true), 'mushy_hold_walk');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 0, false, false), 'mushy_jump');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 1.2, false, true), 'mushy_walk');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 3.1, true, true), 'mushy_run');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 0, false, true), 'mushy_idle');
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

test('pickup and grab timings are snappy (0.6-0.95s effective) and armsPivot interpolates smoothly', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  for (const name of ['grab', 'pickup']) {
    const def = ACTIONS[name];
    const act = vm.actions[def.clip];
    const effDur = act.getClip().duration / def.timeScale;
    const effAt = def.at / def.timeScale;
    assert.ok(effDur >= 0.6 && effDur <= 0.95, `${name} effective duration ${effDur.toFixed(2)}s outside 0.60-0.95s`);
    assert.ok(effAt >= 0.25 && effAt <= effDur * 0.72, `${name} contact at ${effAt.toFixed(2)}s outside sweet spot`);
  }

  // fitHeld scales bulky ingredients & potions cleanly without hand clipping
  assert.equal(typeof vm.socket.userData.fitHeld, 'function', 'fitHeld hook must be registered on socket');
  const probeIng = new THREE.Group();
  vm.socket.userData.fitHeld(probeIng, 'ingredient', 'amethyst');
  assert.ok(probeIng.scale.x > 0.2 && probeIng.scale.x <= 0.34, `amethyst scale ${probeIng.scale.x} should avoid hand clip`);
  const probePot = new THREE.Group();
  vm.socket.userData.fitHeld(probePot, 'potion', null);
  assert.ok(probePot.scale.x > 0.22 && probePot.scale.x <= 0.34, `potion scale ${probePot.scale.x} should fit palm`);

  // POV_FRAME transition is damped smoothly (no instant snap at dt=0 or single 16ms frame)
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 10);
  const startY = vm.armsPivot.position.y;
  const startRotX = vm.armsPivot.rotation.x;
  vm.act('pickup');
  vm.update(cam, 0, 0, true, false);
  assert.equal(vm.armsPivot.position.y, startY, 'dt=0 must not snap armsPivot.position');
  assert.equal(vm.armsPivot.rotation.x, startRotX, 'dt=0 must not snap armsPivot.rotation.x');
  vm.update(cam, 1 / 60, 0, true, false);
  const dPos = Math.abs(vm.armsPivot.position.y - startY);
  const dRot = Math.abs(vm.armsPivot.rotation.x - startRotX);
  assert.ok(dPos < 0.02, `single-frame armsPivot pos step too large: ${dPos}`);
  assert.ok(dRot < 0.12, `single-frame armsPivot rotX step too large: ${dRot}`);

  // Step through full pickup -> hold and ensure cameraPitch settles cleanly back to 0
  // and neither severed shoulder stump ever enters the POV frustum
  const shR = vm.model.getObjectByName('mixamorigRightArm');
  const shL = vm.model.getObjectByName('mixamorigLeftArm');
  let maxPitch = 0;
  for (let i = 0; i < 65; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    if (vm.cameraPitch > maxPitch) maxPitch = vm.cameraPitch;
    for (const sh of [shR, shL]) {
      const sp = sh.getWorldPosition(new THREE.Vector3());
      const ndc = sp.clone().project(vm.camera);
      const visible = sp.z < -0.02 && Math.abs(ndc.x) < 1.0 && Math.abs(ndc.y) < 1.0;
      assert.equal(visible, false, `shoulder ${sh.name} entered POV frustum at frame ${i}: ndc=${ndc.toArray()}`);
    }
  }
  assert.ok(maxPitch > 0.04 && maxPitch <= 0.2, `pickup cameraPitch peak (${maxPitch.toFixed(3)}) should be subtle`);
  assert.equal(vm.cameraPitch, 0, 'cameraPitch must return cleanly to 0 after pickup finishes');
});
