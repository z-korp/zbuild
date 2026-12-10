// Path ground captures: screenshots of the dirt trails and the clearing with grass on, plus the
// median frame time at each spot, to compare ground shader changes.
//   (cd server && node index.js) & npx vite --port 5177 &
//   node tools/ground-captures.mjs docs/captures-ground/after http://localhost:5177 [--headed]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-ground';
const GAME_URL = process.argv[3] ?? 'http://localhost:5177';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Standing on a trail and looking along it, pitched down so the ground fills the frame.
const SPOTS = [
  { id: 'clearing', pos: [0, 0, 5.2], yaw: 0.0, pitch: -0.42 },
  { id: 'sw-trail', pos: [-5.6, 0, 5.0], yaw: Math.atan2(-(-11.8 + 5.6), -(12.6 - 5.0)), pitch: -0.32 },
  { id: 'ne-trail', pos: [6.2, 0, -4.4], yaw: Math.atan2(-(13.2 - 6.2), -(-10.5 + 4.4)), pitch: -0.32 },
  { id: 'trail-close', pos: [-7.4, 0, 6.6], yaw: Math.atan2(-(-11.8 + 7.4), -(12.6 - 6.6)), pitch: -0.75 },
];

const browser = await chromium.launch({
  headless: !headed,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Ground'));

try {
  await page.goto(`${GAME_URL}/?room=ground${Date.now() % 100000}&grass=high`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(
    () => window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true && !!window.__zf?.viewmodel?.(),
    null,
    { timeout: 120000 }
  );
  await page.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });
  await sleep(2000);

  const rows = [];
  for (const spot of SPOTS) {
    const row = await page.evaluate(async (spot) => {
      const z = window.__zf;
      z.teleport(...spot.pos);
      z.look(spot.yaw, spot.pitch);
      const raf = () => new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => setTimeout(r, 1500));
      const ms = [];
      let prev = await raf();
      for (let i = 0; i < 180; i++) {
        const now = await raf();
        ms.push(now - prev);
        prev = now;
      }
      ms.sort((a, b) => a - b);
      return { spot: spot.id, medianMs: +ms[ms.length >> 1].toFixed(2) };
    }, spot);
    rows.push(row);
    console.log(JSON.stringify(row));
    await page.screenshot({ path: `${OUT}/${spot.id}.png` });
  }
  writeFileSync(`${OUT}/frames.json`, JSON.stringify({ rows, errors }, null, 2));
} finally {
  if (errors.length) console.log('ERRORS', errors.slice(0, 10));
  await browser.close();
}
