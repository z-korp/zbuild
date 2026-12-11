// The spectre's approach over the night, then its arrival at midnight: frames at several night
// clock times from the spawn looking north, local (?clock=40x) and in a relay room, with a strip.
//
//   ZF_DEV=1 PORT=8891 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8891 npx vite --port 5291 --strictPort &
//   node tools/spectre-approach-captures.mjs docs/captures-spectre-approach http://localhost:5291
//
// ?clock=40x makes the night 16.5 s long (a relay accepts it only with ZF_DEV=1).
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-spectre-approach';
const GAME_URL = process.argv[3] ?? 'http://localhost:5291';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const checks = [];
const check = (ok, what) => {
  checks.push(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch({
  headless: !process.argv.includes('--headed'),
  channel: process.env.PW_CHANNEL,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });

/** Night clock times to capture (progress 0..1, shown as 22:00..00:00). */
const TIMES = [0.03, 0.3, 0.55, 0.8, 0.95];

async function run(mode, url) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${mode} pageerror] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${mode} console] ${m.text().slice(0, 300)}`));
  await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Questor'));
  await page.goto(url);
  await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.() && !document.querySelector('.booting'), null, {
    timeout: 90000,
  });
  await page.evaluate(() => {
    window.__zf.onEnterGame();
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });
  const frames = [];
  const seen = [];
  for (const at of TIMES) {
    await page.waitForFunction((t) => window.__zf.nightProgress() >= t, at, { timeout: 60000 });
    // The spawn, looking north past the portal
    await page.evaluate(() => {
      window.__zf.teleport(0, 0, 5);
      window.__zf.look(0, 0.22);
    });
    await sleep(120);
    seen.push(await page.evaluate(() => window.__zf.spectre.root.position.toArray().map((v) => +v.toFixed(1))));
    const file = `${OUT}/${mode}-${String(Math.round(at * 100)).padStart(2, '0')}.png`;
    await page.screenshot({ path: file });
    frames.push(file);
  }
  const dist = seen.map(([x, , z]) => Math.hypot(x, z));
  check(dist.every((d, i) => i === 0 || d < dist[i - 1]), `${mode}: the spectre comes closer as the clock runs (${dist.map((d) => d.toFixed(0)).join(' > ')} m)`);
  await page.waitForFunction(() => window.__zf.spectre.t >= 1.1, null, { timeout: 30000 });
  frames.push(`${OUT}/${mode}-midnight.png`);
  await page.screenshot({ path: frames.at(-1) });
  await page.waitForFunction(() => window.__zf.spectre.t >= 3.7, null, { timeout: 15000 });
  frames.push(`${OUT}/${mode}-grab.png`);
  await page.screenshot({ path: frames.at(-1) });
  await page.waitForFunction(() => document.getElementById('gameover').classList.contains('visible'), null, { timeout: 15000 });
  check(true, `${mode}: midnight ends in the game over`);
  await page.close();
  return { frames, seen };
}

async function strip(frames, file) {
  const page = await ctx.newPage();
  const imgs = frames.map((f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`);
  await page.setViewportSize({ width: 320 * imgs.length, height: 180 });
  await page.setContent(`<body style="margin:0;display:flex;background:#000">${imgs.map((src) => `<img src="${src}" style="width:320px;height:180px">`).join('')}</body>`);
  await page.screenshot({ path: file });
  await page.close();
}

const local = await run('local', `${GAME_URL}/?clock=40x`);
await strip(local.frames, `${OUT}/strip-local.png`);
const room = `midnight${Date.now() % 100000}`;
const a = await run('room', `${GAME_URL}/?room=${room}&clock=40x`);
await strip(a.frames, `${OUT}/strip-room.png`);

await browser.close();
console.log(`\n${checks.filter((c) => c.startsWith('PASS')).length}/${checks.length} checks passed`);
if (errors.length) console.log(`page errors:\n${errors.join('\n')}`);
process.exit(checks.every((c) => c.startsWith('PASS')) && !errors.length ? 0 : 1);
