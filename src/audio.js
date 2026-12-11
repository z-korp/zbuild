import * as THREE from 'three/webgpu';

// Synthesized sound (no audio files): short cues for the game's actions.
// Browsers only start audio after a user gesture, so call `unlock()` from the click that locks
// the pointer.

export class GameAudio {
  /** @param {THREE.Camera} camera */
  constructor(camera) {
    this.listener = new THREE.AudioListener();
    camera.add(this.listener);
    this.ctx = this.listener.context;
  }

  /** The portal's low hum, held at `level` (0..1); it grows as stones wake the portal. */
  portalHum(level) {
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    if (!this.hum) {
      const gain = ctx.createGain(); // master: the level
      gain.gain.value = 0;
      const trem = ctx.createGain(); // slow swell, 0.75..1.25
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 0.35;
      depth.gain.value = 0.25;
      lfo.connect(depth).connect(trem.gain);
      trem.connect(gain);
      const voices = [
        ['sine', 55, 1],
        ['sine', 82.6, 0.5],
        ['triangle', 110.4, 0.18],
      ].map(([type, f, v]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.value = f;
        g.gain.value = v;
        o.connect(g).connect(trem);
        o.start();
        return o;
      });
      lfo.start();
      gain.connect(this.listener.getInput());
      this.hum = { gain, voices, lfo, level: 0 };
    }
    // Only touch the graph when it changes enough to hear
    if (Math.abs(level - this.hum.level) < 0.01) return;
    this.hum.level = level;
    this.hum.gain.gain.setTargetAtTime(0.09 * level, ctx.currentTime, 0.3);
  }

  unlock() {
    if (this.ctx.state !== 'running') this.ctx.resume();
  }

