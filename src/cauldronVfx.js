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
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAULDRON } from '../shared/level.js';
import { BREW_RADIUS, BREW_SURFACE } from './assets.js';

// Stylized Peak-inspired TSL & WebGPU Compute VFX for the central alchemy cauldron:
//   1. Thick stylized curling steam: painterly cel-shaded multi-lobe GPU billows (underlit by brew,
//      moonlit twilight shadow) + 4 intertwined S-curve curling vapor ribbons
//   2. Surface-popping glossy toon bubbles synced 1:1 with expanding surface ripples & GPU-compute splash droplets
//   3. GPU-compute rising potion sparks, warm hearth rim embers & orbiting colored alchemy wisps
//   4. Soft potion-tinted glow bathing the forged-iron rim, mouth volume, and nearby clearing ground
//   5. Choreographed potion-complete celebration burst (GPU star fountain + crisp dual arcane rings + soft spire)
// All continuous particle simulation runs on the GPU via instancedArray compute shaders for steady 60+ FPS.

const STEAM_COUNT = 34;
const BUBBLE_COUNT = 22;
const DROPLET_PER_BUBBLE = 3;
const POUR_DROPLETS = 24;
const DROPLET_COUNT = BUBBLE_COUNT * DROPLET_PER_BUBBLE + POUR_DROPLETS; // 90
const SPARK_COUNT = 76;
const WISP_COUNT = 38;
const BURST_COUNT = 72;

const _warmCream = new THREE.Color(0xfff1d6);
const _goldTint = new THREE.Color(0xffe799);
const _tmpCol = new THREE.Color();

/** Deterministic bubble cycle parameters shared identically by bubble mesh, pop ring, and GPU splash compute. */
function bubbleParams(bIdx) {
  const h0 = hash(bIdx.mul(17.13).add(3.71));
  const h1 = hash(bIdx.mul(29.41).add(11.23));
  const h2 = hash(bIdx.mul(43.87).add(5.19));
  const h3 = hash(bIdx.mul(61.53).add(19.07));
  const speed = float(0.44).add(h0.mul(0.28));
  const offset = h1.mul(17.3);
  const baseAngle = h2.mul(TWO_PI);
  const baseRadius = sqrt(h3).mul(BREW_RADIUS * 0.78);
  const maxR = float(0.032).add(h0.mul(0.034));
  return { h0, h1, h2, h3, speed, offset, baseAngle, baseRadius, maxR };
}

