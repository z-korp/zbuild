import * as THREE from 'three/webgpu';
import { CAULDRON } from '../shared/level.js';
import { BREW_RADIUS, BREW_SURFACE } from './assets.js';

// Stylized 3D VFX system (Peak-inspired): chunky cartoon puffs, crisp 4-point sparkles,
// luminous shockwave rings, cauldron steam/bubbles/splash/stir-vortex, potion explosions &
// reactions, 3D player effect auras/particles, crosshair target highlight, and throw trails.
// Built exclusively with three/webgpu NodeMaterials and shared geometries for steady 60 FPS.

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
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
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.particles = []; // transient animated entries: { update(dt) -> alive }
    this.clock = 0;

    // Camera & screen feedback read by main.js
    this.trauma = 0; // 0..1 damped camera shake trauma
    this.flash = { color: '#ff6e40', alpha: 0 };

    // Cauldron persistent ambient VFX
    this.cauldron = this._buildCauldronAmbient();
    this.stirSparkTimer = 0;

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

  // --- Cauldron ambient steam, bubbles & stir vortex ------------------------------------------

  _buildCauldronAmbient() {
    const group = new THREE.Group();
    group.position.set(CAULDRON[0], BREW_SURFACE, CAULDRON[2]);
    this.scene.add(group);

    // 10 stylized rising steam puffs (chunky low-poly icosahedrons)
    const steam = [];
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicNodeMaterial({
        color: 0xe8ddff,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(GEO.puff, mat);
      mesh.scale.setScalar(0.01);
      mesh.raycast = () => {};
      group.add(mesh);
      steam.push({
        mesh,
        mat,
        phase: i / 10,
        angle: (i * 2.399) % (Math.PI * 2),
        radius: 0.05 + (i % 4) * 0.055,
        speed: 0.32 + (i % 3) * 0.07,
        size: 0.048 + (i % 4) * 0.014,
        wobble: 0.6 + (i % 5) * 0.25,
      });
    }

    // 10 rising stylized 3D brew bubbles
    const bubbles = [];
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicNodeMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(GEO.bubble, mat);
      mesh.scale.setScalar(0.01);
      mesh.raycast = () => {};
      group.add(mesh);
      bubbles.push({
        mesh,
        mat,
        phase: (i * 0.13 + 0.05) % 1,
        angle: i * 1.9,
        radius: 0.04 + ((i * 7) % 10) * 0.031,
        speed: 0.45 + (i % 4) * 0.12,
        maxScale: 0.024 + (i % 3) * 0.012,
        height: 0.18 + (i % 4) * 0.11,
      });
    }

    // Subtle rim halo ring visible while stirring
    const stirRingMat = new THREE.MeshBasicNodeMaterial({
      color: 0xe1c6ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const stirRing = new THREE.Mesh(GEO.torus, stirRingMat);
    stirRing.position.y = 0.06;
    stirRing.scale.setScalar(BREW_RADIUS * 0.92);
    stirRing.raycast = () => {};
    group.add(stirRing);

    return { group, steam, bubbles, stirRing, stirRingMat };
  }

  /**
   * Update continuous cauldron steam, bubbles, and active stirring sparkles.
   * @param {number} dt
   * @param {THREE.Color} brewColor
   * @param {number} murk 0..1 (fullness of cauldron)
   * @param {number} swirl 0..1
   * @param {THREE.Vector3 | null} stirPoint world position of ladle bowl while stirring
   */
  updateCauldron(dt, brewColor, murk, swirl, stirPoint) {
    const { steam, bubbles, stirRing, stirRingMat } = this.cauldron;
    const energy = 1 + murk * 0.55 + swirl * 1.15;
    // Soft bright steam colour mixed from brew + cream so it stays readable
    const steamColor = _c.copy(brewColor).lerp(_cream, 0.58);

    for (const s of steam) {
      s.phase = (s.phase + dt * s.speed * energy) % 1;
      const u = s.phase;
      const twist = s.angle + u * (1.2 + swirl * 4.5) + this.clock * (0.4 + swirl * 2.2);
      const r = s.radius * (1 + u * (0.4 - swirl * 0.2));
      s.mesh.position.set(Math.cos(twist) * r, 0.04 + u * (0.78 + murk * 0.25 + swirl * 0.25), Math.sin(twist) * r);
      const sc = s.size * (0.45 + Math.sin(u * Math.PI) * 1.05) * (1 + murk * 0.15);
      s.mesh.scale.set(sc * 1.15, sc * 0.85, sc * 1.15);
      s.mesh.rotation.set(u * 2.4, twist, s.wobble * u);
      s.mat.color.copy(steamColor);
      s.mat.opacity = Math.sin(u * Math.PI) * (0.17 + murk * 0.06 + swirl * 0.07);
    }

    // Rising cartoon bubbles popping above the liquid surface
    const bubbleColor = _c.copy(brewColor).lerp(_white, 0.42);
    for (const b of bubbles) {
      b.phase = (b.phase + dt * b.speed * energy) % 1;
      const u = b.phase;
      const swirlA = b.angle + swirl * this.clock * 4.5;
      const r = Math.min(BREW_RADIUS * 0.82, b.radius);
      const y = u < 0.25 ? 0.01 : (u - 0.25) / 0.75 * b.height * (1 + murk * 0.4 + swirl * 0.5);
      b.mesh.position.set(
        Math.cos(swirlA) * r + Math.sin(this.clock * 3.5 + b.angle) * 0.025 * u,
        y,
        Math.sin(swirlA) * r + Math.cos(this.clock * 3.1 + b.angle) * 0.025 * u
      );
      // Swell smoothly then snappy pop at u > 0.88
      const pop = u > 0.88 ? 1 + (u - 0.88) * 3.5 : Math.min(1, u / 0.22);
      const sc = b.maxScale * pop * (u > 0.96 ? 0.01 : 1);
      b.mesh.scale.setScalar(sc);
      b.mat.color.copy(bubbleColor);
      b.mat.opacity = u > 0.92 ? (1 - u) * 10 : 0.65;
    }

    // Glowing vortex halo + swirling sparkles while stirring
    const targetRingOp = swirl * 0.42;
    stirRingMat.opacity += (targetRingOp - stirRingMat.opacity) * (1 - Math.exp(-8 * dt));
    stirRingMat.color.copy(brewColor).lerp(_white, 0.45);
    stirRing.visible = stirRingMat.opacity > 0.01;
    if (stirRing.visible) {
      const pulse = 0.84 + Math.sin(this.clock * 11) * 0.07;
      stirRing.scale.setScalar(BREW_RADIUS * pulse);
      stirRing.position.y = 0.04 + Math.sin(this.clock * 7) * 0.025;
      stirRing.rotation.y += dt * 4.5;
    }

    if (swirl > 0.25) {
      this.stirSparkTimer -= dt;
      if (this.stirSparkTimer <= 0) {
        this.stirSparkTimer = 0.06;
        const origin = stirPoint
          ? _v.set(stirPoint.x, BREW_SURFACE + 0.05, stirPoint.z)
          : _v.set(CAULDRON[0], BREW_SURFACE + 0.05, CAULDRON[2]);
        const angle = this.clock * 7 + Math.random() * Math.PI * 2;
        const r = 0.08 + Math.random() * (BREW_RADIUS * 0.62);
        const p = new THREE.Vector3(
          CAULDRON[0] + Math.cos(angle) * r,
          BREW_SURFACE + 0.04,
          CAULDRON[2] + Math.sin(angle) * r
        );
        // Spiral upward sparkle
        const col = _c.copy(brewColor).lerp(_white, 0.55).getHex();
        this._spawnSwirlSpark(p, angle, r, col);
        // Occasional brew droplet kicked off the ladle
        if (Math.random() < 0.6) {
          const vel = new THREE.Vector3(Math.cos(angle) * (0.4 + Math.random() * 0.5), 1.0 + Math.random() * 0.7, Math.sin(angle) * (0.4 + Math.random() * 0.5));
          this._spawnDroplet(origin.clone(), vel, brewColor.getHex(), 0.024, 0.42);
        }
      }
    }
  }

  /** Splash droplets + luminous expanding rings when an ingredient drops into the cauldron. */
  cauldronSplash(colorHex = 0xb388ff) {
    const center = new THREE.Vector3(CAULDRON[0], BREW_SURFACE + 0.03, CAULDRON[2]);
    const bright = new THREE.Color(colorHex).lerp(_white, 0.45).getHex();

    // Expanding luminous surface rings
    this._spawnRing(center, colorHex, 0.14, BREW_RADIUS * 1.45, 0.48, 0.9, true);
    this._spawnRing(center.clone().add(new THREE.Vector3(0, 0.04, 0)), bright, 0.08, BREW_RADIUS * 1.1, 0.34, 0.95, false);

    // Liquid crown droplets
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = 0.75 + Math.random() * 0.75;
      const vel = new THREE.Vector3(Math.cos(a) * spd, 1.45 + Math.random() * 1.1, Math.sin(a) * spd);
      this._spawnDroplet(center.clone().add(new THREE.Vector3(Math.cos(a) * 0.08, 0, Math.sin(a) * 0.08)), vel, i % 3 === 0 ? bright : colorHex, 0.034 + Math.random() * 0.018, 0.55);
    }

    // Crisp sparkle stars rising from the splash
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 0.45, 0.95 + Math.random() * 0.75, Math.sin(a) * 0.45);
      this._spawnStar(center.clone(), vel, i % 2 === 0 ? 0xffffff : bright, 0.11 + Math.random() * 0.05, 0.52);
    }

    // Quick light pop above the brew
    this._spawnLightFlash(center.clone().add(new THREE.Vector3(0, 0.35, 0)), colorHex, 10, 4.2, 0.35);
  }

  /** Magical brew-complete celebration pop above the cauldron. */
  cauldronBrewComplete(colorHex = 0xb388ff) {
    const center = new THREE.Vector3(CAULDRON[0], BREW_SURFACE + 0.12, CAULDRON[2]);
    const bright = new THREE.Color(colorHex).lerp(_white, 0.5).getHex();
    this._spawnRing(center, bright, 0.18, BREW_RADIUS * 1.9, 0.58, 0.75, true);
    this._spawnRing(center.clone().add(new THREE.Vector3(0, 0.15, 0)), 0xfff5c0, 0.12, BREW_RADIUS * 1.45, 0.44, 0.68, true);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * (0.55 + Math.random() * 0.45), 1.2 + Math.random() * 0.95, Math.sin(a) * (0.55 + Math.random() * 0.45));
      this._spawnStar(center.clone(), vel, i % 2 === 0 ? bright : 0xfff59d, 0.13 + Math.random() * 0.06, 0.65);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 0.45, 0.75 + Math.random() * 0.45, Math.sin(a) * 0.45);
      this._spawnPuff(center.clone(), vel, bright, 0.07, 0.16, 0.58, 0.42);
    }
    this._spawnLightFlash(center.clone().add(new THREE.Vector3(0, 0.45, 0)), bright, 12, 5.5, 0.48);
  }

  // --- Potion explosions & reactions ----------------------------------------------------------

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

    // 3. 14 chunky Peak-style cartoon blast/smoke puffs
    const fireColors = [0xffea00, 0xff9100, 0xff3d00, 0x5c3c58, 0x3b2840];
    for (let i = 0; i < 14; i++) {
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
      this._spawnBlastPuff(pos.clone(), vel, startCol, endCol, 0.22 + Math.random() * 0.22, 0.72 + Math.random() * 0.35);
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
        mesh.removeFromParent();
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

  /** Stylized neon-green acid splash & sizzling bubbles when falling into the acid pit. */
  acidSplash(pos) {
    const p = pos.clone();
    this._spawnRing(p, 0x9cff57, 0.22, 1.8, 0.48, 0.85, true);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.random() * 0.25;
      const spd = 1.0 + Math.random() * 1.4;
      const vel = new THREE.Vector3(Math.cos(a) * spd, 1.8 + Math.random() * 1.4, Math.sin(a) * spd);
      this._spawnDroplet(p.clone(), vel, i % 2 === 0 ? 0x76ff03 : 0xd4ff79, 0.045, 0.55);
    }
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 0.5, 0.9 + Math.random() * 0.6, Math.sin(a) * 0.5);
      this._spawnPuff(p.clone(), vel, 0xb2ff59, 0.09, 0.24, 0.55, 0.5);
    }
    this._spawnLightFlash(p.clone().add(new THREE.Vector3(0, 0.3, 0)), 0x76ff03, 18, 6, 0.45);
    this.addTrauma(0.45, '#76ff03', 0.22);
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

  // --- Internal primitive particle spawners ---------------------------------------------------

  _spawnRing(pos, hex, r0, r1, duration, maxOpacity, additive = true, euler = null) {
    const mat = new THREE.MeshBasicNodeMaterial({
      color: hex,
      transparent: true,
      opacity: maxOpacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(GEO.torus, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(r0);
    if (euler) mesh.rotation.copy(euler);
    mesh.raycast = () => {};
    this.scene.add(mesh);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          mesh.removeFromParent();
          mat.dispose();
          return false;
        }
        const ease = 1 - Math.pow(1 - t, 3);
        const r = THREE.MathUtils.lerp(r0, r1, ease);
        mesh.scale.set(r, Math.max(0.25, 1 - t * 0.75), r);
        mat.opacity = maxOpacity * (1 - t) * (1 - t);
        return true;
      },
    });
  }

  _spawnCoreFlash(pos, startHex, endHex, r0, r1, duration) {
    const startCol = new THREE.Color(startHex);
    const endCol = new THREE.Color(endHex);
    const mat = new THREE.MeshBasicNodeMaterial({
      color: startCol.clone(),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(GEO.puff, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(r0);
    mesh.raycast = () => {};
    this.scene.add(mesh);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          mesh.removeFromParent();
          mat.dispose();
          return false;
        }
        const ease = 1 - Math.pow(1 - t, 2.4);
        mesh.scale.setScalar(THREE.MathUtils.lerp(r0, r1, ease));
        mat.color.copy(startCol).lerp(endCol, t);
        mat.opacity = 0.88 * (1 - t);
        return true;
      },
    });
  }

  _spawnBlastPuff(pos, vel, startHex, endHex, maxScale, duration) {
    const c0 = new THREE.Color(startHex);
    const c1 = new THREE.Color(endHex);
    const mat = new THREE.MeshBasicNodeMaterial({
      color: c0.clone(),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(GEO.puff, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(0.02);
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    mesh.raycast = () => {};
    this.scene.add(mesh);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          mesh.removeFromParent();
          mat.dispose();
          return false;
        }
        // Fast drag + slight upward buoyancy like cartoon explosion clouds
        const drag = Math.exp(-3.4 * dt);
        vel.multiplyScalar(drag);
        vel.y += 1.4 * dt;
        mesh.position.addScaledVector(vel, dt);
        mesh.rotation.x += dt * 1.4;
        mesh.rotation.y += dt * 1.1;
        const sc = maxScale * (t < 0.22 ? THREE.MathUtils.smoothstep(t, 0, 0.22) * 1.15 : (1.15 - (t - 0.22) * 1.15));
        mesh.scale.setScalar(Math.max(0.01, sc));
        mat.color.copy(c0).lerp(c1, Math.min(1, t * 1.45));
        mat.opacity = 0.9 * (1 - THREE.MathUtils.smoothstep(t, 0.45, 1));
        return true;
      },
    });
  }

  _spawnPuff(pos, vel, hex, s0, s1, duration, maxOpacity = 0.65) {
    const mat = new THREE.MeshBasicNodeMaterial({
      color: hex,
      transparent: true,
      opacity: maxOpacity,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(GEO.puff, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(Math.max(0.01, s0));
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    mesh.raycast = () => {};
    this.scene.add(mesh);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          mesh.removeFromParent();
          mat.dispose();
          return false;
        }
        vel.multiplyScalar(Math.exp(-2.6 * dt));
        mesh.position.addScaledVector(vel, dt);
        const sc = THREE.MathUtils.lerp(s0, s1, t);
        mesh.scale.setScalar(Math.max(0.005, sc));
        mat.opacity = maxOpacity * popCurve(t);
        return true;
      },
    });
  }

  _spawnDroplet(pos, vel, hex, scale, duration) {
    const mat = new THREE.MeshBasicNodeMaterial({
      color: hex,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(GEO.droplet, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(scale);
    mesh.raycast = () => {};
    this.scene.add(mesh);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          mesh.removeFromParent();
          mat.dispose();
          return false;
        }
        vel.y -= 7.5 * dt;
        mesh.position.addScaledVector(vel, dt);
        // Stretch slightly along velocity for cartoon liquid feel
        const s = scale * (1 - t * 0.65);
        mesh.scale.set(s * 0.85, s * 1.45, s * 0.85);
        mat.opacity = 1 - THREE.MathUtils.smoothstep(t, 0.55, 1);
        return true;
      },
    });
  }

  _spawnSpark(pos, vel, hex, scale, duration, gravity = 6.5) {
    const mat = new THREE.MeshBasicNodeMaterial({
      color: hex,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(GEO.spark, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(scale * 0.35);
    mesh.raycast = () => {};
    this.scene.add(mesh);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          mesh.removeFromParent();
          mat.dispose();
          return false;
        }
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
    const mat = new THREE.SpriteNodeMaterial({
      map: TEX.star,
      color: hex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.set(scale * 0.35, scale * 0.35, 1);
    sprite.raycast = () => {};
    this.scene.add(sprite);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          sprite.removeFromParent();
          mat.dispose();
          return false;
        }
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
    const mat = new THREE.MeshBasicNodeMaterial({
      color: hex,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(GEO.bubble, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(scale * 0.25);
    mesh.raycast = () => {};
    this.scene.add(mesh);
    let t = 0;
    const seed = Math.random() * 10;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          mesh.removeFromParent();
          mat.dispose();
          return false;
        }
        mesh.position.addScaledVector(vel, dt);
        mesh.position.x += Math.sin(this.clock * 4 + seed) * 0.16 * dt;
        mesh.position.z += Math.cos(this.clock * 3.6 + seed) * 0.16 * dt;
        const sc = scale * (t < 0.2 ? t / 0.2 : t > 0.88 ? 1.25 : 1);
        mesh.scale.setScalar(sc);
        mat.opacity = 0.72 * (t > 0.85 ? (1 - t) / 0.15 : 1);
        return true;
      },
    });
  }

  _spawnSwirlSpark(pos, startAngle, startRadius, hex) {
    const mat = new THREE.SpriteNodeMaterial({
      map: TEX.star,
      color: hex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.set(0.04, 0.04, 1);
    sprite.raycast = () => {};
    this.scene.add(sprite);
    let t = 0;
    const duration = 0.56;
    const y0 = pos.y;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          sprite.removeFromParent();
          mat.dispose();
          return false;
        }
        const a = startAngle + t * 5.2;
        const r = startRadius * (1 - t * 0.45);
        sprite.position.set(CAULDRON[0] + Math.cos(a) * r, y0 + t * 0.82, CAULDRON[2] + Math.sin(a) * r);
        const s = 0.12 * popCurve(t);
        sprite.scale.set(s, s, 1);
        mat.opacity = 0.85 * popCurve(t);
        return true;
      },
    });
  }

  _spawnLightFlash(pos, hex, intensity, distance, duration) {
    const light = new THREE.PointLight(hex, intensity, distance);
    light.position.copy(pos);
    this.scene.add(light);
    let t = 0;
    this.particles.push({
      update: (dt) => {
        t += dt / duration;
        if (t >= 1) {
          light.removeFromParent();
          return false;
        }
        light.intensity = intensity * (1 - t) * (1 - t);
        return true;
      },
    });
  }
}
