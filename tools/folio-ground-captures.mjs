// Folio-style ground (stone slabs + fallen leaves) vs the painted dirt ground: screenshots at the
// same spots with the `slabs` beauty toggle off and on, plus the median frame time of each.
//   (cd server && PORT=8796 node index.js) &
//   VITE_ROOM_URL=ws://localhost:8796 npx vite --port 5193 &
//   node tools/folio-ground-captures.mjs docs/captures-folio-ground http://localhost:5193 [--headed]
// Chrome runs with vsync and the frame-rate limit off so the numbers are not capped.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-folio-ground';
const GAME_URL = process.argv[3] ?? 'http://localhost:5193';
const headed = process.argv.includes('--headed');
const FRAMES = Number(process.env.FRAMES ?? 240);
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SPOTS = [
  { id: 'clearing', pos: [0, 0, 5.2], yaw: 0.0, pitch: -0.42 },
  { id: 'sw-trail', pos: [-5.6, 0, 5.0], yaw: Math.atan2(-(-11.8 + 5.6), -(12.6 - 5.0)), pitch: -0.32 },
  { id: 'ne-trail', pos: [6.2, 0, -4.4], yaw: Math.atan2(-(13.2 - 6.2), -(-10.5 + 4.4)), pitch: -0.32 },
];
const MODES = [
  { id: 'painted', slabs: false },
  { id: 'folio', slabs: true },
];

const browser = await chromium.launch({
  headless: !headed,
  channel: process.env.PW_CHANNEL, // e.g. chrome, when the bundled Chromium is not installed
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Ground'));

try {
  await page.goto(`${GAME_URL}/?room=folio${Date.now() % 100000}&grass=high`, { waitUntil: 'domcontentloaded', timeout: 120000 });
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

  const env = await page.evaluate(() => ({
    backend: window.__zf.renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL',
    leaves: window.__zf.scene.getObjectByName('path_leaves')?.count ?? 0,
  }));
  console.log('ENV', JSON.stringify(env));

  // Close-up of the densest leaf drift on a trail border, so the litter is judged up close too
  const leafSpot = await page.evaluate(() => {
    const mesh = window.__zf.scene.getObjectByName('path_leaves');
    if (!mesh?.count) return null;
    const a = mesh.instanceMatrix.array;
    const pts = [];
    for (let i = 0; i < mesh.count; i++) pts.push([a[i * 16 + 12], a[i * 16 + 14]]);
    let best = pts[0];
    let bestN = -1;
    for (const p of pts) {
      if (Math.hypot(p[0], p[1]) > 22) continue;
      const n = pts.filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.6).length;
      if (n > bestN) [best, bestN] = [p, n];
    }
    const away = Math.atan2(best[0], best[1]); // stand on the clearing side, looking outwards
    const pos = [best[0] - Math.sin(away) * 2.2, 0, best[1] - Math.cos(away) * 2.2];
    return { id: 'leaf-border', pos, yaw: Math.atan2(-(best[0] - pos[0]), -(best[1] - pos[2])), pitch: -0.62 };
  });
  if (leafSpot) SPOTS.push(leafSpot);

  const rows = [];
  for (const spot of SPOTS) {
    for (const mode of MODES) {
      const row = await page.evaluate(
        async ({ spot, mode, FRAMES }) => {
          const z = window.__zf;
          z.beauty.set('slabs', mode.slabs);
          z.teleport(...spot.pos);
          z.look(spot.yaw, spot.pitch);
          const raf = () => new Promise((r) => requestAnimationFrame(r));
          await new Promise((r) => setTimeout(r, 1500));
          const ms = [];
          let prev = await raf();
          for (let i = 0; i < FRAMES; i++) {
            const now = await raf();
            ms.push(now - prev);
            prev = now;
          }
          ms.sort((a, b) => a - b);
          return { spot: spot.id, mode: mode.id, medianMs: +ms[ms.length >> 1].toFixed(2), p95Ms: +ms[Math.floor(ms.length * 0.95)].toFixed(2) };
        },
        { spot, mode, FRAMES }
      );
      rows.push(row);
      console.log(JSON.stringify(row));
      await page.screenshot({ path: `${OUT}/${spot.id}-${mode.id}.png` });
    }
  }
  writeFileSync(`${OUT}/frames.json`, JSON.stringify({ env, rows, errors }, null, 2));
} finally {
  if (errors.length) console.log('ERRORS', errors.slice(0, 10));
  await browser.close();
}
