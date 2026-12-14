import * as THREE from 'three/webgpu';

// All the game's sound is synthesized at runtime with the Web Audio API: no audio files, so
// nothing to license (see "Audio" in the README). Two buses, music and effects, each with its own
// volume; M mutes both. Browsers only start audio after a user gesture, so call `unlock()` from a
// click or key press.
//
// Music: a night-forest bed (wind, crickets, a distant owl, a low drone and a sparse music-box
// melody in A minor), a tension layer that rises as midnight nears (`setTension`), and stings for
// the win and the loss. Effects: `blip(kind)` short cues, `effect(fx)` one cue per potion effect.

const SETTINGS_KEY = 'blind-brew.audio';
/** A minor pentatonic, A3 to A5 (Hz). */
const SCALE = [220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99, 880];
/**
 * The theme, as [SCALE index, beats]: a rising call, its falling answer, then a variation that
 * climbs to the high A and settles back home. Recognisable after a couple of rounds.
 */
const THEME = [
  [[5, 1], [6, 1], [8, 2], [7, 1], [6, 3]],
  [[5, 1], [6, 1], [4, 2], [3, 1], [5, 3]],
  [[8, 1], [9, 1], [10, 2], [8, 1], [7, 1], [6, 1], [5, 4]],
];

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    const vol = (v, d) => (Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : d);
    return { music: vol(s.music, 0.6), sfx: vol(s.sfx, 0.8), muted: !!s.muted };
  } catch {
    return { music: 0.6, sfx: 0.8, muted: false };
  }
}

