import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  instancedArray,
  instanceIndex,
  uniform,
  varying,
  float,
  vec2,
  vec3,
  vec4,
  sin,
  cos,
  pow,
  exp,
  abs,
  sqrt,
  length,
  dot,
  mix,
  clamp,
  step,
  smoothstep,
  fract,
  floor,
  max,
  min,
  select,
  atan,
  uv,
  hash,
  mx_noise_float,
  positionLocal,
  normalView,
  positionViewDirection,
  PI,
  TWO_PI,
} from 'three/tsl';
import { CAULDRON } from '../shared/level.js';
import { BREW_RADIUS, BREW_SURFACE } from './assets.js';
import { brewSurfaceHeight } from './liquids.js';

// Stylized Peak-inspired TSL & WebGPU Compute VFX for the central alchemy cauldron:
//   1. Stylized toon steam puffs that billow, stretch, curl and dissolve through noise erosion
//   2. Stylized soap-film surface bubbles (swell, wobble, pop) synced 1:1 with pop rings & GPU splash droplets
//   3. Sparse GPU-compute magical sparkles (the hearth fire and its embers live in src/hearthFire.js)
//   4. Soft potion-tinted glow bathing the forged-iron rim, mouth volume, and nearby clearing ground
//   5. Choreographed potion-complete celebration burst (GPU star fountain + crisp dual arcane rings + soft spire)
// All continuous particle simulation runs on the GPU via instancedArray compute shaders for steady 60+ FPS.

const STEAM_COUNT = 14;
const BUBBLE_COUNT = 17;
const DROPLET_PER_BUBBLE = 3;
const POUR_DROPLETS = 16;
const DROPLET_COUNT = BUBBLE_COUNT * DROPLET_PER_BUBBLE + POUR_DROPLETS; // 67
const SPARK_COUNT = 9; // sparse magical sparkles (the hearth embers live in src/hearthFire.js)
const BURST_COUNT = 48;

const _warmCream = new THREE.Color(0xfff1d6);
const _goldTint = new THREE.Color(0xffe799);
const _tmpCol = new THREE.Color();

/** Deterministic bubble cycle parameters shared identically by bubble mesh, pop ring, and GPU splash compute. */
function bubbleParams(bIdx) {
  const h0 = hash(bIdx.mul(17.13).add(3.71));
  const h1 = hash(bIdx.mul(29.41).add(11.23));
  const h2 = hash(bIdx.mul(43.87).add(5.19));
  const h3 = hash(bIdx.mul(61.53).add(19.07));
  const speed = float(0.3).add(h1.mul(0.22)); // ~2-3 s per bubble life
  const offset = h1.mul(17.3);
  const baseAngle = h2.mul(TWO_PI);
  const baseRadius = sqrt(h3).mul(BREW_RADIUS * 0.68);
  const maxR = float(0.028).add(h0.mul(h0).mul(0.04)); // mostly small, a few hero bubbles
  return { h0, h1, h2, h3, speed, offset, baseAngle, baseRadius, maxR };
}

/** Build a tight curved rim light-catcher collar hugging the cauldron's inner-to-top iron lip. */
function createRimCollarGeometry() {
  const pts = [
    new THREE.Vector2(BREW_RADIUS * 0.89, -0.006),
    new THREE.Vector2(BREW_RADIUS * 1.00, 0.028),
    new THREE.Vector2(BREW_RADIUS + 0.055, 0.046),
    new THREE.Vector2(BREW_RADIUS + 0.105, 0.022),
    new THREE.Vector2(BREW_RADIUS + 0.118, -0.015),
  ];
  return new THREE.LatheGeometry(pts, 44);
}

/** Build a low flared volumetric bell cup above the cauldron mouth for subtle upward brew luminescence. */
function createMouthGlowGeometry() {
  const pts = [
    new THREE.Vector2(BREW_RADIUS * 0.85, 0.0),
    new THREE.Vector2(BREW_RADIUS * 0.98, 0.14),
    new THREE.Vector2(BREW_RADIUS * 1.16, 0.34),
    new THREE.Vector2(BREW_RADIUS * 1.32, 0.56),
  ];
  return new THREE.LatheGeometry(pts, 36);
}

/**
 * Complete GPU/TSL cauldron VFX rig.
 * Self-contained module designed to drop cleanly into VfxSystem without touching forest or UI files.
 */
