// Playwright visual capture & FPS check for cauldron VFX (before / after comparison).
//
// Usage:
//   PORT=8894 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8894 npx vite --port 5294 --strictPort &
//   node tools/cauldron-vfx-captures.mjs docs/captures-cauldron-vfx/after http://localhost:5294 --headed
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { CAULDRON, FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-cauldron-vfx/after';
const GAME_URL = process.argv[3] ?? 'http://localhost:5294';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const metrics = {};

const browser = await chromium.launch({
  headless: !headed,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Alchemist'));

await page.goto(`${GAME_URL}/?room=vfx${Date.now() % 100000}`);
await page.waitForFunction(
  () => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(),
  null,
  { timeout: 60000 }
);
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(3000);

const lookAt = (x, y, z) =>
  page.evaluate(
    ([x, y, z]) => {
      const zf = window.__zf;
      const c = zf.camera.position;
      const dx = x - c.x;
      const dz = z - c.z;
      zf.look(Math.atan2(-dx, -dz), Math.atan2(y - c.y, Math.hypot(dx, dz)));
    },
    [x, y, z]
  );

const standAt = async (x, z, aimY = 1.25) => {
  await page.evaluate(([px, pz]) => window.__zf.teleport(px, 0, pz), [x, z]);
  await sleep(160);
  await lookAt(CAULDRON[0], aimY, CAULDRON[2]);
  await sleep(220);
};

const measureFps = (durationMs = 1500) =>
  page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const times = [];
        const t0 = performance.now();
        let last = t0;
        const step = (now) => {
          const dt = now - last;
          last = now;
          if (dt > 0 && dt < 500) times.push(dt);
          if (now - t0 >= ms) {
            times.sort((a, b) => a - b);
            const avgDt = times.reduce((s, v) => s + v, 0) / Math.max(1, times.length);
            const p95Dt = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] ?? avgDt;
            resolve({
              frames: times.length,
              avgFps: +(1000 / avgDt).toFixed(1),
              p95Ms: +p95Dt.toFixed(2),
            });
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    durationMs
  );

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
};

/** Gather a specific ingredient by id and pour it into the cauldron via the real server. */
async function gatherAndPour(ingredientId) {
  const spot = FORAGE_SPOTS.find((s) => s.id === ingredientId);
  if (!spot) throw new Error(`Unknown ingredient ${ingredientId}`);
  const [sx, , sz] = spot.pos;
  const len = Math.hypot(sx, sz) || 1;
  const px = sx - (sx / len) * 0.9;
  const pz = sz - (sz / len) * 0.9;
  await page.evaluate(([x, z]) => window.__zf.teleport(x, 0, z), [px, pz]);
  await sleep(400);
  await page.evaluate((idx) => window.__zf.net().send({ t: 'take', i: idx }), spot.index);
  await page.waitForFunction(() => !!window.__zf.lab.hand, null, { timeout: 6000 });
  await standAt(0, 1.95, 1.05);
  await sleep(250);
  const prevLen = await page.evaluate(() => window.__zf.lab.cauldron?.length ?? 0);
  await page.evaluate(() => window.__zf.verbs.use());
  await page.waitForFunction((n) => (window.__zf.lab.cauldron?.length ?? 0) > n, prevLen, { timeout: 6000 });
  await sleep(420);
}

// --- 1. IDLE CAULDRON (wide + close-up frame sequence) ---------------------------------------
await standAt(0, 3.6, 1.35);
await sleep(400);
await shot('01-idle-wide');
metrics.idleWide = await measureFps(1500);

await standAt(0, 2.25, 1.18);
await sleep(300);
await shot('02-idle-seq-1');
await sleep(450);
await shot('02-idle-seq-2');
await sleep(450);
await shot('02-idle-seq-3');

// --- 2. BREWING (pour vivid emerald/cyan ingredients -> simmering + bubbles + colored wisps) -
await gatherAndPour('bluecap');
await gatherAndPour('marshfrog');
await gatherAndPour('moonfin');

// Stand at close-up angle overlooking the brew surface, rim, steam & ground glow
await standAt(1.65, 1.75, 1.15);
await sleep(650);
await shot('03-brewing-cyan-seq-1');
await sleep(450);
await shot('03-brewing-cyan-seq-2');
await sleep(450);
await shot('03-brewing-cyan-seq-3');
metrics.brewing = await measureFps(1500);

// Overhead-angled close-up right at the cauldron rim showing popping surface bubbles, ripples & splashes
await standAt(0, 1.32, 0.98);
await sleep(450);
await shot('03b-brewing-surface-bubbles');

// Wide shot while brewing to see steam silhouette, wisps & rim/ground glow in the clearing
await standAt(0, 3.6, 1.35);
await sleep(350);
await shot('04-brewing-wide');

// --- 3. POTION DONE (trigger real brew -> rapid burst frame sequence) ------------------------
await standAt(0, 2.2, 1.22);
await sleep(250);
await page.evaluate(() => window.__zf.verbs.brew());
await sleep(110);
await shot('05-done-seq-1');
await sleep(170);
await shot('05-done-seq-2');
await sleep(220);
await shot('05-done-seq-3');
await sleep(320);
await shot('05-done-seq-4');
metrics.potionDone = await measureFps(1200);

// --- 4. SECOND COLOR BREW (warm crimson + amber honey to prove dynamic potion tinting) -------
await sleep(1200);
await gatherAndPour('crimsonroot');
await gatherAndPour('grovehoney');
await standAt(-1.6, 1.85, 1.18);
await sleep(550);
await shot('06-brewing-amber-crimson');

// Trigger a second burst from a wider vantage so the full burst silhouette & ground flash show
await standAt(0, 3.1, 1.35);
await sleep(250);
await page.evaluate(() => {
  const c = window.__zf.lab.brew.colour.value.getHex();
  window.__zf.vfx.cauldronBrewComplete(c);
});
await sleep(140);
await shot('07-done-wide-peak');
await sleep(220);
await shot('07-done-wide-follow');

await browser.close();

const summary = { metrics, errors };
writeFileSync(`${OUT}/metrics.json`, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
process.exit(errors.length ? 1 : 0);
