// 8 CC0 Artist Ingredients live WebGPU Retina benchmark + 4 beauty captures + gameplay check.
//   npm run dev & (cd server && npm start) &
//   node tools/night-forest-captures.mjs [out dir] [game url] [--headed]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS, CAULDRON, POND } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-night-forest';
const GAME_URL = process.argv[3] ?? 'http://localhost:5173';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const browser = await chromium.launch({
  headless: !headed,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 2, // Retina WebGPU benchmark
});
const page = await ctx.newPage();
page.on('pageerror', (e) => {
  const msg = `[pageerror] ${e.message}`;
  console.error(msg);
  errors.push(msg);
});
page.on('console', (m) => {
  if (m.type() === 'error') {
    const msg = `[console] ${m.text().slice(0, 300)}`;
    console.error(msg);
    errors.push(msg);
  }
});
page.on('response', (res) => {
  if (res.status() >= 400) {
    const msg = `[http ${res.status()}] ${res.url()}`;
    console.error(msg);
    errors.push(msg);
  }
});

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Forager'));
const url = `${GAME_URL}/?room=forest${Date.now() % 100000}&bots=1`;
await page.goto(url);
await page.waitForFunction(
  () =>
    window.__zf?.lab?.ingredients?.length === 8 &&
    !!window.__zf?.viewmodel?.() &&
    window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
    !!window.__zf?.scene?.getObjectByName('forest_cauldron'),
  null,
  { timeout: 60000 }
);
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(3200);

