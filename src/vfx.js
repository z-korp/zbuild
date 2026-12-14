import * as THREE from 'three/webgpu';
import { CAULDRON } from '../shared/level.js';
import { BREW_RADIUS, BREW_SURFACE } from './assets.js';
import { TOON_GRADIENT } from './materials.js';
import { CauldronVfx } from './cauldronVfx.js';
import { disposeCarriedMesh } from './carriedItems.js';

// Stylized 3D VFX system (Peak-inspired): chunky cartoon puffs, crisp 4-point sparkles,
// luminous shockwave rings, cauldron steam/bubbles/splash/stir-vortex, potion explosions &
// reactions, 3D player effect auras/particles, crosshair target highlight, and throw trails.
// Built exclusively with three/webgpu NodeMaterials and shared geometries for steady 60 FPS.

const _v = new THREE.Vector3();
const _c = new THREE.Color();
const _white = new THREE.Color(0xffffff);
const _cream = new THREE.Color(0xf7efff);

// --- Shared geometries (created once, never re-allocated per burst) ---------------------------
const GEO = {
  puff: new THREE.IcosahedronGeometry(1, 1),
  bubble: new THREE.IcosahedronGeometry(1, 1),
  spark: new THREE.OctahedronGeometry(1, 0),
  droplet: new THREE.SphereGeometry(1, 8, 6),
  ring: new THREE.RingGeometry(0.76, 1.0, 32).rotateX(-Math.PI / 2),
  torus: new THREE.TorusGeometry(1, 0.048, 8, 36).rotateX(Math.PI / 2),
  streak: new THREE.ConeGeometry(0.055, 0.55, 5),
};

// --- Shared crisp stylized sprite textures ----------------------------------------------------
function makeCanvasTexture(draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  draw(canvas.getContext('2d'));
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const TEX = {
  /** Crisp cartoon 4-point star sparkle with bright core. */
  star: makeCanvasTexture((ctx) => {
    ctx.clearRect(0, 0, 128, 128);
    const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 48);
    glow.addColorStop(0, 'rgba(255,255,255,0.95)');
    glow.addColorStop(0.35, 'rgba(255,255,255,0.32)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(64, 10);
    ctx.quadraticCurveTo(68, 56, 118, 64);
    ctx.quadraticCurveTo(68, 72, 64, 118);
    ctx.quadraticCurveTo(60, 72, 10, 64);
    ctx.quadraticCurveTo(60, 56, 64, 10);
    ctx.closePath();
    ctx.fill();
  }),
  /** Soft cel-styled circular puff/halo. */
  halo: makeCanvasTexture((ctx) => {
    ctx.clearRect(0, 0, 128, 128);
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.48)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }),
};

/** Classify an effect into a signature stylized color palette. */
export function effectPalette(fx) {
  if (!fx) return { primary: 0xb388ff, secondary: 0xe1c6ff, label: 'neutral', active: false };
  if (fx.backfire) return { primary: 0xff5722, secondary: 0xffd54f, label: 'boom', active: true };
  const big = fx.scale > 1.05;
  const small = fx.scale < 0.95;
  const lowG = fx.gravity < 0.95;
  const highG = fx.gravity > 1.05;
  const fast = fx.speed > 1.05;
  const slow = fx.speed < 0.95;
  const active = big || small || lowG || highG || fast || slow;
  if (!active) return { primary: 0xb388ff, secondary: 0xe1c6ff, label: 'neutral', active: false };
  // Priority for primary colour; secondary reflects secondary trait when combined
  let primary = 0xb388ff;
  let secondary = 0xe1c6ff;
  if (big) {
    primary = 0xffb74d;
    secondary = 0xfff1a8;
  } else if (small) {
    primary = 0x4fc3f7;
    secondary = 0xc5f0ff;
  } else if (lowG) {
    primary = 0x5ef2d6;
    secondary = 0xc8fff4;
  } else if (fast) {
    primary = 0xff6ec7;
    secondary = 0xffd1ef;
  } else if (highG) {
    primary = 0x8c6eff;
    secondary = 0xd1c4e9;
  } else if (slow) {
    primary = 0x90a4ae;
    secondary = 0xcfd8dc;
  }
  if (lowG && primary !== 0x5ef2d6) secondary = 0x5ef2d6;
  else if (fast && primary !== 0xff6ec7) secondary = 0xff6ec7;
  return { primary, secondary, active, big, small, lowG, highG, fast, slow };
}

/** Smooth pop-in, smooth fade-out curve in [0, 1]. */
const popCurve = (u) => {
  if (u < 0.16) return THREE.MathUtils.smoothstep(u, 0, 0.16);
  return 1 - THREE.MathUtils.smoothstep(u, 0.45, 1);
};

