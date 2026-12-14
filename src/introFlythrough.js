import * as THREE from 'three/webgpu';
import {
  ACID,
  BURROW,
  CAULDRON,
  FORAGE_SPOTS,
  FORAGE_ZONES,
  HOME,
  PORTAL,
  STONE_SPOTS,
} from '../shared/level.js';
import { BASE, NEUTRAL, body } from '../shared/physics.js';
import { BREW_SURFACE } from './assets.js';

// Cinematic map intro camera flythrough (~8.8 s total, 4 beats + smooth handoff to spawn POV):
//   Beat 1 (0.0–1.8s): Midnight Spectre looming in the moonlit pines north of the portal
//   Beat 2 (1.8–3.4s): Broken Stone Portal & its 3 empty runestone sockets
//   Beat 3 (3.4–5.8s): Continuous sweeping pass linking the 3 Runestones (Island, Burrow, Ledge)
//   Beat 4 (5.8–8.0s): Glowing forest ingredients along the NE Crag trail down to the bubbling cauldron
//   Handoff (8.0–8.8s): Smooth quintic ease into exact player spawn POV (zero snap)
//
// All coordinates are resolved dynamically from shared/level.js and live scene objects so every
// shot frames its target dead-center with clear sightlines and zero tree/rock obstruction.

/** Ordered timeline beats (seconds). Total duration is INTRO_DURATION (8.8 s). */
export const INTRO_BEATS = Object.freeze([
  Object.freeze({ id: 'spectre', start: 0.0, end: 1.8, caption: 'Before Midnight, the Spectre Awakens' }),
  Object.freeze({ id: 'portal', start: 1.8, end: 3.4, caption: 'Restore the Stone Portal' }),
  Object.freeze({ id: 'runestones', start: 3.4, end: 5.8, caption: '3 Runestones Hidden Behind Potion Trials' }),
  Object.freeze({ id: 'ingredients', start: 5.8, end: 8.0, caption: 'Forage Ingredients · Brew Blind' }),
  Object.freeze({ id: 'handoff', start: 8.0, end: 8.8, caption: '' }),
]);

export const INTRO_DURATION = INTRO_BEATS[INTRO_BEATS.length - 1].end;
const GAMEPLAY_FOV = 75;
const STYLE_ID = 'intro-flythrough-style';

const isTruthyFlag = (v) => v !== null && v !== '0' && v.toLowerCase() !== 'false';
const isFalsyFlag = (v) => v !== null && (v === '0' || v.toLowerCase() === 'false');

/**
 * True when automated QA / frame-pacing benchmarks or explicit opt-out query params should skip
 * the intro flythrough automatically. Passing `?intro=1` or `?flythrough=1` explicitly forces it
 * on (even under Playwright/webdriver for visual verification).
 */
