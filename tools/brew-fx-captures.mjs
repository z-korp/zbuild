// "Potion taking effect" build-up (src/brewFx.js): frame sequences of the build-up and the pop,
// first person and seen by a second player, plus FPS while idle and during a build-up.
//   local mode (in-browser room):  npx vite --port 5191
//   two players over a dev relay:  (cd server && PORT=8797 ZF_DEV=1 node index.js) &
//                                  VITE_ROOM_URL=ws://localhost:8797 npx vite --port 5192
//   node tools/brew-fx-captures.mjs <outDir> http://localhost:5191 http://localhost:5192
// The drink is the dev hook { t: 'dev', fx, delayMs }: 'drinking' at once, 'drank' after delayMs
// (0 = a local room's instant answer, ~15000 = a Sepolia drink), through the real client path.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-brew-fx';
const LOCAL_URL = process.argv[3] ?? 'http://localhost:5191';
const RELAY_URL = process.argv[4] ?? 'http://localhost:5192';
const SLOW_MS = Number(process.env.SLOW_MS ?? 8000);
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});

async function open(url, name, viewport = { width: 960, height: 540 }) {
  // VIDEO=1: also record each page as a webm (OUT/video/)
  const recordVideo = process.env.VIDEO ? { dir: `${OUT}/video/${name}`, size: viewport } : undefined;
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, recordVideo });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${name}] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${name} console] ${m.text().slice(0, 200)}`));
  await page.addInitScript((n) => localStorage.setItem('zfusion-name', n), name);
  await page.goto(url);
  return page;
}
const ready = (page, remotes = 0) =>
  page.waitForFunction(
    (r) =>
      window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
      !!window.__zf?.viewmodel?.() &&
      (window.__zf?.net?.()?.remotes?.size ?? -1) >= r,
    remotes,
    { timeout: 120000 }
  );
const enter = (page) =>
  page.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
    window.__zf.onEnterGame();
  });

/** Mean FPS over `frames` animation frames. */
const fps = (page, frames = 90) =>
  page.evaluate(async (frames) => {
    const s = [];
    let prev = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        s.push(now - prev);
        prev = now;
        if (s.length >= frames) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const t = s.slice(5).sort((a, b) => a - b);
    const mean = t.reduce((a, b) => a + b, 0) / t.length;
    return { fps: +(1000 / mean).toFixed(1), p95ms: +t[Math.floor(t.length * 0.95)].toFixed(2) };
  }, frames);

const drink = (page, fx, delayMs) => page.evaluate(({ fx, delayMs }) => window.__zf.net().send({ t: 'dev', fx, delayMs }), { fx, delayMs });

/** Screenshots at the given times (ms after t0) into OUT/<prefix>-<ms>.png. */
async function sequence(pages, times) {
  const t0 = Date.now();
  for (const at of times) {
    const wait = t0 + at - Date.now();
    if (wait > 0) await sleep(wait);
    await Promise.all(pages.map(([p, prefix]) => p.screenshot({ path: `${OUT}/${prefix}-${String(at).padStart(5, '0')}.png` })));
  }
}

const results = {};

// --- 1. Local mode, first person ------------------------------------------------------------
{
  const page = await open(`${LOCAL_URL}/`, 'Solo');
  await ready(page);
  await enter(page);
  await page.evaluate(() => {
    window.__zf.teleport(0, 0, 5.2);
    window.__zf.look(0, -0.12);
  });
  await sleep(3000);
  results.localIdle = await fps(page);
  // Instant local answer: the minimum build-up, then the pop (giant)
  await drink(page, { scale: 1.6, gravity: 1, speed: 1 }, 0);
  await sequence([[page, 'pov-local-instant']], [0, 300, 600, 850, 950, 1100, 1400, 1800]);
  await sleep(1500);
  await page.evaluate(() => window.__zf.net().send({ t: 'dev', fx: { scale: 1, gravity: 1, speed: 1 } }));
  await sleep(1200);
  // A slow (Sepolia-like) drink: build-up, FPS in the middle of it, pop (low gravity)
  await drink(page, { scale: 1, gravity: 0.45, speed: 1 }, SLOW_MS);
  const slow = [0, 1000, 2500, 4500, SLOW_MS - 600, SLOW_MS + 60, SLOW_MS + 200, SLOW_MS + 600];
  const measure = (async () => {
    await sleep(3000);
    results.localBuildUp = await fps(page);
  })();
  await sequence([[page, 'pov-local-slow']], slow);
  await measure;
  await page.context().close();
}

// --- 2. Two players over the dev relay: the drinker's view and a second player's -----------
{
  const room = `brew${Date.now() % 100000}`;
  const a = await open(`${RELAY_URL}/?room=${room}`, 'Alice');
  const b = await open(`${RELAY_URL}/?room=${room}`, 'Bob');
  await Promise.all([ready(a, 1), ready(b, 1)]);
  await Promise.all([enter(a), enter(b)]);
  // Alice at the clearing facing Bob, Bob 2.3 m away looking at her
  await a.evaluate(() => {
    window.__zf.teleport(0, 0, 3.2);
    window.__zf.look(Math.PI, -0.1);
  });
  await b.evaluate(() => {
    window.__zf.teleport(0.5, 0, 5.4);
    window.__zf.look(0.2, -0.2);
  });
  await sleep(3000);
  results.observerIdle = await fps(b);
  await drink(a, { scale: 1.6, gravity: 1, speed: 1 }, SLOW_MS);
  const measure = (async () => {
    await sleep(3000);
    results.observerBuildUp = await fps(b);
  })();
  await sequence(
    [
      [a, 'pov-relay'],
      [b, 'observer'],
    ],
    [0, 1000, 2500, 4500, SLOW_MS - 600, SLOW_MS + 60, SLOW_MS + 200, SLOW_MS + 600]
  );
  await measure;
  await sleep(1500);
  await a.context().close();
  await b.context().close();
}

console.log('FPS', JSON.stringify(results));
console.log(errors.length ? `ERRORS\n${errors.join('\n')}` : 'no page errors');
await browser.close();
