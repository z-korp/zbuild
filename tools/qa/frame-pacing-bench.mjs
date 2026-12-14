// Frame pacing benchmark: frame time distribution (median, p95, p99, max, hitches) while the
// player walks a loop through the clearing, in ?offline=1 local mode and in ?room= relay mode.
// Also samples JS heap growth (allocation pressure) and the main-thread time spent per frame.
//   (cd server && PORT=8797 node index.js) & VITE_ROOM_URL=ws://localhost:8797 npx vite --port 5188 &
//   node tools/qa/frame-pacing-bench.mjs http://localhost:5188 [--vsync-off] [--profile out.cpuprofile]
// Headed Chrome on the real GPU: vsync stays on by default so the numbers match what a player sees.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const GAME_URL = process.argv[2] ?? 'http://localhost:5188';
const vsyncOff = process.argv.includes('--vsync-off');
const profIdx = process.argv.indexOf('--profile');
const PROFILE = profIdx > 0 ? process.argv[profIdx + 1] : null;
const SECONDS = Number(process.env.DURATION ?? 12);
const MODES = (process.env.MODES ?? 'local,room').split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info'];
if (vsyncOff) args.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
const browser = await chromium.launch({ headless: false, args });

const results = {};
for (const mode of MODES) {
  const [W, H, DPR] = (process.env.VIEWPORT ?? '3440,1300,1').split(',').map(Number); // Noé's ultrawide, DPR 1
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Bench'));
  const query = mode === 'room' ? `?room=bench${Date.now() % 100000}` : '?offline=1';
  await page.goto(`${GAME_URL}/${query}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(
    () => window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true && !!window.__zf?.viewmodel?.() && !!window.__zf?.net?.(),
    null,
    { timeout: 120000 }
  );
  await page.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
    window.__zf.onEnterGame();
  });
  // SETUP: optional JS run in the page before measuring (A/B experiments), e.g. SETUP="__zf.grass.setQuality('off')"
  if (process.env.SETUP) await page.evaluate(process.env.SETUP);
  await sleep(4000); // first pipelines compiled

  const cdp = await ctx.newCDPSession(page);
  if (PROFILE) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }
  const row = await page.evaluate(async (SECONDS) => {
    const z = window.__zf;
    z.teleport(0, 0, 5.2);
    z.keys.add('KeyW');
    const ms = [];
    const heap = [];
    const start = performance.now();
    let last = start;
    let yaw = 0;
    const longFrames = [];
    const slow = []; // [ms since start, x, y, z, yaw] of each frame over 20 ms
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) longFrames.push({ d: Math.round(e.duration), block: Math.round(e.blockingDuration ?? 0), scripts: (e.scripts ?? []).slice(0, 3).map((s) => `${s.invoker ?? ''} ${s.sourceFunctionName ?? ''} ${Math.round(s.duration)}`) });
    });
    try {
      obs.observe({ type: 'long-animation-frame', buffered: false });
    } catch {}
    let gcDrops = 0;
    let prevHeap = performance.memory?.usedJSHeapSize ?? 0;
    let allocated = 0;
    await new Promise((resolve) => {
      const tick = (t) => {
        ms.push(t - last);
        if (t - last > 20) slow.push([+(t - start).toFixed(0), ...['x', 'y', 'z'].map((k) => +z.player.position[k].toFixed(1)), +yaw.toFixed(2)]);
        last = t;
        yaw += 0.006; // walk a wide loop through the clearing and the trees
        z.camera.rotation.y = yaw;
        const h = performance.memory?.usedJSHeapSize ?? 0;
        if (h < prevHeap) gcDrops++;
        else allocated += h - prevHeap;
        prevHeap = h;
        heap.push(h);
        if (t - start < SECONDS * 1000) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    obs.disconnect();
    z.keys.delete('KeyW');
    ms.shift();
    const s = [...ms].sort((a, b) => a - b);
    const q = (p) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2);
    const median = q(0.5);
    const info = z.renderer.info;
    return {
      frames: ms.length,
      fps: +(1000 / (ms.reduce((a, b) => a + b, 0) / ms.length)).toFixed(1),
      medianMs: median,
      p95Ms: q(0.95),
      p99Ms: q(0.99),
      maxMs: +s[s.length - 1].toFixed(1),
      over20ms: ms.filter((m) => m > 20).length,
      over1_5xMedian: ms.filter((m) => m > median * 1.5).length,
      worst: [...ms].map((m, i) => [i, +m.toFixed(1)]).sort((a, b) => b[1] - a[1]).slice(0, 8),
      heapMBperSec: +(allocated / 1e6 / SECONDS).toFixed(2),
      heapDrops: gcDrops,
      drawCalls: info.render.drawCalls,
      triangles: info.render.triangles,
      pixelRatio: z.renderer.getPixelRatio(),
      longFrames: longFrames.slice(0, 12),
      remotes: z.net()?.remotes?.size ?? 0,
      slowAt: slow.slice(0, 12),
    };
  }, SECONDS);
  if (PROFILE) {
    const { profile } = await cdp.send('Profiler.stop');
    writeFileSync(PROFILE.replace('.cpuprofile', `-${mode}.cpuprofile`), JSON.stringify(profile));
  }
  results[mode] = row;
  console.log(mode, JSON.stringify(row));
  await ctx.close();
}
await browser.close();
writeFileSync(process.env.OUT ?? '/dev/stdout', JSON.stringify(results, null, 2) + '\n');
