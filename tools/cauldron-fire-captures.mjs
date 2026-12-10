// Close-up captures of the hearth fire under the cauldron and the steam rising from the brew
// (before / after comparison), a short frame sequence for a GIF, and FPS samples.
//
// Usage:
//   PORT=8895 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8895 npx vite --port 5295 --strictPort &
//   node tools/cauldron-fire-captures.mjs docs/captures-cauldron-fire/after http://localhost:5295 [--headed] [--frames]
// --frames also writes frames/fire-NNN.png and frames/steam-NNN.png (assemble with ffmpeg).
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { CAULDRON, FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-cauldron-fire/after';
const GAME_URL = process.argv[3] ?? 'http://localhost:5295';
const headed = process.argv.includes('--headed');
const frames = process.argv.includes('--frames');
mkdirSync(`${OUT}/frames`, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const metrics = {};

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
  await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Alchemist'));
  await page.goto(`${GAME_URL}/?room=fire${Date.now() % 100000}`);
  await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(), null, { timeout: 60000 });
  await page.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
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
  const shot = (name, clip) => page.screenshot({ path: `${OUT}/${name}.png`, clip });
  const seq = async (name, clip, n, gap) => {
    for (let i = 0; i < n; i++) {
      await page.screenshot({ path: `${OUT}/frames/${name}-${String(i).padStart(3, '0')}.png`, clip });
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

  const fireClip = { x: 290, y: 300, width: 700, height: 420 };
  const steamClip = { x: 340, y: 0, width: 600, height: 560 };

  // 1. Hearth fire close-up (looking down at the pit from the side)
  await standAt(0.4, 1.75, 0.3);
  await sleep(600);
  await shot('01-fire-closeup-1', fireClip);
  await sleep(300);
  await shot('01-fire-closeup-2', fireClip);
  metrics.fireCloseup = await measureFps(2000);
  if (frames) await seq('fire', fireClip, 36, 40);

  // 2. Idle steam over the empty brew
  await standAt(0, 2.6, 1.75);
  await sleep(600);
  await shot('02-steam-idle', steamClip);

  // 3. Brewing steam (cyan brew)
  await gatherAndPour('bluecap');
  await gatherAndPour('marshfrog');
  await gatherAndPour('moonfin');
  await standAt(0, 2.6, 1.75);
  await sleep(900);
  await shot('03-steam-brewing-1', steamClip);
  await sleep(500);
  await shot('03-steam-brewing-2', steamClip);
  metrics.brewingSteam = await measureFps(2000);
  if (frames) await seq('steam', steamClip, 36, 40);

  // 4. Wide frame: fire + cauldron + steam together
  await standAt(0, 3.4, 1.0);
  await sleep(500);
  await page.screenshot({ path: `${OUT}/04-wide.png` });
  metrics.wide = await measureFps(2000);
} finally {
  await browser.close();
}
writeFileSync(`${OUT}/metrics.json`, JSON.stringify({ metrics, errors }, null, 2));
console.log(JSON.stringify({ metrics, errors }, null, 2));
process.exit(errors.length ? 1 : 0);
