// Quaternius Ultimate Stylized Nature + Shaders/Atmosphere Overhaul
// Live WebGPU Retina benchmark + 4 beauty captures + E2E gameplay verification.
//   PORT=8798 node server/index.js & VITE_ROOM_URL=ws://127.0.0.1:8798 npx vite --port 5178 &
//   node tools/night-forest-captures.mjs docs/captures-night-forest http://localhost:5178 --headed
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS, CAULDRON, POND, ZONE_PROPS } from '../shared/level.js';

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
  z.teleport(0, 0, 6.2);
  z.look(0.06, 0.08);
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

// --- 2. Shot 17: Central Campfire Clearing + Quaternius Pines/Birch + Cratered Moon + POV ---
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = true;
  // South clearing vantage framing the flickering cauldron fire, stone ring, dirt paths,
  // moonlit Quaternius pines/birches, soft volumetric moonbeam, and cratered full moon above
  z.teleport(0.5, 0, 6.4);
  z.look(0.14, 0.08);
});
await sleep(1400);
await page.screenshot({ path: `${OUT}/17-quaternius-clearing.png` });
console.log('shot 17-quaternius-clearing');

// --- 3. Shot 18: Winding Woodland Trail, Quaternius Maples/Birches, Baked Ground AO & Low Mist ---
const trailBench = await page.evaluate(async () => {
  const z = window.__zf;
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = true;
  // Walk down the NW dirt trail looking toward the Mossy Undergrowth & drifting woodland mist
  z.teleport(-5.8, 0, -4.6);
  z.look(0.74, -0.04);
  await new Promise((r) => setTimeout(r, 1200));
  const samples = [];
  let prev = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    const step = (now) => {
      samples.push(now - prev);
      prev = now;
      if (++n >= 70) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const trimmed = samples.slice(5);
  const meanMs = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  return { trailMeanFps: +(1000 / meanMs).toFixed(1), trailMeanMs: +meanMs.toFixed(2) };
});
console.log('TRAIL_BENCHMARK:', JSON.stringify(trailBench));
await page.screenshot({ path: `${OUT}/18-quaternius-trail-mist.png` });
console.log('shot 18-quaternius-trail-mist');

// --- 4. Shot 19: SW Forest Pond, Volumetric Moonbeams, Lilies, Marsh Frog & Moonfin Fish ---
await page.evaluate(([px, pz]) => {
  const z = window.__zf;
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = false;
  // Stand on the NE bank looking across the shimmering pond, lilies, Moonfin Fish & moonbeam
  const cx = px + 5.6;
  const cz = pz - 4.4;
  z.teleport(cx, 0, cz);
  z.look(Math.atan2(-(px - cx), -(pz - cz)), -0.05);
}, [POND.x, POND.z]);
await sleep(1400);
await page.screenshot({ path: `${OUT}/19-quaternius-pond-moonbeams.png` });
console.log('shot 19-quaternius-pond-moonbeams');

// --- 5. Shot 20: SE Ancient Twisted Elder Oak Grove & Fallen Leaves (Grove Honey + Pumpkins) ---
await page.evaluate(([ox, oz]) => {
  const z = window.__zf;
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = true;
  // Frame the monumental Quaternius Twisted Elder Oak, warm autumn canopy, fallen-leaf carpet,
  // painted mossy rocks, Grove Honey and Forest Pumpkins!
  const cx = 9.0;
  const cz = 10.6;
  z.teleport(cx, 0, cz);
  z.look(Math.atan2(-(ox - cx), -(oz - cz)), 0.05);
}, [ZONE_PROPS.ancientOak.x, ZONE_PROPS.ancientOak.z]);
await sleep(1400);
await page.screenshot({ path: `${OUT}/20-quaternius-crag-grove.png` });
console.log('shot 20-quaternius-crag-grove');

// --- 6. Full E2E Gameplay Verification (aim-forage + pour + brew) -------------
const fishSpot = FORAGE_SPOTS[3];
const amethystSpot = FORAGE_SPOTS[4];
const pumpkinSpot = FORAGE_SPOTS[7];

const gameplay = await page.evaluate(async ([fPos, aPos, pPos, cPos]) => {
  const z = window.__zf;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const aimAt = (cx, cz, tx, ty, tz) => {
    z.teleport(cx, 0, cz);
    const dx = tx - cx;
    const dy = ty + 0.16 - 1.45;
    const dz = tz - cz;
    z.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
  };

  // Verify looking away shows NO hint
  z.teleport(aPos[0] - 1.3, 0, aPos[2] + 1.0);
  z.look(Math.PI, 0.1);
  await wait(250);
  const hintLookingAway = document.getElementById('hud-hint')?.textContent ?? '';

  // Aim at Moonfin Fish -> take -> pour
  aimAt(fPos[0] + 0.72, fPos[2] - 0.88, fPos[0], fPos[1], fPos[2]);
  await wait(280);
  z.verbs.use();
  await wait(650);
  const pickedFish = z.lab.hand;
  z.teleport(cPos[0], 0, cPos[2] + 1.5);
  z.look(0, -0.2);
  await wait(250);
  z.verbs.use();
  await wait(450);

  // Aim at Amethyst Shard -> verify hint -> take -> pour
  aimAt(aPos[0] - 1.3, aPos[2] + 1.0, aPos[0], aPos[1], aPos[2]);
  await wait(280);
  const hintAmethyst = document.getElementById('hud-hint')?.textContent ?? '';
  z.verbs.use();
  await wait(650);
  const pickedAmethyst = z.lab.hand;
  z.teleport(cPos[0], 0, cPos[2] + 1.5);
  z.look(0, -0.2);
  await wait(250);
  z.verbs.use();
  await wait(450);

  // Aim at Forest Pumpkin -> take -> pour -> brew
  aimAt(pPos[0] - 1.1, pPos[2] - 0.9, pPos[0], pPos[1], pPos[2]);
  await wait(280);
  z.verbs.use();
  await wait(650);
  const pickedPumpkin = z.lab.hand;
  z.teleport(cPos[0], 0, cPos[2] + 1.5);
  z.look(0, -0.2);
  await wait(250);
  z.verbs.use();
  await wait(450);
  z.verbs.brew();
  await wait(900);

  return {
    hintLookingAway,
    hintAmethyst,
    pickedFish,
    pickedAmethyst,
    pickedPumpkin,
    potionsCount: z.lab.potions.size,
  };
}, [fishSpot.pos, amethystSpot.pos, pumpkinSpot.pos, CAULDRON]);

console.log('GAMEPLAY:', JSON.stringify(gameplay));
if (
  gameplay.hintLookingAway !== '' ||
  !gameplay.hintAmethyst.includes('Amethyst') ||
  gameplay.pickedFish !== 'moonfin' ||
  gameplay.pickedAmethyst !== 'amethyst' ||
  gameplay.pickedPumpkin !== 'pumpkin' ||
  gameplay.potionsCount < 1
) {
  errors.push(`Gameplay verification failed: ${JSON.stringify(gameplay)}`);
}

await browser.close();

if (errors.length) {
  console.error(`FAILED with ${errors.length} error(s):`, errors);
  process.exit(1);
}
console.log('ALL CAPTURES & CHECKS PASSED WITH 0 ERRORS.');
