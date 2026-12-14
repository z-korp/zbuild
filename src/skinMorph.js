import * as THREE from 'three/webgpu';
import {
  uniform,
  positionGeometry,
  positionLocal,
  normalLocal,
  mx_worley_noise_float,
  mx_noise_float,
  smoothstep,
  mix,
  sin,
  vec3,
  vec4,
  normalize,
} from 'three/tsl';

// Stylized WebGPU TSL decompose / recompose dissolve transition for Mushy skin swaps.
// - Uniform-driven (zero shader recompilations on swap, zero VRAM overhead).
// - Idle fast-path: when `uDissolve === 0`, `maskNode` passes 100% of fragments, vertex lift is 0,
//   and emissive edge is 0, preserving opaque rendering and face ink bit-for-bit.
// - Decompose (`dir = +1`): organic 3D Worley + Perlin cellular fracture sweeps feet -> cap,
//   lifting glowing spore/ember fragments outward & upward along skinned normals.
// - Recompose (`dir = -1`): new skin materializes cap -> feet with a blazing alchemical edge band
//   and settles into place with an elastic squash/pop.

export const MORPH_DECOMPOSE_DURATION = 0.22;
export const MORPH_RECOMPOSE_DURATION = 0.28;
export const MORPH_POP_DURATION = 0.14;
export const MORPH_MAX_HOLD_DURATION = 1.6;
const BURST_COOLDOWN = 0.14;

// Curated luminous rim palettes per skin id (shared/skins.js), falling back to alchemical emerald-gold.
const DEFAULT_PALETTE = Object.freeze({ primary: 0x45f5c6, accent: 0xffdf7a });

export const SKIN_MORPH_PALETTES = Object.freeze({
  swamp: { primary: 0x45f59b, accent: 0xd8ff9c },
  yellow: { primary: 0xffd54f, accent: 0xfff8c4 },
  poison: { primary: 0xa4ff3c, accent: 0xe6ff9e },
  frost: { primary: 0x5ce6ff, accent: 0xe0fcff },
  golden: { primary: 0xffc42e, accent: 0xfff3b0 },
  shadow: { primary: 0x9b6bff, accent: 0xe6d4ff },
  zombie: { primary: 0x69f06e, accent: 0xd0ffb8 },
  lava: { primary: 0xff5a1f, accent: 0xffd166 },
  moss: { primary: 0x52e07c, accent: 0xd4ffc2 },
  candy: { primary: 0xff70c8, accent: 0xffe0f5 },
  galaxy: { primary: 0x8f66ff, accent: 0x6cf0ff },
  knight: { primary: 0x7cb8ff, accent: 0xeaf4ff },
  tribal: { primary: 0xff8a3d, accent: 0xffe29a },
  crystal: { primary: 0x4cf4ff, accent: 0xf0d6ff },
  pirate: { primary: 0xffb830, accent: 0xfff0b3 },
  robot: { primary: 0x38e8ff, accent: 0xc2fbff },
  pumpkin: { primary: 0xff7b1c, accent: 0xffe07d },
  christmas: { primary: 0xff4769, accent: 0x78ffae },
  ninja: { primary: 0x6280ff, accent: 0xc4e2ff },
  coral: { primary: 0xff6e7f, accent: 0xffdcb8 },
  cactus: { primary: 0x4ee67a, accent: 0xfff099 },
  steampunk: { primary: 0xffa43b, accent: 0xffe6a3 },
  neon: { primary: 0x2dfcff, accent: 0xff66f0 },
  king: { primary: 0xffcf33, accent: 0xfff7c2 },
  graffiti: { primary: 0xff54b0, accent: 0x69ffed },
  bee: { primary: 0xffd026, accent: 0xfff6b8 },
  zama_hero: { primary: 0xffd60a, accent: 0xfff8c4 },
  zkorp: { primary: 0x3dffb8, accent: 0xd8fff0 },
  hairless_cat: { primary: 0xffa6b8, accent: 0xffe6eb },
  zama_ceo: { primary: 0xffd233, accent: 0xfff5c0 },
  post_quantum: { primary: 0x52f2ff, accent: 0xd8b8ff },
  miami: { primary: 0xff52c8, accent: 0x4ff8ff },
  zama_x_zkorp: { primary: 0xffe033, accent: 0x52ffc8 },
  bitcoin: { primary: 0xff9914, accent: 0xffe599 },
  ethereum: { primary: 0x7f8cff, accent: 0xcce0ff },
  lords: { primary: 0xffb347, accent: 0xfff0c2 },
  eternum: { primary: 0x47ffd1, accent: 0xffe699 },
  starknet: { primary: 0x5c94ff, accent: 0xff75c8 },
});