export class CauldronVfx {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.WebGPURenderer | null} [renderer]
   */
  constructor(scene, renderer = null) {
    this.scene = scene;
    this.renderer = renderer;
    this.root = new THREE.Group();
    this.root.name = 'cauldron_vfx_tsl';
    this.root.position.set(CAULDRON[0], BREW_SURFACE, CAULDRON[2]);
    scene.add(this.root);

    // Cleanly detach the legacy unnamed radial-gradient beacon sprites placed over the cauldron by forest.js
    // (avoids modifying forest.js in parallel while eliminating the blurry gray/orange sprite blobs).
    this._cleanupLegacyBeaconSprites(scene);

    // --- Shared TSL Uniforms -------------------------------------------------------------------
    this.uTime = uniform(0);
    this.uDt = uniform(0.016);
    this.uSteamTime = uniform(0);
    this.uBubbleTime = uniform(0);
    this.uSwirlPhase = uniform(0);
    this.uBrewColor = uniform(new THREE.Color(0x6e53a8));
    this.uAccentColor = uniform(new THREE.Color(0xa98bff));
    this.uMurk = uniform(0); // 0 = idle empty cauldron, 0.33..1 = brewing with 1..3 ingredients
    this.uSwirl = uniform(0); // 0..1 stirring intensity
    this.uBurst = uniform(0); // 0..1 decaying potion-complete excitement envelope
    this.uBurstAge = uniform(10); // seconds since last potion-complete burst (0..1.2 active)
    this.uBurstColor = uniform(new THREE.Color(0xb388ff));
    this.uBurstId = uniform(0); // monotonic trigger counter read by GPU compute shader
    this.uSplashAge = uniform(10); // seconds since last ingredient pour splash
    this.uSplashColor = uniform(new THREE.Color(0xb388ff));
    this.uSplashId = uniform(0); // monotonic trigger counter read by GPU compute shader

    // Internal CPU timers (integrated smoothly so speed changes never jump particle phases)
    this._clock = 0;
    this._steamClock = 0;
    this._bubbleClock = 0;
    this._swirlAngle = 0;
    this._burstAge = 10;
    this._splashAge = 10;
    this._computeInitialized = false;
    this._computeInitNodes = [];
    this._computeUpdateNodes = [];

    // --- Build sober, readable TSL / GPU Compute layers ----------------------------------------
    this._buildSteamBillows();
    this._buildSurfaceBubbles();
    this._buildComputeDroplets();
    this._buildComputeSparks();
    this._buildRimAndGroundGlow();
    this._buildComputeBurst();
    this._buildBurstRingsAndSpire();
  }

  /** Hide & remove unnamed legacy beacon sprites hovering over the cauldron without touching forest.js. */
  _cleanupLegacyBeaconSprites(scene) {
    const [cx, , cz] = CAULDRON;
    const toRemove = [];
    for (const child of scene.children) {
      if (!child?.isSprite || child.name) continue;
      const dist = Math.hypot(child.position.x - cx, child.position.z - cz);
      if (dist < 1.0 && child.position.y >= 0.4 && child.position.y <= 5.0) {
        toRemove.push(child);
      }
    }
    for (const sp of toRemove) {
      sp.visible = false;
      sp.removeFromParent();
    }
  }

  // ============================================================================================
  // 1. STYLIZED STEAM PUFFS: billow, stretch, curl and dissolve through noise erosion
  // ============================================================================================
  _buildSteamBillows() {
    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
    });

    const idx = float(instanceIndex);
    const h0 = hash(idx.mul(13.71).add(1.3));
    const h1 = hash(idx.mul(27.19).add(7.1));
    const h2 = hash(idx.mul(41.53).add(13.9));
    const h3 = hash(idx.mul(59.87).add(23.4));

    const speed = float(0.15).add(h0.mul(0.07));
    const phase = fract(this.uSteamTime.mul(speed).add(h1));

    // Rise fast off the brew, then slow down and spread as the puff cools
    const height = float(1.05).add(this.uMurk.mul(0.25)).add(this.uBurst.mul(0.35));
    const riseY = float(0.02).add(float(1.0).sub(pow(float(1.0).sub(phase), float(1.6))).mul(height));

    const rStart = float(BREW_RADIUS * 0.1).add(h2.mul(BREW_RADIUS * 0.4));
    const rEnd = float(0.1).add(h2.mul(0.14)).add(this.uMurk.mul(0.05));
    const rad = mix(rStart, rEnd, smoothstep(0.0, 0.9, phase)).mul(float(1.0).sub(this.uSwirl.mul(0.18)));

    // Curl: each puff drifts round on a slow spiral and gets pushed sideways by a breeze
    const curlDir = select(h2.greaterThan(0.5), float(1.0), float(-1.0));
    const driftAngle = h3.mul(TWO_PI).add(phase.mul(float(1.1).add(this.uSwirl.mul(2.4))).mul(curlDir)).add(this.uTime.mul(0.1));
    const breezeX = sin(phase.mul(3.2).sub(this.uTime.mul(0.7)).add(h0.mul(6.0))).mul(0.1).mul(phase);
    const breezeZ = cos(phase.mul(2.6).sub(this.uTime.mul(0.6)).add(h1.mul(6.0))).mul(0.08).mul(phase);

    mat.positionNode = vec3(cos(driftAngle).mul(rad).add(breezeX), riseY, sin(driftAngle).mul(rad).add(breezeZ));

    // Swell from a tight puff to a broad billow, stretched tall while it rises fast
    const grow = mix(float(0.5), float(1.6), pow(phase, float(0.7)));
    const baseSize = float(0.3).add(h0.mul(0.12)).add(this.uMurk.mul(0.05)).add(this.uBurst.mul(0.06));
    const sz = baseSize.mul(grow).mul(smoothstep(0.0, 0.1, phase));
    const stretch = mix(float(1.35), float(0.95), smoothstep(0.0, 0.6, phase));
    mat.scaleNode = vec2(sz, sz.mul(stretch));
    mat.rotationNode = h3.mul(0.6).sub(0.3).add(phase.mul(0.7).mul(curlDir));

    const vPhase = varying(phase, 'vBillowPhase');
    const vSeed = varying(vec3(h0, h1, h2), 'vBillowSeed');
    const vHeight = varying(riseY, 'vBillowHeight');

    // --- Silhouette: a cluster of lobes, ruffled by scrolling noise and eaten away over its life
    const q = uv().sub(0.5).mul(2.0); // -1..1
    const lobeA = length(q.sub(vec2(0.0, -0.1))).sub(0.48);
    const lobeB = length(q.sub(vec2(-0.32, -0.18))).sub(0.33);
    const lobeC = length(q.sub(vec2(0.31, -0.14))).sub(0.34);
    const lobeD = length(q.sub(vec2(-0.1, 0.26))).sub(0.34);
    const lobeE = length(q.sub(vec2(0.2, 0.3))).sub(0.27);
    const cloud = min(min(min(lobeA, lobeB), min(lobeC, lobeD)), lobeE);

    const t = this.uTime;
    const nBig = mx_noise_float(vec3(q.mul(1.6).add(vSeed.xy.mul(13.0)).sub(vec2(0.0, t.mul(0.35))), vSeed.z.mul(7.0).add(t.mul(0.2))));
    const nSmall = mx_noise_float(vec3(q.mul(4.2).add(vSeed.yz.mul(9.0)).sub(vec2(0.0, t.mul(0.6))), t.mul(0.35)));
    const billow = nBig.mul(0.16).add(nSmall.mul(0.07));
    // Erosion: noise bites deeper as the puff ages until it frays into wisps and vanishes
    const erode = smoothstep(0.35, 1.0, vPhase).mul(0.75);
    const field = cloud.add(billow).add(erode.mul(nBig.mul(0.55).add(nSmall.mul(0.2)).add(0.5)));

    const edge = 0.075;
    const body = smoothstep(edge, -edge, field);
    const alphaEnv = smoothstep(0.0, 0.12, vPhase).mul(smoothstep(1.0, 0.7, vPhase));
    const density = float(0.34).add(this.uMurk.mul(0.12)).add(this.uSwirl.mul(0.06)).add(this.uBurst.mul(0.1));

    // --- Toon shading: lit top, shadowed belly, crisp bright rim where the puff thins out
    const brewVec = vec3(this.uBrewColor);
    const tint = float(0.35).add(this.uMurk.mul(0.4));
    const shadowCol = mix(vec3(0.3, 0.36, 0.52), brewVec.mul(0.5).add(vec3(0.08, 0.1, 0.16)), tint);
    const litCol = mix(vec3(0.72, 0.8, 0.94), mix(brewVec, vec3(0.9, 0.94, 0.98), 0.45), tint);
    const rimCol = mix(vec3(0.95, 0.97, 1.0), mix(brewVec, vec3(1.0), 0.6), tint);

    const light = q.y.mul(0.6).add(q.x.mul(-0.25)).sub(nBig.mul(0.5));
    const litBand = step(0.0, light);
    const rimBand = smoothstep(-0.13, -0.04, field).mul(step(-0.15, light));
    let col = mix(shadowCol, litCol, litBand);
    col = mix(col, rimCol, rimBand.mul(0.85));
    // Potion glow on the underside while the puff is still close to the brew
    const underGlow = smoothstep(0.1, -0.6, q.y).mul(smoothstep(0.9, 0.0, vHeight)).mul(float(0.3).add(this.uMurk.mul(0.35)));
    col = col.add(mix(brewVec, vec3(1.0), 0.25).mul(underGlow));

    // Below the bloom threshold so steam stays soft
    mat.colorNode = min(col, vec3(0.97));
    mat.opacityNode = body.mul(alphaEnv).mul(density).mul(mix(float(1.0), float(0.6), erode));

    const sprite = new THREE.Sprite(mat);
    sprite.name = 'cauldron_steam_billows';
    sprite.count = STEAM_COUNT;
    sprite.frustumCulled = false;
    sprite.raycast = () => {};
    this.root.add(sprite);
  }

  // ============================================================================================
  // 2A. STYLIZED SURFACE BUBBLES: swell, wobble, stretch taut, POP into a ring (GPU Instanced)
  // ============================================================================================
  _buildSurfaceBubbles() {
    const bIdx = float(instanceIndex);
    const { speed, offset, baseAngle, baseRadius, maxR } = bubbleParams(bIdx);

    // ~9 simmering when idle, all of them while brewing / stirring
    const activeThreshold = float(8.0).add(this.uMurk.mul(6.0)).add(this.uSwirl.mul(3.0));
    const isActive = step(bIdx, activeThreshold);

    const u = fract(this.uBubbleTime.mul(speed).add(offset));
    const angle = baseAngle.add(this.uSwirlPhase.mul(float(0.85).add(float(0.45).div(baseRadius.add(0.15)))));
    const bx = cos(angle).mul(baseRadius);
    const bz = sin(angle).mul(baseRadius);
    const surfaceY = brewSurfaceHeight(bx, bz, BREW_RADIUS);

    // Life: swell with a soft overshoot 0..0.62, idle wobble, taut tremble 0.70..0.86, SNAP POP at 0.86
    const swell = smoothstep(0.0, 0.62, u);
    const overshoot = sin(swell.mul(PI)).mul(0.12).mul(smoothstep(0.3, 0.62, u));
    const taut = smoothstep(0.7, 0.86, u);
    const alive = step(u, float(0.86)).mul(isActive);
    const radius = maxR.mul(swell.add(overshoot).add(taut.mul(0.1))).mul(alive);

    // Wobble: low-order lobes travelling round the dome, faster and tighter just before the pop
    const n = positionLocal; // unit sphere
    const lobes = atan(n.z, n.x);
    const wt = this.uTime.mul(float(7.0).add(taut.mul(16.0))).add(bIdx.mul(1.7));
    const wobbleAmp = float(0.055).add(taut.mul(0.05)).mul(swell);
    const wobble = sin(lobes.mul(3.0).add(wt)).mul(0.6).add(sin(n.y.mul(5.0).sub(wt.mul(1.3))).mul(0.4)).mul(wobbleAmp);
    // Taut: stretch upward, pinch the base before it bursts
    const stretchY = float(1.0).add(taut.mul(0.32));
    const pinchXZ = float(1.0).sub(taut.mul(0.12));
    const sunk = radius.mul(0.28); // the dome rises out of the brew rather than sitting on it

    const bubbleMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    bubbleMat.positionNode = vec3(
      n.x.mul(radius).mul(pinchXZ).mul(float(1.0).add(wobble)).add(bx),
      n.y.mul(radius).mul(stretchY).mul(float(1.0).add(wobble.mul(0.6))).add(surfaceY).sub(sunk),
      n.z.mul(radius).mul(pinchXZ).mul(float(1.0).add(wobble)).add(bz)
    );

    const vTaut = varying(taut, 'vBubbleTaut');
    const vHeight = varying(n.y, 'vBubbleHeight'); // -0.3 at the waterline .. 1 at the crown

    // --- Stylized soap-film shading: tinted see-through body, cel fresnel rim, crisp toon highlights
    const brewVec = vec3(this.uBrewColor);
    const accent = vec3(this.uAccentColor);
    const ndotv = dot(normalView, positionViewDirection).clamp(0, 1);
    const fresnel = pow(ndotv.oneMinus(), float(1.6));
    const rimBand = smoothstep(0.38, 0.46, fresnel); // hard toon edge, not a gradient
    const outerBand = smoothstep(0.72, 0.8, fresnel);

    const keyDir = vec3(-0.42, 0.72, 0.55).normalize();
    const key = dot(normalView, keyDir);
    const highlight = smoothstep(0.86, 0.885, key); // cel highlight blob
    const crescentCut = smoothstep(0.9, 0.925, dot(normalView, vec3(-0.2, 0.62, 0.76).normalize()));
    const crescent = highlight.mul(crescentCut.oneMinus().mul(0.55).add(0.45));
    const dotGlint = smoothstep(0.975, 0.982, dot(normalView, vec3(0.5, 0.42, 0.76).normalize()));

    // Iridescent film shimmer slides around the rim (hue-shifted potion accent)
    const filmShift = sin(fresnel.mul(9.0).add(this.uTime.mul(1.6)).add(bIdx)).mul(0.5).add(0.5);
    const rimCol = mix(mix(brewVec, vec3(1.0, 0.98, 0.94), 0.3).mul(1.15), accent.mul(1.25), filmShift.mul(0.55));
    const bodyCol = brewVec.mul(1.2).add(0.04);
    // Potion light refracted up through the base of the bubble
    const waterGlow = smoothstep(0.35, -0.25, vHeight);
    let col = mix(bodyCol, brewVec.mul(1.35).add(0.1), waterGlow.mul(0.6));
    col = mix(col, rimCol, rimBand);
    col = mix(col, vec3(1.0, 0.99, 0.96), outerBand.mul(0.35));
    col = mix(col, vec3(1.0), max(crescent, dotGlint));
    col = col.add(vTaut.mul(0.12)); // the film thins and brightens right before it bursts

    const alpha = float(0.42).add(waterGlow.mul(0.18)).add(rimBand.mul(0.48)).add(outerBand.mul(0.12)).add(vTaut.mul(0.06));
    bubbleMat.colorNode = col;
    bubbleMat.opacityNode = clamp(max(alpha, max(crescent, dotGlint)), 0.0, 1.0);

    const bubbleGeo = new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.6);
    const bubbleMesh = new THREE.InstancedMesh(bubbleGeo, bubbleMat, BUBBLE_COUNT);
    bubbleMesh.name = 'cauldron_surface_bubbles';
    bubbleMesh.frustumCulled = false;
    bubbleMesh.raycast = () => {};
    bubbleMesh.renderOrder = 2;
    this.root.add(bubbleMesh);

    // --- Surface rings: a glinting meniscus collar while the bubble lives, a crisp pop ring after ---
    const ringGeo = new THREE.PlaneGeometry(2, 2);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
    });

    const popT = clamp(u.sub(0.86).div(0.14), 0.0, 1.0);
    const popping = step(float(0.86), u);
    const popEase = float(1.0).sub(pow(popT.oneMinus(), float(3.0))); // fast burst, slow settle
    // Quad half-size: the collar hugs the bubble, the pop ring flies out to ~3.4x the bubble
    const collarSize = radius.mul(1.45);
    const popSize = maxR.mul(mix(float(1.0), float(3.4), popEase));
    const quadSize = mix(collarSize, popSize, popping).mul(isActive);

    ringMat.positionNode = vec3(
      positionLocal.x.mul(quadSize).add(bx),
      surfaceY.add(0.004),
      positionLocal.z.mul(quadSize).add(bz)
    );

    const vPopT = varying(popT, 'vRingPopT');
    const vPopping = varying(popping, 'vRingPopping');
    const vSwell = varying(swell.mul(alive), 'vRingSwell');
    const d = length(uv().sub(0.5).mul(2.0));

    // Collar: thin bright lip just outside the dome base (where the film meets the brew)
    const collar = smoothstep(0.62, 0.7, d).mul(smoothstep(0.86, 0.76, d)).mul(vSwell).mul(0.55);
    // Pop: main ring thins as it races out + a fainter inner echo ring
    const thick = mix(float(0.2), float(0.05), vPopT);
    const mainRing = smoothstep(float(0.95).sub(thick), float(0.95).sub(thick.mul(0.4)), d).mul(smoothstep(1.0, 0.95, d));
    const echoR = mix(float(0.15), float(0.62), vPopT);
    const echo = smoothstep(echoR.sub(0.08), echoR.sub(0.02), d).mul(smoothstep(echoR.add(0.03), echoR, d)).mul(0.5);
    const popAlpha = max(mainRing, echo).mul(pow(vPopT.oneMinus(), float(1.4)));
    const ringAlpha = mix(collar, popAlpha.mul(0.9), vPopping);

    ringMat.colorNode = mix(mix(brewVec, vec3(1.0, 0.99, 0.95), 0.62), vec3(1.0, 0.99, 0.96), vPopping.mul(0.25));
    ringMat.opacityNode = ringAlpha;

    const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, BUBBLE_COUNT);
    ringMesh.name = 'cauldron_bubble_rings';
    ringMesh.frustumCulled = false;
    ringMesh.raycast = () => {};
    ringMesh.renderOrder = 1;
    this.root.add(ringMesh);
  }

  // ============================================================================================
  // 2B. GPU COMPUTE SPLASH DROPLETS (Modest bubble-pop splashes + ingredient pour splash crown)
  // ============================================================================================
  _buildComputeDroplets() {
    const posLife = instancedArray(DROPLET_COUNT, 'vec4'); // xyz = local pos, w = life 0..1 (<0 hidden)
    const velSize = instancedArray(DROPLET_COUNT, 'vec4'); // xyz = velocity, w = base size
    const meta = instancedArray(DROPLET_COUNT, 'vec4'); // rgb = color tint, w = last triggered cycle/splash ID

    const computeInit = Fn(() => {
      posLife.element(instanceIndex).assign(vec4(0, -10, 0, -1));
      velSize.element(instanceIndex).assign(vec4(0, 0, 0, 0.025));
      meta.element(instanceIndex).assign(vec4(0.7, 0.6, 1.0, -1));
    })().compute(DROPLET_COUNT);

    const computeUpdate = Fn(() => {
      const idx = float(instanceIndex);
      const p = posLife.element(instanceIndex);
      const v = velSize.element(instanceIndex);
      const m = meta.element(instanceIndex);

      const isPourSlot = idx.greaterThanEqual(float(BUBBLE_COUNT * DROPLET_PER_BUBBLE));

      If(isPourSlot, () => {
        // Ingredient-pour liquid splash crown: ignites whenever uSplashId increments
        If(this.uSplashId.greaterThan(m.w), () => {
          m.w.assign(this.uSplashId);
          const localSlot = idx.sub(float(BUBBLE_COUNT * DROPLET_PER_BUBBLE));
          const seed = hash(localSlot.mul(19.3).add(this.uSplashId.mul(7.1)));
          const seed2 = hash(localSlot.mul(31.7).add(this.uSplashId.mul(13.3)));
          const a = localSlot.div(float(POUR_DROPLETS)).mul(TWO_PI).add(seed.sub(0.5).mul(0.35));
          const spd = float(0.58).add(seed.mul(0.72));
          const vy = float(1.25).add(seed2.mul(0.95));
          p.xyz.assign(vec3(cos(a).mul(0.08), 0.035, sin(a).mul(0.08)));
          p.w.assign(0.001);
          v.xyz.assign(vec3(cos(a).mul(spd), vy, sin(a).mul(spd)));
          v.w.assign(float(0.038).add(seed2.mul(0.02)));
          m.xyz.assign(mix(vec3(this.uSplashColor), vec3(1.0, 0.99, 0.95), seed.mul(0.4)));
        });
      }).Else(() => {
        // Modest bubble-pop splash droplets synced 1:1 with bubble pops (u >= 0.86)
        const bIdx = floor(idx.div(float(DROPLET_PER_BUBBLE)));
        const subIdx = idx.sub(bIdx.mul(float(DROPLET_PER_BUBBLE)));
        const activeThreshold = float(8.0).add(this.uMurk.mul(6.0)).add(this.uSwirl.mul(3.0));

        const { speed, offset, baseAngle, baseRadius } = bubbleParams(bIdx);
        const rawCycle = this.uBubbleTime.mul(speed).add(offset);
        const cycleId = floor(rawCycle);
        const u = fract(rawCycle);

        If(u.greaterThanEqual(0.86).and(cycleId.greaterThan(m.w)).and(bIdx.lessThanEqual(activeThreshold)), () => {
          m.w.assign(cycleId);
          const angle = baseAngle.add(this.uSwirlPhase.mul(float(0.85).add(float(0.45).div(baseRadius.add(0.15)))));
          const bx = cos(angle).mul(baseRadius);
          const bz = sin(angle).mul(baseRadius);

          const r1 = hash(idx.mul(23.7).add(cycleId.mul(11.3)));
          const r2 = hash(idx.mul(47.1).add(cycleId.mul(5.9)));
          const splashAngle = subIdx.div(float(DROPLET_PER_BUBBLE)).mul(TWO_PI).add(r1.mul(2.1));
          const radSpd = float(0.18).add(r1.mul(0.28)).add(this.uSwirl.mul(0.14));
          const upSpd = float(0.58).add(r2.mul(0.48)).add(this.uMurk.mul(0.18));

          p.xyz.assign(vec3(bx, brewSurfaceHeight(bx, bz, BREW_RADIUS).add(0.02), bz));
          p.w.assign(0.001);
          v.xyz.assign(vec3(cos(splashAngle).mul(radSpd), upSpd, sin(splashAngle).mul(radSpd)));
          v.w.assign(float(0.024).add(r2.mul(0.014)));
          m.xyz.assign(mix(vec3(this.uBrewColor), vec3(1.0, 0.99, 0.94), float(0.34).add(r1.mul(0.26))));
        });
      });

      If(p.w.greaterThan(0.0), () => {
        const dt = this.uDt;
        const duration = select(isPourSlot, float(0.56), float(0.38));
        p.w.addAssign(dt.div(duration));
        v.y.subAssign(float(5.8).mul(dt));
        p.xyz.addAssign(v.xyz.mul(dt));
        If(p.w.greaterThanEqual(1.0).or(p.y.lessThan(-0.04)), () => {
          p.w.assign(-1.0);
          p.y.assign(-10.0);
        });
      });
    })().compute(DROPLET_COUNT);

    this._computeInitNodes.push(computeInit);
    this._computeUpdateNodes.push(computeUpdate);

    const pAttr = posLife.toAttribute();
    const vAttr = velSize.toAttribute();
    const mAttr = meta.toAttribute();

    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
    });

    const alive = step(float(0.0005), pAttr.w);
    const shrink = float(1.0).sub(smoothstep(0.48, 1.0, pAttr.w));
    const sz = vAttr.w.mul(shrink).mul(alive);

    mat.positionNode = pAttr.xyz;
    const stretch = clamp(abs(vAttr.y).mul(0.28).add(1.0), 1.0, 1.55);
    mat.scaleNode = vec2(sz.mul(0.88), sz.mul(stretch));

    const vCol = varying(mAttr.xyz, 'vDropCol');
    const vAlive = varying(alive.mul(shrink), 'vDropAlive');

    const dUv = uv().sub(0.5).mul(2.0);
    const r = length(dUv);
    const circleMask = smoothstep(0.95, 0.52, r);
    const glint = smoothstep(0.44, 0.14, length(dUv.sub(vec2(-0.26, 0.28))));
    const rimShade = smoothstep(0.25, 0.92, r);
    const col = mix(vCol.mul(0.92), mix(vCol, vec3(1.0, 0.99, 0.95), 0.55), rimShade.mul(0.45)).add(vec3(0.42, 0.42, 0.4).mul(glint));

    mat.colorNode = col;
    mat.opacityNode = circleMask.mul(vAlive).mul(0.9);

    const sprite = new THREE.Sprite(mat);
    sprite.name = 'cauldron_splash_droplets';
    sprite.count = DROPLET_COUNT;
    sprite.frustumCulled = false;
    sprite.raycast = () => {};
    this.root.add(sprite);
  }

  // ============================================================================================
  // 3. SPARSE GPU COMPUTE MAGICAL SPARKLES
  // ============================================================================================
  _buildComputeSparks() {
    const posLife = instancedArray(SPARK_COUNT, 'vec4'); // xyz = pos, w = life 0..1
    const velSeed = instancedArray(SPARK_COUNT, 'vec4'); // xyz = vel, w = random seed
    const colSize = instancedArray(SPARK_COUNT, 'vec4'); // rgb = color, w = size

    const computeInit = Fn(() => {
      const idx = float(instanceIndex);
      const h0 = hash(idx.mul(13.17).add(2.3));
      const h1 = hash(idx.mul(29.73).add(7.9));
      const h2 = hash(idx.mul(47.21).add(15.1));
      const a = h0.mul(TWO_PI);
      const r = sqrt(h1).mul(BREW_RADIUS * 0.82);
      const startLife = h2;
      const startY = startLife.mul(1.35);
      posLife.element(instanceIndex).assign(vec4(cos(a).mul(r), startY, sin(a).mul(r), startLife));
      velSeed.element(instanceIndex).assign(vec4(0, float(0.45).add(h0.mul(0.4)), 0, h1));
      colSize.element(instanceIndex).assign(vec4(1.0, 0.82, 0.48, float(0.03).add(h2.mul(0.022))));
    })().compute(SPARK_COUNT);

    const computeUpdate = Fn(() => {
      const idx = float(instanceIndex);
      const p = posLife.element(instanceIndex);
      const v = velSeed.element(instanceIndex);
      const c = colSize.element(instanceIndex);

      const dt = this.uDt;
      const lifeRate = float(0.42).add(v.w.mul(0.2)).mul(float(1.0).add(this.uSwirl.mul(0.45)));
      p.w.addAssign(dt.mul(lifeRate));

      If(p.w.greaterThanEqual(1.0), () => {
        const tSeed = this.uTime.mul(3.7).add(idx.mul(17.3));
        const r0 = hash(tSeed);
        const r1 = hash(tSeed.add(31.7));
        const r2 = hash(tSeed.add(67.1));
        const a = r0.mul(TWO_PI);

        const rad = sqrt(r1).mul(BREW_RADIUS * 0.84);
        p.xyz.assign(vec3(cos(a).mul(rad), 0.03, sin(a).mul(rad)));
        const upSpd = float(0.48).add(r2.mul(0.48)).add(this.uMurk.mul(0.22)).add(this.uSwirl.mul(0.35));
        v.xyz.assign(vec3(cos(a).mul(0.09), upSpd, sin(a).mul(0.09)));

        const brewVec = vec3(this.uBrewColor);
        const idleCol = mix(vec3(1.0, 0.74, 0.38), vec3(0.84, 0.76, 1.0), r0);
        const brewCol = mix(brewVec.mul(1.2), vec3(1.0, 0.96, 0.82), r2.mul(0.42));
        c.xyz.assign(mix(idleCol, brewCol, clamp(this.uMurk.mul(1.2).add(this.uSwirl.mul(0.4)), 0.0, 1.0)));
        c.w.assign(float(0.032).add(r2.mul(0.024)).add(this.uMurk.mul(0.01)));

        p.w.assign(0.001);
        v.w.assign(r1);
      });

      const angle = atan(p.z, p.x);
      const swirlForce = float(0.22).add(this.uSwirl.mul(2.2));
      const tangX = sin(angle).negate().mul(swirlForce);
      const tangZ = cos(angle).mul(swirlForce);
      const curlT = this.uTime.mul(1.5).add(v.w.mul(19.0)).add(p.y.mul(2.0));
      const curlX = sin(curlT).mul(0.32);
      const curlZ = cos(curlT.mul(0.91)).mul(0.32);

      v.x.addAssign(tangX.add(curlX).mul(dt));
      v.z.addAssign(tangZ.add(curlZ).mul(dt));
      v.x.mulAssign(exp(dt.mul(-1.9)));
      v.z.mulAssign(exp(dt.mul(-1.9)));
      p.xyz.addAssign(v.xyz.mul(dt));
    })().compute(SPARK_COUNT);

    this._computeInitNodes.push(computeInit);
    this._computeUpdateNodes.push(computeUpdate);

    const pAttr = posLife.toAttribute();
    const vAttr = velSeed.toAttribute();
    const cAttr = colSize.toAttribute();

    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const life = clamp(pAttr.w, 0.0, 1.0);
    const popEnv = smoothstep(0.0, 0.16, life).mul(smoothstep(1.0, 0.52, life));
    const twinkle = sin(this.uTime.mul(9.0).add(vAttr.w.mul(37.0))).mul(0.22).add(0.84);
    const sz = cAttr.w.mul(popEnv).mul(twinkle);

    mat.positionNode = pAttr.xyz;
    mat.scaleNode = vec2(sz);
    mat.rotationNode = vAttr.w.mul(TWO_PI).add(this.uTime.mul(0.75));

    const vCol = varying(cAttr.xyz, 'vSparkCol');
    const vAlpha = varying(popEnv.mul(twinkle), 'vSparkAlpha');

    const q = uv().sub(0.5).mul(2.0);
    const ax = abs(q.x);
    const ay = abs(q.y);
    const core = exp(length(q).mul(-4.4));
    const starArms = exp(ax.mul(6.8).add(ay.mul(1.4)).negate()).add(exp(ay.mul(6.8).add(ax.mul(1.4)).negate())).mul(0.74);
    const shape = clamp(core.mul(1.12).add(starArms), 0.0, 1.0).mul(smoothstep(1.0, 0.72, length(q)));

    mat.colorNode = mix(vCol, vec3(1.0, 0.99, 0.94), core.mul(0.6)).mul(1.22);
    mat.opacityNode = shape.mul(vAlpha).mul(float(0.68).add(this.uMurk.mul(0.18)));

    const sprite = new THREE.Sprite(mat);
    sprite.name = 'cauldron_potion_sparks';
    sprite.count = SPARK_COUNT;
    sprite.frustumCulled = false;
    sprite.raycast = () => {};
    this.root.add(sprite);
  }

  // ============================================================================================
  // 4. SOFT GLOW LIGHTING THE RIM & NEARBY GROUND (Rim Collar + Mouth Aura + Ground Pool + Light)
  // ============================================================================================
  _buildRimAndGroundGlow() {
    const brewVec = vec3(this.uBrewColor);
    const pulse = sin(this.uTime.mul(2.6)).mul(0.07).add(0.96);

    // --- 4A. Cauldron Rim Inner/Lip Glow Collar ---
    const rimGeo = createRimCollarGeometry();
    const rimMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const rimV = uv().y;
    const lipFocus = sin(rimV.mul(PI));
    const rimFresnel = pow(abs(dot(normalView, positionViewDirection)).clamp(0, 1), float(0.55));
    const rimStrength = float(0.28).add(this.uMurk.mul(0.36)).add(this.uSwirl.mul(0.18)).add(this.uBurst.mul(0.28));
    const rimCol = mix(brewVec, vec3(1.0, 0.98, 0.92), float(0.18).add(this.uBurst.mul(0.18)));
    rimMat.colorNode = rimCol.mul(1.05);
    rimMat.opacityNode = clamp(lipFocus.mul(lipFocus).mul(rimFresnel).mul(rimStrength).mul(pulse), 0.0, 0.74);

    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rimMesh.name = 'cauldron_rim_glow';
    rimMesh.position.y = 0.005;
    rimMesh.raycast = () => {};
    this.root.add(rimMesh);

    // --- 4B. Subtle Upward Mouth Glow Aura (smooth Fresnel fade, zero hard silhouette) ---
    const mouthGeo = createMouthGlowGeometry();
    const mouthMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mV = uv().y;
    const mVertFade = smoothstep(0.0, 0.16, mV).mul(pow(float(1.0).sub(mV), float(1.9)));
    const mViewFade = pow(abs(dot(normalView, positionViewDirection)).clamp(0, 1), float(1.85));
    const mNoise = mx_noise_float(vec3(uv().x.mul(4.5), mV.mul(2.0).sub(this.uSteamTime.mul(0.4)), this.uTime.mul(0.18))).mul(0.18).add(0.9);
    const mStrength = float(0.14).add(this.uMurk.mul(0.2)).add(this.uSwirl.mul(0.12)).add(this.uBurst.mul(0.22));

    mouthMat.colorNode = mix(brewVec, vec3(1.0, 0.97, 0.92), 0.16);
    mouthMat.opacityNode = mVertFade.mul(mViewFade).mul(mNoise).mul(mStrength).mul(pulse);

    const mouthMesh = new THREE.Mesh(mouthGeo, mouthMat);
    mouthMesh.name = 'cauldron_mouth_glow';
    mouthMesh.raycast = () => {};
    this.root.add(mouthMesh);

    // --- 4C. Soft Nearby Ground Glow Pool (feathered radial brew glow + subtle caustic shimmer) ---
    const groundGeo = new THREE.CircleGeometry(3.85, 48);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const gUv = uv().sub(0.5).mul(2.0);
    const gR = length(gUv);
    const outerFalloff = pow(clamp(float(1.0).sub(gR), 0.0, 1.0), float(2.1));
    const innerRing = smoothstep(0.14, 0.30, gR);
    const gAngle = atan(gUv.y, gUv.x);
    const gShimmer = mx_noise_float(vec3(gUv.mul(2.6), this.uTime.mul(0.28))).mul(0.2).add(0.88);
    const gSwirlCaustic = sin(gR.mul(14.0).sub(this.uTime.mul(2.2)).add(gAngle.mul(2.0))).mul(0.5).add(0.5).mul(this.uSwirl.mul(0.22));

    const waveR = clamp(this.uBurstAge.div(0.75), 0.0, 1.2);
    const burstWave = smoothstep(0.20, 0.0, abs(gR.sub(waveR))).mul(smoothstep(1.0, 0.0, waveR)).mul(0.56);

    const groundAlpha = outerFalloff
      .mul(innerRing)
      .mul(gShimmer.add(gSwirlCaustic))
      .mul(float(0.20).add(this.uMurk.mul(0.36)).add(this.uSwirl.mul(0.12)).add(this.uBurst.mul(0.22)))
      .add(burstWave.mul(outerFalloff));

    const groundCol = mix(brewVec, vec3(this.uBurstColor), clamp(burstWave.mul(2.0), 0.0, 1.0));
    groundMat.colorNode = mix(groundCol, vec3(1.0, 0.97, 0.92), 0.14);
    groundMat.opacityNode = clamp(groundAlpha, 0.0, 0.68);

    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.name = 'cauldron_ground_glow';
    groundMesh.position.y = -BREW_SURFACE + 0.032;
    groundMesh.raycast = () => {};
    this.root.add(groundMesh);

    // --- 4D. Persistent Reactive Cauldron Rim & Ground Bounce PointLight ---
    this.rimLight = new THREE.PointLight(0x8c68e8, 1.5, 9.2, 1.5);
    this.rimLight.position.set(0, 0.3, 0);
    this.root.add(this.rimLight);
  }

  // ============================================================================================
  // 5A. GPU COMPUTE POTION-COMPLETE CELEBRATION BURST (Star Fountain + Radial Ember Crown)
  // ============================================================================================
  _buildComputeBurst() {
    const posLife = instancedArray(BURST_COUNT, 'vec4'); // xyz = pos, w = life 0..1 (<0 dormant)
    const velKind = instancedArray(BURST_COUNT, 'vec4'); // xyz = vel, w = 0 star fountain / 1 outer ember
    const colMeta = instancedArray(BURST_COUNT, 'vec4'); // rgb = color, w = last burst ID

    const computeInit = Fn(() => {
      posLife.element(instanceIndex).assign(vec4(0, -10, 0, -1));
      velKind.element(instanceIndex).assign(vec4(0, 0, 0, 0));
      colMeta.element(instanceIndex).assign(vec4(1, 0.95, 0.7, 0));
    })().compute(BURST_COUNT);

    const computeUpdate = Fn(() => {
      const idx = float(instanceIndex);
      const p = posLife.element(instanceIndex);
      const v = velKind.element(instanceIndex);
      const c = colMeta.element(instanceIndex);

      const halfCount = float(BURST_COUNT / 2);
      const isOuter = idx.greaterThanEqual(halfCount);

      If(this.uBurstId.greaterThan(c.w), () => {
        c.w.assign(this.uBurstId);
        const s = idx.mul(19.37).add(this.uBurstId.mul(13.1));
        const r0 = hash(s);
        const r1 = hash(s.add(27.3));
        const r2 = hash(s.add(59.1));

        const slot = select(isOuter, idx.sub(halfCount), idx);
        const a = slot.div(halfCount).mul(TWO_PI).add(r0.sub(0.5).mul(0.24));

        If(isOuter, () => {
          const radSpd = float(1.35).add(r1.mul(1.1));
          const upSpd = float(1.25).add(r2.mul(1.25));
          p.xyz.assign(vec3(cos(a).mul(0.16), 0.1, sin(a).mul(0.16)));
          v.xyz.assign(vec3(cos(a).mul(radSpd), upSpd, sin(a).mul(radSpd)));
          v.w.assign(1.0);
          c.xyz.assign(mix(vec3(this.uBurstColor), vec3(1.0, 0.93, 0.62), r0.mul(0.5)));
        }).Else(() => {
          const radSpd = float(0.32).add(r1.mul(0.85));
          const upSpd = float(2.05).add(r2.mul(1.75));
          p.xyz.assign(vec3(cos(a).mul(0.12), 0.08, sin(a).mul(0.12)));
          v.xyz.assign(vec3(cos(a).mul(radSpd), upSpd, sin(a).mul(radSpd)));
          v.w.assign(0.0);
          const gold = vec3(1.0, 0.94, 0.64);
          const brightBrew = mix(vec3(this.uBurstColor), vec3(1.0, 0.99, 0.96), 0.36);
          c.xyz.assign(mix(brightBrew, gold, step(float(0.46), r0)));
        });

        p.w.assign(0.001);
      });

      If(p.w.greaterThan(0.0), () => {
        const dt = this.uDt;
        const duration = select(isOuter, float(0.84), float(0.98));
        p.w.addAssign(dt.div(duration));

        const drag = select(isOuter, float(-2.35), float(-1.85));
        const grav = select(isOuter, float(3.0), float(2.05));
        v.xyz.mulAssign(exp(dt.mul(drag)));
        v.y.subAssign(grav.mul(dt));
        const ang = atan(p.z, p.x);
        const swirl = select(isOuter, float(0.4), float(1.35));
        v.x.addAssign(sin(ang).negate().mul(swirl).mul(dt));
        v.z.addAssign(cos(ang).mul(swirl).mul(dt));

        p.xyz.addAssign(v.xyz.mul(dt));

        If(p.w.greaterThanEqual(1.0), () => {
          p.w.assign(-1.0);
          p.y.assign(-10.0);
        });
      });
    })().compute(BURST_COUNT);

    this._computeInitNodes.push(computeInit);
    this._computeUpdateNodes.push(computeUpdate);

    const pAttr = posLife.toAttribute();
    const vAttr = velKind.toAttribute();
    const cAttr = colMeta.toAttribute();

    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const alive = step(float(0.0005), pAttr.w);
    const u = clamp(pAttr.w, 0.0, 1.0);
    const env = smoothstep(0.0, 0.08, u).mul(smoothstep(1.0, 0.42, u)).mul(alive);
    const twinkle = sin(u.mul(22.0).add(float(instanceIndex).mul(5.3))).mul(0.22).add(0.86);
    const isOuter = step(float(0.5), vAttr.w);
    const baseScale = mix(float(0.22), float(0.13), isOuter);
    const sz = baseScale.mul(env).mul(twinkle);

    mat.positionNode = pAttr.xyz;
    mat.scaleNode = vec2(sz);
    mat.rotationNode = u.mul(2.2).add(float(instanceIndex).mul(0.9));

    const vCol = varying(cAttr.xyz, 'vBurstCol');
    const vAlpha = varying(env.mul(twinkle), 'vBurstAlpha');
    const vKind = varying(isOuter, 'vBurstKind');

    const q = uv().sub(0.5).mul(2.0);
    const ax = abs(q.x);
    const ay = abs(q.y);
    const r = length(q);
    const core = exp(r.mul(-4.4));
    const star = exp(ax.mul(7.4).add(ay.mul(1.35)).negate()).add(exp(ay.mul(7.4).add(ax.mul(1.35)).negate())).mul(0.9);
    const emberOrb = exp(r.mul(-3.4)).mul(0.95).add(star.mul(0.35));
    const shape = mix(clamp(core.add(star), 0.0, 1.0), clamp(emberOrb, 0.0, 1.0), vKind).mul(smoothstep(1.0, 0.72, r));

    mat.colorNode = mix(vCol, vec3(1.0, 0.99, 0.95), core.mul(0.58)).mul(1.32);
    mat.opacityNode = shape.mul(vAlpha).mul(0.94);

    const sprite = new THREE.Sprite(mat);
    sprite.name = 'cauldron_burst_particles';
    sprite.count = BURST_COUNT;
    sprite.frustumCulled = false;
    sprite.raycast = () => {};
    this.root.add(sprite);
  }

  // ============================================================================================
  // 5B. SLEEK DUAL ARCANE SHOCKWAVE RINGS, POUR SPLASH RING & DELICATE ASCENDING SPIRE
  // ============================================================================================
  _buildBurstRingsAndSpire() {
    const ringGeo = new THREE.PlaneGeometry(2, 2);
    ringGeo.rotateX(-Math.PI / 2);

    // --- Primary horizontal arcane shockwave ring ---
    const burstRingMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    const bt = clamp(this.uBurstAge.div(0.66), 0.0, 1.0);
    const bActive = step(this.uBurstAge, float(0.66));
    const easeR = float(1.0).sub(pow(float(1.0).sub(bt), float(3.0)));
    const rad = mix(float(0.24), float(1.95), easeR).mul(bActive);
    burstRingMat.positionNode = vec3(positionLocal.x.mul(rad), float(0.06).add(easeR.mul(0.16)), positionLocal.z.mul(rad));

    const q = uv().sub(0.5).mul(2.0);
    const r = length(q);
    const ang = atan(q.y, q.x);
    const leadEdge = smoothstep(0.76, 0.92, r).mul(smoothstep(1.0, 0.93, r));
    const innerTrail = smoothstep(0.48, 0.9, r).mul(smoothstep(0.98, 0.88, r)).mul(0.42);
    const notches = sin(ang.mul(12.0).add(this.uBurstAge.mul(6.0))).mul(0.18).add(0.86);
    const erode = mx_noise_float(vec3(q.mul(3.5), this.uBurstAge.mul(2.0))).mul(0.5).add(0.5);
    const ringFade = pow(float(1.0).sub(bt), float(1.45)).mul(smoothstep(bt.mul(0.62), bt.mul(0.62).add(0.32), erode));

    const bCol = mix(vec3(this.uBurstColor), vec3(1.0, 0.95, 0.72), leadEdge.mul(0.7));
    burstRingMat.colorNode = bCol.mul(1.24);
    burstRingMat.opacityNode = clamp(leadEdge.add(innerTrail), 0.0, 1.0).mul(notches).mul(ringFade).mul(0.88).mul(bActive);

    const burstRing = new THREE.Mesh(ringGeo, burstRingMat);
    burstRing.name = 'cauldron_burst_ring';
    burstRing.frustumCulled = false;
    burstRing.raycast = () => {};
    this.root.add(burstRing);

    // --- Secondary slightly tilted golden-accent echo ring (+0.07s offset) ---
    const ring2Mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const age2 = max(this.uBurstAge.sub(0.07), float(0.0));
    const bt2 = clamp(age2.div(0.54), 0.0, 1.0);
    const active2 = step(float(0.07), this.uBurstAge).mul(step(this.uBurstAge, float(0.61)));
    const ease2 = float(1.0).sub(pow(float(1.0).sub(bt2), float(2.8)));
    const rad2 = mix(float(0.2), float(1.5), ease2).mul(active2);
    ring2Mat.positionNode = vec3(positionLocal.x.mul(rad2), float(0.18).add(ease2.mul(0.42)), positionLocal.z.mul(rad2));

    const q2 = uv().sub(0.5).mul(2.0);
    const r2 = length(q2);
    const thinLine = smoothstep(0.82, 0.93, r2).mul(smoothstep(1.0, 0.94, r2));
    ring2Mat.colorNode = mix(vec3(1.0, 0.94, 0.68), vec3(this.uBurstColor), 0.38).mul(1.22);
    ring2Mat.opacityNode = thinLine.mul(pow(float(1.0).sub(bt2), float(1.4))).mul(0.8).mul(active2);

    const burstRing2 = new THREE.Mesh(ringGeo, ring2Mat);
    burstRing2.name = 'cauldron_burst_ring_echo';
    burstRing2.rotation.set(0.24, 0.35, -0.18);
    burstRing2.frustumCulled = false;
    burstRing2.raycast = () => {};
    this.root.add(burstRing2);

    // --- Delicate ascending celebration light spire ---
    const spireGeo = new THREE.CylinderGeometry(0.15, 0.38, 2.15, 24, 1, true);
    spireGeo.translate(0, 1.075, 0);
    const spireMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const st = clamp(this.uBurstAge.div(0.72), 0.0, 1.0);
    const sActive = step(this.uBurstAge, float(0.72));
    const sRise = smoothstep(0.0, 0.18, st);
    const sFade = pow(float(1.0).sub(st), float(1.55));
    const sWidth = mix(float(0.68), float(1.28), st);
    spireMat.positionNode = vec3(
      positionLocal.x.mul(sWidth).mul(sActive),
      positionLocal.y.mul(sRise).mul(sActive),
      positionLocal.z.mul(sWidth).mul(sActive)
    );

    const sv = uv().y;
    const sVertFade = smoothstep(0.0, 0.14, sv).mul(pow(float(1.0).sub(sv), float(1.45)));
    const sViewFade = pow(abs(dot(normalView, positionViewDirection)).clamp(0, 1), float(1.8));
    const sStreaks = sin(uv().x.mul(TWO_PI.mul(6.0)).add(this.uBurstAge.mul(5.0))).mul(0.22).add(0.82);

    spireMat.colorNode = mix(vec3(this.uBurstColor), vec3(1.0, 0.96, 0.78), float(0.36).add(sv.mul(0.24))).mul(1.04);
    spireMat.opacityNode = sVertFade.mul(sViewFade).mul(sStreaks).mul(sFade).mul(0.28).mul(sActive);

    const spireMesh = new THREE.Mesh(spireGeo, spireMat);
    spireMesh.name = 'cauldron_burst_spire';
    spireMesh.frustumCulled = false;
    spireMesh.raycast = () => {};
    this.root.add(spireMesh);

    // --- Ingredient-pour surface ripple ring ---
    const splashRingMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const spT = clamp(this.uSplashAge.div(0.46), 0.0, 1.0);
    const spActive = step(this.uSplashAge, float(0.46));
    const spEase = float(1.0).sub(pow(float(1.0).sub(spT), float(2.5)));
    const spRad = mix(float(0.1), float(BREW_RADIUS * 1.48), spEase).mul(spActive);
    splashRingMat.positionNode = vec3(positionLocal.x.mul(spRad), float(0.025), positionLocal.z.mul(spRad));

    const sq = uv().sub(0.5).mul(2.0);
    const sr = length(sq);
    const sRing = smoothstep(0.72, 0.9, sr).mul(smoothstep(1.0, 0.92, sr));
    splashRingMat.colorNode = mix(vec3(this.uSplashColor), vec3(1.0, 0.98, 0.95), 0.48).mul(1.16);
    splashRingMat.opacityNode = sRing.mul(float(1.0).sub(spT)).mul(0.84).mul(spActive);

    const splashRing = new THREE.Mesh(ringGeo, splashRingMat);
    splashRing.name = 'cauldron_splash_ring';
    splashRing.frustumCulled = false;
    splashRing.raycast = () => {};
    this.root.add(splashRing);
  }

  // ============================================================================================
  // PUBLIC API (mirrors VfxSystem cauldron hooks)
  // ============================================================================================

  /** Trigger a crisp liquid crown splash + surface ripple when an ingredient lands in the cauldron. */
  triggerSplash(colorHex = 0xb388ff) {
    this.uSplashColor.value.set(colorHex);
    this._splashAge = 0;
    this.uSplashAge.value = 0;
    this.uSplashId.value += 1;
  }

  /** Trigger the choreographed potion-finished celebration burst. */
  triggerBrewComplete(colorHex = 0xb388ff) {
    this.uBurstColor.value.set(colorHex);
    this._burstAge = 0;
    this.uBurstAge.value = 0;
    this.uBurst.value = 1;
    this.uBurstId.value += 1;
  }

  /**
   * Advance all TSL uniforms, reactive rim/ground light, and WebGPU compute particle simulations.
   * @param {number} dt
   * @param {THREE.Color} brewColor
   * @param {number} murk 0..1 fullness of the cauldron (0 idle, 0.33..1 brewing)
   * @param {number} swirl 0..1 stirring intensity
   */
  update(dt, brewColor, murk = 0, swirl = 0) {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this._clock += safeDt;

    if (this._burstAge < 10) {
      this._burstAge += safeDt;
      this.uBurstAge.value = this._burstAge;
      this.uBurst.value = Math.exp(-3.0 * this._burstAge);
    } else {
      this.uBurst.value = 0;
    }
    if (this._splashAge < 10) {
      this._splashAge += safeDt;
      this.uSplashAge.value = this._splashAge;
    }

    const burst = this.uBurst.value;

    // Smoothly integrated clocks so murk/swirl changes speed up steam & bubbles without phase teleporting
    this._steamClock += safeDt * (1.0 + murk * 0.25 + swirl * 0.6 + burst * 0.5);
    this._bubbleClock += safeDt * (1.0 + murk * 0.35 + swirl * 0.72 + burst * 0.45);
    this._swirlAngle += safeDt * (0.14 + swirl * 3.4);

    this.uTime.value = this._clock;
    this.uDt.value = safeDt;
    this.uSteamTime.value = this._steamClock;
    this.uBubbleTime.value = this._bubbleClock;
    this.uSwirlPhase.value = this._swirlAngle;
    this.uMurk.value = murk;
    this.uSwirl.value = swirl;

    // Keep brew color vibrant & readable with a harmonious secondary accent (bubble film shimmer)
    this.uBrewColor.value.copy(brewColor);
    const hsl = { h: 0, s: 0, l: 0 };
    brewColor.getHSL(hsl);
    this.uAccentColor.value.setHSL((hsl.h + 0.08) % 1, Math.min(1, hsl.s * 1.06 + 0.12), Math.min(0.8, Math.max(0.52, hsl.l + 0.14)));

    // Drive persistent rim & nearby-ground bounce PointLight
    const breath = Math.sin(this._clock * 2.9) * 0.12 + Math.sin(this._clock * 5.3) * 0.06;
    const splashFlash = this._splashAge < 0.4 ? Math.exp(-8.5 * this._splashAge) * 4.2 : 0;
    const burstFlash = this._burstAge < 0.95 ? Math.exp(-3.6 * this._burstAge) * 5.0 : 0;

    _tmpCol.copy(brewColor).lerp(_warmCream, 0.18);
    if (burstFlash > 0.25) _tmpCol.lerp(_goldTint, Math.min(0.45, burstFlash * 0.055));
    if (splashFlash > 0.25) _tmpCol.lerp(this.uSplashColor.value, 0.55);

    this.rimLight.color.copy(_tmpCol);
    this.rimLight.intensity = 1.45 + murk * 2.15 + swirl * 1.1 + breath + splashFlash + burstFlash;

    // Dispatch WebGPU Compute shaders once the renderer has initialized
    if (this.renderer?.hasInitialized?.()) {
      if (!this._computeInitialized) {
        this._computeInitialized = true;
        for (const initNode of this._computeInitNodes) {
          this.renderer.compute(initNode);
        }
      }
      for (const updateNode of this._computeUpdateNodes) {
        this.renderer.compute(updateNode);
      }
    }
  }
}
