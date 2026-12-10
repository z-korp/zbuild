// Scene beauty pass: before/after captures and frame-time benchmark at a few spots.
//   PORT=8811 node server/index.js & VITE_ROOM_URL=ws://127.0.0.1:8811 npx vite --port 5211 &
//   node tools/beauty-captures.mjs docs/captures-beauty http://localhost:5211 [--headed] [--only=spawn,pond]
// Each spot is shot with every effect off, every effect on, and (with --per-effect) one effect
// at a time. Frame times are measured over 180 frames per state with the game frozen.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-beauty';
const GAME_URL = process.argv[3] ?? 'http://localhost:5211';
const headed = process.argv.includes('--headed');
const perEffect = process.argv.includes('--per-effect');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [name, position, yaw, pitch]
const SPOTS = [
  ['spawn', [0, 0, 5.4], 0.0, -0.06],
  ['cauldron', [2.3, 0, 2.6], 0.72, -0.2],
  ['trail', [-5.2, 0, 4.6], 0.95, -0.1],
  ['pond', [-15.6, 0, 21.8], 0.08, -0.3],
].filter(([n]) => !only || only.includes(n));

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--enable-gpu', ...(process.argv.includes('--uncapped') ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [])] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 400)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Beauty'));
await page.goto(`${GAME_URL}/?room=beauty${Date.now() % 100000}&bots=0&fx=all`);
await page.waitForFunction(
  () =>
    window.__zf?.lab?.ingredients?.length === 8 &&
    !!window.__zf?.viewmodel?.() &&
    window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
    !!window.__zf?.scene?.getObjectByName('beauty_glow_mushroom_cap'),
  null,
  { timeout: 90000 }
);
const backend = await page.evaluate(() => (window.__zf.renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2'));
console.log('backend', backend);
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(3000);

async function setState(state) {
  await page.evaluate((st) => {
    const b = window.__zf.beauty;
    for (const k of Object.keys(b.EFFECTS)) b.set(k, st === 'all' || st === k);
  }, state);
  await sleep(700); // pipeline rebuild + compile when the grade toggles
}

async function measure() {
  return page.evaluate(async () => {
    const samples = [];
    let prev = performance.now();
    await new Promise((resolve) => {
      let n = 0;
      const step = (now) => {
        samples.push(now - prev);
        prev = now;
        if (++n >= 180) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    samples.shift();
    samples.sort((a, b) => a - b);
    const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
    return { avg, p95: samples[Math.floor(samples.length * 0.95)], fps: 1000 / avg, calls: window.__zf.renderer.info.render.drawCalls ?? window.__zf.renderer.info.render.calls };
  });
}

const results = [];
const states = ['none', 'all', ...(perEffect ? ['light', 'grade', 'fog', 'rim', 'glow', 'motes', 'reflect'] : [])];
for (const [name, p, yaw, pitch] of SPOTS) {
  await page.evaluate(([p, yaw, pitch]) => {
    window.__zf.teleport(...p);
    window.__zf.look(yaw, pitch);
  }, [p, yaw, pitch]);
  await sleep(1200);
  for (const st of states) {
    await setState(st);
    await page.evaluate(([yaw, pitch]) => window.__zf.look(yaw, pitch), [yaw, pitch]);
    await sleep(500);
    await page.screenshot({ path: `${OUT}/${name}-${st}.png` });
    if (st === 'none' || st === 'all') {
      const m = await measure();
      results.push({ spot: name, state: st, ...m });
      console.log(name, st, `${m.avg.toFixed(2)} ms`, `p95 ${m.p95.toFixed(2)} ms`, `${m.fps.toFixed(1)} fps`);
    }
  }
}
writeFileSync(`${OUT}/bench.json`, JSON.stringify({ backend, results, errors }, null, 2));
if (errors.length) console.log(errors.slice(0, 10).join('\n'));
process.exit(0);
