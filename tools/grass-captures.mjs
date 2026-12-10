// Grass field benchmark: FPS, frame time, draw calls and triangles with grass off / low / high
// at the same camera spots, plus a screenshot of each.
//   (cd server && node index.js) & npx vite --port 5177 &
//   node tools/grass-captures.mjs docs/captures-grass http://localhost:5177 [--headed]
// Chrome runs with vsync and the frame-rate limit off so the numbers are not capped at 60/120.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { POND } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-grass';
const GAME_URL = process.argv[3] ?? 'http://localhost:5177';
const headed = process.argv.includes('--headed');
const FRAMES = Number(process.env.FRAMES ?? 240);
const PASSES = Number(process.env.PASSES ?? 2); // full sweeps, averaged
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SPOTS = [
  { id: 'spawn', pos: [0, 0, 5.2], yaw: 0, pitch: -0.08 },
  { id: 'cauldron', pos: [0.4, 0, -4.6], yaw: Math.PI - 0.1, pitch: -0.18 },
  {
    id: 'marsh-trail',
    pos: [-8.6, 0, 8.2],
    yaw: Math.atan2(-(POND.x + 8.6), -(POND.z - 8.2)),
    pitch: -0.12,
  },
];
const QUALITIES = ['off', 'low', 'high'];

const browser = await chromium.launch({
  headless: !headed,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Bench'));
await page.goto(`${GAME_URL}/?room=grass${Date.now() % 100000}&grass=high&gputime=1`, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForFunction(
  () => window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true && !!window.__zf?.viewmodel?.(),
  null,
  { timeout: 90000 }
);
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(3000);

const env = await page.evaluate(() => ({
  backend: window.__zf.renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL',
  gpuTimestamps: !!window.__zf.renderer.backend?.trackTimestamp,
  pixelRatio: window.__zf.renderer.getPixelRatio(),
  grass: window.__zf.grass.stats(),
}));
console.log('ENV', JSON.stringify(env));

const rows = [];
for (let pass = 0; pass < PASSES; pass++) {
for (const spot of SPOTS) {
  for (const q of QUALITIES) {
    const row = await page.evaluate(
      async ({ spot, q, FRAMES }) => {
        const z = window.__zf;
        z.grass.setQuality(q);
        z.teleport(...spot.pos);
        z.look(spot.yaw, spot.pitch);
        const raf = () => new Promise((r) => requestAnimationFrame(r));
        await new Promise((r) => setTimeout(r, 1500)); // pipelines compiled, caches warm
        const info = z.renderer.info;
        info.autoReset = false;
        await raf();
        info.reset();
        const ms = [];
        let calls = 0;
        let tris = 0;

        let prev = performance.now();
        for (let i = 0; i < FRAMES; i++) {
          const now = await raf();
          ms.push(now - prev);
          prev = now;
          calls += info.render.drawCalls;
          tris += info.render.triangles;
          info.reset();
        }
        info.autoReset = true;
        // GPU time per frame from timestamp queries, in its own loop so the awaits do not
        // distort the frame times above.
        // resolveTimestampsAsync returns the GPU time of every pass since the previous resolve,
        // which can span several frames while it is pending: divide by the frames counted.
        let gpuMs = null;
        if (z.renderer.backend?.trackTimestamp) {
          let frames = 0;
          let counting = true;
          const tick = () => {
            frames++;
            if (counting) requestAnimationFrame(tick);
          };
          await z.renderer.resolveTimestampsAsync('render');
          requestAnimationFrame(tick);
          let total = 0;
          const start = frames;
          for (let i = 0; i < 60; i++) {
            await raf();
            total += (await z.renderer.resolveTimestampsAsync('render')) || 0;
          }
          await raf();
          total += (await z.renderer.resolveTimestampsAsync('render')) || 0;
          counting = false;
          gpuMs = total / Math.max(1, frames - start);
        }
        const s = ms.slice(10).sort((a, b) => a - b);
        const mean = s[Math.floor(s.length / 2)]; // median: robust to OS hiccups
        return {
          gpuMs: gpuMs === null ? null : +gpuMs.toFixed(2),
          spot: spot.id,
          grass: q,
          fps: +(1000 / mean).toFixed(1),
          medianMs: +mean.toFixed(2),
          p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(2),
          drawCalls: Math.round(calls / FRAMES),
          triangles: Math.round(tris / FRAMES),
        };
      },
      { spot, q, FRAMES }
    );
    rows.push(row);
    console.log(JSON.stringify(row));
    if (pass === PASSES - 1) await page.screenshot({ path: `${OUT}/${spot.id}-${q}.png` });
  }
}
}

// Average the passes per spot and quality, print a markdown table.
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const table = [];
for (const spot of SPOTS) {
  for (const q of QUALITIES) {
    const r = rows.filter((x) => x.spot === spot.id && x.grass === q);
    table.push({
      spot: spot.id,
      grass: q,
      fps: +avg(r.map((x) => x.fps)).toFixed(0),
      medianMs: +avg(r.map((x) => x.medianMs)).toFixed(2),
      p95Ms: +avg(r.map((x) => x.p95Ms)).toFixed(2),
      gpuMs: r[0].gpuMs === null ? null : +avg(r.map((x) => x.gpuMs)).toFixed(2),
      drawCalls: r[0].drawCalls,
      triangles: r[0].triangles,
    });
  }
}
console.log('\n| spot | grass | FPS | frame ms (median) | p95 ms | GPU ms | draw calls | triangles |');
console.log('|---|---|---|---|---|---|---|---|');
for (const t of table) {
  console.log(`| ${t.spot} | ${t.grass} | ${t.fps} | ${t.medianMs} | ${t.p95Ms} | ${t.gpuMs ?? 'n/a'} | ${t.drawCalls} | ${t.triangles.toLocaleString('en')} |`);
}

writeFileSync(`${OUT}/bench.json`, JSON.stringify({ env, frames: FRAMES, passes: PASSES, table, rows, errors }, null, 2));
if (errors.length) console.log('ERRORS', errors.slice(0, 10));
await browser.close();
