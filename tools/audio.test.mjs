import test from 'node:test';
import assert from 'node:assert/strict';
import { GameAudio } from '../src/audio.js';

// Record the actual graph built by GameAudio without a browser or an audio device.
function audioGraph(t, sampleRate = 48000) {
  let seed = 42;
  t.mock.method(Math, 'random', () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  const nodes = [];
  const param = (value) => ({
    value,
    events: [],
    setValueAtTime(value, time) { this.events.push({ kind: 'set', value, time }); },
    linearRampToValueAtTime(value, time) { this.events.push({ kind: 'linear', value, time }); },
    exponentialRampToValueAtTime(value, time) { this.events.push({ kind: 'exponential', value, time }); },
    setTargetAtTime(value, time, constant) { this.events.push({ kind: 'target', value, time, constant }); },
  });
  const node = (kind, props = {}) => {
    const n = {
      kind, connections: [], starts: [], ...props,
      connect(target) { this.connections.push(target); return target; },
      start(time) { this.starts.push(time); },
      stop() {},
    };
    nodes.push(n);
    return n;
  };
  const ctx = {
    state: 'running', currentTime: 0, sampleRate,
    createGain: () => node('gain', { gain: param(1) }),
    createDelay: () => node('delay', { delayTime: param(0) }),
    createBiquadFilter: () => node('filter', { type: 'lowpass', frequency: param(350), Q: param(1) }),
    createOscillator: () => node('oscillator', { type: 'sine', frequency: param(440), detune: param(0) }),
    createStereoPanner: () => node('panner', { pan: param(0) }),
    createBufferSource: () => node('source', { loop: false }),
    createBuffer(channels, length) {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
  };
  const audio = Object.assign(Object.create(GameAudio.prototype), {
    ctx, musicBus: node('musicBus'), sfxBus: node('sfxBus'),
    music: null, tension: 0, mood: 'play',
  });
  audio.unlock();
  return { audio, nodes };
}

test('wind stays quiet and warm across its entire modulation range, on the music bus only', (t) => {
  const { audio, nodes } = audioGraph(t);
  const wind = nodes.find((n) => n.kind === 'source' && n.loop);
  assert.ok(wind, 'the forest still has a wind bed');
  const [filter] = wind.connections;
  const [gain] = filter.connections;
  assert.equal(filter.type, 'lowpass');
  assert.ok(gain.gain.value > 0 && gain.gain.value <= 0.04, 'wind must stay at least 80% below its old 0.22 gain');
  assert.ok(filter.Q.value <= -3, 'no resonant emphasis at the wind cutoff (lowpass Q is in dB)');

  const depth = nodes.find((n) => n.connections.includes(filter.frequency));
  const lfo = nodes.find((n) => n.connections.includes(depth));
  assert.equal(lfo.type, 'sine', 'gusts must change smoothly');
  assert.ok(lfo.frequency.value > 0 && lfo.frequency.value <= 0.05, 'at least 20 seconds between swells');
  assert.ok(depth.gain.value >= 0 && depth.gain.value <= 80, 'no large brightness surges');
  assert.ok(filter.frequency.value - depth.gain.value >= 150);
  assert.ok(filter.frequency.value + depth.gain.value <= 350, 'even the brightest gust stays warm');
  assert.deepEqual(gain.connections, [audio.music.bed]);
  assert.deepEqual(audio.music.bed.connections, [audio.musicBus]);
  assert.equal(nodes.some((n) => n.connections.includes(audio.sfxBus)), false);

  audio.setTension(1);
  audio.setMood('end');
  audio.setMood('play');
  audio.unlock();
  assert.equal(nodes.filter((n) => n.kind === 'source' && n.loop).length, 1, 'repeated gestures and round changes must not stack wind');
});

for (const sampleRate of [44100, 48000]) {
  test(`wind noise is warm and its loop boundary is silent at ${sampleRate} Hz`, (t) => {
    const { nodes } = audioGraph(t, sampleRate);
    const data = nodes.find((n) => n.kind === 'source' && n.loop).buffer.getChannelData(0);
    assert.ok(data.length >= sampleRate * 4);
    assert.equal(Math.abs(data[0]), 0);
    assert.equal(Math.abs(data.at(-1)), 0);
    let power = 0;
    let differencePower = 0;
    for (let i = 0; i < data.length; i++) {
      assert.ok(Number.isFinite(data[i]));
      power += data[i] ** 2;
      if (i) differencePower += (data[i] - data[i - 1]) ** 2;
    }
    const rms = Math.sqrt(power / data.length);
    assert.ok(rms > 0.05 && rms < 0.4, `quiet, non-silent source noise: RMS ${rms}`);
    assert.ok(Math.sqrt(differencePower / power) < 0.22, 'neighboring samples must be smooth, not white hiss');
    const edgeSamples = Math.floor(sampleRate * 0.01);
    const edgePeak = Math.max(...data.slice(0, edgeSamples).map(Math.abs), ...data.slice(-edgeSamples).map(Math.abs));
    assert.ok(edgePeak < 0.02, 'loop edges must ease gently into silence');
  });
}

test('crickets stay soft alongside the quieter wind', (t) => {
  const { audio, nodes } = audioGraph(t);
  audio.ctx.currentTime = 1;
  audio.update();
  const chirps = nodes.filter((n) => n.kind === 'oscillator' && n.frequency.events.length);
  assert.equal(chirps.length, 3);
  for (const chirp of chirps) {
    const start = chirp.frequency.events[0];
    assert.ok(start.value >= 3500 && start.value <= 4200);
    const [gain] = chirp.connections;
    const attack = gain.gain.events[1];
    assert.ok(attack.value > 0 && attack.value <= 0.0045);
    assert.ok(attack.time - start.time >= 0.0079, 'soft chirp onset');
  }
});
