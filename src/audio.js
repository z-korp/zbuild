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

  unlock() {
    if (this.ctx.state !== 'running') this.ctx.resume();
  }

  /** Short synthesized cue: 'pickup' | 'drop' | 'pour' | 'brew' | 'drink' | 'boom' | 'splash' | 'fade' | 'win'. */
  blip(kind) {
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const tone = (type, f0, f1, start, dur, vol) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t + start);
      o.frequency.exponentialRampToValueAtTime(f1, t + start + dur);
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(vol, t + start + 0.01);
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
      case 'win':
        [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, i * 0.15, 0.3, 0.12));
        break;
    }
  }
}
