// Scene beauty captures: fixed camera shots of the lab for visual review.
//   npm run dev & (cd server && npm start) &
//   node tools/scene-captures.mjs [out dir] [game url] [--headed]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { PEDESTALS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-pc-scene';
const GAME_URL = process.argv[3] ?? 'http://localhost:5173';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('[console]', m.text().slice(0, 300)));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Shots'));
await page.goto(`${GAME_URL}/?room=shots${Date.now() % 100000}`);
await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8, null, { timeout: 60000 });
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(6000); // models stream in

// [label, position (feet), yaw, pitch, hideHands]
const SHOTS = [
  ['01-lab-wide', [0, 0, 10.4], 0, -0.1],
  ['02-cauldron-pov', [0, 0, 7.4], 0, -0.42],
  ['03-pedestal-closeup-sunlit', [-3.05, 0, 3.35], 2.45, -0.5, true],
  ['04-pedestal-closeup-shadow-side', [3.0, 0, 6.0], -0.85, -0.55, true],
  ['05-acid-pit', [0, 0, 2.2], 0, -0.45],
  ['06-acid-pit-side', [-1.6, 0, 0.75], -0.7, -0.42, true],
  ['07-portal', [0, 1.7, -16.6], 0, 0.08],
  ['08-ledge-and-tunnel', [0, 0, 1.6], 0, 0.05],
  ['09-west-worktable', [-1.2, 0, 2.6], 1.9, -0.35, true],
  ['10-back-door', [0, 0, 3.5], Math.PI, -0.05],
];

// Close-up of the Moon Dust pot on its fluted pedestal, seen from the side away from the sun
const moon = await page.evaluate(() => window.__zf.lab.ingredients.findIndex((i) => i.id === 'moondust'));
if (moon >= 0) {
  const [px, , pz] = PEDESTALS[moon];
  const side = px > 0 ? -1 : 1; // toward the hall centre
  const cam = [px + side * 1.0, 0, pz - 0.85];
  const yaw = Math.atan2(-(px - cam[0]), -(pz - cam[2]));
  SHOTS.push(['11-moondust-pot-on-fluted-pedestal', cam, yaw, -0.62, true]);
}

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
for (const [label, pos, yaw, pitch, hideHands] of SHOTS) {
  if (only && !label.includes(only)) continue;
  await page.evaluate(
    ([p, y, pi, hide]) => {
      const z = window.__zf;
      z.teleport(...p);
      z.look(y, pi);
      const vm = z.viewmodel();
      if (vm?.scene) vm.scene.visible = !hide;
    },
    [pos, yaw, pitch, !!hideHands]
  );
  await sleep(900);
  await page.screenshot({ path: `${OUT}/${label}.png` });
  console.log('shot', label);
}
await browser.close();