export class VfxSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.WebGPURenderer | null} [renderer]
   */
  constructor(scene, renderer = null) {
    this.scene = scene;
    this.particles = []; // transient animated entries: { update(dt) -> alive }
    this.clock = 0;

    // Pooled burst particles (see _acquire) and a fixed set of flash lights
    this.root = new THREE.Group();
    this.root.name = 'vfx';
    scene.add(this.root);
    this.pools = Object.fromEntries(Object.keys(KINDS).map((k) => [k, []]));
    this.flashLights = [0, 1].map(() => {
      const light = new THREE.PointLight(0xffffff, 0, 8, 2);
      scene.add(light);
      return light;
    });
    this._prewarm();

    // Camera & screen feedback read by main.js
    this.trauma = 0; // 0..1 damped camera shake trauma
    this.flash = { color: '#ff6e40', alpha: 0 };

    // Cauldron persistent TSL / GPU compute VFX (src/cauldronVfx.js)
    this.cauldron = new CauldronVfx(scene, renderer);

    // Crosshair target highlight rig
    this.highlight = this._buildHighlight();

    // Per-player active potion effect trackers (id -> tracker)
    this.playerAuras = new Map();
  }

  /** Add camera shake trauma (clamped to 1) and optional subtle screen flash. */
  addTrauma(amount, flashColor = null, flashAlpha = 0) {
    this.trauma = Math.min(1, this.trauma + amount);
    if (flashColor && flashAlpha > this.flash.alpha) {
      this.flash.color = flashColor;
      this.flash.alpha = flashAlpha;
    }
  }

  /** Smooth sinusoidal trauma shake vector (pos offset + roll rad) for the camera. */
  sampleShake(dt) {
    this.trauma = Math.max(0, this.trauma - dt * 1.45);
    this.flash.alpha = Math.max(0, this.flash.alpha - dt * 2.4);
    const mag = this.trauma * this.trauma;
    if (mag < 1e-4) return { x: 0, y: 0, z: 0, roll: 0 };
    const t = this.clock * 46;
    return {
      x: (Math.sin(t * 1.07) + Math.sin(t * 2.31) * 0.45) * 0.14 * mag,
      y: (Math.cos(t * 1.29) + Math.sin(t * 1.93) * 0.45) * 0.13 * mag,
      z: Math.sin(t * 0.89) * 0.06 * mag,
      roll: Math.sin(t * 1.15) * 0.045 * mag,
    };
  }

  // --- Cauldron TSL / GPU compute VFX (delegated to src/cauldronVfx.js) ----------------------

  /**
   * Update continuous cauldron steam, popping bubbles, splashes, sparks, wisps & rim/ground glow.
   * @param {number} dt
   * @param {THREE.Color} brewColor
   * @param {number} murk 0..1 (fullness of cauldron)
   * @param {number} swirl 0..1
   * @param {THREE.Vector3 | null} _stirPoint world position of ladle bowl while stirring
   */
  updateCauldron(dt, brewColor, murk, swirl, _stirPoint) {
    this.cauldron.update(dt, brewColor, murk, swirl);
  }

  /** Splash droplets + luminous expanding surface ripple when an ingredient drops into the cauldron. */
  cauldronSplash(colorHex = 0xb388ff) {
    this.cauldron.triggerSplash(colorHex);
  }

  /**
   * One pulse of the "sealing" glow while a brew waits for its block: a slow cipher ring and a
   * wisp of steam over the cauldron, called about once a second until the brew is sealed.
   */
  cauldronSealing(colorHex = 0xb388ff) {
    const center = new THREE.Vector3(CAULDRON[0], BREW_SURFACE + 0.06, CAULDRON[2]);
    const bright = new THREE.Color(colorHex).lerp(_white, 0.55).getHex();
    this._spawnRing(center, bright, BREW_RADIUS * 0.5, BREW_RADIUS * 1.25, 1.1, 0.55, true);
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 0.12, 0.45 + Math.random() * 0.25, Math.sin(a) * 0.12);
      this._spawnPuff(center.clone(), vel, bright, 0.04, 0.12, 1.2, 0.22);
    }
  }

  /** Magical brew-complete celebration burst above the cauldron. */
  cauldronBrewComplete(colorHex = 0xb388ff) {
    this.cauldron.triggerBrewComplete(colorHex);
  }

  // --- Potion explosions & reactions ----------------------------------------------------------

  /** Brief warm contact puff and sharp cream sparks, visible to the whole room. */
  punchImpact(at, power = 1) {
    const size = Math.sqrt(power);
    for (let i = 0; i < 8; i++) {
      const velocity = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.7, Math.random() - 0.5).multiplyScalar(3 * size);
      this._spawnPuff(at.clone(), velocity, i % 2 ? 0xffe6ae : 0xffffff, 0.04 * size, 0.16 * size, 0.28, 0.65);
    }
    for (let i = 0; i < 4; i++) {
      const velocity = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.1, Math.random() - 0.5).multiplyScalar(4 * size);
      this._spawnSpark(at.clone(), velocity, 0xffefb8, 0.12 * size, 0.25);
    }
  }

  /**
   * Alchemical spore-spark burst around a lobby Mushy during TSL skin decompose/recompose.
   * Uses only pre-warmed particle pools and fixed flash lights (zero shader recompiles, zero GC spikes).
   * @param {THREE.Vector3} basePos feet world position of the avatar
   * @param {number} primaryHex target skin signature glow colour
   * @param {number} accentHex bright alchemical gold/core highlight colour
   * @param {'decompose' | 'recompose'} [stage]
   */
  skinMorphBurst(basePos, primaryHex = 0x45f5c6, accentHex = 0xffdf7a, stage = 'decompose') {
    const bx = basePos.x;
    const by = basePos.y;
    const bz = basePos.z;
    const isRecompose = stage === 'recompose';

    // Luminous alchemical rings framing the transition (ground ellipse + subtle tilted halo on recompose)
    const ringPos = new THREE.Vector3(bx, by + (isRecompose ? 0.14 : 0.2), bz);
    this._spawnRing(
      ringPos,
      isRecompose ? accentHex : primaryHex,
      isRecompose ? 0.2 : 0.24,
      isRecompose ? 0.82 : 0.62,
      isRecompose ? 0.36 : 0.32,
      isRecompose ? 0.82 : 0.68,
      true,
    );
    if (isRecompose) {
      this._spawnRing(
        new THREE.Vector3(bx, by + 0.92, bz),
        primaryHex,
        0.16,
        0.64,
        0.32,
        0.55,
        true,
        new THREE.Euler(0.72, 0.25, 0.34),
      );
    }

    // Rising swirling spore sparks & twinkling 4-point star motes hugging Mushy's silhouette
    const sparkCount = isRecompose ? 10 : 12;
    for (let i = 0; i < sparkCount; i++) {
      const a = (i / sparkCount) * Math.PI * 2 + Math.random() * 0.45;
      const r = isRecompose ? 0.22 + Math.random() * 0.26 : 0.16 + Math.random() * 0.24;
      const h = isRecompose ? 0.25 + Math.random() * 1.38 : 0.12 + Math.random() * 1.25;
      const pos = new THREE.Vector3(bx + Math.cos(a) * r, by + h, bz + Math.sin(a) * r);
      const radial = isRecompose ? 1.15 + Math.random() * 1.25 : 0.55 + Math.random() * 0.85;
      const vel = new THREE.Vector3(
        Math.cos(a) * radial - Math.sin(a) * 0.5,
        isRecompose ? 0.45 + Math.random() * 1.15 : 1.05 + Math.random() * 1.35,
        Math.sin(a) * radial + Math.cos(a) * 0.5,
      );
      const col = i % 3 === 0 ? accentHex : primaryHex;
      this._spawnSpark(pos, vel, col, 0.042 + Math.random() * 0.032, 0.36 + Math.random() * 0.2, isRecompose ? 1.2 : -0.8);
    }

    const starCount = isRecompose ? 12 : 8;
    for (let i = 0; i < starCount; i++) {
      const a = (i / starCount) * Math.PI * 2 + Math.random() * 0.5;
      const r = 0.2 + Math.random() * 0.36;
      const h = 0.22 + Math.random() * 1.48;
      const pos = new THREE.Vector3(bx + Math.cos(a) * r, by + h, bz + Math.sin(a) * r);
      const out = isRecompose ? 0.75 + Math.random() * 0.85 : 0.3 + Math.random() * 0.55;
      const vel = new THREE.Vector3(
        Math.cos(a) * out,
        0.55 + Math.random() * 0.95,
        Math.sin(a) * out,
      );
      const col = i % 2 === 0 ? accentHex : primaryHex;
      this._spawnStar(pos, vel, col, 0.13 + Math.random() * 0.09, 0.42 + Math.random() * 0.22);
    }

    // Floating organic spore bubbles rising off the silhouette during decompose/peak
    const bubbleCount = isRecompose ? 4 : 6;
    for (let i = 0; i < bubbleCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.14 + Math.random() * 0.28;
      const h = 0.25 + Math.random() * 1.25;
      const pos = new THREE.Vector3(bx + Math.cos(a) * r, by + h, bz + Math.sin(a) * r);
      const vel = new THREE.Vector3(Math.cos(a) * 0.28, 0.85 + Math.random() * 0.75, Math.sin(a) * 0.28);
      this._spawnBubbleMote(pos, vel, i % 2 ? accentHex : primaryHex, 0.036 + Math.random() * 0.028, 0.44 + Math.random() * 0.2);
    }

    // Soft transient glow on the clearing floor & avatar
    this._spawnLightFlash(
      new THREE.Vector3(bx, by + 1.0, bz + 0.15),
      isRecompose ? accentHex : primaryHex,
      isRecompose ? 2.1 : 1.5,
      4.8,
      isRecompose ? 0.32 : 0.26,
    );
  }

  /**
   * Stylized cartoon explosion: fiery core pop, billowing toon smoke puffs, radial crystal sparks,
   * double shockwave rings, dynamic flash light, and camera trauma shake.
   */
  explosion(at, { isLocal = false, distance = 0 } = {}) {
    const pos = at.clone();
    // 1. Bright core pop sphere (yellow-white -> fiery orange)
    this._spawnCoreFlash(pos, 0xfff3b0, 0xff5722, 0.25, 1.35, 0.28);

    // 2. Double shockwave rings (horizontal + angled for 3D punch)
    this._spawnRing(pos, 0xffab40, 0.2, 3.1, 0.55, 0.95, true);
    this._spawnRing(pos, 0xff3d00, 0.15, 2.5, 0.42, 0.85, true, new THREE.Euler(0.65, 0.3, 0.45));

    // 3. 16 chunky Peak-style toon fireball puffs cooling into smoke
    const fireColors = [0xffea00, 0xff9100, 0xff3d00, 0x6a4a66, 0x4a3550];
    for (let i = 0; i < 16; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = 2.0 + Math.random() * 3.4;
      const vel = new THREE.Vector3(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.abs(Math.cos(phi)) * spd * 0.9 + 0.9,
        Math.sin(phi) * Math.sin(theta) * spd
      );
      const startCol = fireColors[i % 3];
      const endCol = fireColors[3 + (i % 2)];
      this._spawnBlastPuff(pos.clone(), vel, startCol, endCol, 0.24 + Math.random() * 0.24, 0.72 + Math.random() * 0.35);
    }

    // 3b. Lingering mushroom of soft violet-grey smoke billowing up after the fireball
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + Math.random() * 0.4;
      const r = 0.25 + Math.random() * 0.35;
      const p = pos.clone().add(new THREE.Vector3(Math.cos(a) * r, 0.1 + Math.random() * 0.4, Math.sin(a) * r));
      const vel = new THREE.Vector3(Math.cos(a) * 0.7, 1.1 + Math.random() * 0.9, Math.sin(a) * 0.7);
      this._spawnBlastPuff(p, vel, 0x8a7590, 0x5a4a66, 0.3 + Math.random() * 0.22, 1.25 + Math.random() * 0.5, {
        delay: 0.08 + Math.random() * 0.14,
        buoyancy: 0.9,
        heat: 0,
      });
    }

    // 4. 16 crisp sparks + cartoon stars shooting outward
    for (let i = 0; i < 16; i++) {
      const theta = Math.random() * Math.PI * 2;
      const spd = 3.2 + Math.random() * 4.2;
      const vel = new THREE.Vector3(Math.cos(theta) * spd, 1.6 + Math.random() * 3.6, Math.sin(theta) * spd);
      if (i % 2 === 0) this._spawnSpark(pos.clone(), vel, i % 4 === 0 ? 0xfff59d : 0xff6e40, 0.08 + Math.random() * 0.05, 0.62);
      else this._spawnStar(pos.clone(), vel.multiplyScalar(0.65), 0xffe082, 0.26 + Math.random() * 0.14, 0.58);
    }

    // 5. Dynamic PointLight flash
    this._spawnLightFlash(pos, 0xff7043, 42, 11, 0.65);

    // 6. Camera trauma shake + warm flash
    if (isLocal) {
      this.addTrauma(0.82, '#ff6e40', 0.28);
    } else if (distance < 12) {
      const falloff = Math.max(0, 1 - distance / 12);
      this.addTrauma(0.42 * falloff, '#ff6e40', 0.1 * falloff);
    }
  }

  /**
   * Stylized potion reaction (drink or hit by a non-backfire potion): color-coded by effect.
   */
  potionReaction(at, fx, { isLocal = false } = {}) {
    const pos = at.clone();
    const pal = effectPalette(fx);

    // Crisp luminous ring + rising aura shell
    this._spawnRing(pos, pal.primary, 0.18, 1.65, 0.52, 0.9, true);
    this._spawnCoreFlash(pos, pal.secondary, pal.primary, 0.14, 0.85, 0.3);

    // Swirling sparkles & star bursts
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.2;
      const spd = 1.0 + Math.random() * 1.4;
      const vel = new THREE.Vector3(Math.cos(a) * spd, 1.0 + Math.random() * 1.7, Math.sin(a) * spd);
      const col = i % 2 === 0 ? pal.primary : pal.secondary;
      if (i % 3 === 0) this._spawnSpark(pos.clone(), vel, col, 0.055, 0.6);
      else this._spawnStar(pos.clone(), vel, col, 0.2 + Math.random() * 0.1, 0.68);
    }

    // Soft cartoon mist puffs
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 0.8, 0.6 + Math.random() * 0.7, Math.sin(a) * 0.8);
      this._spawnPuff(pos.clone(), vel, pal.secondary, 0.1, 0.26, 0.55, 0.52);
    }

    this._spawnLightFlash(pos, pal.primary, 16, 6, 0.45);
    if (isLocal) {
      this.addTrauma(0.24, `#${new THREE.Color(pal.primary).getHexString()}`, 0.14);
    }
  }

  /** A thrown flask breaking on a teammate before its effect is known: a small neutral splash. */
  flaskSplash(at, hex = 0xb388ff) {
    this._spawnRing(at, hex, 0.12, 0.7, 0.35, 0.6, true);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.random() * 0.4;
      const vel = new THREE.Vector3(Math.cos(a) * 1.1, 0.8 + Math.random() * 0.8, Math.sin(a) * 1.1);
      this._spawnStar(at.clone(), vel, hex, 0.12, 0.4);
    }
  }

  /** Soft dissipation puff when a potion effect wears off. */
  effectFade(at, prevFx) {
    const pal = effectPalette(prevFx);
    this._spawnRing(at, pal.secondary, 0.55, 0.08, 0.38, 0.65, true);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const p = at.clone().add(new THREE.Vector3(Math.cos(a) * 0.35, (Math.random() - 0.5) * 0.4, Math.sin(a) * 0.35));
      this._spawnPuff(p, new THREE.Vector3(Math.cos(a) * 0.3, 0.4, Math.sin(a) * 0.3), pal.secondary, 0.06, 0.14, 0.45, 0.4);
    }
  }

  // --- Portal quest & end of the night ---------------------------------------------------------

  /** A rune stone clicking into its hole in the arch: a rune-blue ring, sparks and a flash. */
  stoneSocketed(at, { near = false } = {}) {
    const pos = at.clone();
    const facing = new THREE.Euler(Math.PI / 2, 0, 0); // the arch faces +z
    this._spawnRing(pos, 0x7fe0ee, 0.15, 1.3, 0.6, 0.95, true, facing);
    this._spawnRing(pos, 0xd9ad5b, 0.1, 0.8, 0.45, 0.7, true, facing);
    this._spawnCoreFlash(pos, 0xffffff, 0x7fe0ee, 0.1, 0.6, 0.3);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 2.2, Math.sin(a) * 2.2 + 0.8, 0.6 + Math.random());
      if (i % 2) this._spawnSpark(pos.clone(), vel, 0x9ff3ff, 0.06, 0.6, 3);
      else this._spawnStar(pos.clone(), vel.multiplyScalar(0.6), 0xd9ad5b, 0.18, 0.6);
    }
    this._spawnLightFlash(pos, 0x7fe0ee, 18, 8, 0.6);
    if (near) this.addTrauma(0.15);
  }

  /**
   * The portal waking up: rings rushing out of the gate, a swirl of motes, a long cold flash.
   * `distance` (camera to gate centre): close up, at a socket, the rings and the core flash would
   * fill the screen, so they shrink and fade there.
   */
  portalOpening(center, { distance = 20 } = {}) {
    const near = distance < 14;
    const close = THREE.MathUtils.smoothstep(distance, 3, 10); // 0 at the arch, 1 from 10 m
    const facing = new THREE.Euler(Math.PI / 2, 0, 0);
    for (let i = 0; i < 3; i++)
      this._spawnRing(center.clone().setZ(center.z + i * 0.4), i === 1 ? 0xd9ad5b : 0x9ff3ff, 0.4, 3.4 + i * 1.2, 0.9 + i * 0.35, 0.12 + 0.78 * close, true, facing);
    if (close > 0.4) this._spawnCoreFlash(center, 0xffffff, 0x7fe0ee, 0.4, 1.2 + 1.4 * close, 0.7);
    const motes = Math.round(12 + 16 * close);
    for (let i = 0; i < motes; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 1 + Math.random() * 1.6;
      const p = center.clone().add(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0.2));
      const vel = new THREE.Vector3(-Math.sin(a) * 1.6, Math.cos(a) * 1.6 + 0.4, 1 + Math.random() * 1.5);
      if (i % 3) this._spawnStar(p, vel, i % 2 ? 0x9ff3ff : 0xf3d592, (0.22 + Math.random() * 0.12) * (0.5 + 0.5 * close), 1.1);
      else if (close > 0.4) this._spawnBubbleMote(p, vel.multiplyScalar(0.5), 0x7fe0ee, 0.08, 1.4);
    }
    for (let i = 0; i < (close > 0.4 ? 8 : 0); i++) {
      const a = (i / 8) * Math.PI * 2;
      const p = center.clone().add(new THREE.Vector3(Math.cos(a) * 2.4, -2.4 + Math.random() * 0.3, 0.4));
      this._spawnPuff(p, new THREE.Vector3(Math.cos(a) * 0.5, 0.6, 0.5), 0xbfe9f0, 0.12, 0.4, 1.3, 0.45);
    }
    this._spawnLightFlash(center, 0x9ff3ff, 25 + 35 * close, 22, 1.6);
    this.addTrauma(near ? 0.3 : 0.2, '#7fe0ee', 0.05 + 0.07 * close);
  }

  /** Everyone home: a fountain of gold and rune-blue stars out of the open gate. */
  victoryBurst(center) {
    this._spawnRing(center, 0xf3d592, 0.4, 4.5, 1.2, 0.9, true, new THREE.Euler(Math.PI / 2, 0, 0));
    for (let i = 0; i < 36; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2 + Math.random() * 3;
      const vel = new THREE.Vector3(Math.cos(a) * spd * 0.6, 3 + Math.random() * 3, Math.sin(a) * spd * 0.3 + 1.5);
      this._spawnStar(center.clone(), vel, i % 2 ? 0xf3d592 : 0x9ff3ff, 0.24 + Math.random() * 0.14, 1.2);
    }
    this._spawnLightFlash(center, 0xf3d592, 50, 24, 1.8);
    this.addTrauma(0.2, '#f3d592', 0.25);
  }

  /** Midnight: black smoke boiling up around the player as the spectre rises. */
  midnightShroud(feet) {
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
      const r = 1.6 + Math.random() * 1.6;
      const p = feet.clone().add(new THREE.Vector3(Math.cos(a) * r, 0.1, Math.sin(a) * r));
      const vel = new THREE.Vector3(-Math.cos(a) * 0.4, 0.9 + Math.random() * 0.9, -Math.sin(a) * 0.4);
      this._spawnBlastPuff(p, vel, 0x2a0710, 0x0b0a12, 0.5 + Math.random() * 0.4, 2 + Math.random(), { delay: Math.random() * 0.6, buoyancy: 0.7, heat: 0 });
    }
    this._spawnRing(feet.clone().setY(feet.y + 0.1), 0x8a1020, 0.5, 6, 1.4, 0.8, true);
    this.addTrauma(0.3, '#2a0710', 0.4);
  }

  // --- Projectile & throw trail (flasks and poured ingredients) -------------------------------

  /**
   * Launch a mesh along a parabolic arc from `from` to `to` with a stylized droplet/sparkle trail.
   */
  launchProjectile(mesh, from, to, { duration = 0.42, arc = 1.15, colorHex = 0xb388ff, spinSpeed = 11, trailScale = 1, onImpact = null } = {}) {
    this.scene.add(mesh);
    const start = from.clone();
    const end = to.clone();
    const bright = new THREE.Color(colorHex).lerp(_white, 0.45).getHex();
    let t = 0;
    let trailAcc = 0;
    const prevPos = start.clone();

    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        const u = Math.min(t, 1);
        mesh.position.lerpVectors(start, end, u);
        mesh.position.y += Math.sin(u * Math.PI) * arc;
        mesh.rotation.x += dt * spinSpeed;
        mesh.rotation.z += dt * spinSpeed * 0.4;

        // Crisp stylized comet beads & stars along the arc
        trailAcc += dt;
        if (trailAcc >= 0.022 && u > 0.06 && u < 0.96) {
          trailAcc = 0;
          const jitter = new THREE.Vector3((Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.05);
          const drift = mesh.position.clone().sub(prevPos).multiplyScalar(-0.5).add(jitter);
          this._spawnPuff(mesh.position.clone(), drift, colorHex, 0.042 * trailScale, 0.01, 0.28, 0.68);
          if (Math.random() < 0.65) {
            this._spawnStar(mesh.position.clone().add(jitter), new THREE.Vector3(0, 0.22, 0), bright, 0.1 * trailScale, 0.28);
          }
        }
        prevPos.copy(mesh.position);

        if (t < 1) return true;
        disposeCarriedMesh(mesh);
        onImpact?.(end);
        return false;
      },
    });
  }

  // --- Physical potion effect 3D feedback (local POV + remote players) ------------------------

  /**
   * Maintain 3D aura & floating effect particles around a player (local or remote).
   * @param {string | number} id
   * @param {THREE.Vector3} feetPos
   * @param {{ scale: number, gravity: number, speed: number } | null} fx
   * @param {number} speed horizontal speed
   * @param {boolean} grounded
   * @param {boolean} isLocal
   * @param {number} dt
   */
  updatePlayerEffect(id, feetPos, fx, speed, grounded, isLocal, dt) {
    const pal = effectPalette(fx);
    let tracker = this.playerAuras.get(id);

    if (!pal.active) {
      if (tracker) {
        if (tracker.ring) tracker.ring.visible = false;
        tracker.wasActive = false;
      }
      return;
    }

    if (!tracker) {
      // Create a crisp persistent feet aura ring (mostly for teammates; subtle for local)
      const mat = new THREE.MeshBasicNodeMaterial({
        color: pal.primary,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(GEO.torus, mat);
      ring.raycast = () => {};
      this.scene.add(ring);
      tracker = { ring, mat, spawnTimer: 0, wasActive: false, lastKey: '' };
      this.playerAuras.set(id, tracker);
    }

    const scale = fx?.scale ?? 1;
    tracker.mat.color.setHex(pal.primary);
    tracker.ring.visible = !isLocal; // teammates get a crystal-clear ground halo; local gets peripheral particles
    if (!isLocal) {
      const pulse = 1 + Math.sin(this.clock * 5.2) * 0.08;
      tracker.ring.position.set(feetPos.x, feetPos.y + 0.05, feetPos.z);
      tracker.ring.scale.setScalar(0.55 * scale * pulse);
      tracker.ring.rotation.y += dt * 1.8;
      tracker.mat.opacity = 0.52 + Math.sin(this.clock * 5.2) * 0.14;
    }

    // Spawn floating 3D effect motes around the player
    tracker.spawnTimer -= dt;
    const rate = isLocal ? (pal.fast && speed > 1.2 ? 0.065 : 0.11) : 0.13;
    if (tracker.spawnTimer <= 0) {
      tracker.spawnTimer = rate;
      // For local POV, spawn around periphery (radius 0.65..1.15m) so the center crosshair stays clear
      const minR = isLocal ? 0.65 * Math.max(scale, 0.7) : 0.25 * scale;
      const maxR = isLocal ? 1.15 * Math.max(scale, 0.7) : 0.65 * scale;
      const a = Math.random() * Math.PI * 2;
      const r = THREE.MathUtils.lerp(minR, maxR, Math.random());
      const h = (0.15 + Math.random() * 1.35) * scale;
      const spawnPos = new THREE.Vector3(feetPos.x + Math.cos(a) * r, feetPos.y + h, feetPos.z + Math.sin(a) * r);

      if (pal.lowG) {
        // Anti-gravity floating bubbles & buoyant aqua motes drifting upward
        const vel = new THREE.Vector3(Math.cos(a) * 0.12, 0.65 + Math.random() * 0.55, Math.sin(a) * 0.12);
        this._spawnBubbleMote(spawnPos, vel, pal.primary, (0.032 + Math.random() * 0.025) * Math.max(scale, 0.65), 1.15);
      } else if (pal.big) {
        // Giant power: rising warm golden diamond motes
        const vel = new THREE.Vector3(0, 0.9 + Math.random() * 0.7, 0);
        this._spawnSpark(spawnPos, vel, Math.random() < 0.5 ? pal.primary : pal.secondary, 0.055 * scale, 0.85, 0);
      } else if (pal.small) {
        // Tiny shrink: crisp sky-cyan orbiting sparkles
        const vel = new THREE.Vector3(-Math.sin(a) * 0.45, 0.35 + Math.random() * 0.3, Math.cos(a) * 0.45);
        this._spawnStar(spawnPos, vel, Math.random() < 0.5 ? pal.primary : pal.secondary, 0.13, 0.72);
      } else if (pal.fast) {
        // Speed rush: electric magenta/white comet sparks
        const vel = new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.25 + Math.random() * 0.35, (Math.random() - 0.5) * 0.4);
        this._spawnStar(spawnPos, vel, Math.random() < 0.45 ? 0xffffff : pal.primary, 0.17, 0.48);
      } else if (pal.highG) {
        // Heavy gravity: purple downward weight motes
        const vel = new THREE.Vector3(0, -(1.0 + Math.random() * 0.7), 0);
        this._spawnSpark(spawnPos, vel, pal.primary, 0.045 * scale, 0.65, 2.5);
      }
    }
  }

  /** Clean up aura mesh when a remote player leaves. */
  removePlayerEffect(id) {
    const tracker = this.playerAuras.get(id);
    if (!tracker) return;
    tracker.ring.removeFromParent();
    tracker.mat.dispose();
    this.playerAuras.delete(id);
  }

  /** Landing dust / heavy stomp ring when a giant or falling player lands. */
  landingDust(feetPos, scale = 1, intensity = 1) {
    const count = scale > 1.2 ? 10 : 5;
    const col = scale > 1.2 ? 0xffd58a : 0xd9cef0;
    if (scale > 1.2) {
      this._spawnRing(feetPos.clone().add(new THREE.Vector3(0, 0.04, 0)), col, 0.25, 1.15 * scale, 0.38, 0.7, true);
    }
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.3;
      const spd = (0.6 + Math.random() * 0.6) * scale * intensity;
      const vel = new THREE.Vector3(Math.cos(a) * spd, 0.25 + Math.random() * 0.35, Math.sin(a) * spd);
      this._spawnPuff(feetPos.clone().add(new THREE.Vector3(0, 0.06, 0)), vel, col, 0.06 * scale, 0.14 * scale, 0.42, 0.38);
    }
  }

  /** Buoyant anti-gravity jump takeoff ring & bubble burst when jumping under low gravity. */
  jumpBoost(feetPos, fx) {
    if (!fx || fx.gravity >= 0.95) return;
    const scale = fx.scale ?? 1;
    const base = feetPos.clone().add(new THREE.Vector3(0, 0.08, 0));
    this._spawnRing(base, 0x5ef2d6, 0.2 * scale, 1.05 * scale, 0.42, 0.78, true);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const p = base.clone().add(new THREE.Vector3(Math.cos(a) * 0.3 * scale, 0.05, Math.sin(a) * 0.3 * scale));
      const vel = new THREE.Vector3(Math.cos(a) * 0.35, 0.9 + Math.random() * 0.5, Math.sin(a) * 0.35);
      this._spawnBubbleMote(p, vel, 0x64ffda, 0.036 * Math.max(scale, 0.7), 0.75);
    }
  }

  // --- Crosshair target highlight -------------------------------------------------------------

  _buildHighlight() {
    const group = new THREE.Group();
    const ringMat = new THREE.MeshBasicNodeMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(GEO.torus, ringMat);
    ring.raycast = () => {};

    const discMat = new THREE.MeshBasicNodeMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const disc = new THREE.Mesh(GEO.ring, discMat);
    disc.raycast = () => {};

    const haloMat = new THREE.SpriteNodeMaterial({
      map: TEX.halo,
      color: 0xffffff,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.raycast = () => {};

    group.add(ring, disc, halo);
    group.visible = false;
    this.scene.add(group);
    return { group, ring, ringMat, disc, discMat, halo, haloMat, currentPos: new THREE.Vector3(), active: false, scale: 0 };
  }

  /**
   * Position and animate the clean 3D interaction highlight on the targeted object.
   * @param {{ position: THREE.Vector3, radius: number, color: number | string, haloOffsetY?: number } | null} target
   * @param {number} dt
   */
  setHighlight(target, dt) {
    const h = this.highlight;
    if (!target) {
      h.scale = THREE.MathUtils.lerp(h.scale, 0, 1 - Math.exp(-16 * dt));
      if (h.scale < 0.02) {
        h.group.visible = false;
        h.active = false;
      } else {
        h.group.scale.setScalar(h.scale);
      }
      return;
    }

    if (!h.active) {
      h.currentPos.copy(target.position);
      h.active = true;
    } else {
      h.currentPos.lerp(target.position, 1 - Math.exp(-18 * dt));
    }
    h.scale = THREE.MathUtils.lerp(h.scale, 1, 1 - Math.exp(-16 * dt));
    h.group.visible = true;
    h.group.position.copy(h.currentPos);

    const pulse = 1 + Math.sin(this.clock * 6.5) * 0.065;
    h.group.scale.setScalar(h.scale);
    h.ring.scale.setScalar(target.radius * pulse);
    h.ring.rotation.y += dt * 1.6;
    h.disc.scale.setScalar(target.radius * 1.15 * pulse);

    h.halo.position.set(0, target.haloOffsetY ?? 0.22, 0);
    const hs = target.radius * 1.45 * pulse;
    h.halo.scale.set(hs, hs, 1);

    h.ringMat.color.set(target.color);
    h.discMat.color.set(target.color);
    h.haloMat.color.set(target.color);
    h.ringMat.opacity = 0.72 + Math.sin(this.clock * 6.5) * 0.18;
    h.discMat.opacity = 0.22 + Math.sin(this.clock * 6.5) * 0.08;
    h.haloMat.opacity = 0.24 + Math.sin(this.clock * 6.5) * 0.07;
  }

  // --- Main tick ------------------------------------------------------------------------------

  update(dt) {
    this.clock += dt;
    // Swap list before iterating so particles spawned inside update(dt) (e.g. projectile trails
    // and onImpact bursts) are appended to `next` instead of dropped by Array.filter().
    const current = this.particles;
    const next = [];
    this.particles = next;
    for (let i = 0; i < current.length; i++) {
      if (current[i].update(dt)) next.push(current[i]);
    }
  }

  // --- Pooled particle primitives -------------------------------------------------------------
  //
  // Every burst draws from per-kind pools of meshes/sprites that live under `this.root` for the
  // whole session: a burst only toggles visibility and uniforms, so no material is built, no
  // pipeline compiled and nothing is garbage-collected mid-game. Smoke, puffs and droplets are
  // opaque toon meshes that pop in and shrink out (Peak-style), so they never need alpha sorting;
  // only additive glows (order-independent) and the faint cauldron steam stay transparent.

  _acquire(kind) {
    const obj = this.pools[kind].pop() ?? this._make(kind);
    obj.visible = true;
    obj.rotation.set(0, 0, 0);
    return obj;
  }

  _release(obj) {
    obj.visible = false;
    this.pools[obj.userData.kind].push(obj);
  }

  _make(kind) {
    const spec = KINDS[kind];
    const obj = spec.sprite ? new THREE.Sprite(spec.material()) : new THREE.Mesh(spec.geo, spec.material());
    obj.userData.kind = kind;
    obj.raycast = () => {};
    obj.castShadow = obj.receiveShadow = false;
    obj.visible = false;
    this.root.add(obj);
    return obj;
  }

  /** Build every pool up front and draw it once (invisible) so all pipelines compile at load. */
  _prewarm() {
    const warm = [];
    for (const [kind, spec] of Object.entries(KINDS)) {
      for (let i = 0; i < spec.prewarm; i++) {
        const obj = this._make(kind);
        obj.visible = true;
        obj.frustumCulled = false;
        obj.scale.setScalar(1e-4);
        obj.position.set(CAULDRON[0], -2, CAULDRON[2]);
        if (obj.material.transparent) obj.material.opacity = 0;
        warm.push(obj);
      }
    }
    let frames = 3;
    this.particles.push({
      update: () => {
        if (--frames > 0) return true;
        for (const obj of warm) {
          obj.frustumCulled = true;
          this._release(obj);
        }
        return false;
      },
    });
  }

  _spawnRing(pos, hex, r0, r1, duration, maxOpacity, additive = true, euler = null) {
    const mesh = this._acquire(additive ? 'ring' : 'ringSoft');
    const mat = mesh.material;
    mat.color.set(hex);
    mesh.position.copy(pos);
    mesh.scale.setScalar(r0);
    if (euler) mesh.rotation.copy(euler);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(mesh), false;
        const ease = 1 - Math.pow(1 - t, 3);
        const r = THREE.MathUtils.lerp(r0, r1, ease);
        // Thick at birth, thinning as it races outward
        mesh.scale.set(r, Math.max(0.25, 1.6 - t * 1.35), r);
        mat.opacity = maxOpacity * (1 - t) * (1 - t);
        return true;
      },
    });
  }

  _spawnCoreFlash(pos, startHex, endHex, r0, r1, duration) {
    const startCol = new THREE.Color(startHex);
    const endCol = new THREE.Color(endHex);
    const mesh = this._acquire('core');
    const mat = mesh.material;
    mesh.position.copy(pos);
    mesh.scale.setScalar(r0);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(mesh), false;
        const ease = 1 - Math.pow(1 - t, 2.4);
        mesh.scale.setScalar(THREE.MathUtils.lerp(r0, r1, ease));
        mat.color.copy(startCol).lerp(endCol, t);
        mat.opacity = 0.95 * (1 - t);
        return true;
      },
    });
  }

  /**
   * Chunky opaque toon blast puff: hot emissive core colour cooling into lit smoke, then shrinking
   * out. `delay` holds it hidden for a moment so secondary smoke billows after the fireball.
   */
  _spawnBlastPuff(pos, vel, startHex, endHex, maxScale, duration, { delay = 0, buoyancy = 1.4, heat = 1 } = {}) {
    const c0 = new THREE.Color(startHex);
    const c1 = new THREE.Color(endHex);
    const mesh = this._acquire('blast');
    const mat = mesh.material;
    mesh.position.copy(pos);
    mesh.scale.setScalar(1e-3);
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    mat.color.copy(c0);
    mat.emissive.setRGB(0, 0, 0);
    let t = -delay / duration;
    const spinX = (Math.random() - 0.5) * 3;
    const spinY = (Math.random() - 0.5) * 3;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(mesh), false;
        if (t < 0) return true;
        vel.multiplyScalar(Math.exp(-3.4 * dt));
        vel.y += buoyancy * dt;
        mesh.position.addScaledVector(vel, dt);
        mesh.rotation.x += dt * spinX;
        mesh.rotation.y += dt * spinY;
        mesh.scale.setScalar(maxScale * puffScale(t));
        const cool = Math.min(1, t * 1.6);
        mat.color.copy(c0).lerp(c1, cool);
        // Self-lit while hot so the fireball reads in shadow; plain toon-lit smoke afterwards
        mat.emissive.copy(c0).multiplyScalar(heat * Math.max(0, 1 - cool * 1.25) * 0.9);
        return true;
      },
    });
  }

  /** Opaque toon puff (dust, mist, trail beads) that pops in and shrinks out. */
  _spawnPuff(pos, vel, hex, s0, s1, duration, maxOpacity = 0.65) {
    const mesh = this._acquire('puff');
    const mat = mesh.material;
    mat.color.set(hex);
    // Pastel puffs glow a touch so they stay luminous under the neutral tone map
    mat.emissive.set(hex).multiplyScalar(0.18 + maxOpacity * 0.2);
    mesh.position.copy(pos);
    mesh.scale.setScalar(1e-3);
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(mesh), false;
        vel.multiplyScalar(Math.exp(-2.6 * dt));
        mesh.position.addScaledVector(vel, dt);
        mesh.scale.setScalar(Math.max(1e-3, THREE.MathUtils.lerp(Math.max(s0, 0.02), s1, t) * 0.8 * puffScale(t)));
        return true;
      },
    });
  }

  _spawnDroplet(pos, vel, hex, scale, duration) {
    const mesh = this._acquire('droplet');
    const mat = mesh.material;
    mat.color.set(hex);
    mat.emissive.set(hex).multiplyScalar(0.35);
    mesh.position.copy(pos);
    mesh.scale.setScalar(1e-3);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(mesh), false;
        vel.y -= 7.5 * dt;
        mesh.position.addScaledVector(vel, dt);
        // Stretched along its fall for a cartoon liquid feel, shrinking away at the end
        const s = scale * (1 - THREE.MathUtils.smoothstep(t, 0.5, 1));
        mesh.scale.set(s * 0.85, s * 1.45, s * 0.85);
        return true;
      },
    });
  }

  _spawnSpark(pos, vel, hex, scale, duration, gravity = 6.5) {
    const mesh = this._acquire('spark');
    const mat = mesh.material;
    mat.color.set(hex);
    mat.opacity = 0;
    mesh.position.copy(pos);
    mesh.scale.setScalar(1e-3);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(mesh), false;
        vel.y -= gravity * dt;
        vel.multiplyScalar(Math.exp(-1.6 * dt));
        mesh.position.addScaledVector(vel, dt);
        mesh.rotation.x += dt * 9;
        mesh.rotation.y += dt * 11;
        const s = scale * popCurve(t);
        mesh.scale.set(s * 0.7, s * 1.5, s * 0.7);
        mat.opacity = popCurve(t);
        return true;
      },
    });
  }

  _spawnStar(pos, vel, hex, scale, duration) {
    const sprite = this._acquire('star');
    const mat = sprite.material;
    mat.color.set(hex);
    mat.opacity = 0;
    mat.rotation = Math.random() * 0.6 - 0.3;
    sprite.position.copy(pos);
    sprite.scale.setScalar(1e-3);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(sprite), false;
        vel.multiplyScalar(Math.exp(-2.2 * dt));
        sprite.position.addScaledVector(vel, dt);
        const s = scale * popCurve(t);
        sprite.scale.set(s, s, 1);
        mat.opacity = 0.92 * popCurve(t);
        return true;
      },
    });
  }

  _spawnBubbleMote(pos, vel, hex, scale, duration) {
    const mesh = this._acquire('bubble');
    const mat = mesh.material;
    mat.color.set(hex);
    mat.opacity = 0;
    mesh.position.copy(pos);
    mesh.scale.setScalar(1e-3);
    let t = 0;
    const seed = Math.random() * 10;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(mesh), false;
        mesh.position.addScaledVector(vel, dt);
        mesh.position.x += Math.sin(this.clock * 4 + seed) * 0.16 * dt;
        mesh.position.z += Math.cos(this.clock * 3.6 + seed) * 0.16 * dt;
        const sc = scale * (t < 0.2 ? t / 0.2 : t > 0.88 ? 1.25 : 1);
        mesh.scale.setScalar(Math.max(1e-3, sc));
        mat.opacity = 0.72 * (t > 0.85 ? (1 - t) / 0.15 : 1);
        return true;
      },
    });
  }

  _spawnSwirlSpark(pos, startAngle, startRadius, hex) {
    const sprite = this._acquire('star');
    const mat = sprite.material;
    mat.color.set(hex);
    mat.opacity = 0;
    mat.rotation = 0;
    sprite.position.copy(pos);
    sprite.scale.setScalar(1e-3);
    let t = 0;
    const duration = 0.56;
    const y0 = pos.y;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) return this._release(sprite), false;
        const a = startAngle + t * 5.2;
        const r = startRadius * (1 - t * 0.45);
        sprite.position.set(CAULDRON[0] + Math.cos(a) * r, y0 + t * 0.82, CAULDRON[2] + Math.sin(a) * r);
        const s = 0.1 * popCurve(t);
        sprite.scale.set(s, s, 1);
        mat.opacity = 0.8 * popCurve(t);
        return true;
      },
    });
  }

  /**
   * Flash one of the fixed pool of point lights. The lights always exist (intensity 0 when idle):
   * adding or removing a light changes the lighting setup and recompiles every lit material.
   */
  _spawnLightFlash(pos, hex, intensity, distance, duration) {
    const light = this.flashLights.reduce((a, b) => (b.intensity < a.intensity ? b : a));
    const token = (light.userData.token = (light.userData.token ?? 0) + 1);
    light.color.set(hex);
    light.distance = distance;
    light.position.copy(pos);
    light.intensity = intensity;
    let t = 0;
    this.particles.push({
      update: (dt) => {
        if (light.userData.token !== token) return false; // taken over by a newer flash
        t += dt / duration;
        light.intensity = t >= 1 ? 0 : intensity * (1 - t) * (1 - t);
        return t < 1;
      },
    });
  }
}