// --- 1. Live WebGPU Retina FPS & per-frame draw-call benchmark (?bots=1) ------
const bench = await page.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 5.4);
  z.look(0, -0.05);
  await new Promise((r) => setTimeout(r, 900));

  const samples = [];
  let prev = performance.now();
  const startCalls = z.renderer.info.render.calls;
  const startRenderFrame = z.renderer.info.frame;
  const N = 120;
  await new Promise((resolve) => {
    let n = 0;
    const step = (now) => {
      samples.push(now - prev);
      prev = now;
      if (++n >= N) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const endCalls = z.renderer.info.render.calls;
  const endRenderFrame = z.renderer.info.frame;
  const renderedFrames = Math.max(1, endRenderFrame - startRenderFrame);
  const callsPerFrame = endCalls >= startCalls ? +((endCalls - startCalls) / renderedFrames).toFixed(1) : endCalls;

  const trimmed = samples.slice(5);
  const meanMs = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  const sorted = [...trimmed].sort((a, b) => a - b);
  const p95Ms = sorted[Math.floor(sorted.length * 0.95)];

  let instancedCount = 0;
  let totalInstances = 0;
  z.scene.traverse((o) => {
    if (o.isInstancedMesh) {
      instancedCount++;
      totalInstances += o.count;
    }
  });

  return {
    backend: z.renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL',
    dpr: window.devicePixelRatio,
    pixelRatio: z.renderer.getPixelRatio(),
    meanFps: +(1000 / meanMs).toFixed(1),
    meanMs: +meanMs.toFixed(2),
    p95Ms: +p95Ms.toFixed(2),
    callsPerFrame,
    instancedCount,
    totalInstances,
    ingredients: z.lab.ingredients.map((i) => i.name),
    remotes: z.net()?.remotes?.size ?? 0,
  };
});
console.log('BENCHMARK:', JSON.stringify(bench));

const fishSpot = FORAGE_SPOTS[3]; // Moonfin Fish on flat wet shore stone @ [-13.2, 0.24, 14.2]
const amethystSpot = FORAGE_SPOTS[4]; // Amethyst Shard on granite slab @ [14.6, 0.36, -11.4]
const pumpkinSpot = FORAGE_SPOTS[7]; // Forest Pumpkin in SE Oak Grove @ [12.6, 0.0, 13.4]

// --- 2. Shot 13: Broadside close-up of repainted Moonfin Fish + Marsh Frog by the pond ---
await page.evaluate(([fx, fy, fz]) => {
  const z = window.__zf;
  z.timeScale = 1;
  // Stand on the NE side perpendicular to rotY=2.05 so the fish's painted broadside, scales,
  // turquoise fins & expressive eye face the camera cleanly, with Marsh Frog + pond right beside
  const cx = fx + 0.78;
  const cz = fz - 0.56;
  z.teleport(cx, 0, cz);
  const dx = fx - cx;
  const dy = fy + 0.14 - 1.45;
  const dz = fz - cz;
  z.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = false;
}, fishSpot.pos);
await sleep(900);
const shot13Hint = await page.evaluate(() => document.getElementById('hud-hint')?.textContent ?? '');
console.log('SHOT13 HINT:', JSON.stringify(shot13Hint));
await page.screenshot({ path: `${OUT}/13-moonfin-closeup.png` });
console.log('shot 13-moonfin-closeup');

// --- 3. Shot 14: Pick up Moonfin Fish and inspect it held in the POV right hand ---
await page.evaluate(async ([fx, fy, fz, px, pz]) => {
  const z = window.__zf;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = true;
  const cx = fx + 0.72;
  const cz = fz - 0.88;
  z.teleport(cx, 0, cz);
  const dx = fx - cx;
  const dy = fy + 0.14 - 1.45;
  const dz = fz - cz;
  z.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
  await wait(300);
  z.verbs.use();
  await wait(1100); // let grab finish and settle into fp_hold resting pose
  // Look across the moonlit pond while holding Moonfin Fish in the right hand
  const yaw = Math.atan2(-(px - cx), -(pz - cz));
  z.look(yaw, -0.1);
}, [...fishSpot.pos, POND.x, POND.z]);
await sleep(800);
const hand14 = await page.evaluate(() => window.__zf.lab.hand);
console.log('SHOT14 HAND:', JSON.stringify(hand14));
await page.screenshot({ path: `${OUT}/14-moonfin-pov-hand.png` });
console.log('shot 14-moonfin-pov-hand');

// --- 4. Pour Moonfin Fish into cauldron, then shoot Shot 15: NE Crag (Amethyst + Skull Candle) ---
await page.evaluate(async ([cPos]) => {
  const z = window.__zf;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  z.teleport(cPos[0], 0, cPos[2] + 1.5);
  z.look(0, -0.2);
  await wait(300);
  z.verbs.use(); // pour moonfin into cauldron
  await wait(600);
  // Teleport to NE Moonlit Crag framing Amethyst Shards + Skull Candles + Menhirs
  const cx = 12.2;
  const cz = -9.9;
  z.teleport(cx, 0, cz);
  z.look(Math.atan2(-(16.2 - cx), -(-13.2 - cz)), -0.16);
}, [CAULDRON]);
await sleep(900);
await page.screenshot({ path: `${OUT}/15-all-cc0-crag-grove.png` });
console.log('shot 15-all-cc0-crag-grove');

// --- 5. Gather Forest Pumpkin in SE Grove, carry to cauldron & shoot Shot 16 (pour/brew view) ---
const gameplay = await page.evaluate(async ([aPos, pPos, cPos]) => {
  const z = window.__zf;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const aimAt = (cx, cz, tx, ty, tz) => {
    z.teleport(cx, 0, cz);
    const dx = tx - cx;
    const dy = ty + 0.16 - 1.45;
    const dz = tz - cz;
    z.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
  };

  // Verify looking away from Amethyst shows NO hint
  z.teleport(aPos[0] - 1.3, 0, aPos[2] + 1.0);
  z.look(Math.PI, 0.1);
  await wait(250);
  const hintLookingAway = document.getElementById('hud-hint')?.textContent ?? '';

  // Aim at Amethyst Shard and gather + pour into cauldron
  aimAt(aPos[0] - 1.3, aPos[2] + 1.0, aPos[0], aPos[1], aPos[2]);
  await wait(300);
  const hintAmethyst = document.getElementById('hud-hint')?.textContent ?? '';
  z.verbs.use();
  await wait(600);
  const pickedAmethyst = z.lab.hand;

  z.teleport(cPos[0], 0, cPos[2] + 1.5);
  z.look(0, -0.2);
  await wait(300);
  z.verbs.use(); // pour amethyst into cauldron (now holds moonfin + amethyst!)
  await wait(600);

  // Now gather Forest Pumpkin from SE Ancient Oak Grove and bring it right to the cauldron!
  aimAt(pPos[0] - 1.1, pPos[2] - 0.9, pPos[0], pPos[1], pPos[2]);
  await wait(300);
  z.verbs.use();
  await wait(1100);
  const pickedPumpkin = z.lab.hand;

  // Stand right in front of the simmering cauldron holding Forest Pumpkin ready to pour
  z.teleport(cPos[0], 0, cPos[2] + 1.85);
  z.look(0, -0.24);
  await wait(500);
  return {
    hintLookingAway,
    hintAmethyst,
    pickedAmethyst,
    pickedPumpkin,
    cauldronBeforeBrew: [...(z.lab.cauldron ?? [])],
  };
}, [amethystSpot.pos, pumpkinSpot.pos, CAULDRON]);

await sleep(700);
await page.screenshot({ path: `${OUT}/16-cc0-forage-brew.png` });
console.log('shot 16-cc0-forage-brew');

// Complete the pour & brew to confirm 100% E2E alchemy with the new ingredients!
const brewResult = await page.evaluate(async () => {
  const z = window.__zf;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  z.verbs.use(); // pour pumpkin
  await wait(500);
  z.verbs.brew(); // brew potion!
  await wait(900);
  return {
    potionsCount: z.lab.potions.size,
    spot3Hidden: z.lab.picked.has(3),
  };
});

console.log('GAMEPLAY:', JSON.stringify({ ...gameplay, ...brewResult }));
if (
  hand14 !== 'moonfin' ||
  gameplay.hintLookingAway !== '' ||
  !gameplay.hintAmethyst.includes('Amethyst') ||
  gameplay.pickedAmethyst !== 'amethyst' ||
  gameplay.pickedPumpkin !== 'pumpkin' ||
  brewResult.potionsCount < 1
) {
  errors.push(`Gameplay verification failed: ${JSON.stringify({ hand14, gameplay, brewResult })}`);
}

await browser.close();

if (errors.length) {
  console.error(`FAILED with ${errors.length} error(s):`, errors);
  process.exit(1);
}
console.log('ALL CAPTURES & CHECKS PASSED WITH 0 ERRORS.');
