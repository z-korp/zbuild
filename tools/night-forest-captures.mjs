// Night Forest Blender V2 live WebGPU Retina benchmark + 4 beauty captures + gameplay verification.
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
    !!window.__zf?.scene?.getObjectByName('night_forest'),
  null,
  { timeout: 60000 }
);
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(3500); // let all GLBs, shaders, and bots settle

// --- 1. Live WebGPU Retina FPS & per-frame draw-call benchmark (?bots=1) ------
const bench = await page.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 5.2);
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

  let meshCount = 0;
  let instancedCount = 0;
  let spriteCount = 0;
  z.scene.traverse((o) => {
    if (o.isInstancedMesh) instancedCount++;
    else if (o.isMesh) meshCount++;
    else if (o.isSprite) spriteCount++;
  });

  const nf = z.scene.getObjectByName('night_forest');
  const anchor = nf?.getObjectByName('Cauldron_Anchor');
  return {
    backend: z.renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL',
    dpr: window.devicePixelRatio,
    pixelRatio: z.renderer.getPixelRatio(),
    meanFps: +(1000 / meanMs).toFixed(1),
    meanMs: +meanMs.toFixed(2),
    p95Ms: +p95Ms.toFixed(2),
    callsPerFrame,
    sceneStats: { meshCount, instancedCount, spriteCount },
    anchorPos: anchor ? anchor.position.toArray() : null,
    remotes: z.net()?.remotes?.size ?? 0,
  };
});
console.log('BENCHMARK:', JSON.stringify(bench));

// --- 2. Shot 05: Blender central clearing + dark forged-iron cauldron + flames + full moon ---
await page.evaluate(() => {
  const z = window.__zf;
  z.timeScale = 1;
  z.teleport(0, 0, 5.2);
  z.look(0, -0.05);
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = true;
});
await sleep(900);
await page.screenshot({ path: `${OUT}/05-blender-clearing.png` });
console.log('shot 05-blender-clearing');

// --- 3. Shot 06: SW Moonlit Pond zone + shimmering water + Toad Slime & Newt Eye ---
await page.evaluate(([px, pz]) => {
  const z = window.__zf;
  const cx = -11.1;
  const cz = 12.8;
  z.teleport(cx, 0, cz);
  const yaw = Math.atan2(-(px - cx), -(pz - cz));
  z.look(yaw, -0.2);
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = true;
}, [POND.x, POND.z]);
await sleep(900);
await page.screenshot({ path: `${OUT}/06-blender-pond.png` });
console.log('shot 06-blender-pond');

// --- 4. Shot 07: NE Moonstone Standing Stones / Menhirs + Moon Dust & Black Salt ---
await page.evaluate(() => {
  const z = window.__zf;
  const cx = 12.0;
  const cz = -9.6;
  z.teleport(cx, 0, cz);
  const yaw = Math.atan2(-(16.5 - cx), -(-13.6 - cz));
  z.look(yaw, -0.08);
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = true;
});
await sleep(900);
await page.screenshot({ path: `${OUT}/07-blender-menhirs.png` });
console.log('shot 07-blender-menhirs');

// --- 5. Shot 08: Close-range natural aim foraging in the NW Mossy Undergrowth ---
const blueSpot = FORAGE_SPOTS[3]; // bluecap on damp mossy stump @ [-15.8, 0.52, -12.4]
await page.evaluate(([sx, sy, sz]) => {
  const z = window.__zf;
  const cx = sx + 1.55;
  const cz = sz + 1.05;
  z.teleport(cx, 0, cz);
  const dx = sx - cx;
  const dy = sy + 0.16 - 1.45;
  const dz = sz - cz;
  z.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
  const vm = z.viewmodel();
  if (vm?.scene) vm.scene.visible = true;
}, blueSpot.pos);
await sleep(900);
const aimedHint = await page.evaluate(() => document.getElementById('hud-hint')?.textContent ?? '');
console.log('SHOT08 HINT:', JSON.stringify(aimedHint));
await page.screenshot({ path: `${OUT}/08-blender-forage.png` });
console.log('shot 08-blender-forage');

// --- 6. End-to-end aim-based foraging + soft disappearance + brewing verification ---
const gameplay = await page.evaluate(async ([bPos, mPos, cPos]) => {
  const z = window.__zf;
  z.timeScale = 1;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const aimAt = (cx, cz, tx, ty, tz) => {
    z.teleport(cx, 0, cz);
    const dx = tx - cx;
    const dy = ty + 0.16 - 1.45;
    const dz = tz - cz;
    z.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
  };

  // Standing close to Bluecap but looking AWAY: hint must be empty
  z.teleport(bPos[0] + 1.4, 0, bPos[2] + 0.9);
  z.look(0, 0.1);
  await wait(250);
  const hintLookingAway = document.getElementById('hud-hint')?.textContent ?? '';

  // Aim directly at Bluecap (spot 3) and gather
  aimAt(bPos[0] + 1.4, bPos[2] + 0.9, bPos[0], bPos[1], bPos[2]);
  await wait(300);
  const hintAimed = document.getElementById('hud-hint')?.textContent ?? '';
  z.verbs.use();
  await wait(500);
  const picked1 = z.lab.hand;
  const spot3Hidden = z.lab.picked.has(3);

  // Carry to cauldron & pour
  z.teleport(cPos[0], 0, cPos[2] + 1.5);
  z.look(0, -0.2);
  await wait(300);
  z.verbs.use();
  await wait(500);
  const cauldronAfter1 = [...(z.lab.cauldron ?? [])];

  // Aim directly at Moon Dust (spot 2) in the rocky crag and gather
  aimAt(mPos[0] - 1.3, mPos[2] + 0.9, mPos[0], mPos[1], mPos[2]);
  await wait(300);
  z.verbs.use();
  await wait(500);
  const picked2 = z.lab.hand;

  // Carry to cauldron, pour & brew
  z.teleport(cPos[0], 0, cPos[2] + 1.5);
  z.look(0, -0.2);
  await wait(300);
  z.verbs.use();
  await wait(500);
  const cauldronAfter2 = [...(z.lab.cauldron ?? [])];
  z.verbs.brew();
  await wait(800);

  return {
    hintLookingAway,
    hintAimed,
    picked1,
    spot3Hidden,
    cauldronAfter1,
    picked2,
    cauldronAfter2,
    potionsCount: z.lab.potions.size,
  };
}, [FORAGE_SPOTS[3].pos, FORAGE_SPOTS[2].pos, CAULDRON]);

console.log('GAMEPLAY:', JSON.stringify(gameplay));
if (
  gameplay.hintLookingAway !== '' ||
  !gameplay.hintAimed.includes('Bluecap') ||
  gameplay.picked1 !== 'bluecap' ||
  !gameplay.spot3Hidden ||
  gameplay.picked2 !== 'moondust' ||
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
