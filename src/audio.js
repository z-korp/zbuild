import * as THREE from 'three/webgpu';

// Synthesized sound (no audio files): a positional growl on the creature and short UI blips.
// Browsers only start audio after a user gesture, so call `unlock()` from the click that locks
// the pointer.

export class GameAudio {
  /** @param {THREE.Camera} camera */
  constructor(camera) {
    this.listener = new THREE.AudioListener();
    camera.add(this.listener);
    this.ctx = this.listener.context;
    this.growl = null;
  }

  unlock() {
    if (this.ctx.state !== 'running') this.ctx.resume();
  }

  /** Low, wobbling growl attached to `object`; louder and higher while it chases. */
  attachGrowl(object) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 55;
    const wobble = ctx.createOscillator();
    wobble.frequency.value = 3;
    const wobbleGain = ctx.createGain();
    wobbleGain.gain.value = 8;
    wobble.connect(wobbleGain).connect(osc.frequency);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    osc.connect(filter);
    osc.start();
    wobble.start();

    const sound = new THREE.PositionalAudio(this.listener);
    sound.setNodeSource(filter);
    sound.setRefDistance(2);
    sound.setRolloffFactor(1.6);
    sound.setMaxDistance(30);
    sound.setVolume(0);
    object.add(sound);
    this.growl = { sound, osc, wobble, filter };
  }

  /** @param {'dormant'|'wander'|'chase'|'stunned'} state */
  setGrowl(state) {
    if (!this.growl) return;
    const t = this.ctx.currentTime;
    const { sound, osc, wobble, filter } = this.growl;
    const cfg = {
      dormant: [0, 55, 3, 320],
      wander: [0.5, 55, 3, 320],
      chase: [1.0, 78, 9, 700],
      stunned: [0.35, 140, 22, 1200],
    }[state] ?? [0, 55, 3, 320];
    sound.gain.gain.setTargetAtTime(cfg[0], t, 0.15);
    osc.frequency.setTargetAtTime(cfg[1], t, 0.2);
    wobble.frequency.setTargetAtTime(cfg[2], t, 0.2);
    filter.frequency.setTargetAtTime(cfg[3], t, 0.2);
  }

  /** Short synthesized cue: 'scan' | 'result' | 'pickup' | 'drop' | 'stun' | 'caught' | 'yes' | 'no' | 'tag'. */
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
      case 'scan':
        tone('sine', 600, 1800, 0, 0.9, 0.08);
        break;
      case 'result':
        tone('square', 1200, 1200, 0, 0.06, 0.05);
        tone('square', 1600, 1600, 0.08, 0.08, 0.05);
        break;
      case 'pickup':
        tone('triangle', 300, 700, 0, 0.12, 0.15);
        break;
      case 'drop':
        tone('triangle', 500, 200, 0, 0.14, 0.15);
        break;
      case 'tag':
        tone('sine', 900, 1300, 0, 0.12, 0.08);
        break;
      case 'stun':
        tone('sawtooth', 1400, 200, 0, 0.5, 0.06);
        break;
      case 'caught':
        tone('sawtooth', 160, 40, 0, 0.8, 0.25);
        break;
      case 'yes':
        tone('sine', 660, 660, 0, 0.12, 0.1);
        tone('sine', 990, 990, 0.14, 0.18, 0.1);
        break;
      case 'no':
        tone('sine', 440, 440, 0, 0.14, 0.1);
        tone('sine', 300, 300, 0.16, 0.22, 0.1);
        break;
    }
  }
}