/** Signature alchemical dissolve rim & spore palette for skin `id`. */
export function skinMorphPalette(id) {
  return SKIN_MORPH_PALETTES[id] ?? DEFAULT_PALETTE;
}

/**
 * Attach uniform-driven TSL decompose/recompose dissolve nodes onto a 3P Mushy material.
 * Call once inside `createMushyMaterial` so pipelines compile at boot and never recompile on swap.
 *
 * Mushy bind-space (`positionGeometry`) spans z in [-12.79 (cap top), 0 (feet)], with
 * Armature rotated +90 deg X so local -Z is world +Y (up).
 */
export function attachSkinMorphShader(mat) {
  const uDissolve = uniform(0);
  const uMorphDir = uniform(1); // +1 decompose (feet->cap), -1 recompose (cap->feet)
  const uEdgeColor = uniform(new THREE.Color(DEFAULT_PALETTE.primary));
  const uEdgeAccent = uniform(new THREE.Color(DEFAULT_PALETTE.accent));
  const uMorphSeed = uniform(0);

  // Evaluate the dissolve field in bind-space so cellular spores stay locked to Mushy's surface
  // during Mixamo skeletal animations and never feed back into vertex displacement.
  const buildField = (posBind) => {
    const heightNorm = posBind.z.negate().div(12.8).clamp(0.0, 1.0);
    // Gentle helical ribbon around the torso & cap so the dissolve front spirals organically
    const swirl = sin(posBind.x.mul(0.55).add(posBind.z.mul(0.45)).add(uMorphSeed.mul(2.1))).mul(0.06);
    const flowZ = uDissolve.mul(uMorphDir).mul(1.65);
    const seedVec = vec3(uMorphSeed.mul(3.17), uMorphSeed.mul(1.93), uMorphSeed.mul(2.41).add(flowZ));
    const worley = mx_worley_noise_float(posBind.mul(0.76).add(seedVec), 1.0, 0).clamp(0.0, 1.0);
    const perlin = mx_noise_float(posBind.mul(1.65).sub(seedVec.mul(0.65)), 0.5, 0.5).clamp(0.0, 1.0);
    const cellNoise = worley.mul(0.66).add(perlin.mul(0.34));
    const field = mix(heightNorm.add(swirl).clamp(0.0, 1.0), cellNoise, 0.48);
    return { field, perlin };
  };

  // Threshold maps uDissolve 0 -> -0.04 (100% solid) and 1 -> +1.04 (100% dissolved).
  const threshold = uDissolve.mul(1.08).sub(0.04);
  const activeFade = smoothstep(0.0, 0.045, uDissolve);

  // 1. Vertex burst: fragments right along the dissolving edge peel outward along skinned normals
  // and drift upward (-Z in Armature local space = world +Y) as spores, snapping back on recompose.
  const vert = buildField(positionGeometry);
  const distV = vert.field.sub(threshold);
  const burstMask = smoothstep(0.18, -0.06, distV).mul(activeFade);
  const burstSq = burstMask.mul(burstMask);
  const radialLift = normalize(normalLocal).mul(burstSq.mul(0.58));
  const verticalDrift = vec3(0.0, 0.0, burstSq.mul(-0.78).mul(uMorphDir.mul(0.65).add(0.35)));
  const basePos = mat.positionNode ?? positionLocal;
  mat.positionNode = basePos.add(radialLift.add(verticalDrift));

  // 2. Fragment mask + two-layer incandescent alchemical dissolve edge
  const bindPos = positionGeometry.toVarying('vMorphBindPos');
  const frag = buildField(bindPos);
  const distF = frag.field.sub(threshold);

  // Alpha-clip dissolved fragments while keeping mat.transparent === false (zero sorting glitches)
  mat.maskNode = uDissolve.lessThanEqual(0.001).or(distF.greaterThan(0.0));

  const outerBand = smoothstep(0.145, 0.0, distF).mul(activeFade);
  const hotCore = smoothstep(0.048, 0.0, distF).mul(activeFade);
  const emberSpark = smoothstep(0.46, 0.86, frag.perlin).mul(outerBand);
  const morphEmissive = uEdgeColor
    .mul(outerBand.mul(1.85).add(emberSpark.mul(1.1)))
    .add(uEdgeAccent.mul(hotCore.mul(2.9)));

  if (mat.colorNode) {
    mat.colorNode = vec4(mix(mat.colorNode.rgb, uEdgeAccent, hotCore.mul(0.5)), mat.colorNode.a);
  }
  mat.emissiveNode = mat.emissiveNode ? mat.emissiveNode.add(morphEmissive) : morphEmissive;

  const morph = {
    dissolve: uDissolve,
    dir: uMorphDir,
    edgeColor: uEdgeColor,
    edgeAccent: uEdgeAccent,
    seed: uMorphSeed,
  };
  mat.userData.skinMorph = morph;
  return morph;
}

