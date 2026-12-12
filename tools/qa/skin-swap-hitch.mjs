// Frame hitch when a Mushy changes skin (PR #75 QA): the worst frame in the 1.5 s after each swap,
// for a skin worn for the first time (download + upload) and for one swapped back to a moment later
// (kept in src/mushy.js's idle list: a rebind only). Run on a real GPU, with a window:
//
//   ZF_DEV=1 PORT=8897 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8897 npx vite --port 5297 --strictPort &
//   node tools/qa/skin-swap-hitch.mjs http://localhost:5297 [--headless]
//
// Passes when every swap back stays under 50 ms (a 60 FPS frame is 16.7 ms).
import { chromium } from 'playwright';

const GAME_URL = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:5297';
const headless = process.argv.includes('--headless');
const browser = await chromium.launch({
  headless,
  args: headless
    ? ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader']
    : ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => {
  localStorage.setItem('zfusion-skin', 'golden');
  localStorage.setItem('blindbrew-tutorial-seen', '1');
});
await page.goto(`${GAME_URL}/?web3=1`);
await page.waitForFunction(() => !!window.__zf?.viewmodel?.() && window.__zf.lobby, null, { timeout: 180000 });
// The boot screen warms every shader of the world up; cutting it short (as SwiftShader needs) leaves
// pipelines to compile during the measure, which then blames the skins for them
if (headless) await page.evaluate(() => window.bootScreen?.done());
else await page.waitForFunction(() => document.getElementById('boot')?.classList.contains('done') !== false, null, { timeout: 180000 });
await page.click('#party-create');
await page.waitForFunction(() => !!window.__zf.lobby.view?.code, null, { timeout: 20000 });
await page.waitForTimeout(5000);

/** Dress the 4-member lineup in `ids`, then the worst frame (ms) over the next 1.5 s, once shown. */
const swap = (ids) =>
  page.evaluate(
    (ids) =>
      new Promise((done) => {
        const zf = window.__zf;
        let last = performance.now();
        let worst = 0;
        const t0 = last;
        const tick = (now) => {
          worst = Math.max(worst, now - last);
          last = now;
          let shown = 0;
          zf.partyScene.avatars.forEach((a) => a.body.model.traverse((o) => (shown += ids.includes(o.material?.userData?.shownSkin) ? 1 : 0)));
          if (now - t0 < 1500 || shown < ids.length) requestAnimationFrame(tick);
          else done(Math.round(worst));
        };
        // Same names every time: a new name tag would redraw its canvas and count against the swap
        zf.partyScene.sync(
          ids.map((skin, i) => ({ id: 200 + i, name: `Mushy ${i + 1}`, hue: i, skin, ready: true })),
          200,
          200,
        );
        requestAnimationFrame(tick);
      }),
    ids,
  );

const A = ['lava', 'galaxy', 'knight', 'pirate'];
const B = ['robot', 'neon', 'candy', 'bee'];
const C = ['tribal', 'crystal', 'coral', 'cactus'];
/** The worst frame over 1.5 s with nothing changing: what the swaps compare against. */
const still = () =>
  page.evaluate(
    () =>
      new Promise((done) => {
        let last = performance.now();
        let worst = 0;
        const t0 = last;
        const tick = (now) => {
          worst = Math.max(worst, now - last);
          last = now;
          if (now - t0 < 1500) requestAnimationFrame(tick);
          else done(Math.round(worst));
        };
        requestAnimationFrame(tick);
      }),
  );
const rows = [];
rows.push(['no swap', await still()]);
rows.push(['first wear A', await swap(A)]);
rows.push(['first wear B', await swap(B)]);
rows.push(['no swap', await still()]);
rows.push(['swap back A', await swap(A)]);
rows.push(['swap back B', await swap(B)]);
rows.push(['first wear C', await swap(C)]);
rows.push(['swap back A', await swap(A)]);
rows.push(['no swap', await still()]);
const idle = await page.evaluate(() => window.__zf.idleSkinTextures());
for (const [what, ms] of rows) console.log(`${what.padEnd(14)} worst frame ${ms} ms`);
console.log(`idle list: ${idle.join(', ')}`);
const back = rows.filter(([w]) => w.startsWith('swap back')).map(([, ms]) => ms);
const ok = back.every((ms) => ms < 50) && !errors.length;
console.log(`${ok ? 'PASS' : 'FAIL'} swap back worst ${Math.max(...back)} ms${errors.length ? `, errors: ${errors.join(' | ')}` : ''}`);
await browser.close();
process.exit(ok ? 0 : 1);
