// Midnight game over, in first person: frames of the spectre sequence (approach, grab, mouth,
// black, game over) in local mode (?midnight=1) and in a relay room (?room=...&midnight=1),
// then one frame strip per mode.
//
//   ZF_DEV=1 PORT=8891 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8891 npx vite --port 5291 --strictPort &
//   node tools/midnight-captures.mjs docs/captures-midnight http://localhost:5291
//
// Each frame freezes the game clock (window.__zf.timeScale = 0) at a beat of the clip, so the
// frames do not depend on the machine's frame rate. ZF_DEV=1 lets ?midnight=1 end a relay night.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-midnight';
const GAME_URL = process.argv[3] ?? 'http://localhost:5291';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const checks = [];
const check = (ok, what) => {
  checks.push(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch({
  headless: !headed,
  channel: process.env.PW_CHANNEL,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });

/** Beats to capture: [file, clip time (s) or a page predicate]. */
const BEATS = [
  ['1-approach', 1.6],
  ['2-grab', 3.7],
  ['3-mouth', 4.45],
];

async function run(mode, url) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${mode} pageerror] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${mode} console] ${m.text().slice(0, 300)}`));
  await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Questor'));
  await page.goto(url);
  await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.() && !document.querySelector('.booting'), null, {
    timeout: 90000,
  });
  // Stand in the clearing looking out to the woods, as a player would at midnight
  await page.evaluate(() => {
    window.__zf.onEnterGame();
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
    window.__zf.teleport(0.5, 0, 6);
    window.__zf.look(Math.PI * 0.85, 0.05);
    window.__zf.armDebugMidnight();
  });
  await page.waitForFunction(() => window.__zf.spectre.t >= 0, null, { timeout: 20000 });
  check(await page.evaluate(() => getComputedStyle(document.getElementById('hud-clock')).display === 'none'), `${mode}: HUD hidden during the sequence`);
  const frames = [];
  for (const [name, at] of BEATS) {
    await page.waitForFunction((t) => window.__zf.spectre.t >= t, at, { timeout: 15000 });
    await page.evaluate(() => (window.__zf.timeScale = 0));
    await sleep(150);
    const file = `${OUT}/${mode}-${name}.png`;
    await page.screenshot({ path: file });
    frames.push(file);
    await page.evaluate(() => (window.__zf.timeScale = 1));
  }
  await page.waitForFunction(() => document.getElementById('fx-midnight').className === 'black', null, { timeout: 15000 });
  await sleep(400);
  frames.push(`${OUT}/${mode}-4-black.png`);
  await page.screenshot({ path: frames.at(-1) });
  await page.waitForFunction(() => document.getElementById('gameover').classList.contains('visible'), null, { timeout: 15000 });
  await sleep(1000);
  frames.push(`${OUT}/${mode}-5-game-over.png`);
  await page.screenshot({ path: frames.at(-1) });
  const text = await page.evaluate(() => document.getElementById('gameover').textContent.replace(/\s+/g, ' ').trim());
  check(/Game Over/.test(text) && /Time/.test(text) && /Stones found/.test(text), `${mode}: game over screen: "${text}"`);
  check(await page.evaluate(() => !!document.querySelector('#gameover [data-action="again"]')), `${mode}: Play again button`);
  // Play again (local): a fresh night, input back, HUD back
  if (mode === 'local') {
    await page.click('#gameover [data-action="again"]');
    await page.waitForFunction(() => !window.__zf.midnight() && !document.getElementById('gameover').classList.contains('visible'), null, { timeout: 10000 });
    check(await page.evaluate(() => !document.body.classList.contains('midnight-seq') && window.__zf.spectre.t < 0 && window.__zf.nightProgress() < 0.5), 'local: Play again starts a new night');
  }
  await page.close();
  return frames;
}

/** One horizontal strip of the frames, scaled down (drawn in the browser, no image tools needed). */
async function strip(frames, file) {
  const page = await ctx.newPage();
  const { readFileSync } = await import('node:fs');
  const imgs = frames.map((f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`);
  await page.setViewportSize({ width: 320 * imgs.length, height: 180 });
  await page.setContent(
    `<body style="margin:0;display:flex;background:#000">${imgs.map((src) => `<img src="${src}" style="width:320px;height:180px">`).join('')}</body>`
  );
  await page.screenshot({ path: file });
  await page.close();
}

const local = await run('local', `${GAME_URL}/?midnight=1`);
await strip(local, `${OUT}/strip-local.png`);
const room = await run('room', `${GAME_URL}/?room=midnight${Date.now() % 100000}&midnight=1`);
await strip(room, `${OUT}/strip-room.png`);

await browser.close();
console.log(`\n${checks.filter((c) => c.startsWith('PASS')).length}/${checks.length} checks passed`);
if (errors.length) console.log(`page errors:\n${errors.join('\n')}`);
process.exit(checks.every((c) => c.startsWith('PASS')) && !errors.length ? 0 : 1);