export class GameAudio {
  /** @param {THREE.Camera} camera */
  constructor(camera) {
    this.listener = new THREE.AudioListener();
    camera.add(this.listener);
    this.ctx = this.listener.context;
    this.settings = loadSettings();
    this.musicBus = this.ctx.createGain();
    this.sfxBus = this.ctx.createGain();
    this.musicBus.connect(this.listener.getInput());
    this.sfxBus.connect(this.listener.getInput());
    this._applyVolumes(0);
    this.music = null; // built on the first unlock
    this.tension = 0;
    this.mood = 'play'; // 'play' | 'end': the bed fades out once the round is over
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
      gain.connect(this.sfxBus); // follows the effects volume and mute
      this.hum = { gain, voices, lfo, level: 0 };
    }
    // Only touch the graph when it changes enough to hear
    if (Math.abs(level - this.hum.level) < 0.01) return;
    this.hum.level = level;
    this.hum.gain.gain.setTargetAtTime(0.09 * level, ctx.currentTime, 0.3);
  }

  unlock() {
    if (this.ctx.state !== 'running') this.ctx.resume().then(() => this._startMusic());
    else this._startMusic();
  }

  // --- Settings ------------------------------------------------------------------------------

  /** Set a bus volume (0..1): `which` is 'music' or 'sfx'. Saved for the next visit. */
  setVolume(which, v) {
    this.settings[which] = Math.min(Math.max(v, 0), 1);
    this._save();
    this._applyVolumes();
  }

  /** Mute or unmute everything (M key); returns the new state. */
  toggleMute() {
    this.settings.muted = !this.settings.muted;
    this._save();
    this._applyVolumes();
    return this.settings.muted;
  }

  _save() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // private mode: settings last for this visit only
    }
  }

  _applyVolumes(ramp = 0.08) {
    const t = this.ctx.currentTime;
    const on = this.settings.muted ? 0 : 1;
    // Squared: the sliders feel linear to the ear
    this.musicBus.gain.setTargetAtTime(on * this.settings.music ** 2, t, ramp || 0.001);
    this.sfxBus.gain.setTargetAtTime(on * this.settings.sfx ** 2, t, ramp || 0.001);
  }

  // --- Music ---------------------------------------------------------------------------------

  /**
   * 0 (calm) .. 1 (midnight): fades the tension layer in, quiets the crickets, drops the melody.
   * Called every frame: the gain is only re-targeted when the value moves.
   */
  setTension(k) {
    const v = Math.min(Math.max(k, 0), 1);
    if (Math.abs(v - this.tension) < 0.005 && this.music?.tensionSet) return;
    this.tension = v;
    this._applyTension();
  }

  _applyTension() {
    if (!this.music) return;
    this.music.tensionSet = true;
    this.music.tension.gain.setTargetAtTime(this.mood === 'play' ? this.tension * 0.9 : 0, this.ctx.currentTime, 0.8);
  }

  /** 'play' brings the night back, 'end' fades the music out under the end stings. */
  setMood(mood) {
    this.mood = mood;
    if (!this.music) return;
    const t = this.ctx.currentTime;
    this.music.bed.gain.setTargetAtTime(mood === 'play' ? 1 : 0, t, mood === 'play' ? 1.5 : 0.6);
    this._applyTension();
  }

  /** The bed's sustained layers, built once; the scheduled ones (crickets, owl, melody) run in `update`. */
  _startMusic() {
    if (this.music || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const bed = ctx.createGain();
    bed.gain.setValueAtTime(0, t);
    bed.gain.linearRampToValueAtTime(this.mood === 'play' ? 1 : 0, t + 4);
    bed.connect(this.musicBus);
    const tension = ctx.createGain();
    tension.gain.value = 0;
    tension.connect(bed);

    // A soft echo shared by the melody and the owl: the forest's depth
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.43;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.42;
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 1800;
    echo.connect(echoTone).connect(feedback).connect(echo);
    echoTone.connect(bed);

    // Wind: a barely-there warm whisper, shared by the lobby and the clearing.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const data = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      last = last * 0.985 + (Math.random() * 2 - 1) * 0.015; // warmer brown-ish noise
      data[i] = last * 6;
    }
    // Ease both ends to silence so the random loop boundary never clicks.
    const fadeSamples = Math.floor(ctx.sampleRate * 0.12);
    for (let i = 0; i < fadeSamples; i++) {
      const fade = 0.5 - 0.5 * Math.cos(Math.PI * i / fadeSamples);
      data[i] *= fade;
      data[data.length - 1 - i] *= fade;
    }
    const wind = ctx.createBufferSource();
    wind.buffer = noise;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 260;
    windFilter.Q.value = -6; // lowpass Q is in dB: damp the cutoff instead of whistling
    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.035;
    const windDepth = ctx.createGain();
    windDepth.gain.value = 50; // a slow, shallow 210–310 Hz sweep; no bright gusts
    windLfo.connect(windDepth).connect(windFilter.frequency);
    const windGain = ctx.createGain();
    windGain.gain.value = 0.035; // -16 dB / 84% below the original 0.22, before the music bus
    wind.connect(windFilter).connect(windGain).connect(bed);
    wind.start(t);
    windLfo.start(t);

    // Drone: an open fifth low in the dark, slowly swelling
    const drone = ctx.createGain();
    drone.gain.value = 0.035;
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 520;
    droneFilter.connect(drone).connect(bed);
    for (const [type, f, detune] of [
      ['sine', 55, 0],
      ['triangle', 82.41, -6],
      ['triangle', 110, 5],
    ]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = detune;
      o.connect(droneFilter);
      o.start(t);
    }
    const swell = ctx.createOscillator();
    swell.frequency.value = 0.05;
    const swellDepth = ctx.createGain();
    swellDepth.gain.value = 0.015;
    swell.connect(swellDepth).connect(drone.gain);
    swell.start(t);

    // Tension: a minor second high above, beating, over a low growl
    const high = ctx.createGain();
    high.gain.value = 0.018;
    high.connect(tension);
    for (const f of [880, 932.33]) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      o.connect(high);
      o.start(t);
    }
    const growlFilter = ctx.createBiquadFilter();
    growlFilter.type = 'lowpass';
    growlFilter.frequency.value = 180;
    const growl = ctx.createGain();
    growl.gain.value = 0.05;
    growlFilter.connect(growl).connect(tension);
    const g1 = ctx.createOscillator();
    g1.type = 'sawtooth';
    g1.frequency.value = 41.2;
    g1.connect(growlFilter);
    g1.start(t);

    this.music = { bed, tension, echo, next: { cricket: t + 1, owl: t + 9, melody: t + 3 }, phrase: 0, tensionSet: false };
    this._applyTension();
  }

  /** Each frame: schedules the next crickets, owl calls, and melody phrases. The low pulse of the last stretch is the heartbeat (src/main.js), not the music. */
  update() {
    const m = this.music;
    if (!m || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const ahead = now + 0.2;
    const k = this.tension;
    // A tab in the background stalls the frames: never replay a backlog of missed notes
    for (const key in m.next) if (m.next[key] < now - 1) m.next[key] = now + Math.random();

    const voice = (type, f0, f1, start, dur, vol, { pan = 0, out = m.bed, attack = 0.01 } = {}) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const p = ctx.createStereoPanner();
      o.type = type;
      o.frequency.setValueAtTime(f0, start);
      o.frequency.exponentialRampToValueAtTime(f1, start + dur);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(vol, start + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      p.pan.value = pan;
      o.connect(g).connect(p).connect(out);
      o.start(start);
      o.stop(start + dur + 0.05);
      return p;
    };

    // Crickets: a quick triple chirp somewhere around; they fall silent as the spectre nears
    while (m.next.cricket < ahead) {
      const t = m.next.cricket;
      if (Math.random() > k * 1.2) {
        const f = 3800 + Math.random() * 400;
        const pan = Math.random() * 1.6 - 0.8;
        for (let i = 0; i < 3; i++) voice('sine', f, f * 0.98, t + i * 0.045, 0.03, 0.004, { pan, attack: 0.008 });
      }
      m.next.cricket = t + 0.18 + Math.random() * 0.5;
    }

    // Owl: hoo... hoo-hoo, far away, every 15-35 s
    while (m.next.owl < ahead) {
      const t = m.next.owl;
      const pan = Math.random() * 1.4 - 0.7;
      const base = 360 + Math.random() * 40;
      [0, 0.75, 1.05].forEach((d, i) => {
        voice('sine', base * (i ? 1.04 : 1), base * 0.9, t + d, i ? 0.28 : 0.5, 0.012, { pan, attack: 0.08 }).connect(m.echo);
      });
      m.next.owl = t + 15 + Math.random() * 20;
    }

    // Melody: the game's music-box theme, a call and its answer, then a wandering variation.
    // An octave lower and slower as midnight nears.
    while (m.next.melody < ahead) {
      const t = m.next.melody;
      const phrase = THEME[m.phrase % THEME.length];
      const beat = 0.5 * (1 + 0.5 * k);
      const down = k > 0.5 ? 0.5 : 1;
      let at = t;
      for (const [idx, beats] of phrase) {
        const f = SCALE[idx] * down;
        voice('sine', f, f, at, 2.2, 0.032 * (1 - 0.5 * k), { pan: Math.random() * 0.4 - 0.2 }).connect(m.echo);
        voice('triangle', f * 2, f * 2, at, 0.6, 0.006);
        at += beats * beat;
      }
      m.phrase++;
      // Rests between phrases: short inside a call and answer, long after the variation
      m.next.melody = at + (m.phrase % THEME.length === 0 ? 7 + Math.random() * 6 : 1.2);
    }

  }

  /** Per-effect cue as a potion takes hold: the strongest of size, gravity and speed decides. */
  effect(fx) {
    if (!fx || fx.backfire) return;
    const dev = (v) => Math.abs(Math.log(v ?? 1));
    const pick = [
      ['scale', dev(fx.scale)],
      ['gravity', dev(fx.gravity)],
      ['speed', dev(fx.speed)],
    ].sort((a, b) => b[1] - a[1])[0];
    if (pick[1] < 0.01) return this.blip('fizzle');
    const up = (fx[pick[0]] ?? 1) > 1;
    this.blip({ scale: up ? 'giant' : 'tiny', gravity: up ? 'heavy' : 'floaty', speed: up ? 'fast' : 'slow' }[pick[0]]);
  }

  /**
   * Short synthesized cue: 'pickup' | 'drop' | 'pour' | 'stir' | 'throw' | 'brew' | 'drink' | 'gulp' | 'bubble' | 'pop' | 'boom' | 'splash'
   * | 'fade' | 'win' | 'lose' | 'socket' | 'portal' | 'locked' | 'acid' | 'stomp' | 'roar' | 'grab' | 'sting' | 'rumble' | 'bite'
   * | 'heartbeat' | 'bookOpen' | 'bookClose' | 'pageFlip' | 'click' | 'giant' | 'tiny' | 'heavy' | 'floaty' | 'fast' | 'slow' | 'fizzle'.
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
      src.connect(filter).connect(g).connect(this.sfxBus);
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
      o.connect(g).connect(this.sfxBus);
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
      case 'stir':
        // The ladle swirling the brew: a slosh going round, with a few bubbles
        for (let i = 0; i < 3; i++) rustle(i * 0.45, 0.5, 260, 700, 0.22);
        for (let i = 0; i < 7; i++) tone('sine', 220 + Math.random() * 260, 420 + Math.random() * 400, 0.1 + i * 0.18, 0.08, 0.05);
        break;
      case 'throw':
        // A flask whooshing past
        rustle(0, 0.32, 700, 2600, 0.3);
        tone('sine', 520, 260, 0, 0.25, 0.04);
        break;
      case 'stoneLand':
        tone('sine', 125, 45, 0, 0.18, 0.22);
        rustle(0, 0.16, 280, 110, 0.16);
        break;
      case 'punch':
        // A short padded thud with a dry contact snap, never a weapon sound.
        tone('sine', 155, 48, 0, 0.14, 0.32);
        tone('triangle', 240, 85, 0, 0.09, 0.12);
        rustle(0, 0.08, 1800, 450, 0.2);
        break;
      case 'click':
        tone('triangle', 1250, 900, 0, 0.05, 0.06);
        break;
      case 'skinMorph':
        // Delicate alchemical spore shimmer as Mushy decomposes
        rustle(0, 0.24, 900, 2600, 0.1);
        [523.25, 659.25, 783.99].forEach((f, i) => tone('sine', f, f * 1.12, i * 0.045, 0.18, 0.045));
        break;
      case 'skinMorphSnap':
        // Tactile crisp pop + warm crystalline settle as the new skin snaps into place
        tone('sine', 420, 1180, 0, 0.16, 0.075);
        tone('triangle', 880, 1318, 0.035, 0.22, 0.05);
        break;
      case 'giant':
        tone('sawtooth', 220, 55, 0, 0.9, 0.12);
        tone('sine', 110, 40, 0.1, 0.9, 0.2);
        break;
      case 'tiny':
        tone('sine', 700, 2400, 0, 0.35, 0.08);
        tone('triangle', 1400, 3200, 0.12, 0.25, 0.05);
        break;
      case 'floaty':
        [523, 659, 784, 1046].forEach((f, i) => tone('sine', f, f * 1.5, i * 0.08, 0.6, 0.05));
        break;
      case 'heavy':
        tone('square', 160, 60, 0, 0.45, 0.08);
        tone('sine', 80, 30, 0.05, 0.6, 0.25);
        break;
      case 'fast':
        [440, 554, 659, 880, 1108].forEach((f, i) => tone('triangle', f, f, i * 0.045, 0.1, 0.07));
        break;
      case 'slow':
        tone('triangle', 330, 110, 0, 1, 0.09);
        tone('sine', 165, 70, 0.1, 1, 0.08);
        break;
      case 'fizzle':
        rustle(0, 0.5, 3000, 900, 0.12);
        break;
      case 'lose':
        // The end of the night: a falling minor line over a low drone
        tone('sawtooth', 55, 49, 0, 3.4, 0.12);
        [440, 415.3, 349.2, 329.6].forEach((f, i) => tone('triangle', f, f * 0.995, i * 0.55, 1.2, 0.08));
        break;
      case 'win':
        // The portal's way home: a bright arpeggio landing on a full major chord
        [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, i * 0.15, 0.3, 0.12));
        [262, 330, 392, 523, 659].forEach((f) => tone('sine', f, f, 0.6, 2.4, 0.06));
        tone('triangle', 1568, 1568, 0.75, 1.6, 0.03);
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