/** Collect every skin-morph uniform block under `root`. */
export function collectSkinMorphUniforms(root) {
  const out = new Set();
  root.traverse((o) => {
    for (const m of [o.material].flat()) if (m?.userData?.skinMorph) out.add(m.userData.skinMorph);
  });
  return [...out];
}

/** Smooth S-curve in [0, 1] for tactile dissolve progression. */
const easeInOut = (u) => {
  const c = Math.max(0, Math.min(1, u));
  return c * c * (3 - 2 * c);
};

/**
 * Deterministic state machine coordinating TSL dissolve -> texture swap -> recompose,
 * elastic squash/pop scale, spore bursts, and rapid-click / async texture race handling.
 *
 * Guarantees:
 * - Zero stuck-invisible state (hard hold timeout cap + error recovery).
 * - Latest clicked skin always wins even under rapid clicks or out-of-order HTTP responses.
 * - Continuous dissolve reversal when interrupted mid-recompose (zero visual pops).
 */
export class SkinMorphController {
  /**
   * @param {object} [opts]
   * @param {string | null} [opts.initialSkin]
   * @param {number} [opts.decomposeDuration]
   * @param {number} [opts.recomposeDuration]
   * @param {number} [opts.popDuration]
   * @param {number} [opts.maxHoldDuration]
   * @param {(id: string, gen: number) => void} [opts.onRequestTexture]
   * @param {(id: string, tex: unknown) => void} [opts.onCommitTexture]
   * @param {(stage: 'decompose' | 'recompose', palette: { primary: number, accent: number }) => void} [opts.onBurst]
   * @param {(stage: 'decompose' | 'recompose') => void} [opts.onSound]
   */
  constructor(opts = {}) {
    this.decomposeDuration = opts.decomposeDuration ?? MORPH_DECOMPOSE_DURATION;
    this.recomposeDuration = opts.recomposeDuration ?? MORPH_RECOMPOSE_DURATION;
    this.popDuration = opts.popDuration ?? MORPH_POP_DURATION;
    this.maxHoldDuration = opts.maxHoldDuration ?? MORPH_MAX_HOLD_DURATION;
    this.onRequestTexture = opts.onRequestTexture ?? null;
    this.onCommitTexture = opts.onCommitTexture ?? null;
    this.onCancelPending = opts.onCancelPending ?? null;
    this.onBurst = opts.onBurst ?? null;
    this.onSound = opts.onSound ?? null;

    this.shownSkin = opts.initialSkin ?? null;
    this.targetSkin = opts.initialSkin ?? null;
    this.phase = 'idle'; // 'idle' | 'decomposing' | 'holding' | 'recomposing'
    this.rawProgress = 0; // linear 0..1 dissolve progress (mapped via easeInOut to shader dissolve)
    this.dissolve = 0; // 0 = solid, 1 = fully dissolved
    this.dir = 1; // +1 decompose, -1 recompose
    this.seed = 0;
    this.palette = skinMorphPalette(this.targetSkin);

    this.generation = 0;
    this.readySkin = null;
    this.readyTex = null;
    this.failedSkin = null;
    this.holdElapsed = 0;

    // Elastic squash/pop spring tail after recompose snaps in
    this.popTime = this.popDuration;
    this.scaleX = 1;
    this.scaleY = 1;
    this.scaleZ = 1;
    this.twist = 0; // subtle front-facing flourish angle (radians)
    this._burstCooldown = 0;
    this._disposed = false;
  }

  /** Whether a dissolve/recompose or settle bounce is currently active. */
  get active() {
    return this.phase !== 'idle' || this.popTime < this.popDuration;
  }