/** Build 4 gracefully curving vertical ribbons merged into one geometry with per-ribbon ID packed in uv.x. */
function createSteamRibbonsGeometry() {
  const parts = [];
  const count = 4;
  const segY = 26;
  const segX = 3;
  const height = 2.25;

  for (let r = 0; r < count; r++) {
    const geo = new THREE.PlaneGeometry(1, height, segX, segY);
    const pos = geo.attributes.position;
    const uvs = geo.attributes.uv;
    const baseAngle = (r / count) * Math.PI * 2 + 0.4;
    const startRad = BREW_RADIUS * (0.36 + (r % 2) * 0.22);

    for (let i = 0; i < pos.count; i++) {
      const u = uvs.getX(i); // 0..1 across width
      const v = uvs.getY(i); // 0..1 bottom..top
      const y = v * height;
      // Smoothly taper width to a fine wispy curl at the top
      const widthEnv = Math.sin(Math.min(1, v * 1.05) * Math.PI) * (1 - v * 0.48);
      const halfW = (0.125 + (r % 2) * 0.035) * (0.28 + widthEnv);
      const across = (u - 0.5) * 2 * halfW;

      // Spiraling S-curl radius that frames the floating ingredients cleanly
      const twist = baseAngle + v * 2.55;
      const rad = startRad + Math.sin(v * Math.PI * 0.85) * 0.26 + v * 0.16;
      const cx = Math.cos(twist) * rad;
      const cz = Math.sin(twist) * rad;
      const tx = -Math.sin(twist);
      const tz = Math.cos(twist);

      pos.setXYZ(i, cx + tx * across, y, cz + tz * across);
      uvs.setXY(i, r + u * 0.998, v);
    }
    geo.computeVertexNormals();
    parts.push(geo);
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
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

/** Build an open flared volumetric bell cup above the cauldron mouth for soft upward brew luminescence. */
function createMouthGlowGeometry() {
  const pts = [
    new THREE.Vector2(BREW_RADIUS * 0.85, 0.0),
    new THREE.Vector2(BREW_RADIUS * 1.02, 0.16),
    new THREE.Vector2(BREW_RADIUS * 1.24, 0.42),
    new THREE.Vector2(BREW_RADIUS * 1.48, 0.78),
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

    // --- Build all 5 stylized TSL / GPU Compute layers -----------------------------------------
    this._buildSteamBillows();
    this._buildSteamRibbons();
    this._buildSurfaceBubbles();
    this._buildComputeDroplets();
    this._buildComputeSparks();
    this._buildComputeWisps();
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
  // 1A. THICK STYLIZED CURLING STEAM BILLOWS (Procedural TSL multi-lobe cel-shaded cloud puffs)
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

    const speed = float(0.17).add(h0.mul(0.08));
    const phase = fract(this.uSteamTime.mul(speed).add(h1));

    // Graceful curling helical S-plume rising from the cauldron mouth and opening softly around ingredients
    const height = float(1.48).add(this.uMurk.mul(0.42)).add(this.uBurst.mul(0.45));
    const riseY = float(0.04).add(pow(phase, float(0.92)).mul(height));

    const rStart = float(BREW_RADIUS * 0.14).add(h2.mul(BREW_RADIUS * 0.46));
    // Open gently outward near mid-height (around y=0.6 = floating ingredient level) so icons remain super legible
    const midSpread = sin(phase.mul(PI)).mul(0.14).mul(this.uMurk);
    const rEnd = float(0.28).add(h2.mul(0.26)).add(this.uMurk.mul(0.08));
    const rad = mix(rStart, rEnd, smoothstep(0.0, 0.9, phase)).add(midSpread).mul(float(1.0).sub(this.uSwirl.mul(0.22)));

    const helixAngle = h3
      .mul(TWO_PI)
      .add(phase.mul(float(2.8).add(this.uSwirl.mul(4.8))))
      .add(this.uSwirlPhase)
      .add(this.uTime.mul(0.28));

    // Gentle night-forest S-breeze curl
    const breezeX = sin(phase.mul(4.8).sub(this.uTime.mul(0.9)).add(h0.mul(2.5))).mul(0.16).mul(phase);
    const breezeZ = cos(phase.mul(4.1).sub(this.uTime.mul(0.78)).add(h1.mul(2.5))).mul(0.14).mul(phase);

    mat.positionNode = vec3(
      cos(helixAngle).mul(rad).add(breezeX),
      riseY,
      sin(helixAngle).mul(rad).add(breezeZ)
    );

    // Billowy growth: emerges plump off the surface, swells gently as it curls, softens away cleanly
    const envIn = smoothstep(0.0, 0.15, phase);
    const grow = mix(float(0.62), float(1.52), pow(phase, float(0.78)));
    const baseSize = float(0.24).add(h0.mul(0.14)).add(this.uMurk.mul(0.05)).add(this.uBurst.mul(0.06));
    const sz = baseSize.mul(envIn).mul(grow);
    mat.scaleNode = vec2(sz.mul(1.12), sz.mul(0.96));
    // Gentle curling roll on each cloud puff as it ascends
    const rotDir = select(h2.greaterThan(0.5), float(1.0), float(-1.0));
    mat.rotationNode = h3.mul(TWO_PI).add(phase.mul(1.9).mul(rotDir)).add(this.uSwirl.mul(phase.mul(2.2)));

    const vPhase = varying(phase, 'vBillowPhase');
    const vSeed = varying(vec3(h0, h1, h2), 'vBillowSeed');
    const vHeight = varying(riseY, 'vBillowHeight');

    // Procedural TSL multi-lobe sculpted stylized toon cloud puff (painterly edges, zero cottonball/crescent artifacts!)
    const q = uv().sub(0.5).mul(2.0); // -1..1
    // Gentle internal spiral warp so each puff visibly curls
    const qr = length(q);
    const swirlA = qr.mul(0.75).add(vPhase.mul(1.4));
    const cS = cos(swirlA);
    const sS = sin(swirlA);
    const qWarp = vec2(q.x.mul(cS).sub(q.y.mul(sS)), q.x.mul(sS).add(q.y.mul(cS)));

    // 4 overlapping billow lobes form a plush hand-drawn cloud puff silhouette
    const d0 = length(q.sub(vec2(0.0, -0.04))).sub(0.52);
    const d1 = length(q.sub(vec2(-0.34, -0.08))).sub(0.36);
    const d2 = length(q.sub(vec2(0.33, -0.05))).sub(0.35);
    const d3 = length(q.sub(vec2(0.04, 0.26))).sub(0.36);
    const cloudSdf = min(min(d0, d1), min(d2, d3));

    // Organic noise ruffle + stylized wispy erosion as the steam rises and curls out
    const nCoord = vec3(qWarp.mul(2.2).add(vSeed.xy.mul(11.0)), this.uTime.mul(0.45).add(vSeed.z.mul(9.0)));
    const ruffle = mx_noise_float(nCoord).mul(0.22);
    const dissolveNoise = mx_noise_float(nCoord.mul(1.45).add(vec3(5.3, this.uTime.mul(-0.35), 2.1))).mul(0.5).add(0.5);
    const perturbedSdf = cloudSdf.add(ruffle).add(smoothstep(0.42, 1.0, vPhase).mul(0.45));

    // Crisp-yet-velvety Peak stylized edge (never blurry radial smudge, never harsh solid polygon!)
    const bodyMask = smoothstep(0.14, -0.14, perturbedSdf);
    const wispErode = smoothstep(smoothstep(0.45, 0.98, vPhase).mul(0.88), smoothstep(0.45, 0.98, vPhase).mul(0.88).add(0.28), dissolveNoise);
    const alphaEnv = smoothstep(0.0, 0.14, vPhase).mul(smoothstep(1.0, 0.55, vPhase));
    const finalAlpha = bodyMask.mul(wispErode).mul(alphaEnv).mul(float(0.34).add(this.uMurk.mul(0.14)).add(this.uSwirl.mul(0.06)).add(this.uBurst.mul(0.1)));

    // Painterly 2.5D stylized cel shading across the puff:
    // - Upper puff: moody moonlit night-forest slate-periwinkle (keeps strong figure-ground contrast, NEVER harsh pure white!)
    // - Lower puff: lush warm/potion under-glow catching light straight from the bubbling brew below!
    const brewVec = vec3(this.uBrewColor);
    const brewVivid = mix(brewVec, vec3(1.0, 0.97, 0.92), 0.22);

    const upShade = clamp(q.y.mul(0.55).add(0.5).sub(ruffle.mul(0.6)), 0.0, 1.0);
    const celBand = smoothstep(0.34, 0.56, upShade);
    const edgeRim = smoothstep(-0.24, 0.06, perturbedSdf).mul(0.25);

    const idleShadow = vec3(0.30, 0.37, 0.56);
    const idleLit = vec3(0.64, 0.74, 0.92);
    const brewShadow = mix(idleShadow, brewVec.mul(0.58).add(vec3(0.1, 0.12, 0.18)), float(0.45).add(this.uMurk.mul(0.42)));
    const brewLit = mix(idleLit, mix(brewVivid, vec3(0.82, 0.88, 0.96), 0.34), float(0.38).add(this.uMurk.mul(0.48)));

    let col = mix(brewShadow, brewLit, celBand);

    // Rich potion luminescence underlighting the bottom belly of lower steam puffs
    const underBelly = smoothstep(0.35, -0.52, q.y).mul(smoothstep(1.45, 0.0, vHeight));
    const underBoost = float(0.42).add(this.uMurk.mul(0.48)).add(this.uBurst.mul(0.4));
    col = col.add(brewVivid.mul(underBelly).mul(underBoost));
    // Soft moonlit/potion highlight along the puff's top-outer curl edge
    col = col.add(brewLit.mul(edgeRim).mul(smoothstep(-0.3, 0.6, q.y)));

    // Clamp below bloom threshold (1.04) so steam stays creamy and painterly, never blowing out!
    mat.colorNode = min(col, vec3(0.95, 0.96, 0.98));
    mat.opacityNode = finalAlpha;

    const sprite = new THREE.Sprite(mat);
    sprite.name = 'cauldron_steam_billows';
    sprite.count = STEAM_COUNT;
    sprite.frustumCulled = false;
    sprite.raycast = () => {};
    this.root.add(sprite);
  }

  // ============================================================================================
  // 1B. CURLING STYLIZED VAPOR RIBBONS (4 intertwined S-curve ribbons with cel-noise tendrils)
  // ============================================================================================
  _buildSteamRibbons() {
    const geo = createSteamRibbonsGeometry();
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const rawU = uv().x;
    const ribbonIdx = floor(rawU);
    const localU = fract(rawU);
    const localV = uv().y;

    // Animated S-curl & stirring vortex twist in vertex shader
    const swayPhase = localV.mul(5.2).sub(this.uSteamTime.mul(1.35)).add(ribbonIdx.mul(1.7));
    const curlAmp = localV.mul(0.15).add(localV.mul(localV).mul(0.14));
    const swirlRot = this.uSwirlPhase.mul(0.85).add(localV.mul(this.uSwirl.mul(3.6))).add(this.uTime.mul(0.24));
    const cR = cos(swirlRot);
    const sR = sin(swirlRot);
    const px = positionLocal.x.mul(cR).sub(positionLocal.z.mul(sR)).add(sin(swayPhase).mul(curlAmp));
    const pz = positionLocal.x.mul(sR).add(positionLocal.z.mul(cR)).add(cos(swayPhase.mul(0.87)).mul(curlAmp));
    const py = positionLocal.y.mul(float(0.88).add(this.uMurk.mul(0.18)).add(this.uBurst.mul(0.24)));

    mat.positionNode = vec3(px, py, pz);

    // Stylized scrolling curling vapor tendrils
    const scrollUv = vec2(localU.mul(2.1).add(ribbonIdx.mul(3.7)), localV.mul(2.8).sub(this.uSteamTime.mul(0.52)));
    const n1 = mx_noise_float(vec3(scrollUv, ribbonIdx.mul(2.3).add(this.uTime.mul(0.18)))).mul(0.5).add(0.5);
    const n2 = mx_noise_float(vec3(scrollUv.mul(2.2), this.uTime.mul(0.25))).mul(0.5).add(0.5);
    const acrossFade = pow(sin(localU.mul(PI)).clamp(0, 1), float(1.2));
    const vertFade = smoothstep(0.0, 0.14, localV).mul(smoothstep(0.96, 0.45, localV));
    const ribbonShape = acrossFade.mul(n1.mul(0.72).add(n2.mul(0.28)));
    const wispMask = smoothstep(0.24, 0.48, ribbonShape).mul(vertFade);

    const brewVec = vec3(this.uBrewColor);
    const brewBase = mix(vec3(0.76, 0.84, 0.96), mix(brewVec, vec3(1.0, 0.97, 0.92), 0.25), float(0.45).add(this.uMurk.mul(0.48)));
    const tipCol = mix(vec3(0.52, 0.68, 0.92), brewVec.mul(0.88).add(vec3(0.12, 0.16, 0.24)), float(0.32).add(this.uMurk.mul(0.42)));
    const col = mix(brewBase, tipCol, smoothstep(0.05, 0.82, localV));

    mat.colorNode = min(col, vec3(0.96, 0.98, 1.0));
    mat.opacityNode = wispMask.mul(float(0.24).add(this.uMurk.mul(0.16)).add(this.uSwirl.mul(0.1)).add(this.uBurst.mul(0.14)));

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'cauldron_steam_ribbons';
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    this.root.add(mesh);
  }

  // ============================================================================================
  // 2A. SURFACE-POPPING GLOSSY BUBBLES + SYNCED POP RIPPLE RINGS (GPU Instanced)
  // ============================================================================================
  _buildSurfaceBubbles() {
    // --- Glossy dome bubbles sitting right on BREW_SURFACE ---
    const bubbleGeo = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.68);
    const bubbleMat = new THREE.MeshBasicNodeMaterial({
      side: THREE.FrontSide,
    });

    const bIdx = float(instanceIndex);
    const { speed, offset, baseAngle, baseRadius, maxR } = bubbleParams(bIdx);

    // Fewer bubbles active when idle (~14), all 22 lively while brewing/stirring
    const activeThreshold = float(14.0).add(this.uMurk.mul(8.0)).add(this.uSwirl.mul(4.0));
    const isActive = step(bIdx, activeThreshold);

    const u = fract(this.uBubbleTime.mul(speed).add(offset));
    const angle = baseAngle.add(this.uSwirlPhase.mul(float(0.85).add(float(0.45).div(baseRadius.add(0.15)))));
    const bx = cos(angle).mul(baseRadius);
    const bz = sin(angle).mul(baseRadius);

    // Elastic swell 0..0.76 -> taut peak stretch 0.76..0.86 -> SNAP POP at 0.86!
    const grow = smoothstep(0.0, 0.72, u);
    const prePop = smoothstep(0.74, 0.86, u);
    const alive = step(u, float(0.86)).mul(isActive);
    const jiggle = sin(u.mul(22.0).add(bIdx)).mul(0.07).mul(grow);
    const rScale = maxR.mul(grow.add(prePop.mul(0.24))).mul(alive);
    const sxz = rScale.mul(float(1.0).add(jiggle));
    const sy = rScale.mul(float(1.12).sub(jiggle).add(prePop.mul(0.28)));

    bubbleMat.positionNode = vec3(
      positionLocal.x.mul(sxz).add(bx),
      positionLocal.y.mul(sy).add(0.002),
      positionLocal.z.mul(sxz).add(bz)
    );

    const vPrePop = varying(prePop, 'vBubblePrePop');

    // Glossy stylized toon bubble: deep potion body + luminous Fresnel meniscus + crisp white crescent glint
    const ndotv = dot(normalView, positionViewDirection).clamp(0, 1);
    const fresnel = pow(ndotv.oneMinus(), float(1.85));
    const lightDir = vec3(-0.38, 0.76, 0.52).normalize();
    const specDot = dot(normalView, lightDir).clamp(0, 1);
    const specGlint = smoothstep(0.82, 0.90, specDot);
    const subGlint = smoothstep(0.90, 0.95, dot(normalView, vec3(0.45, 0.35, 0.82).normalize())).mul(0.55);

    const brewVec = vec3(this.uBrewColor);
    const bodyCol = mix(brewVec.mul(0.72), mix(brewVec, vec3(1.0, 0.99, 0.95), 0.58), fresnel.mul(0.88).add(vPrePop.mul(0.26)));
    const finalCol = mix(bodyCol, vec3(1.06, 1.06, 1.04), max(specGlint, subGlint));

    bubbleMat.colorNode = finalCol;

    const bubbleMesh = new THREE.InstancedMesh(bubbleGeo, bubbleMat, BUBBLE_COUNT);
    bubbleMesh.name = 'cauldron_surface_bubbles';
    bubbleMesh.frustumCulled = false;
    bubbleMesh.raycast = () => {};
    this.root.add(bubbleMesh);

    // --- Synced pop ripple rings expanding right on the surface at u = 0.86..1.00 ---
    const ringGeo = new THREE.PlaneGeometry(2, 2);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const popT = clamp(u.sub(0.855).div(0.145), 0.0, 1.0);
    const ringOn = step(float(0.855), u).mul(isActive);
    const ringRadius = maxR.mul(mix(float(0.9), float(3.4), pow(popT, float(0.65)))).mul(ringOn);

    ringMat.positionNode = vec3(
      positionLocal.x.mul(ringRadius).add(bx),
      float(0.016),
      positionLocal.z.mul(ringRadius).add(bz)
    );

    const vPopT = varying(popT, 'vRingPopT');
    const vRingOn = varying(ringOn, 'vRingOn');
    const pUv = uv().sub(0.5).mul(2.0);
    const dist = length(pUv);
    // Crisp thin expanding splash meniscus ring
    const thickness = mix(float(0.26), float(0.10), vPopT);
    const ringLine = smoothstep(float(0.95).sub(thickness), float(0.95).sub(thickness.mul(0.35)), dist).mul(smoothstep(1.0, 0.92, dist));
    const ringAlpha = ringLine.mul(float(1.0).sub(vPopT)).mul(0.95).mul(vRingOn);

    ringMat.colorNode = mix(brewVec, vec3(1.0, 0.99, 0.94), float(0.58)).mul(1.15);
    ringMat.opacityNode = ringAlpha;

    const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, BUBBLE_COUNT);
    ringMesh.name = 'cauldron_bubble_rings';
    ringMesh.frustumCulled = false;
    ringMesh.raycast = () => {};
    this.root.add(ringMesh);
  }

  // ============================================================================================
  // 2B. GPU COMPUTE SPLASH DROPLETS (Bubble-pop crowns + Ingredient pour splash crowns)
  // ============================================================================================
  _buildComputeDroplets() {
    const posLife = instancedArray(DROPLET_COUNT, 'vec4'); // xyz = local pos, w = life 0..1 (<0 hidden)
    const velSize = instancedArray(DROPLET_COUNT, 'vec4'); // xyz = velocity, w = base size
    const meta = instancedArray(DROPLET_COUNT, 'vec4'); // rgb = color tint, w = last triggered cycle/splash ID

    const computeInit = Fn(() => {
      posLife.element(instanceIndex).assign(vec4(0, -10, 0, -1));
      velSize.element(instanceIndex).assign(vec4(0, 0, 0, 0.03));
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
          const spd = float(0.68).add(seed.mul(0.88));
          const vy = float(1.55).add(seed2.mul(1.2));
          p.xyz.assign(vec3(cos(a).mul(0.08), 0.04, sin(a).mul(0.08)));
          p.w.assign(0.001);
          v.xyz.assign(vec3(cos(a).mul(spd), vy, sin(a).mul(spd)));
          v.w.assign(float(0.048).add(seed2.mul(0.026)));
          m.xyz.assign(mix(vec3(this.uSplashColor), vec3(1.0, 0.99, 0.95), seed.mul(0.42)));
        });
      }).Else(() => {
        // Bubble-pop splash droplets: synced 1:1 with the exact bubble pop moment (u >= 0.86)
        const bIdx = floor(idx.div(float(DROPLET_PER_BUBBLE)));
        const subIdx = idx.sub(bIdx.mul(float(DROPLET_PER_BUBBLE)));
        const activeThreshold = float(14.0).add(this.uMurk.mul(8.0)).add(this.uSwirl.mul(4.0));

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
          const splashAngle = subIdx.div(float(DROPLET_PER_BUBBLE)).mul(TWO_PI).add(r1.mul(1.8));
          const radSpd = float(0.24).add(r1.mul(0.38)).add(this.uSwirl.mul(0.2));
          const upSpd = float(0.95).add(r2.mul(0.82)).add(this.uMurk.mul(0.28));

          p.xyz.assign(vec3(bx, 0.035, bz));
          p.w.assign(0.001);
          v.xyz.assign(vec3(cos(splashAngle).mul(radSpd), upSpd, sin(splashAngle).mul(radSpd)));
          v.w.assign(float(0.036).add(r2.mul(0.022)));
          m.xyz.assign(mix(vec3(this.uBrewColor), vec3(1.0, 0.99, 0.94), float(0.34).add(r1.mul(0.32))));
        });
      });

      // Integrate active droplets under crisp cartoon gravity
      If(p.w.greaterThan(0.0), () => {
        const dt = this.uDt;
        const duration = select(isPourSlot, float(0.62), float(0.46));
        p.w.addAssign(dt.div(duration));
        v.y.subAssign(float(5.6).mul(dt));
        p.xyz.addAssign(v.xyz.mul(dt));
        If(p.w.greaterThanEqual(1.0).or(p.y.lessThan(-0.04)), () => {
          p.w.assign(-1.0);
          p.y.assign(-10.0);
        });
      });
    })().compute(DROPLET_COUNT);

    this._computeInitNodes.push(computeInit);
    this._computeUpdateNodes.push(computeUpdate);

    // Render all 90 droplets in 1 draw call using procedural TSL glossy liquid bead SDF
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
    const stretch = clamp(abs(vAttr.y).mul(0.34).add(1.0), 1.0, 1.72);
    mat.scaleNode = vec2(sz.mul(0.86), sz.mul(stretch));

    const vCol = varying(mAttr.xyz, 'vDropCol');
    const vAlive = varying(alive.mul(shrink), 'vDropAlive');

    // Procedural glossy liquid droplet SDF in uv()
    const dUv = uv().sub(0.5).mul(2.0);
    const r = length(dUv);
    const circleMask = smoothstep(0.95, 0.52, r);
    const glint = smoothstep(0.44, 0.14, length(dUv.sub(vec2(-0.26, 0.28))));
    const rimShade = smoothstep(0.25, 0.92, r);
    const col = mix(vCol.mul(0.95), mix(vCol, vec3(1.0, 0.99, 0.95), 0.62), rimShade.mul(0.5)).add(vec3(0.48, 0.48, 0.44).mul(glint));

    mat.colorNode = col;
    mat.opacityNode = circleMask.mul(vAlive).mul(0.96);

    const sprite = new THREE.Sprite(mat);
    sprite.name = 'cauldron_splash_droplets';
    sprite.count = DROPLET_COUNT;
    sprite.frustumCulled = false;
    sprite.raycast = () => {};
    this.root.add(sprite);
  }

  // ============================================================================================
  // 3A. GPU COMPUTE POTION SPARKS & WARM HEARTH EMBERS (Curl-swirl turbulence + 4-pt star SDF)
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
      const isHearth = idx.greaterThanEqual(float(56));
      const r = select(isHearth, float(0.46).add(h1.mul(0.2)), sqrt(h1).mul(BREW_RADIUS * 0.86));
      const startLife = h2;
      const startY = startLife.mul(select(isHearth, float(1.4), float(2.2)));
      posLife.element(instanceIndex).assign(vec4(cos(a).mul(r), startY, sin(a).mul(r), startLife));
      velSeed.element(instanceIndex).assign(vec4(0, float(0.55).add(h0.mul(0.55)), 0, h1));
      colSize.element(instanceIndex).assign(vec4(1.0, 0.82, 0.45, float(0.048).add(h2.mul(0.038))));
    })().compute(SPARK_COUNT);

    const computeUpdate = Fn(() => {
      const idx = float(instanceIndex);
      const p = posLife.element(instanceIndex);
      const v = velSeed.element(instanceIndex);
      const c = colSize.element(instanceIndex);

      const isHearth = idx.greaterThanEqual(float(56)); // 20 delicate warm hearth embers around the rim
      const isBeacon = idx.greaterThanEqual(float(42)).and(idx.lessThan(float(56))); // 14 taller orientation embers

      const dt = this.uDt;
      const lifeRate = select(
        isBeacon,
        float(0.18).add(v.w.mul(0.08)),
        select(isHearth, float(0.42).add(v.w.mul(0.22)), float(0.44).add(v.w.mul(0.26)).mul(float(1.0).add(this.uSwirl.mul(0.55))))
      );
      p.w.addAssign(dt.mul(lifeRate));

      If(p.w.greaterThanEqual(1.0), () => {
        const tSeed = this.uTime.mul(3.7).add(idx.mul(17.3));
        const r0 = hash(tSeed);
        const r1 = hash(tSeed.add(31.7));
        const r2 = hash(tSeed.add(67.1));
        const a = r0.mul(TWO_PI);

        If(isHearth, () => {
          const rad = float(0.48).add(r1.mul(0.18));
          p.xyz.assign(vec3(cos(a).mul(rad), float(-0.18).add(r2.mul(0.12)), sin(a).mul(rad)));
          v.xyz.assign(vec3(cos(a).mul(0.08), float(0.62).add(r2.mul(0.45)), sin(a).mul(0.08)));
          c.xyz.assign(mix(vec3(1.0, 0.56, 0.16), vec3(1.0, 0.86, 0.45), r1));
          c.w.assign(float(0.036).add(r2.mul(0.024)));
        }).Else(() => {
          const rad = sqrt(r1).mul(BREW_RADIUS * 0.88);
          p.xyz.assign(vec3(cos(a).mul(rad), 0.03, sin(a).mul(rad)));
          const upSpd = select(
            isBeacon,
            float(1.15).add(r2.mul(0.65)),
            float(0.65).add(r2.mul(0.75)).add(this.uMurk.mul(0.28)).add(this.uSwirl.mul(0.45))
          );
          v.xyz.assign(vec3(cos(a).mul(0.14), upSpd, sin(a).mul(0.14)));

          // Color reflects the potion being brewed (warm amber/lavender idle -> vivid potion + gold sparkle when brewing!)
          const brewVec = vec3(this.uBrewColor);
          const idleCol = mix(vec3(1.0, 0.72, 0.34), vec3(0.84, 0.74, 1.0), r0);
          const brewCol = mix(brewVec.mul(1.28), vec3(1.0, 0.96, 0.80), r2.mul(0.42));
          c.xyz.assign(mix(idleCol, brewCol, clamp(this.uMurk.mul(1.25).add(this.uSwirl.mul(0.45)), 0.0, 1.0)));
          c.w.assign(select(isBeacon, float(0.048).add(r2.mul(0.026)), float(0.046).add(r2.mul(0.042)).add(this.uMurk.mul(0.018))));
        });

        p.w.assign(0.001);
        v.w.assign(r1);
      });

      // 3D curl-swirl organic motion + active stirring vortex force
      const angle = atan(p.z, p.x);
      const swirlForce = float(0.45).add(this.uSwirl.mul(2.9));
      const tangX = sin(angle).negate().mul(swirlForce);
      const tangZ = cos(angle).mul(swirlForce);
      const curlT = this.uTime.mul(1.8).add(v.w.mul(19.0)).add(p.y.mul(2.4));
      const curlX = sin(curlT).mul(0.55);
      const curlZ = cos(curlT.mul(0.91)).mul(0.55);

      v.x.addAssign(tangX.add(curlX).mul(dt));
      v.z.addAssign(tangZ.add(curlZ).mul(dt));
      v.x.mulAssign(exp(dt.mul(-1.8)));
      v.z.mulAssign(exp(dt.mul(-1.8)));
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
    const popEnv = smoothstep(0.0, 0.14, life).mul(smoothstep(1.0, 0.55, life));
    const twinkle = sin(this.uTime.mul(11.0).add(vAttr.w.mul(37.0))).mul(0.24).add(0.84);
    const sz = cAttr.w.mul(popEnv).mul(twinkle);

    mat.positionNode = pAttr.xyz;
    mat.scaleNode = vec2(sz);
    mat.rotationNode = vAttr.w.mul(TWO_PI).add(this.uTime.mul(1.1));

    const vCol = varying(cAttr.xyz, 'vSparkCol');
    const vAlpha = varying(popEnv.mul(twinkle), 'vSparkAlpha');

    // Crisp procedural 4-point alchemy star SDF
    const q = uv().sub(0.5).mul(2.0);
    const ax = abs(q.x);
    const ay = abs(q.y);
    const core = exp(length(q).mul(-4.4));
    const starArms = exp(ax.mul(6.8).add(ay.mul(1.4)).negate()).add(exp(ay.mul(6.8).add(ax.mul(1.4)).negate())).mul(0.78);
    const shape = clamp(core.mul(1.15).add(starArms), 0.0, 1.0).mul(smoothstep(1.0, 0.72, length(q)));

    mat.colorNode = mix(vCol, vec3(1.0, 0.99, 0.94), core.mul(0.65)).mul(1.34);
    mat.opacityNode = shape.mul(vAlpha).mul(0.95);

    const sprite = new THREE.Sprite(mat);
    sprite.name = 'cauldron_potion_sparks';
    sprite.count = SPARK_COUNT;
    sprite.frustumCulled = false;
    sprite.raycast = () => {};
    this.root.add(sprite);
  }

  // ============================================================================================
  // 3B. GPU COMPUTE COLORED ALCHEMY WISPS (Silky glowing orbital flamelets reflecting the brew)
  // ============================================================================================
  _buildComputeWisps() {
    const posLife = instancedArray(WISP_COUNT, 'vec4'); // xyz = pos, w = life 0..1
    const orbit = instancedArray(WISP_COUNT, 'vec4'); // x = angle, y = radius, z = speed, w = seed
    const tintSize = instancedArray(WISP_COUNT, 'vec4'); // rgb = color, w = base size

    const computeInit = Fn(() => {
      const idx = float(instanceIndex);
      const h0 = hash(idx.mul(19.7).add(4.1));
      const h1 = hash(idx.mul(37.3).add(9.7));
      const h2 = hash(idx.mul(53.9).add(17.3));
      const angle = h0.mul(TWO_PI);
      const rad = float(0.18).add(h1.mul(0.32));
      const life = h2;
      posLife.element(instanceIndex).assign(vec4(cos(angle).mul(rad), life.mul(1.7), sin(angle).mul(rad), life));
      orbit.element(instanceIndex).assign(vec4(angle, rad, float(0.24).add(h0.mul(0.14)), h1));
      tintSize.element(instanceIndex).assign(vec4(0.65, 0.45, 1.0, float(0.095).add(h2.mul(0.065))));
    })().compute(WISP_COUNT);

    const computeUpdate = Fn(() => {
      const idx = float(instanceIndex);
      const p = posLife.element(instanceIndex);
      const o = orbit.element(instanceIndex);
      const t = tintSize.element(instanceIndex);

      const dt = this.uDt;
      const rate = o.z.mul(float(0.9).add(this.uMurk.mul(0.35)).add(this.uSwirl.mul(0.85)));
      p.w.addAssign(dt.mul(rate));

      If(p.w.greaterThanEqual(1.0), () => {
        const s = this.uTime.mul(2.3).add(idx.mul(23.1));
        const r0 = hash(s);
        const r1 = hash(s.add(17.9));
        const r2 = hash(s.add(43.3));
        o.x.assign(r0.mul(TWO_PI));
        o.y.assign(float(0.16).add(r1.mul(0.32)));
        o.z.assign(float(0.22).add(r2.mul(0.14)));
        o.w.assign(r1);
        p.w.assign(0.001);

        const brewVec = vec3(this.uBrewColor);
        const accVec = vec3(this.uAccentColor);
        t.xyz.assign(mix(brewVec, accVec, r0.mul(0.55)));
        t.w.assign(float(0.09).add(r2.mul(0.075)).add(this.uMurk.mul(0.032)));
      });

      // Graceful spiral ascent orbiting smoothly around the cauldron & floating ingredient icons
      const angVel = float(0.9).add(this.uMurk.mul(0.55)).add(this.uSwirl.mul(3.5));
      o.x.addAssign(dt.mul(angVel));

      const u = clamp(p.w, 0.0, 1.0);
      const height = float(1.42).add(this.uMurk.mul(0.55)).add(this.uBurst.mul(0.45));
      const radCurve = o.y.add(sin(u.mul(PI)).mul(0.22)).add(sin(this.uTime.mul(2.1).add(o.w.mul(15.0))).mul(0.04));
      const yPos = float(0.08).add(pow(u, float(0.9)).mul(height));
      p.xyz.assign(vec3(cos(o.x).mul(radCurve), yPos, sin(o.x).mul(radCurve)));
    })().compute(WISP_COUNT);

    this._computeInitNodes.push(computeInit);
    this._computeUpdateNodes.push(computeUpdate);

    const pAttr = posLife.toAttribute();
    const oAttr = orbit.toAttribute();
    const tAttr = tintSize.toAttribute();

    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const u = clamp(pAttr.w, 0.0, 1.0);
    const env = smoothstep(0.0, 0.18, u).mul(smoothstep(1.0, 0.56, u));
    const brewVis = float(0.42).add(this.uMurk.mul(0.65)).add(this.uSwirl.mul(0.25));
    const sz = tAttr.w.mul(float(0.65).add(env.mul(0.58)));

    mat.positionNode = pAttr.xyz;
    mat.scaleNode = vec2(sz.mul(0.76), sz.mul(1.32));
    mat.rotationNode = sin(this.uTime.mul(1.9).add(oAttr.w.mul(13.0))).mul(0.32);

    const vCol = varying(tAttr.xyz, 'vWispCol');
    const vAlpha = varying(env.mul(brewVis), 'vWispAlpha');
    const vSeed = varying(oAttr.w, 'vWispSeed');

    // Silky glowing tear/flamelet wisp SDF (smooth rounded head + gentle waving luminous tail)
    const q = uv().sub(0.5).mul(2.0);
    const tailSway = sin(q.y.mul(2.4).sub(this.uTime.mul(3.4)).add(vSeed.mul(12.0))).mul(0.14).mul(smoothstep(-0.3, 0.9, q.y));
    const taper = mix(float(1.15), float(2.15), clamp(q.y.mul(0.5).add(0.5), 0.0, 1.0));
    const wq = vec2(q.x.add(tailSway).mul(taper), q.y.add(0.15).mul(0.95));
    const radial = length(wq);
    const core = exp(radial.mul(-3.2));
    const softHalo = exp(length(q).mul(-2.5)).mul(smoothstep(1.0, 0.52, length(q)));
    const wispShape = clamp(core.mul(0.78).add(softHalo.mul(0.45)), 0.0, 1.0);

    // Strongly reflects the live potion color with a warm bright core
    const liveCol = mix(vCol, vec3(this.uBrewColor), 0.45);
    mat.colorNode = mix(liveCol.mul(1.18), vec3(1.0, 0.99, 0.95), core.mul(0.48)).mul(1.16);
    mat.opacityNode = wispShape.mul(vAlpha).mul(0.68);

    const sprite = new THREE.Sprite(mat);
    sprite.name = 'cauldron_colored_wisps';
    sprite.count = WISP_COUNT;
    sprite.frustumCulled = false;
    sprite.raycast = () => {};
    this.root.add(sprite);
  }

  // ============================================================================================
  // 4. SOFT GLOW LIGHTING THE RIM & NEARBY GROUND (Rim Collar + Mouth Aura + Ground Pool + Light)
  // ============================================================================================
  _buildRimAndGroundGlow() {
    const brewVec = vec3(this.uBrewColor);
    const pulse = sin(this.uTime.mul(2.8)).mul(0.08).add(0.96);

    // --- 4A. Cauldron Rim Inner/Lip Glow Collar ---
    const rimGeo = createRimCollarGeometry();
    const rimMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const rimV = uv().y; // 0 = inner lip, 0.5 = top edge, 1 = outer shoulder
    const lipFocus = sin(rimV.mul(PI));
    const rimFresnel = pow(abs(dot(normalView, positionViewDirection)).clamp(0, 1), float(0.55));
    const rimStrength = float(0.32).add(this.uMurk.mul(0.38)).add(this.uSwirl.mul(0.18)).add(this.uBurst.mul(0.28));
    const rimCol = mix(brewVec, vec3(1.0, 0.98, 0.92), float(0.18).add(this.uBurst.mul(0.18)));
    rimMat.colorNode = rimCol.mul(1.06);
    rimMat.opacityNode = clamp(lipFocus.mul(lipFocus).mul(rimFresnel).mul(rimStrength).mul(pulse), 0.0, 0.78);

    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rimMesh.name = 'cauldron_rim_glow';
    rimMesh.position.y = 0.005;
    rimMesh.raycast = () => {};
    this.root.add(rimMesh);

    // --- 4B. Soft Upward Mouth Volumetric Glow Aura (smooth Fresnel fade, zero hard silhouette) ---
    const mouthGeo = createMouthGlowGeometry();
    const mouthMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mV = uv().y;
    const mVertFade = smoothstep(0.0, 0.14, mV).mul(pow(float(1.0).sub(mV), float(1.75)));
    const mViewFade = pow(abs(dot(normalView, positionViewDirection)).clamp(0, 1), float(1.8));
    const mNoise = mx_noise_float(vec3(uv().x.mul(5.0), mV.mul(2.2).sub(this.uSteamTime.mul(0.55)), this.uTime.mul(0.22))).mul(0.22).add(0.88);
    const mStrength = float(0.22).add(this.uMurk.mul(0.28)).add(this.uSwirl.mul(0.16)).add(this.uBurst.mul(0.28));

    mouthMat.colorNode = mix(brewVec, vec3(1.0, 0.97, 0.92), 0.16);
    mouthMat.opacityNode = mVertFade.mul(mViewFade).mul(mNoise).mul(mStrength).mul(pulse);

    const mouthMesh = new THREE.Mesh(mouthGeo, mouthMat);
    mouthMesh.name = 'cauldron_mouth_glow';
    mouthMesh.raycast = () => {};
    this.root.add(mouthMesh);

    // --- 4C. Soft Nearby Ground Glow Pool (feathered radial brew glow + subtle caustic shimmer) ---
    const groundGeo = new THREE.CircleGeometry(4.0, 48);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const gUv = uv().sub(0.5).mul(2.0);
    const gR = length(gUv); // 0..1 across 4.0m radius
    const outerFalloff = pow(clamp(float(1.0).sub(gR), 0.0, 1.0), float(2.05));
    const innerRing = smoothstep(0.14, 0.30, gR);
    const gAngle = atan(gUv.y, gUv.x);
    const gShimmer = mx_noise_float(vec3(gUv.mul(2.8), this.uTime.mul(0.32))).mul(0.22).add(0.88);
    const gSwirlCaustic = sin(gR.mul(14.0).sub(this.uTime.mul(2.4)).add(gAngle.mul(2.0))).mul(0.5).add(0.5).mul(this.uSwirl.mul(0.26));

    // Expanding ground glow wave when a potion completes!
    const waveR = clamp(this.uBurstAge.div(0.75), 0.0, 1.2);
    const burstWave = smoothstep(0.20, 0.0, abs(gR.sub(waveR))).mul(smoothstep(1.0, 0.0, waveR)).mul(0.62);

    const groundAlpha = outerFalloff
      .mul(innerRing)
      .mul(gShimmer.add(gSwirlCaustic))
      .mul(float(0.24).add(this.uMurk.mul(0.38)).add(this.uSwirl.mul(0.14)).add(this.uBurst.mul(0.26)))
      .add(burstWave.mul(outerFalloff));

    const groundCol = mix(brewVec, vec3(this.uBurstColor), clamp(burstWave.mul(2.0), 0.0, 1.0));
    groundMat.colorNode = mix(groundCol, vec3(1.0, 0.97, 0.92), 0.14);
    groundMat.opacityNode = clamp(groundAlpha, 0.0, 0.72);

    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.name = 'cauldron_ground_glow';
    groundMesh.position.y = -BREW_SURFACE + 0.032;
    groundMesh.raycast = () => {};
    this.root.add(groundMesh);

    // --- 4D. Persistent Reactive Cauldron Rim & Ground Bounce PointLight ---
    this.rimLight = new THREE.PointLight(0x8c68e8, 1.6, 9.6, 1.48);
    this.rimLight.position.set(0, 0.3, 0);
    this.root.add(this.rimLight);
  }

  // ============================================================================================
  // 5A. GPU COMPUTE POTION-COMPLETE CELEBRATION BURST (Star Fountain + Radial Comet Crown)
  // ============================================================================================
  _buildComputeBurst() {
    const posLife = instancedArray(BURST_COUNT, 'vec4'); // xyz = pos, w = life 0..1 (<0 dormant)
    const velKind = instancedArray(BURST_COUNT, 'vec4'); // xyz = vel, w = 0 star fountain / 1 outer comet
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

      const isOuter = idx.greaterThanEqual(float(36));

      If(this.uBurstId.greaterThan(c.w), () => {
        c.w.assign(this.uBurstId);
        const s = idx.mul(19.37).add(this.uBurstId.mul(13.1));
        const r0 = hash(s);
        const r1 = hash(s.add(27.3));
        const r2 = hash(s.add(59.1));

        const slot = select(isOuter, idx.sub(36.0), idx);
        const a = slot.div(36.0).mul(TWO_PI).add(r0.sub(0.5).mul(0.24));

        If(isOuter, () => {
          // Outer celebratory crown of sleek potion-tinted & golden comet sparks
          const radSpd = float(1.45).add(r1.mul(1.25));
          const upSpd = float(1.35).add(r2.mul(1.45));
          p.xyz.assign(vec3(cos(a).mul(0.18), 0.1, sin(a).mul(0.18)));
          v.xyz.assign(vec3(cos(a).mul(radSpd), upSpd, sin(a).mul(radSpd)));
          v.w.assign(1.0);
          c.xyz.assign(mix(vec3(this.uBurstColor), vec3(1.0, 0.93, 0.62), r0.mul(0.5)));
        }).Else(() => {
          // Inner joyful fountain of crisp 4-point alchemy stars
          const radSpd = float(0.35).add(r1.mul(0.95));
          const upSpd = float(2.25).add(r2.mul(1.95));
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
        const duration = select(isOuter, float(0.86), float(1.02));
        p.w.addAssign(dt.div(duration));

        const drag = select(isOuter, float(-2.35), float(-1.85));
        const grav = select(isOuter, float(3.0), float(2.05));
        v.xyz.mulAssign(exp(dt.mul(drag)));
        v.y.subAssign(grav.mul(dt));
        const ang = atan(p.z, p.x);
        const swirl = select(isOuter, float(0.45), float(1.45));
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
    const baseScale = mix(float(0.24), float(0.145), isOuter);
    const sz = baseScale.mul(env).mul(twinkle);

    mat.positionNode = pAttr.xyz;
    mat.scaleNode = vec2(sz);
    mat.rotationNode = u.mul(2.4).add(float(instanceIndex).mul(0.9));

    const vCol = varying(cAttr.xyz, 'vBurstCol');
    const vAlpha = varying(env.mul(twinkle), 'vBurstAlpha');
    const vKind = varying(isOuter, 'vBurstKind');

    // Crisp 4-point alchemy star for inner fountain, glowing spark orb + delicate glint for outer crown
    const q = uv().sub(0.5).mul(2.0);
    const ax = abs(q.x);
    const ay = abs(q.y);
    const r = length(q);
    const core = exp(r.mul(-4.4));
    const star = exp(ax.mul(7.4).add(ay.mul(1.35)).negate()).add(exp(ay.mul(7.4).add(ax.mul(1.35)).negate())).mul(0.9);
    const emberOrb = exp(r.mul(-3.4)).mul(0.95).add(star.mul(0.35));
    const shape = mix(clamp(core.add(star), 0.0, 1.0), clamp(emberOrb, 0.0, 1.0), vKind).mul(smoothstep(1.0, 0.72, r));

    mat.colorNode = mix(vCol, vec3(1.0, 0.99, 0.95), core.mul(0.58)).mul(1.34);
    mat.opacityNode = shape.mul(vAlpha).mul(0.96);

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

    const bt = clamp(this.uBurstAge.div(0.68), 0.0, 1.0);
    const bActive = step(this.uBurstAge, float(0.68));
    const easeR = float(1.0).sub(pow(float(1.0).sub(bt), float(3.0)));
    const rad = mix(float(0.24), float(2.05), easeR).mul(bActive);
    burstRingMat.positionNode = vec3(positionLocal.x.mul(rad), float(0.06).add(easeR.mul(0.18)), positionLocal.z.mul(rad));

    const q = uv().sub(0.5).mul(2.0);
    const r = length(q);
    const ang = atan(q.y, q.x);
    const leadEdge = smoothstep(0.76, 0.92, r).mul(smoothstep(1.0, 0.93, r));
    const innerTrail = smoothstep(0.48, 0.9, r).mul(smoothstep(0.98, 0.88, r)).mul(0.45);
    const notches = sin(ang.mul(12.0).add(this.uBurstAge.mul(6.0))).mul(0.18).add(0.86);
    const erode = mx_noise_float(vec3(q.mul(3.5), this.uBurstAge.mul(2.0))).mul(0.5).add(0.5);
    const ringFade = pow(float(1.0).sub(bt), float(1.45)).mul(smoothstep(bt.mul(0.62), bt.mul(0.62).add(0.32), erode));

    const bCol = mix(vec3(this.uBurstColor), vec3(1.0, 0.95, 0.72), leadEdge.mul(0.7));
    burstRingMat.colorNode = bCol.mul(1.26);
    burstRingMat.opacityNode = clamp(leadEdge.add(innerTrail), 0.0, 1.0).mul(notches).mul(ringFade).mul(0.9).mul(bActive);

    const burstRing = new THREE.Mesh(ringGeo, burstRingMat);
    burstRing.name = 'cauldron_burst_ring';
    burstRing.frustumCulled = false;
    burstRing.raycast = () => {};
    this.root.add(burstRing);

    // --- Secondary slightly tilted golden-accent echo ring (+0.08s offset for lush 3D punch) ---
    const ring2Mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const age2 = max(this.uBurstAge.sub(0.07), float(0.0));
    const bt2 = clamp(age2.div(0.56), 0.0, 1.0);
    const active2 = step(float(0.07), this.uBurstAge).mul(step(this.uBurstAge, float(0.63)));
    const ease2 = float(1.0).sub(pow(float(1.0).sub(bt2), float(2.8)));
    const rad2 = mix(float(0.2), float(1.55), ease2).mul(active2);
    ring2Mat.positionNode = vec3(positionLocal.x.mul(rad2), float(0.18).add(ease2.mul(0.45)), positionLocal.z.mul(rad2));

    const q2 = uv().sub(0.5).mul(2.0);
    const r2 = length(q2);
    const thinLine = smoothstep(0.82, 0.93, r2).mul(smoothstep(1.0, 0.94, r2));
    ring2Mat.colorNode = mix(vec3(1.0, 0.94, 0.68), vec3(this.uBurstColor), 0.38).mul(1.24);
    ring2Mat.opacityNode = thinLine.mul(pow(float(1.0).sub(bt2), float(1.4))).mul(0.82).mul(active2);

    const burstRing2 = new THREE.Mesh(ringGeo, ring2Mat);
    burstRing2.name = 'cauldron_burst_ring_echo';
    burstRing2.rotation.set(0.24, 0.35, -0.18);
    burstRing2.frustumCulled = false;
    burstRing2.raycast = () => {};
    this.root.add(burstRing2);

    // --- Delicate ascending celebration light spire (capped alpha so it never washes out view) ---
    const spireGeo = new THREE.CylinderGeometry(0.16, 0.42, 2.35, 24, 1, true);
    spireGeo.translate(0, 1.175, 0);
    const spireMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const st = clamp(this.uBurstAge.div(0.75), 0.0, 1.0);
    const sActive = step(this.uBurstAge, float(0.75));
    const sRise = smoothstep(0.0, 0.18, st);
    const sFade = pow(float(1.0).sub(st), float(1.55));
    const sWidth = mix(float(0.68), float(1.32), st);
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
    spireMat.opacityNode = sVertFade.mul(sViewFade).mul(sStreaks).mul(sFade).mul(0.30).mul(sActive);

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
    const spT = clamp(this.uSplashAge.div(0.48), 0.0, 1.0);
    const spActive = step(this.uSplashAge, float(0.48));
    const spEase = float(1.0).sub(pow(float(1.0).sub(spT), float(2.5)));
    const spRad = mix(float(0.1), float(BREW_RADIUS * 1.55), spEase).mul(spActive);
    splashRingMat.positionNode = vec3(positionLocal.x.mul(spRad), float(0.025), positionLocal.z.mul(spRad));

    const sq = uv().sub(0.5).mul(2.0);
    const sr = length(sq);
    const sRing = smoothstep(0.72, 0.9, sr).mul(smoothstep(1.0, 0.92, sr));
    splashRingMat.colorNode = mix(vec3(this.uSplashColor), vec3(1.0, 0.98, 0.95), 0.48).mul(1.18);
    splashRingMat.opacityNode = sRing.mul(float(1.0).sub(spT)).mul(0.88).mul(spActive);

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
    this._steamClock += safeDt * (1.0 + murk * 0.34 + swirl * 0.78 + burst * 0.65);
    this._bubbleClock += safeDt * (1.0 + murk * 0.45 + swirl * 0.88 + burst * 0.55);
    this._swirlAngle += safeDt * (0.18 + swirl * 3.8);

    this.uTime.value = this._clock;
    this.uDt.value = safeDt;
    this.uSteamTime.value = this._steamClock;
    this.uBubbleTime.value = this._bubbleClock;
    this.uSwirlPhase.value = this._swirlAngle;
    this.uMurk.value = murk;
    this.uSwirl.value = swirl;

    // Keep brew color vibrant & readable with a harmonious secondary accent for multi-tone wisps
    this.uBrewColor.value.copy(brewColor);
    const hsl = { h: 0, s: 0, l: 0 };
    brewColor.getHSL(hsl);
    this.uAccentColor.value.setHSL((hsl.h + 0.08) % 1, Math.min(1, hsl.s * 1.08 + 0.15), Math.min(0.82, Math.max(0.54, hsl.l + 0.16)));

    // Drive persistent rim & nearby-ground bounce PointLight
    const breath = Math.sin(this._clock * 3.1) * 0.16 + Math.sin(this._clock * 5.7) * 0.08;
    const splashFlash = this._splashAge < 0.4 ? Math.exp(-8.5 * this._splashAge) * 5.0 : 0;
    const burstFlash = this._burstAge < 0.95 ? Math.exp(-3.6 * this._burstAge) * 5.2 : 0;

    _tmpCol.copy(brewColor).lerp(_warmCream, 0.18);
    if (burstFlash > 0.25) _tmpCol.lerp(_goldTint, Math.min(0.45, burstFlash * 0.055));
    if (splashFlash > 0.25) _tmpCol.lerp(this.uSplashColor.value, 0.55);

    this.rimLight.color.copy(_tmpCol);
    this.rimLight.intensity = 1.65 + murk * 2.4 + swirl * 1.25 + breath + splashFlash + burstFlash;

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
