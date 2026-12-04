import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { ACTIONS, Spring, sanitizeClips, envelope } from '../src/viewmodel.js';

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

test('ACTIONS timings satisfy startAt < at <= endAt <= clip.duration on apprenti_fp.glb', () => {
  const clips = new Map(loadFpClips().map((c) => [c.name, c]));
  for (const [name, def] of Object.entries(ACTIONS)) {
    const clip = clips.get(def.clip);
    assert.ok(clip, `missing clip ${def.clip} for action ${name}`);
    const startAt = def.startAt ?? 0;
    assert.ok(startAt >= 0 && startAt < def.at, `${name}: startAt (${startAt}) must be < at (${def.at})`);
    assert.ok(def.at <= def.endAt, `${name}: at (${def.at}) must be <= endAt (${def.endAt}) so callbacks fire before fade-out`);
    assert.ok(def.endAt <= clip.duration, `${name}: endAt (${def.endAt}) exceeds clip duration (${clip.duration})`);
    assert.ok(def.fadeIn > 0 && def.fadeOut > 0, `${name}: fadeIn/fadeOut must be positive`);
  }
});

test('sanitizeClips eliminates all negative quaternion dot products across apprenti_fp.glb', () => {
  const clips = loadFpClips();
  sanitizeClips(clips);
  for (const clip of clips) {
    for (const track of clip.tracks) {
      if (!(track instanceof THREE.QuaternionKeyframeTrack)) continue;
      const v = track.values;
      for (let i = 4; i < v.length; i += 4) {
        const dot = v[i - 4] * v[i] + v[i - 3] * v[i + 1] + v[i - 2] * v[i + 2] + v[i - 1] * v[i + 3];
        assert.ok(dot >= -1e-6, `${clip.name} ${track.name} key ${i / 4} has negative dot ${dot}`);
      }
    }
  }
});

test('Spring converges stably under normal and coarse (50ms) timesteps', () => {
  for (const dt of [1 / 60, 0.05]) {
    const s = new Spring(150, 18);
    s.impulse(-0.6);
    let minX = 0;
    for (let i = 0; i < Math.ceil(2.5 / dt); i++) {
      const x = s.step(0, dt);
      assert.ok(Number.isFinite(x), 'spring produced non-finite value');
      if (x < minX) minX = x;
    }
    assert.ok(minX < -0.01, `spring should dip after negative impulse (minX=${minX})`);
    assert.ok(Math.abs(s.x) < 1e-3, `spring should settle near 0 (x=${s.x})`);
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
