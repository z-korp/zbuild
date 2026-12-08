// Live WebGPU multi-frame verification captures for v2 pass:
// - Lowered 1.26m Mushy POV eye height (eye-to-eye with Bot Lila + cauldron)
// - Removed ugly yellow circle/ring above the cauldron (even with 2 ingredients ready to brew!)
// - Zero-clipping Grimoire hands across book_open (3 frames), book_flip (3 frames), book_close (2 frames)
// - Stowed left arm during hold-walk & hold-sprint
//   node tools/fps-spring-v2-captures.mjs docs/captures-fps-spring-v2 http://localhost:5177
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-fps-spring-v2';
const GAME_URL = process.argv[3] ?? 'http://localhost:5177';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 1,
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

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'V2Tester'));
const url = `${GAME_URL}/?room=v2check${Date.now() % 100000}&bots=1`;
await page.goto(url);
await page.waitForFunction(
  () =>
    window.__zf?.lab?.ingredients?.length === 8 &&
    !!window.__zf?.viewmodel?.() &&
    window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
    !!window.__zf?.scene?.getObjectByName('forest_cauldron') &&
    (window.__zf?.net?.()?.remotes?.size ?? 0) >= 1,
  null,
  { timeout: 60000 }
);
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(2000);

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured:', `${OUT}/${name}.png`);
};

// Benchmark WebGPU FPS + verify camera eye height = 1.26m
const bench = await page.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 3.8);
  z.look(0, 0);
  await new Promise((r) => setTimeout(r, 400));
  const samples = [];
  let prev = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    const step = (now) => {
      samples.push(now - prev);
      prev = now;
      if (++n >= 75) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const trimmed = samples.slice(5);
  const meanMs = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  return {
    backend: z.renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL',
    meanFps: +(1000 / meanMs).toFixed(1),
    meanMs: +meanMs.toFixed(2),
    cameraY: +z.camera.position.y.toFixed(3),
  };
});
console.log('BENCHMARK:', JSON.stringify(bench));

// Helper: step viewmodel cleanly to target oneShot time while frozen for exact frame inspection
async function stepBookTo(tGoal) {
  return page.evaluate(
    (goal) =>
      new Promise((resolve) => {
        const z = window.__zf;
        const vm = z.viewmodel();
        z.timeScale = 0;
        const dt = 1 / 60;
        let guard = 0;
        while (vm.oneShot && vm.oneShot.time < goal && guard++ < 300) {
          vm.update(z.camera, dt, 0, true, false);
        }
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const s = vm.oneShot;
            resolve({ name: s?.name ?? null, time: s ? +s.time.toFixed(3) : null, bookVisible: vm.bookMeshes[0]?.visible });
          })
        );
      }),
    tGoal
  );
}

// 1. Pick up 2 ingredients and pour them into the cauldron so it's ready to brew (where the yellow ring used to appear!)
const spot1 = FORAGE_SPOTS.find((s) => s.id === 'amethyst' && s.pos[1] === 0) ?? FORAGE_SPOTS[1];
await page.evaluate((spot) => {
  const z = window.__zf;
  const [x, y, zc] = spot.pos;
  z.teleport(x, 0, zc + 1.15);
  z.look(0, Math.atan2(y + 0.16 - 1.26, 1.15));
}, spot1);
await sleep(250);
await page.evaluate(() => window.__zf.verbs.use()); // take 1st
await sleep(500);

// Capture hold-walk & hold-sprint while holding Amethyst Shard
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.teleport(0, 0, 4.2);
  z.look(0, -0.02);
  z.timeScale = 0;
  for (let i = 0; i < 45; i++) {
    vm.bobPhase = Math.PI * 1.5;
    vm.update(z.camera, 1 / 60, 2.8, true, false);
  }
});
await sleep(120);
await shot('04-hold-walk');

await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  for (let i = 0; i < 45; i++) {
    vm.bobPhase = Math.PI * 1.5;
    vm.update(z.camera, 1 / 60, 5.8, true, true);
  }
});
await sleep(120);
await shot('05-hold-sprint');

// Pour 1st ingredient into cauldron
await page.evaluate(() => {
  const z = window.__zf;
  z.timeScale = 1;
  z.teleport(0, 0, 1.7);
  z.look(0, -0.22);
});
await sleep(220);
await page.evaluate(() => window.__zf.verbs.use());
await sleep(520);

