// Brew loader (src/brewLoader.js): the vial materializing over the cauldron, then floating.
// Local room, real forage / pour / brew messages; the dev hook { t: 'dev', sealMs } makes new
// brews wait sealMs before they are ready, like a brew transaction on Sepolia.
//   npx vite --port 5191 &  node tools/brew-loader-captures.mjs <outDir> http://localhost:5191
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-brew-loader';
const URL = process.argv[3] ?? 'http://localhost:5191';
const SEAL_MS = Number(process.env.SEAL_MS ?? 6000);
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

const browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
await page.goto(`${URL}/`);
await page.waitForFunction(() => window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true && !!window.__zf?.viewmodel?.(), null, { timeout: 120000 });
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
  window.__zf.onEnterGame();
});
await sleep(2500);

// A second player in the same local room brews; this page only watches (everyone sees the vial)
await page.evaluate(() => {
  const ws = window.__zf.localRoom().connect();
  window.__brewer = (msg) => ws.send(JSON.stringify(msg));
  ws.addEventListener('open', () => window.__brewer({ t: 'hello', name: 'Brewer', hue: 2.2 }));
});
await sleep(300);
const send = (msg) => page.evaluate((m) => window.__brewer(m), msg);
const stand = (x, z, yaw = 0) => send({ t: 'state', p: [x, 0, z], yaw, pitch: 0, anim: 'idle', back: false });
await page.evaluate(() => {
  window.__zf.teleport(0.6, 0, 4.4);
  window.__zf.look(0.1, 0.12);
});

async function brew(spots) {
  for (const i of spots) {
    const s = FORAGE_SPOTS[i];
    await stand(s.pos[0], s.pos[2]);
    await send({ t: 'take', i });
    await stand(-1.6, 0.9, -2.1);
    await send({ t: 'pour' });
  }
  await sleep(600);
  await send({ t: 'brew' });
}
const takeFresh = () =>
  page.evaluate(() => {
    for (const [id, e] of window.__zf.lab.potions) if (e.state.fresh) window.__brewer({ t: 'pick', id });
  });

async function sequence(prefix, times) {
  const t0 = Date.now();
  for (const ms of times) {
    const wait = t0 + ms - Date.now();
    if (wait > 0) await sleep(wait);
    await page.screenshot({ path: `${OUT}/${prefix}-${String(ms).padStart(5, '0')}.png` });
  }
}

// 1. Local room: sealed at once, the minimum materialization then floating
await brew([0, 1]);
await sequence('instant', [0, 300, 700, 1100, 1500, 1800, 2300, 4000]);
const fps = await page.evaluate(async () => {
  const s = [];
  let prev = performance.now();
  await new Promise((res) => {
    const step = (now) => {
      s.push(now - prev);
      prev = now;
      if (s.length >= 90) res();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const t = s.slice(5);
  return +(1000 / (t.reduce((a, b) => a + b, 0) / t.length)).toFixed(1);
});

// 2. Slow seal (Sepolia-like): the fill waits near the top, then completes with a pop
await takeFresh();
await sleep(500);
await send({ t: 'dev', sealMs: SEAL_MS });
await brew([2, 3]);
await sequence('slow', [0, 1500, 3000, SEAL_MS - 500, SEAL_MS + 150, SEAL_MS + 400, SEAL_MS + 900, SEAL_MS + 3000]);

console.log('FPS while floating', fps);
console.log(errors.length ? `ERRORS\n${errors.join('\n')}` : 'no page errors');
await browser.close();
