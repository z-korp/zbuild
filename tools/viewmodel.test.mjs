import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { ACTIONS, envelope, viewmodelFov, Viewmodel } from '../src/viewmodel.js';

function loadFpClips() {
  const buf = fs.readFileSync('public/models/apprenti_fp.glb');
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen;
  const bin = buf.slice(binOff + 8, binOff + 8 + buf.readUInt32LE(binOff));
  const readAcc = (idx) => {
    const acc = json.accessors[idx];
    const bv = json.bufferViews[acc.bufferView];
    const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type];
    return new Float32Array(bin.buffer, bin.byteOffset + off, acc.count * comps);
  };
  return json.animations.map((a) => {
    const tracks = a.channels.map((ch) => {
      const s = a.samplers[ch.sampler];
      const times = readAcc(s.input);
      const vals = readAcc(s.output);
      const name = json.nodes[ch.target.node].name;
      if (ch.target.path === 'translation') return new THREE.VectorKeyframeTrack(`${name}.position`, times, vals);
      if (ch.target.path === 'rotation') return new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, vals);
      return new THREE.VectorKeyframeTrack(`${name}.scale`, times, vals);
    });
    return new THREE.AnimationClip(a.name, -1, tracks);
  });
}

test('ACTIONS timings satisfy 0 < at <= clip.duration on apprenti_fp.glb', () => {
  const clips = new Map(loadFpClips().map((c) => [c.name, c]));
  for (const [name, def] of Object.entries(ACTIONS)) {
    const clip = clips.get(def.clip);
    assert.ok(clip, `missing clip ${def.clip} for action ${name}`);
    assert.ok(def.at > 0, `${name}: at (${def.at}) must be > 0`);
    assert.ok(def.at <= clip.duration + 1e-3, `${name}: at (${def.at}) exceeds clip duration (${clip.duration})`);
  }
});

test('all required resting clips exist on apprenti_fp.glb', () => {
  const names = new Set(loadFpClips().map((c) => c.name));
  for (const clip of ['fp_idle', 'fp_walk', 'fp_run', 'fp_jump', 'fp_hold', 'fp_hold_potion', 'fp_book_idle']) {
    assert.ok(names.has(clip), `missing resting clip ${clip}`);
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
  assert.equal(restClip.call({ bookOpen: false, held: 'ingredient' }, 0, false, true), 'fp_hold');
  assert.equal(restClip.call({ bookOpen: false, held: 'potion' }, 0, false, true), 'fp_hold_potion');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 0, false, false), 'fp_jump');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 1.2, false, true), 'fp_walk');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 3.1, true, true), 'fp_run');
  assert.equal(restClip.call({ bookOpen: false, held: null }, 0, false, true), 'fp_idle');
});

test('viewmodelFov stays fixed at 75 deg base (with 78 deg H floor) regardless of world FOV surges', () => {
  // Standard 16:10 / 16:9 viewports keep exact 75 deg rest FOV and ~50.89 deg reading FOV
  assert.ok(Math.abs(viewmodelFov(16 / 10, 1) - 75) < 1e-6);
  assert.ok(Math.abs(viewmodelFov(16 / 9, 1) - 75) < 1e-6);
  assert.ok(Math.abs(viewmodelFov(16 / 10, 0.62) - 50.89) < 0.05);
  // Narrow square/portrait viewports expand vertical FOV to preserve the 78 deg horizontal floor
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
  // bookFlip preserves bookOpen
  const vmBook = {
    bookOpen: true,
    zoom: 0.62,
    punchLeft: false,
    oneShot: null,
    current: null,
    actions: { [ACTIONS.bookFlip.clip]: stubAction(), fp_book_close: stubAction() },
    flush() {},
    aimAt() { return null; },
  };
  Viewmodel.prototype.act.call(vmBook, 'bookFlip');
  assert.equal(vmBook.bookOpen, true);
  assert.equal(vmBook.zoom, 0.62);
});
