// Close-up captures of the cauldron surface bubbles (before / after comparison) + FPS sample.
//
// Usage:
//   PORT=8895 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8895 npx vite --port 5295 --strictPort &
//   node tools/cauldron-bubbles-captures.mjs docs/captures-cauldron-bubbles/after http://localhost:5295 --headed
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { CAULDRON, FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-cauldron-bubbles/after';
const GAME_URL = process.argv[3] ?? 'http://localhost:5295';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const metrics = {};

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3 });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Alchemist'));
await page.goto(`${GAME_URL}/?room=bub${Date.now() % 100000}`);
await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(), null, { timeout: 60000 });
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
  // Hide the HUD hint + crosshair so the close-ups show only the brew
  const s = document.createElement('style');
  s.textContent = '#hud-hint, #crosshair { visibility: hidden !important; }';
  document.head.appendChild(s);
});
await sleep(2500);

const lookAt = (x, y, z) =>
  page.evaluate(([x, y, z]) => {
    const zf = window.__zf;
    const c = zf.camera.position;
    const dx = x - c.x;
    const dz = z - c.z;
    zf.look(Math.atan2(-dx, -dz), Math.atan2(y - c.y, Math.hypot(dx, dz)));
  }, [x, y, z]);

const standAt = async (x, z, aimY) => {
  await page.evaluate(([px, pz]) => window.__zf.teleport(px, 0, pz), [x, z]);
  await sleep(160);
  await lookAt(CAULDRON[0], aimY, CAULDRON[2]);
  await sleep(220);
};

const measureFps = (ms = 2000) =>
  page.evaluate((ms) => new Promise((resolve) => {
    const times = [];
    const t0 = performance.now();
    let last = t0;
    const step = (now) => {
      const dt = now - last;
      last = now;
      if (dt > 0 && dt < 500) times.push(dt);
      if (now - t0 >= ms) {
        times.sort((a, b) => a - b);
        const avg = times.reduce((s, v) => s + v, 0) / Math.max(1, times.length);
        resolve({ frames: times.length, avgFps: +(1000 / avg).toFixed(1), p95Ms: +(times[Math.floor(times.length * 0.95)] ?? avg).toFixed(2) });
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), ms);

// Crop around the cauldron mouth (centre of the frame when aiming at the brew surface)
const clip = { x: 340, y: 150, width: 600, height: 340 };
// Tight macro crop on the brew surface itself
const macro = { x: 470, y: 290, width: 340, height: 120 };
const shotSeq = async (name, n = 4, gap = 260) => {
  for (let i = 1; i <= n; i++) {
    await page.screenshot({ path: `${OUT}/${name}-${i}.png`, clip });
    await page.screenshot({ path: `${OUT}/${name}-${i}-macro.png`, clip: macro });
    await sleep(gap);
  }
};

async function gatherAndPour(id) {
  const spot = FORAGE_SPOTS.find((s) => s.id === id);
  const [sx, , sz] = spot.pos;
  const len = Math.hypot(sx, sz) || 1;
  await page.evaluate(([x, z]) => window.__zf.teleport(x, 0, z), [sx - (sx / len) * 0.9, sz - (sz / len) * 0.9]);
  await sleep(400);
  await page.evaluate((i) => window.__zf.net().send({ t: 'take', i }), spot.index);
  await page.waitForFunction(() => !!window.__zf.lab.hand, null, { timeout: 6000 });
  await standAt(0, 1.95, 1.05);
  await sleep(250);
  const prev = await page.evaluate(() => window.__zf.lab.cauldron?.length ?? 0);
  await page.evaluate(() => window.__zf.verbs.use());
  await page.waitForFunction((n) => (window.__zf.lab.cauldron?.length ?? 0) > n, prev, { timeout: 6000 });
  await sleep(400);
}

const surfaceY = 1.02;
// Idle (empty) cauldron close-up
await standAt(0, 0.98, surfaceY);
await sleep(500);
await shotSeq('01-idle-closeup');

// Brewing cyan
await gatherAndPour('bluecap');
await gatherAndPour('marshfrog');
await gatherAndPour('moonfin');
await standAt(0, 0.98, surfaceY);
await sleep(700);
await shotSeq('02-brewing-cyan-closeup', 6, 180);
metrics.brewingCloseup = await measureFps(2000);

// Wide context frame (full viewport) for FPS sanity
await standAt(0, 3.4, 1.3);
await sleep(400);
await page.screenshot({ path: `${OUT}/03-brewing-wide.png` });
metrics.brewingWide = await measureFps(2000);

// Warm brew colour to prove tinting
// Retint the same brew warm amber (lab.brewTarget drives the colour the brew eases toward)
// (snapshots re-copy brewTarget, so pin it on a short interval)
await page.evaluate(() => setInterval(() => window.__zf.lab.brewTarget.colour.set(0xff8a2a), 30));
await sleep(1500);
await standAt(0.3, 0.95, surfaceY);
await sleep(700);
await shotSeq('04-brewing-warm-closeup', 4, 220);

await browser.close();
writeFileSync(`${OUT}/metrics.json`, JSON.stringify({ metrics, errors }, null, 2));
console.log(JSON.stringify({ metrics, errors }, null, 2));
process.exit(errors.length ? 1 : 0);