/** Opaque puff scale curve: snappy overshoot pop-in, hold, then shrink to nothing. */
function puffScale(t) {
  if (t < 0.18) {
    const u = t / 0.18 - 1;
    return 1 + 2.70158 * u * u * u + 1.70158 * u * u; // ease-out-back
  }
  return 1 - THREE.MathUtils.smoothstep(t, 0.5, 1);
}

const additive =
  (opts = {}) =>
  () =>
    new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...opts });
const toon = () => new THREE.MeshToonNodeMaterial({ color: 0xffffff, gradientMap: TOON_GRADIENT });

/** Pooled particle kinds: geometry, material factory, and how many to build and compile at load. */
const KINDS = {
  ring: { geo: GEO.torus, material: additive({ side: THREE.DoubleSide }), prewarm: 8 },
  ringSoft: {
    geo: GEO.torus,
    material: () => new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    prewarm: 3,
  },
  core: { geo: GEO.puff, material: additive(), prewarm: 4 },
  blast: { geo: GEO.puff, material: toon, prewarm: 54 },
  puff: { geo: GEO.puff, material: toon, prewarm: 28 },
  droplet: { geo: GEO.droplet, material: toon, prewarm: 28 },
  spark: { geo: GEO.spark, material: additive(), prewarm: 36 },
  bubble: { geo: GEO.bubble, material: additive(), prewarm: 14 },
  star: {
    sprite: true,
    material: () =>
      new THREE.SpriteNodeMaterial({ map: TEX.star, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    prewarm: 50,
  },
};