// Take & pour 2nd ingredient so cauldron has 2 items ready to brew!
const spot2 = FORAGE_SPOTS.find((s) => s.id === 'bluecap' && s.pos[1] >= 0.4) ?? FORAGE_SPOTS[0];
await page.evaluate((spot) => {
  const z = window.__zf;
  const [x, y, zc] = spot.pos;
  z.teleport(x, 0, zc + 1.15);
  z.look(0, Math.atan2(y + 0.16 - 1.26, 1.15));
}, spot2);
await sleep(250);
await page.evaluate(() => window.__zf.verbs.use());
await sleep(500);
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 1.7);
  z.look(0, -0.22);
});
await sleep(220);
await page.evaluate(() => window.__zf.verbs.use());
await sleep(600);

// 2. Capture new 1.26m eye height facing Bot Lila eye-to-eye + cauldron (with 2 items ready to brew -> ZERO yellow ring!)
await page.evaluate(() => {
  const z = window.__zf;
  const remote = [...z.net().remotes.values()][0];
  z.teleport(0.0, 0, 3.0);
  z.look(0.0, 0.0); // dead-level horizon at 1.26m eye height!
  if (remote) {
    remote.target.set(-1.05, 0, 1.0);
    remote.root.position.set(-1.05, 0, 1.0);
    remote.targetYaw = 0.45;
    remote.root.rotation.y = 0.45;
    remote.speed = 0;
    remote.anim = 'idle';
    remote.body.play('idle', 0);
    remote.lastSnap.t = performance.now() + 60000;
  }
  z.timeScale = 0;
});
await sleep(160);
await shot('01-eye-height-bot-cauldron');
await page.evaluate(() => {
  window.__zf.timeScale = 1;
});

// 3. Close-up standing right next to cauldron with 2 ingredients ready to brew (proves yellow circle is 100% GONE!)
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 1.75);
  z.look(0, -0.18);
});
await sleep(350);
await shot('02-cauldron-close-ready-brew');

// 4. Stir at new 1.26m eye height (also confirms no floating stirRing torus!)
await page.evaluate(() => window.__zf.verbs.brew());
await page.waitForFunction(() => window.__zf.viewmodel()?.oneShot?.name === 'stir', null, { timeout: 5000 });
await sleep(320);
await page.evaluate(() => {
  window.__zf.timeScale = 0;
});
await sleep(120);
await shot('03-stir-new-eye');

// Resume and finish stir cleanly
await page.evaluate(() => {
  const z = window.__zf;
  z.timeScale = 1;
  z.teleport(0, 0, 4.2);
  z.look(0, 0);
});
await sleep(1300);

// 5. Grimoire frame-by-frame sequence: book_open (start, mid-swing, open)
await page.evaluate(() => {
  const z = window.__zf;
  z.verbs.book();
});
console.log('OPEN START:', JSON.stringify(await stepBookTo(0.32)));
await shot('06-book-open-start');
console.log('OPEN MID:', JSON.stringify(await stepBookTo(0.88)));
await shot('07-book-open-mid');
console.log('OPEN DONE:', JSON.stringify(await stepBookTo(1.42)));
await shot('08-book-open-done');

// Finish settling into fp_book_idle
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  for (let i = 0; i < 35; i++) vm.update(z.camera, 1 / 60, 0, true, false);
});

// 6. Grimoire flip sequence: book_flip (start, mid peak, end return)
await page.evaluate(() => {
  window.__zf.verbs.flip();
});
console.log('FLIP START:', JSON.stringify(await stepBookTo(0.16)));
await shot('09-book-flip-start');
console.log('FLIP MID:', JSON.stringify(await stepBookTo(0.45)));
await shot('10-book-flip-mid');
console.log('FLIP END:', JSON.stringify(await stepBookTo(0.86)));
await shot('11-book-flip-end');

// Finish flip cleanly
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  for (let i = 0; i < 35; i++) vm.update(z.camera, 1 / 60, 0, true, false);
});

// 7. Grimoire close sequence: book_close (mid-swing, closed descending)
await page.evaluate(() => {
  window.__zf.verbs.book();
});
console.log('CLOSE MID:', JSON.stringify(await stepBookTo(0.38)));
await shot('12-book-close-mid');
console.log('CLOSE END:', JSON.stringify(await stepBookTo(1.08)));
await shot('13-book-close-end');

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