  /** Trigger a decompose -> swap -> recompose transition to `skinId`. */
  trigger(skinId) {
    if (this._disposed || !skinId) return false;
    // Ignore redundant re-trigger of the already active target skin
    if (skinId === this.targetSkin && (this.phase !== 'idle' || skinId === this.shownSkin)) return false;

    const gen = ++this.generation;
    this.targetSkin = skinId;
    this.palette = skinMorphPalette(skinId);
    this.readySkin = null;
    this.readyTex = null;
    this.failedSkin = null;
    this.popTime = this.popDuration;

    // User clicked back to the skin still displayed while decomposing or holding:
    // immediately reverse cleanly into recompose without wasting a full dissolve!
    if (skinId === this.shownSkin) {
      this.onCancelPending?.(skinId);
      if (this.phase === 'decomposing' || this.phase === 'holding') {
        this.phase = 'recomposing';
        this.dir = -1;
        this.holdElapsed = 0;
        this._emitBurst('recompose');
      }
      return true;
    }

    // Transition phase BEFORE calling onRequestTexture so synchronous cache hits see the updated phase.
    if (this.phase === 'idle') {
      this.seed += 1;
      this.phase = 'decomposing';
      this.rawProgress = 0;
      this.dissolve = 0;
      this.dir = 1;
      this.holdElapsed = 0;
      this._emitBurst('decompose');
      this.onSound?.('decompose');
    } else if (this.phase === 'decomposing') {
      // Already dissolving toward peak: stay smooth and continuous, just update target/palette
      this.dir = 1;
    } else if (this.phase === 'holding') {
      // Already at dissolved peak: stay holding until the requested texture resolves (or sync-commits below)
    } else if (this.phase === 'recomposing') {
      // Interrupted mid-recompose: reverse smoothly back to decomposing from the current dissolve level
      this.seed += 1;
      this.phase = 'decomposing';
      this.dir = 1;
      this.holdElapsed = 0;
      this._emitBurst('decompose');
      this.onSound?.('decompose');
    }

    // Request target texture right away so it loads in parallel with decompose (or commits immediately if holding & cached)
    if (this.onRequestTexture) this.onRequestTexture(skinId, gen);
    return true;
  }

  /** Notify that texture for `(skinId, gen)` finished loading (null if load failed). */
  onTextureLoaded(skinId, tex, gen) {
    if (this._disposed || gen !== this.generation || skinId !== this.targetSkin) return;
    if (!tex) {
      this.failedSkin = skinId;
      if (this.phase === 'holding') {
        // Recover cleanly onto currently shown skin rather than staying invisible
        this.targetSkin = this.shownSkin;
        this._enterRecompose();
      }
      return;
    }

    this.readySkin = skinId;
    this.readyTex = tex;

    if (this.phase === 'holding') {
      this._commitAndRecompose();
    } else if (this.phase === 'idle' && this.shownSkin !== skinId) {
      // Texture arrived after a slow-network hold timeout: morph cleanly into it now that it is cached!
      this.seed += 1;
      this.phase = 'decomposing';
      this.rawProgress = 0;
      this.dissolve = 0;
      this.dir = 1;
      this.holdElapsed = 0;
      this._emitBurst('decompose');
      this.onSound?.('decompose');
    }
  }

  /** Advance state machine by `dt` seconds. */
  update(dt) {
    if (this._disposed) return;
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    if (this._burstCooldown > 0) this._burstCooldown = Math.max(0, this._burstCooldown - safeDt);

    if (this.phase === 'decomposing') {
      this.rawProgress = Math.min(1, this.rawProgress + safeDt / this.decomposeDuration);
      this.dissolve = easeInOut(this.rawProgress);
      if (this.rawProgress >= 1) {
        this.rawProgress = 1;
        this.dissolve = 1;
        if (this.readySkin === this.targetSkin && this.readyTex) {
          this._commitAndRecompose();
        } else if (this.failedSkin === this.targetSkin) {
          this.targetSkin = this.shownSkin;
          this._enterRecompose();
        } else {
          this.phase = 'holding';
          this.holdElapsed = 0;
        }
      }
    } else if (this.phase === 'holding') {
      this.dissolve = 1;
      this.holdElapsed += safeDt;
      if (this.readySkin === this.targetSkin && this.readyTex) {
        this._commitAndRecompose();
      } else if (this.failedSkin === this.targetSkin) {
        this.targetSkin = this.shownSkin;
        this._enterRecompose();
      } else if (this.holdElapsed >= this.maxHoldDuration) {
        // Hard safety cap: never stay stuck invisible on a stalled network
        this._enterRecompose();
      }
    } else if (this.phase === 'recomposing') {
      this.rawProgress = Math.max(0, this.rawProgress - safeDt / this.recomposeDuration);
      this.dissolve = easeInOut(this.rawProgress);
      if (this.rawProgress <= 0) {
        this.rawProgress = 0;
        this.dissolve = 0;
        this.phase = 'idle';
        this.popTime = 0;
      }
    } else if (this.popTime < this.popDuration) {
      this.popTime = Math.min(this.popDuration, this.popTime + safeDt);
    }

    this._updateKinematics();
  }