export function shouldBypassIntro(search = '', { webdriver = false } = {}) {
  const params = new URLSearchParams(search);
  if (isTruthyFlag(params.get('intro')) || isTruthyFlag(params.get('flythrough'))) return false;
  if (isTruthyFlag(params.get('qa'))) return true;
  if (isTruthyFlag(params.get('bench'))) return true;
  if (isTruthyFlag(params.get('nointro'))) return true;
  if (isFalsyFlag(params.get('intro'))) return true;
  if (isFalsyFlag(params.get('flythrough'))) return true;
  if (isTruthyFlag(params.get('midnight'))) return true;
  if (webdriver) return true;
  return false;
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smootherstep = (x) => {
  const t = clamp01(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const lerp = (a, b, t) => a + (b - a) * t;
const lerpVec3 = (a, b, t, out = [0, 0, 0]) => {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
};

/** Evaluate a timed Catmull-Rom spline of `{ t, v: [x, y, z] }` knots with zero overshoot. */
export function sampleTimedSpline(knots, time, out = [0, 0, 0]) {
  const n = knots.length;
  if (n === 0) return out;
  if (time <= knots[0].t || n === 1) {
    out[0] = knots[0].v[0];
    out[1] = knots[0].v[1];
    out[2] = knots[0].v[2];
    return out;
  }
  if (time >= knots[n - 1].t) {
    const last = knots[n - 1].v;
    out[0] = last[0];
    out[1] = last[1];
    out[2] = last[2];
    return out;
  }
  let i = 0;
  while (i < n - 2 && time > knots[i + 1].t) i++;
  const k1 = knots[i];
  const k2 = knots[i + 1];
  const k0 = knots[Math.max(0, i - 1)];
  const k3 = knots[Math.min(n - 1, i + 2)];
  const span = Math.max(1e-6, k2.t - k1.t);
  const u = clamp01((time - k1.t) / span);
  const u2 = u * u;
  const u3 = u2 * u;

  // Catmull-Rom tangents scaled gently by segment time ratio to prevent loop overshoot on uneven spans
  const dt01 = Math.max(1e-4, k1.t - k0.t);
  const dt23 = Math.max(1e-4, k3.t - k2.t);
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;

  for (let axis = 0; axis < 3; axis++) {
    const p0 = k0.v[axis];
    const p1 = k1.v[axis];
    const p2 = k2.v[axis];
    const p3 = k3.v[axis];
    const d1 = p2 - p1;
    // Clamp tangents on plateaus / sign reversals (Fritsch-Carlson) so holds stay dead-steady with zero overshoot
    let m1 = 0;
    if (Math.abs(d1) > 1e-9) {
      if (i === 0) {
        m1 = d1 * 0.85;
      } else {
        const d0 = ((p1 - p0) / dt01) * span;
        m1 = d0 * d1 > 0 ? 0.5 * (d0 + d1) : 0;
      }
    }
    let m2 = 0;
    if (Math.abs(d1) > 1e-9) {
      if (i === n - 2) {
        m2 = d1 * 0.85;
      } else {
        const d2 = ((p3 - p2) / dt23) * span;
        m2 = d1 * d2 > 0 ? 0.5 * (d1 + d2) : 0;
      }
    }
    out[axis] = h00 * p1 + h10 * m1 + h01 * p2 + h11 * m2;
  }
  return out;
}

/** Evaluate a timed scalar curve of `{ t, v }` knots with smoothstep between adjacent knots. */
function sampleTimedScalar(knots, time) {
  if (!knots.length) return GAMEPLAY_FOV;
  if (time <= knots[0].t) return knots[0].v;
  if (time >= knots[knots.length - 1].t) return knots[knots.length - 1].v;
  let i = 0;
  while (i < knots.length - 2 && time > knots[i + 1].t) i++;
  const a = knots[i];
  const b = knots[i + 1];
  const u = smootherstep((time - a.t) / Math.max(1e-6, b.t - a.t));
  return lerp(a.v, b.v, u);
}

/** Normalize a horizontal [x, 0, z] vector from `a` to `b`. */
function horizDir(a, b) {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const d = Math.hypot(dx, dz) || 1;
  return [dx / d, 0, dz / d];
}

/**
 * Resolve every landmark position dynamically from shared/level.js and any live scene objects.
 * Pure & deterministic so it runs cleanly in both the browser and Node unit tests.
 */
export function resolveLandmarks(sources = {}) {
  const portalSrc = sources.portal ?? PORTAL;
  const spotsSrc = sources.stoneSpots ?? STONE_SPOTS;
  const burrowSrc = sources.burrow ?? BURROW;
  const acidSrc = sources.acid ?? ACID;
  const zonesSrc = sources.forageZones ?? FORAGE_ZONES;
  const forageSrc = sources.forageSpots ?? FORAGE_SPOTS;
  const cauldronRaw = sources.cauldron ?? CAULDRON;
  const brewY = sources.brewSurface ?? BREW_SURFACE;
  const spawnRaw = sources.spawn ?? HOME;
  const eyeHeight = sources.eyeHeight ?? body(NEUTRAL).eye ?? BASE.eye;
  const groundAt = sources.groundElevation ?? (() => 0);

  const cauldron = [cauldronRaw[0], brewY, cauldronRaw[2]];
  const spawnEye = [spawnRaw[0], (spawnRaw[1] ?? 0) + eyeHeight, spawnRaw[2]];
  // At spawn, player looks straight north (-Z) across the cauldron toward the portal (yaw=0, pitch=0)
  const spawnLook = [spawnEye[0], spawnEye[1], spawnEye[2] - 8];

  const sockets = portalSrc.sockets ?? PORTAL.sockets;
  const sockYs = sockets.map((s) => s[1]);
  const portalCenterY = (Math.min(...sockYs) + Math.max(...sockYs)) * 0.51;
  const portal = {
    x: portalSrc.x,
    z: portalSrc.z,
    center: [portalSrc.x, portalCenterY, portalSrc.z],
    sockets,
  };

  // Place the Beat-1 spectre showcase in the clear moonlit gap north of the portal, framed by pines
  const spectreX = portal.x;
  const spectreZ = portal.z - 8.2;
  const spectreY = groundAt(spectreX, spectreZ);
  const spectreHeadOffset = sources.spectreHeadOffset ?? 6.2;
  const spectre = {
    pos: [spectreX, spectreY, spectreZ],
    scale: 1.02,
    yaw: 0, // faces +Z toward the camera & portal
    chest: [spectreX, spectreY + spectreHeadOffset * 0.82, spectreZ],
    head: [spectreX, spectreY + spectreHeadOffset, spectreZ],
  };

  const islandSpot = spotsSrc.find((s) => s.id === 'island') ?? spotsSrc[0];
  const ledgeSpot = spotsSrc.find((s) => s.id === 'ledge') ?? spotsSrc[1];
  const burrowSpot = spotsSrc.find((s) => s.id === 'burrow') ?? spotsSrc[2];

  const island = {
    center: [islandSpot.x, islandSpot.height ?? 0.25, islandSpot.z],
    stone: [...islandSpot.stone],
    acidRadius: acidSrc.radius ?? 6.0,
  };
  const ledge = {
    center: [ledgeSpot.x, ledgeSpot.height ?? 1.6, ledgeSpot.z],
    stone: [...ledgeSpot.stone],
  };
  const burrowMouth = burrowSpot.tunnel?.mouth ?? burrowSrc.mouth;
  const burrowExit = burrowSrc.exitDir ?? [0, 0, -1];
  const burrow = {
    mouth: [...burrowMouth],
    exitDir: [...burrowExit],
    stone: [...burrowSpot.stone],
    ridgeHeight: burrowSpot.ridgeHeight ?? 3.05,
  };

  // Pick the glowing NE Crag cluster (Amethyst Shards & Skull Candles) dynamically from FORAGE_SPOTS
  const cragZone = zonesSrc.find((z) => z.id === 'crag') ?? zonesSrc[2] ?? { center: [15.8, 0, -12.6] };
  const cragSpots = forageSrc.filter((s) => s.zone === 'crag');
  const primaryCrag = cragSpots.filter((s) => s.pos[1] > 0.2); // elevated glowing amethyst & skull candle on granite shelves
  const focusList = primaryCrag.length ? primaryCrag : cragSpots;
  const ingCenter = focusList.length
    ? [
        focusList.reduce((sum, s) => sum + s.pos[0], 0) / focusList.length,
        focusList.reduce((sum, s) => sum + s.pos[1], 0) / focusList.length + 0.28,
        focusList.reduce((sum, s) => sum + s.pos[2], 0) / focusList.length,
      ]
    : [cragZone.center[0], 0.4, cragZone.center[2]];

  return {
    portal,
    spectre,
    island,
    burrow,
    ledge,
    ingredients: {
      zoneCenter: [...cragZone.center],
      focus: ingCenter,
    },
    cauldron,
    spawnEye,
    spawnLook,
  };
}

/**
 * Build the complete 4-beat + handoff camera track directly from resolved landmarks.
 * Beat 1 is a dramatic low orbit/push on the Spectre; Beats 2→3→4→Handoff form one continuous,
 * tree-free sweeping pass through the Portal, the 3 Runestones, glowing Ingredients, and Cauldron
 * straight into exact Spawn POV.
 */
export function buildCameraTrack(landmarks) {
  const { portal, spectre, island, burrow, ledge, ingredients, cauldron, spawnEye, spawnLook } = landmarks;

  // Compute clear, landmark-relative vantage points using the open clearing & trail corridors
  const islandToCenter = horizDir(island.stone, cauldron);
  const islandCam = [
    island.stone[0] + islandToCenter[0] * (island.acidRadius + 2.0),
    4.6,
    island.stone[2] + islandToCenter[2] * (island.acidRadius + 2.0) - 1.2,
  ];

  const burrowCam = [
    burrow.mouth[0] + burrow.exitDir[0] * 4.8 - 0.35,
    2.15,
    burrow.mouth[2] + burrow.exitDir[2] * 4.8,
  ];
  const burrowFocus = [
    burrow.mouth[0] - burrow.exitDir[0] * 1.4,
    0.85,
    burrow.mouth[2] - burrow.exitDir[2] * 1.4,
  ];

  // Approach the sheer ledge inside its open east clearing (clear of the pine canopy north of the trail)
  const ledgeToCenter = horizDir(ledge.stone, cauldron);
  const ledgeCam = [
    ledge.stone[0] + ledgeToCenter[0] * 5.6,
    2.65,
    ledge.stone[2] + ledgeToCenter[2] * 5.6 + 1.6,
  ];

  // NE Crag vantage along the open NE packed-earth trail looking onto the glowing Amethyst & Skull Candle
  const cragToCenter = horizDir(ingredients.focus, cauldron);
  const cragCam = [
    ingredients.focus[0] + cragToCenter[0] * 5.6,
    2.25,
    ingredients.focus[2] + cragToCenter[2] * 5.6,
  ];
  const cragExitCam = [
    ingredients.focus[0] + cragToCenter[0] * 7.8,
    2.45,
    ingredients.focus[2] + cragToCenter[2] * 7.8,
  ];
  const trailMidCam = [
    lerp(cauldron[0], cragExitCam[0], 0.56),
    2.35,
    lerp(cauldron[2], cragExitCam[2], 0.56),
  ];

  // Cauldron approach curving smoothly onto the south-east side ready to glide into Spawn POV
  const cauldronApproach = [cauldron[0] + 2.55, 2.05, cauldron[2] + 2.15];
  const handoffStartPos = [lerp(cauldronApproach[0], spawnEye[0], 0.42), 1.68, lerp(cauldronApproach[2], spawnEye[2], 0.52)];
  const handoffStartLook = [cauldron[0], cauldron[1] + 0.08, cauldron[2]];

  // Beat 1 (0.0 -> 1.8): Low dramatic orbit/push north of the portal arch framing the Spectre
  const beat1Pos = [
    { t: 0.0, v: [portal.x - 2.3, 1.9, portal.z - 1.5] },
    { t: 0.9, v: [portal.x - 0.1, 2.25, portal.z - 2.05] },
    { t: 1.8, v: [portal.x + 2.2, 2.55, portal.z - 1.5] },
  ];
  const beat1Look = [
    { t: 0.0, v: [spectre.chest[0], spectre.chest[1], spectre.chest[2]] },
    { t: 0.95, v: [spectre.head[0], (spectre.chest[1] + spectre.head[1]) * 0.52, spectre.head[2]] },
    { t: 1.8, v: [spectre.head[0], spectre.head[1] + 0.15, spectre.head[2]] },
  ];

  // Beats 2 -> 3 -> 4 (1.8 -> 8.0): Single continuous smooth aerial/mid-height spline
  const mainPos = [
    // Beat 2: Stone Portal (1.8 -> 3.4) — stepped back so the full 7.2 m arch + keystone + moon breathe cleanly
    { t: 1.8, v: [portal.x + 2.4, 3.05, portal.z + 10.6] },
    { t: 2.6, v: [portal.x + 0.2, 3.25, portal.z + 9.9] },
    { t: 3.4, v: [portal.x - 2.6, 3.4, portal.z + 9.4] },
    // Beat 3: 3 Runestones (3.4 -> 5.8) — Island -> Burrow -> Ledge via open clearing arcs
    { t: 3.95, v: islandCam },
    { t: 4.35, v: [cauldron[0] - 4.8, 5.8, cauldron[2] + 4.8] },
    { t: 4.75, v: burrowCam },
    { t: 5.2, v: [cauldron[0] + 4.5, 6.4, cauldron[2] + 3.2] },
    { t: 5.7, v: ledgeCam },
    // Beat 4: Glowing Ingredients -> Bubbling Cauldron (5.8 -> 8.0)
    { t: 6.1, v: [cauldron[0] + 6.0, 4.3, cauldron[2] - 3.4] },
    { t: 6.55, v: cragCam },
    { t: 6.95, v: cragExitCam },
    { t: 7.35, v: trailMidCam },
    { t: 7.75, v: cauldronApproach },
    { t: 8.0, v: handoffStartPos },
  ];

  const mainLook = [
    // Beat 2: Stone Portal sockets dead-center
    { t: 1.8, v: [...portal.center] },
    { t: 2.85, v: [...portal.center] },
    { t: 3.4, v: [lerp(portal.center[0], island.stone[0], 0.28), lerp(portal.center[1], island.stone[1], 0.28), lerp(portal.center[2], island.stone[2], 0.28)] },
    // Beat 3: Acid Island -> Narrow Burrow -> Sheer Ledge
    { t: 3.95, v: [...island.stone] },
    { t: 4.35, v: lerpVec3(island.stone, burrowFocus, 0.52) },
    { t: 4.75, v: burrowFocus },
    { t: 5.2, v: lerpVec3(burrowFocus, ledge.stone, 0.52) },
    { t: 5.7, v: [...ledge.stone] },
    // Beat 4: Glowing Ingredients -> Bubbling Cauldron
    { t: 6.1, v: lerpVec3(ledge.stone, ingredients.focus, 0.65) },
    { t: 6.55, v: [...ingredients.focus] },
    { t: 6.95, v: lerpVec3(ingredients.focus, cauldron, 0.25) },
    { t: 7.45, v: [...cauldron] },
    { t: 8.0, v: handoffStartLook },
  ];

  const fovKnots = [
    { t: 0.0, v: 68 },
    { t: 1.8, v: 64 },
    { t: 1.81, v: 70 },
    { t: 3.4, v: 68 },
    { t: 4.75, v: 72 },
    { t: 6.55, v: 66 },
    { t: 7.75, v: 70 },
    { t: 8.0, v: 72 },
    { t: INTRO_DURATION, v: GAMEPLAY_FOV },
  ];

  return {
    landmarks,
    beat1Pos,
    beat1Look,
    mainPos,
    mainLook,
    fovKnots,
    handoffStartPos,
    handoffStartLook,
    spawnEye,
    spawnLook,
  };
}

/**
 * Sample the entire intro flythrough state at `elapsed` seconds (pure & allocation-light).
 * Used both by the real-time WebGPU camera loop and by deterministic unit tests.
 */
export function sampleFlythrough(track, elapsed) {
  const time = Math.max(0, Math.min(elapsed, INTRO_DURATION));
  const done = elapsed >= INTRO_DURATION;

  let beatIndex = INTRO_BEATS.length - 1;
  for (let i = 0; i < INTRO_BEATS.length; i++) {
    if (time < INTRO_BEATS[i].end || i === INTRO_BEATS.length - 1) {
      beatIndex = i;
      break;
    }
  }
  const beat = INTRO_BEATS[beatIndex];
  const beatSpan = Math.max(1e-6, beat.end - beat.start);
  const beatProgress = clamp01((time - beat.start) / beatSpan);

  const position = [0, 0, 0];
  const lookAt = [0, 0, 0];
  let handoffBlend = 0;

  if (time < INTRO_BEATS[0].end) {
    // Beat 1: Midnight Spectre
    sampleTimedSpline(track.beat1Pos, time, position);
    sampleTimedSpline(track.beat1Look, time, lookAt);
  } else if (time < INTRO_BEATS[4].start) {
    // Beats 2–4: Portal -> 3 Runestones -> Glowing Ingredients & Cauldron
    sampleTimedSpline(track.mainPos, time, position);
    sampleTimedSpline(track.mainLook, time, lookAt);
  } else {
    // Handoff (8.0 -> 8.8s): Smooth quintic ease into exact Spawn POV
    handoffBlend = smootherstep((time - INTRO_BEATS[4].start) / (INTRO_BEATS[4].end - INTRO_BEATS[4].start));
    lerpVec3(track.handoffStartPos, track.spawnEye, handoffBlend, position);
    lerpVec3(track.handoffStartLook, track.spawnLook, handoffBlend, lookAt);
  }

  // Subtle dark veil: soft fade-in at 0.0–0.24s, crisp cut breath at 1.68–1.92s (hiding Spectre restore)
  let veilOpacity = 0;
  if (time < 0.24) {
    veilOpacity = 1 - smootherstep(time / 0.24);
  } else if (time >= 1.68 && time <= 1.92) {
    const cutT = (time - 1.68) / 0.24;
    veilOpacity = Math.sin(cutT * Math.PI);
  }

  const fov = sampleTimedScalar(track.fovKnots, time);
  const poseSpectre = time < INTRO_BEATS[0].end;
  const letterboxOpen = time < INTRO_BEATS[4].start + 0.05;
  const hideViewmodel = time < INTRO_BEATS[4].start + 0.45;

  return {
    time,
    progress: time / INTRO_DURATION,
    done,
    beat,
    beatIndex,
    beatProgress,
    position,
    lookAt,
    fov,
    handoffBlend,
    caption: beat.caption,
    veilOpacity,
    letterboxOpen,
    poseSpectre,
    hideViewmodel,
  };
}

// --- Cinematic DOM overlay (thin dark-gold letterbox bars, refined caption, skip pill) ----------

const OVERLAY_CSS = `
body.intro-flythrough :is(.hud, #crosshair, #chat-log, #fx-vignette, #chat-input, #grass-quality, #fhe-pill, #fhe-status, #fhe-drawer, #stats, #objective-hint) {
  display: none !important;
}
#intro-flythrough {
  position: fixed;
  inset: 0;
  z-index: 32;
  pointer-events: none;
  overflow: hidden;
  user-select: none;
}
#intro-flythrough[hidden] {
  display: none;
}
#intro-flythrough .intro-veil {
  position: absolute;
  inset: 0;
  background: #05080f;
  opacity: 0;
  pointer-events: none;
  will-change: opacity;
}
#intro-flythrough .intro-bar {
  position: absolute;
  left: 0;
  right: 0;
  height: clamp(36px, 6.4vh, 56px);
  background: linear-gradient(180deg, rgba(5, 8, 15, 0.96), rgba(8, 12, 22, 0.92));
  transition: transform 0.65s cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform;
}
#intro-flythrough .intro-bar-top {
  top: 0;
  border-bottom: 1px solid rgba(217, 173, 91, 0.26);
  transform: translateY(-100%);
}
#intro-flythrough .intro-bar-bottom {
  bottom: 0;
  border-top: 1px solid rgba(217, 173, 91, 0.26);
  background: linear-gradient(0deg, rgba(5, 8, 15, 0.96), rgba(8, 12, 22, 0.92));
  transform: translateY(100%);
}
#intro-flythrough.bars-on .intro-bar-top,
#intro-flythrough.bars-on .intro-bar-bottom {
  transform: translateY(0);
}
#intro-flythrough .intro-caption-wrap {
  position: absolute;
  left: 50%;
  bottom: calc(clamp(36px, 6.4vh, 56px) + 20px);
  transform: translateX(-50%) translateY(6px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 10px 32px;
  max-width: min(92vw, 960px);
  text-align: center;
  opacity: 0;
  transition: opacity 0.34s ease, transform 0.42s cubic-bezier(0.22, 1, 0.36, 1);
  background: radial-gradient(ellipse 80% 78% at 50% 54%, rgba(5, 8, 15, 0.78) 0%, rgba(5, 8, 15, 0.42) 55%, rgba(5, 8, 15, 0) 100%);
}
#intro-flythrough .intro-caption-wrap.shown {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}
#intro-flythrough .intro-rule {
  width: 72px;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(243, 213, 146, 0.78), transparent);
}
#intro-flythrough .intro-caption {
  margin: 0;
  font: 600 clamp(14px, 1.8vw, 21px)/1.28 var(--font-display, 'Cinzel', Georgia, serif);
  letter-spacing: 0.13em;
  text-transform: uppercase;
  color: #f6dc9b;
  text-shadow: 0 2px 12px rgba(0, 0, 0, 0.98), 0 0 24px rgba(5, 8, 15, 0.92);
}
#intro-flythrough .intro-skip {
  position: absolute;
  right: 22px;
  bottom: calc(clamp(36px, 6.4vh, 56px) * 0.5);
  transform: translateY(50%);
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 12px 5px 13px;
  border-radius: 999px;
  border: 1px solid rgba(217, 173, 91, 0.34);
  background: rgba(12, 16, 26, 0.76);
  color: rgba(239, 229, 207, 0.88);
  font: 600 12.5px/1 var(--font-ui, 'Alegreya Sans', system-ui, sans-serif);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  cursor: pointer;
  transition: opacity 0.25s ease, border-color 0.18s ease, background-color 0.18s ease, color 0.18s ease;
}
#intro-flythrough .intro-skip:hover,
#intro-flythrough .intro-skip:focus-visible {
  border-color: rgba(243, 213, 146, 0.82);
  background: rgba(26, 30, 44, 0.9);
  color: #fff6dc;
  outline: none;
}
#intro-flythrough .intro-skip .keycap {
  margin: 0;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  font-size: 10.5px;
  letter-spacing: 0.04em;
  color: #f3d592;
  border-color: rgba(217, 173, 91, 0.42);
  background: rgba(243, 213, 146, 0.08);
}
#intro-flythrough:not(.bars-on) .intro-skip {
  opacity: 0;
  pointer-events: none;
}
`;

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = OVERLAY_CSS;
  document.head.appendChild(style);
}

// Reusable scratch math objects (zero per-frame heap allocations during 60 FPS flythrough)
const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _mat = new THREE.Matrix4();
const _qFrom = new THREE.Quaternion();
const _qTo = new THREE.Quaternion();
const _qSpawn = new THREE.Quaternion();
const _headPos = new THREE.Vector3();

/**
 * Self-contained cinematic intro camera controller.
 * Keeps `src/main.js` integration minimal: call `start()`, `update(dt)`, and check `.active`.
 */
export class IntroFlythrough {
  /**
   * @param {{
   *   camera: THREE.PerspectiveCamera,
   *   player?: THREE.Object3D,
   *   spectre?: import('./spectre.js').Spectre,
   *   quest?: import('./portalQuest.js').QuestView,
   *   lab?: import('./lab.js').LabView,
   *   groundElevation?: (x: number, z: number) => number,
   *   onStart?: () => void,
   *   onComplete?: (info: { skipped: boolean, lockPointer: boolean }) => void,
   * }} opts
   */
  constructor(opts = {}) {
    this.camera = opts.camera ?? null;
    this.player = opts.player ?? null;
    this.spectre = opts.spectre ?? null;
    this.quest = opts.quest ?? null;
    this.lab = opts.lab ?? null;
    this.groundElevation = opts.groundElevation ?? (() => 0);
    this.onStart = opts.onStart ?? null;
    this.onComplete = opts.onComplete ?? null;

    this.active = false;
    this.hasPlayed = false;
    this.elapsed = 0;
    this.track = null;
    this.currentSample = null;
    this.hideViewmodel = false;
    this.posingSpectre = false;

    this._spectreSnapshot = null;
    this._dom = null;
    this._lastCaption = '';
    this._hideTimer = null;
    this._onKeyDown = (e) => this._handleKeyDown(e);
    this._onPointerDown = (e) => this._handlePointerDown(e);
  }

  /** Whether the flythrough should auto-play on entering the forest for the current URL/browser. */
  shouldAutoPlay(search = typeof location !== 'undefined' ? location.search : '', opts = undefined) {
    const webdriver = opts?.webdriver ?? (typeof navigator !== 'undefined' && !!navigator.webdriver);
    return !this.hasPlayed && !shouldBypassIntro(search, { webdriver });
  }

  markPlayed() {
    this.hasPlayed = true;
  }

  reset() {
    this.cancel();
    this.hasPlayed = false;
  }

  /** Build live landmarks from the scene & shared/level.js and start playback. */
  start({ force = false } = {}) {
    if (this.active) return false;
    if (!force && this.hasPlayed) return false;
    this.hasPlayed = true;

    const landmarks = this._readLiveLandmarks();
    this.track = buildCameraTrack(landmarks);
    this.elapsed = 0;
    this.active = true;
    this.hideViewmodel = true;
    this._lastCaption = '';
    clearTimeout(this._hideTimer);
    this._hideTimer = null;

    this._ensureDom();
    if (this._dom) {
      this._dom.root.hidden = false;
      this._dom.root.getBoundingClientRect(); // flush layout so bar slide-in animates cleanly
      this._dom.root.classList.add('bars-on');
      document.body.classList.add('intro-flythrough');
    }
    this._bindInputs();
    this.onStart?.();
    this._applySample(sampleFlythrough(this.track, 0));
    return true;
  }

  /** Advance the flythrough by `dt` seconds. Returns true while active. */
  update(dt) {
    if (!this.active || !this.track) return false;
    const step = Math.min(Math.max(dt, 0), 0.05);
    this.elapsed += step;
    const sample = sampleFlythrough(this.track, this.elapsed);
    this._applySample(sample);
    if (sample.done) {
      this._finish({ skipped: false, lockPointer: false });
      return false;
    }
    return true;
  }

  /** Deterministically jump to `seconds` along the timeline (used by tests & QA captures). */
  seek(seconds) {
    if (!this.active) this.start({ force: true });
    if (!this.track) return null;
    this.elapsed = Math.max(0, Math.min(seconds, INTRO_DURATION));
    const sample = sampleFlythrough(this.track, this.elapsed);
    this._applySample(sample);
    return sample;
  }

  /** Skip immediately and cleanly hand off to player spawn POV. */
  skip({ lockPointer = false } = {}) {
    if (!this.active) return false;
    this._finish({ skipped: true, lockPointer });
    return true;
  }

  /** Silently abort (e.g. returning to lobby or midnight trigger) without invoking `onComplete`. */
  cancel() {
    if (!this.active) return;
    this.active = false;
    this.hideViewmodel = false;
    this._restoreSpectre();
    this._unbindInputs();
    this._teardownDom(true);
    this.currentSample = null;
  }

  dispose() {
    this.cancel();
    this._dom?.root.remove();
    this._dom = null;
  }

  _readLiveLandmarks() {
    const spawn = this.player ? [this.player.position.x, this.player.position.y, this.player.position.z] : HOME;
    const cauldron = this.lab?.liquid?.position
      ? [this.lab.liquid.position.x, this.lab.liquid.position.y, this.lab.liquid.position.z]
      : CAULDRON;
    const brewSurface = this.lab?.liquid?.position?.y ?? BREW_SURFACE;
    const portal = this.quest?.portal?.position
      ? { ...PORTAL, x: this.quest.portal.position.x, z: this.quest.portal.position.z }
      : PORTAL;
    const forageSpots =
      this.lab?.forageItems?.length
        ? this.lab.forageItems.filter(Boolean).map((item) => ({
            ...item.spot,
            pos: [item.mesh.position.x, item.mesh.position.y, item.mesh.position.z],
          }))
        : FORAGE_SPOTS;

    return resolveLandmarks({
      portal,
      stoneSpots: STONE_SPOTS,
      burrow: BURROW,
      acid: ACID,
      forageZones: FORAGE_ZONES,
      forageSpots,
      cauldron,
      brewSurface,
      spawn,
      eyeHeight: body(NEUTRAL).eye,
      groundElevation: this.groundElevation,
    });
  }

  _applySample(sample) {
    this.currentSample = sample;
    this.hideViewmodel = sample.hideViewmodel;

    // 1. Spectre showcase posing during Beat 1 only (cleanly restored the instant Beat 1 ends)
    if (sample.poseSpectre) this._poseSpectre(sample.time);
    else if (this.posingSpectre) this._restoreSpectre();

    // 2. Drive Three.js camera with zero snap on Handoff
    const cam = this.camera;
    if (cam) {
      // Read live head bone height during Beat 1 if the spectre model is loaded
      let lookTarget = sample.lookAt;
      if (sample.poseSpectre && this.spectre?.head && this.spectre?.root?.visible) {
        this.spectre.root.updateMatrixWorld(true);
        const head = this.spectre._headPoint ? this.spectre._headPoint() : this.spectre.head.getWorldPosition(_headPos);
        const chestY = head.y * 0.78;
        const targetY = lerp(chestY, head.y * 0.96, smootherstep(sample.beatProgress));
        lookTarget = [head.x, targetY, head.z];
      }

      if (sample.handoffBlend > 0) {
        // Exact slerp from end-of-Beat-4 cauldron orientation into exact Spawn POV (yaw=0, pitch=0)
        _pos.set(...this.track.handoffStartPos);
        _look.set(...this.track.handoffStartLook);
        _mat.lookAt(_pos, _look, _up);
        _qFrom.setFromRotationMatrix(_mat);

        _pos.set(...this.track.spawnEye);
        _look.set(...this.track.spawnLook);
        _mat.lookAt(_pos, _look, _up);
        _qSpawn.setFromRotationMatrix(_mat);

        cam.position.set(sample.position[0], sample.position[1], sample.position[2]);
        _qTo.copy(_qFrom).slerp(_qSpawn, sample.handoffBlend);
        cam.quaternion.copy(_qTo);
      } else {
        cam.position.set(sample.position[0], sample.position[1], sample.position[2]);
        _look.set(lookTarget[0], lookTarget[1], lookTarget[2]);
        _mat.lookAt(cam.position, _look, _up);
        cam.quaternion.setFromRotationMatrix(_mat);
      }

      if (Math.abs(cam.fov - sample.fov) > 0.02) {
        cam.fov = sample.fov;
        cam.updateProjectionMatrix();
      }
    }

    // 3. Update cinematic DOM overlay (letterbox bars, cut veil, restrained gold caption)
    if (this._dom) {
      this._dom.veil.style.opacity = sample.veilOpacity.toFixed(3);
      this._dom.root.classList.toggle('bars-on', sample.letterboxOpen);
      const caption = sample.caption;
      if (caption !== this._lastCaption) {
        this._lastCaption = caption;
        if (caption) {
          this._dom.captionText.textContent = caption;
          this._dom.captionWrap.classList.add('shown');
        } else {
          this._dom.captionWrap.classList.remove('shown');
        }
      }
    }
  }

  _poseSpectre(t) {
    const sp = this.spectre;
    if (!sp?.root || sp.active) return;
    if (!this.posingSpectre) {
      this._spectreSnapshot = {
        visible: sp.root.visible,
        position: sp.root.position.clone(),
        rotation: sp.root.rotation.clone(),
        scale: sp.root.scale.clone(),
        shadows: sp.shadows,
        meshShadows: (sp.meshes ?? []).map((m) => m.castShadow),
      };
      this.posingSpectre = true;
    }
    const s = this.track.landmarks.spectre;
    sp.root.visible = true;
    sp.root.position.set(s.pos[0], s.pos[1], s.pos[2]);
    // Slow looming breath & menacing sway in the moonlight
    sp.root.rotation.set(Math.sin(t * 1.1) * 0.025, s.yaw + Math.sin(t * 0.85) * 0.075, Math.sin(t * 0.95) * 0.018);
    sp.root.scale.setScalar(s.scale);
    if (sp.meshes) {
      for (const m of sp.meshes) m.castShadow = true;
    }
    sp.root.updateMatrixWorld(true);
  }

  _restoreSpectre() {
    if (!this.posingSpectre) return;
    this.posingSpectre = false;
    const sp = this.spectre;
    const snap = this._spectreSnapshot;
    this._spectreSnapshot = null;
    if (!sp?.root || !snap || sp.active) return;
    sp.root.visible = snap.visible;
    sp.root.position.copy(snap.position);
    sp.root.rotation.copy(snap.rotation);
    sp.root.scale.copy(snap.scale);
    sp.shadows = snap.shadows;
    if (sp.meshes) {
      sp.meshes.forEach((m, idx) => {
        if (idx < snap.meshShadows.length) m.castShadow = snap.meshShadows[idx];
      });
    }
    sp.root.updateMatrixWorld(true);
  }

  _finish({ skipped, lockPointer }) {
    this.active = false;
    this.hideViewmodel = false;
    this._restoreSpectre();
    this._unbindInputs();

    // Land camera cleanly at exact Spawn POV (zero roll, exact gameplay FOV)
    if (this.camera && this.track) {
      const [sx, sy, sz] = this.track.spawnEye;
      this.camera.position.set(sx, sy, sz);
      this.camera.rotation.set(0, 0, 0, 'YXZ');
      if (Math.abs(this.camera.fov - GAMEPLAY_FOV) > 0.01) {
        this.camera.fov = GAMEPLAY_FOV;
        this.camera.updateProjectionMatrix();
      }
    }

    this._teardownDom(skipped);
    this.currentSample = null;
    this.onComplete?.({ skipped, lockPointer });
  }

  _ensureDom() {
    if (typeof document === 'undefined') return;
    ensureStyles();
    if (this._dom) return;
    const root = document.createElement('div');
    root.id = 'intro-flythrough';
    root.hidden = true;
    root.setAttribute('aria-label', 'Night Forest intro flythrough');
    root.innerHTML = `
      <div class="intro-veil" aria-hidden="true"></div>
      <div class="intro-bar intro-bar-top" aria-hidden="true"></div>
      <div class="intro-bar intro-bar-bottom" aria-hidden="true"></div>
      <div class="intro-caption-wrap" aria-live="polite">
        <div class="intro-rule" aria-hidden="true"></div>
        <p class="intro-caption"></p>
      </div>
      <button type="button" class="intro-skip" data-intro="skip" aria-label="Skip intro flythrough">
        <span>Skip</span><kbd class="keycap">Space</kbd>
      </button>`;
    document.body.appendChild(root);
    const skipBtn = root.querySelector('[data-intro="skip"]');
    skipBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.skip({ lockPointer: true });
    });
    this._dom = {
      root,
      veil: root.querySelector('.intro-veil'),
      captionWrap: root.querySelector('.intro-caption-wrap'),
      captionText: root.querySelector('.intro-caption'),
      skipBtn,
    };
  }

  _teardownDom(immediate) {
    if (typeof document === 'undefined' || !this._dom) return;
    document.body.classList.remove('intro-flythrough');
    this._dom.captionWrap.classList.remove('shown');
    this._dom.veil.style.opacity = '0';
    this._dom.root.classList.remove('bars-on');
    clearTimeout(this._hideTimer);
    if (immediate) {
      this._dom.root.hidden = true;
    } else {
      // Allow the thin letterbox bars to finish sliding smoothly off-screen before hiding
      this._hideTimer = setTimeout(() => {
        if (!this.active && this._dom) this._dom.root.hidden = true;
      }, 680);
    }
  }

  _bindInputs() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', this._onKeyDown, true);
    window.addEventListener('mousedown', this._onPointerDown, true);
  }

  _unbindInputs() {
    if (typeof window === 'undefined') return;
    window.removeEventListener('keydown', this._onKeyDown, true);
    window.removeEventListener('mousedown', this._onPointerDown, true);
  }

  _handleKeyDown(e) {
    if (!this.active) return;
    if (e.code === 'Space' || e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.skip({ lockPointer: e.code === 'Space' });
    } else {
      // Block movement/action keys while the camera flies so nothing fires early
      e.stopImmediatePropagation();
    }
  }

  _handlePointerDown(e) {
    if (!this.active) return;
    if (e.target instanceof Element && e.target.closest('[data-intro="skip"]')) return; // handled by button click
    e.preventDefault();
    e.stopImmediatePropagation();
    this.skip({ lockPointer: true });
  }
}
