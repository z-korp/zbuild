// Boot screen (index.html #boot, src/ui/boot.js): a frame sequence of the load in local mode,
// time-to-interactive, the lobby order of ?web3=1 and ?room=, and the error screens.
//   npx vite --port 5195 &  node tools/loading-screen-captures.mjs <outDir> http://localhost:5195
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-loading-screen';
const URL = process.argv[3] ?? 'http://localhost:5195';
const RUNS = Number(process.env.RUNS ?? 3);
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  headless: true,
  channel: process.env.PW_CHANNEL,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
async function open(path, setup) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setup?.(page);
  const t0 = Date.now();
  await page.goto(`${URL}${path}`, { waitUntil: 'commit' });
  return { ctx, page, errors, t0 };
}
const sceneReady = () => window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true && !!window.__zf?.viewmodel?.();
const dismissed = () => !document.body.classList.contains('booting');
const state = (page) =>
  page.evaluate(() => ({
    booting: document.body.classList.contains('booting'),
    boot: !!document.getElementById('boot'),
    failed: document.getElementById('boot')?.classList.contains('failed') ?? false,
    error: document.querySelector('#boot .boot-error h2')?.textContent ?? '',
    status: document.querySelector('#boot .boot-status')?.textContent ?? '',
    lobby: document.body.classList.contains('in-lobby'),
    overlay: !document.getElementById('overlay').classList.contains('hidden'),
  }));

// 1. Frame sequence of a local load: first paint, progress, the fade into the title screen
{
  const { ctx, page, errors, t0 } = await open('/');
  await page.waitForSelector('#boot');
  const shots = [];
  for (let i = 0; ; i++) {
    const at = Date.now() - t0;
    const st = await page.evaluate(() => document.querySelector('#boot .boot-status')?.textContent ?? 'gone').catch(() => '?');
    const file = `${OUT}/local-${String(i).padStart(2, '0')}-${String(at).padStart(5, '0')}ms.png`;
    await page.screenshot({ path: file });
    shots.push(`${at}ms ${st}`);
    if (st === 'gone' || i > 60) break;
    await sleep(120);
  }
  await sleep(400);
  await page.screenshot({ path: `${OUT}/local-zz-game.png` });
  console.log('local sequence:', shots.join(' | '), errors.length ? `errors: ${errors}` : '');
  await ctx.close();
}

// 2. Time to interactive: scene ready (forest + viewmodel) and boot screen gone
const tti = [];
for (let i = 0; i < RUNS; i++) {
  const { ctx, page, t0 } = await open('/');
  // window.__zf exists on the dev server only
  const dev = await page.waitForFunction(() => document.readyState !== 'loading').then(() => page.evaluate(() => !!document.querySelector('script[src="/src/main.js"]')));
  if (dev) await page.waitForFunction(sceneReady, null, { timeout: 120000, polling: 20 });
  const ready = dev ? Date.now() - t0 : null;
  await page.waitForFunction(dismissed, null, { timeout: 120000, polling: 20 });
  tti.push({ sceneReady: ready, bootGone: Date.now() - t0 });
  await ctx.close();
}
console.log('tti:', JSON.stringify(tti));

// 3. Lobby flows: the boot screen first, then the party lobby (?web3=1) or the click-to-play overlay (?room=)
for (const [name, path] of [
  ['web3', '/?web3=1'],
  ['room', '/?room=bootcheck'],
]) {
  const { ctx, page, errors } = await open(path);
  await sleep(150);
  const before = await state(page);
  await page.waitForFunction(dismissed, null, { timeout: 120000 });
  await sleep(900);
  const after = await state(page);
  await page.screenshot({ path: `${OUT}/${name}-after-boot.png` });
  console.log(name, 'before:', JSON.stringify(before), 'after:', JSON.stringify(after), errors.length ? `errors: ${errors}` : '');
  await ctx.close();
}

// 4. Failures: a missing scenery file, a missing required model, no GPU at all
const failures = [
  ['missing-tree', (p) => p.route('**/models/forest/q_pine_3.glb', (r) => r.fulfill({ status: 404, body: '' }))],
  ['missing-character', (p) => p.route('**/models/mushy_33anims.glb*', (r) => r.fulfill({ status: 404, body: '' }))],
  [
    'no-gpu',
    (p) =>
      p.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined });
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
          return /webgl|webgpu/.test(type) ? null : get.call(this, type, ...rest);
        };
      }),
  ],
];
for (const [name, setup] of failures) {
  const { ctx, page } = await open('/', setup);
  await page.waitForFunction(() => document.getElementById('boot')?.classList.contains('failed'), null, { timeout: 60000 }).catch(() => {});
  await page.screenshot({ path: `${OUT}/fail-${name}.png` });
  console.log('fail', name, JSON.stringify(await state(page)));
  await ctx.close();
}
await browser.close();