  /** Write current uniform values to an array of `mat.userData.skinMorph` blocks. */
  applyToUniforms(uniformList) {
    if (!uniformList?.length) return;
    for (const u of uniformList) {
      u.dissolve.value = this.dissolve;
      u.dir.value = this.dir;
      u.seed.value = this.seed;
      u.edgeColor.value.setHex(this.palette.primary);
      u.edgeAccent.value.setHex(this.palette.accent);
    }
  }

  /** Cancel any active morph and reset cleanly to solid idle state. */
  dispose() {
    this._disposed = true;
    this.generation += 1;
    this.phase = 'idle';
    this.rawProgress = 0;
    this.dissolve = 0;
    this.dir = 1;
    this.scaleX = this.scaleY = this.scaleZ = 1;
    this.twist = 0;
    this.readyTex = null;
  }

  _commitAndRecompose() {
    const id = this.targetSkin;
    const tex = this.readyTex;
    this.shownSkin = id;
    this.readySkin = null;
    this.readyTex = null;
    this.onCommitTexture?.(id, tex);
    this._enterRecompose();
  }

  _enterRecompose() {
    this.phase = 'recomposing';
    this.dir = -1;
    this.rawProgress = 1;
    this.dissolve = 1;
    this.holdElapsed = 0;
    this._emitBurst('recompose');
    this.onSound?.('recompose');
  }

  _emitBurst(stage) {
    if (!this.onBurst) return;
    // Allow recompose peak burst to fire even right after decompose, while throttling rapid spam
    if (stage === 'decompose' && this._burstCooldown > 0) return;
    this._burstCooldown = BURST_COOLDOWN;
    this.onBurst(stage, this.palette);
  }

  _updateKinematics() {
    if (this.phase === 'decomposing') {
      // Subtle anticipation stretch upward as spores peel off
      const d = this.dissolve;
      this.scaleX = 1 - 0.03 * d;
      this.scaleZ = 1 - 0.03 * d;
      this.scaleY = 1 + 0.04 * d;
      this.twist = Math.sin(d * Math.PI * 0.5) * 0.28;
    } else if (this.phase === 'holding') {
      this.scaleX = this.scaleZ = 0.94;
      this.scaleY = 0.94;
      this.twist = 0.28;
    } else if (this.phase === 'recomposing') {
      // Compressed ~0.94 at materialization start, swelling smoothly toward overshoot (~1.045) at snap-in!
      const p = 1 - this.dissolve; // 0 -> 1 as body reforms
      const swell = p * p;
      const sx = 0.94 + 0.105 * swell; // 0.94 -> 1.045
      const sy = 0.94 + 0.10 * swell;
      this.scaleX = sx;
      this.scaleZ = sx;
      this.scaleY = sy;
      // Gently unwinds back to front-facing so the new skin's cap and face read crystal clear
      this.twist = (1 - p) * -0.26;
    } else if (this.popTime < this.popDuration) {
      // Crisp elastic settle tail: 1.045 -> slight 0.992 dip -> exact 1.0
      const u = this.popTime / this.popDuration;
      const decay = (1 - u) * (1 - u);
      const wave = Math.cos(u * Math.PI * 1.5);
      const bump = 0.045 * decay * wave;
      this.scaleX = 1 + bump;
      this.scaleZ = 1 + bump;
      this.scaleY = 1 + bump * 0.85;
      this.twist = 0;
    } else {
      this.scaleX = 1;
      this.scaleY = 1;
      this.scaleZ = 1;
      this.twist = 0;
    }
  }
}