  /**
   * Short synthesized cue: 'pickup' | 'drop' | 'pour' | 'brew' | 'drink' | 'gulp' | 'bubble' | 'pop' | 'boom' | 'splash' | 'fade' | 'win'
   * | 'socket' | 'portal' | 'locked' | 'acid' | 'stomp' | 'roar' | 'grab' | 'sting' | 'rumble' | 'bite' | 'heartbeat' | 'bookOpen' | 'bookClose' | 'pageFlip'.
   */
  blip(kind, level = 1) {
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const rustle = (start, dur, f0, f1, vol) => {
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.sin((i / len) * Math.PI);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.6;
      filter.frequency.setValueAtTime(f0, t + start);
      filter.frequency.exponentialRampToValueAtTime(f1, t + start + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(Math.max(vol * level, 0.0002), t + start + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      src.connect(filter).connect(g).connect(this.listener.getInput());
      src.start(t + start);
    };
    const tone = (type, f0, f1, start, dur, vol) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t + start);
      o.frequency.exponentialRampToValueAtTime(f1, t + start + dur);
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(Math.max(vol * level, 0.0002), t + start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      o.connect(g).connect(this.listener.getInput());
      o.start(t + start);
      o.stop(t + start + dur + 0.05);
    };
    switch (kind) {
      case 'pickup':
        tone('triangle', 300, 700, 0, 0.12, 0.15);
        break;
      case 'drop':
        tone('triangle', 500, 200, 0, 0.14, 0.15);
        break;
      case 'pour':
        tone('sine', 900, 250, 0, 0.25, 0.12);
        tone('sine', 400, 120, 0.12, 0.2, 0.08);
        break;
      case 'brew':
        for (let i = 0; i < 6; i++) tone('sine', 200 + Math.random() * 300, 500 + Math.random() * 500, i * 0.07, 0.1, 0.08);
        tone('triangle', 520, 1040, 0.45, 0.3, 0.12);
        break;
      case 'drink':
        for (let i = 0; i < 3; i++) tone('sine', 260, 180, i * 0.14, 0.11, 0.14);
        tone('sine', 400, 1600, 0.45, 0.5, 0.1);
        break;
      case 'gulp':
        for (let i = 0; i < 3; i++) tone('sine', 260, 180, i * 0.14, 0.11, 0.14);
        break;
      case 'bubble':
        // One heartbeat of the "taking effect" build-up; level 0..1 grows with it
        tone('sine', 300 + Math.random() * 200, 700 + Math.random() * 500, 0, 0.09, 0.025 + 0.05 * level);
        break;
      case 'pop':
        tone('sine', 400, 1600, 0, 0.4, 0.1);
        tone('triangle', 900, 1400, 0.02, 0.12, 0.08);
        break;
      case 'splash':
        tone('sawtooth', 1800, 300, 0, 0.25, 0.06);
        break;
      case 'boom':
        tone('sawtooth', 120, 30, 0, 0.9, 0.35);
        tone('square', 300, 40, 0, 0.5, 0.15);
        break;
      case 'fade':
        tone('sine', 900, 300, 0, 0.5, 0.08);
        break;
      case 'socket':
        tone('triangle', 180, 90, 0, 0.3, 0.2);
        [659, 988].forEach((f, i) => tone('sine', f, f, 0.12 + i * 0.12, 0.35, 0.1));
        break;
      case 'portal':
        for (let i = 0; i < 8; i++) tone('sine', 220 * (1 + i * 0.25), 440 * (1 + i * 0.25), i * 0.09, 0.6, 0.07);
        break;
      case 'locked':
        tone('square', 140, 110, 0, 0.18, 0.08);
        tone('square', 120, 90, 0.2, 0.22, 0.08);
        break;
      case 'acid':
        tone('sawtooth', 900, 120, 0, 0.5, 0.12);
        for (let i = 0; i < 5; i++) tone('sine', 300 + Math.random() * 500, 120, 0.1 + i * 0.06, 0.12, 0.08);
        break;
      case 'stomp':
        tone('sine', 70, 28, 0, 0.7, 0.45);
        tone('triangle', 110, 40, 0, 0.35, 0.2);
        break;
      case 'roar':
        tone('sawtooth', 95, 48, 0, 2.6, 0.32);
        tone('sawtooth', 142, 60, 0.05, 2.4, 0.2);
        tone('square', 60, 35, 0.2, 2.2, 0.12);
        break;
      case 'grab':
        tone('sawtooth', 400, 60, 0, 0.6, 0.25);
        tone('sine', 900, 200, 0.05, 0.4, 0.12);
        break;
      case 'sting':
        // Midnight: a dissonant swell, a minor second over a low tritone
        [110, 116.5, 155.6, 233].forEach((f, i) => tone(i % 2 ? 'sawtooth' : 'triangle', f, f * 0.94, 0.02 * i, 2.8, 0.09));
        tone('sine', 880, 660, 0, 1.6, 0.05);
        break;
      case 'rumble':
        // The spectre rising: a long sub rumble under breathy noise
        tone('sine', 46, 30, 0, 3.2, 0.5);
        tone('triangle', 70, 38, 0.1, 3, 0.18);
        rustle(0, 3.2, 160, 60, 0.32);
        break;
      case 'heartbeat':
        // Lub-dub, felt more than heard
        tone('sine', 62, 38, 0, 0.16, 0.42);
        tone('sine', 55, 34, 0.24, 0.2, 0.3);
        break;
      case 'bite':
        // Jaws: a hard low slam with a wet crunch
        tone('square', 160, 38, 0, 0.35, 0.4);
        tone('sawtooth', 90, 30, 0, 0.6, 0.35);
        rustle(0, 0.28, 2600, 500, 0.5);
        rustle(0.08, 0.22, 1400, 300, 0.4);
        break;
      case 'win':
        [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, i * 0.15, 0.3, 0.12));
        break;
      case 'bookOpen':
        rustle(0, 0.24, 900, 2100, 0.16);
        tone('sine', 392, 587, 0.06, 0.26, 0.05);
        break;
      case 'bookClose':
        rustle(0, 0.18, 1800, 750, 0.14);
        tone('triangle', 160, 82, 0.05, 0.14, 0.1);
        break;
      case 'pageFlip':
        rustle(0, 0.26, 1300, 2900, 0.18);
        tone('sine', 520, 680, 0.04, 0.16, 0.025);
        break;
    }
  }
}
