// POV captures of the lab models in game (src/assets.js): lab, cauldron, obstacles, brewing.
//
//   npm run dev & (cd server && npm start) &
//   node tools/asset-captures.mjs docs/captures-assets http://localhost:5173

import { chromium } from 'playwright';
const OUT = process.argv[2] ?? 'docs/captures-assets';
const URL = process.argv[3] ?? 'http://localhost:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log('[console]', m.text().slice(0, 200)));
await page.goto(`${URL}/?room=assets${Date.now() % 1e5}`);
await page.waitForFunction(() => window.__zf?.net()?.id != null && window.__zf.lab.ingredients.length === 8, null, { timeout: 30000 });
await page.evaluate(() => { document.getElementById('overlay').classList.add('hidden'); window.__zf.scripted = true; });
await sleep(4000);
console.log('assets in scene:', await page.evaluate(() => { let n = 0; window.__zf.lab.scene.traverse((o) => o.name?.startsWith('asset:') && n++); return n; }));
const shots = [
  ['spawn-lab', [0, 0, 10.5], 0, -0.15],
  ['cauldron', [0, 0, 7.6], 0, -0.45],
  ['pedestals-west', [-1.5, 0, 8.5], 2.1, -0.25],
  ['back-wall-door', [0, 0, 6], Math.PI, 0.05],
  ['pit-and-table', [0, 0, 4], 0.25, -0.1],
  ['ledge-tunnel', [0, 0, 1.3], 0, 0.05],
  ['tunnel-close', [0, 1.7, -10.5], 0, -0.05],
  ['exit', [0, 1.7, -16.5], 0, 0.1],
  ['pit-close', [0, 0, 1.0], 0, -0.5],
  ['cauldron-top', [0, 1.4, 6.9], 0, -0.75],
  ['ingredients-east', [1.6, 0, 6], -1.75, -0.35],
];
for (const [name, p, yaw, pitch] of shots) {
  await page.evaluate(([p, y, pi]) => { window.__zf.teleport(...p); window.__zf.look(y, pi); }, [p, yaw, pitch]);
  await sleep(700);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}
// Brew: take two ingredients, pour them, brew (stir), then pick the potion up
const z = (f) => page.evaluate(f);
for (const [i, px, pz] of [[0, -3.0, 2], [4, 3.0, 2]]) {
  await page.evaluate(([x, zz]) => { window.__zf.teleport(x, 0, zz); }, [px, pz]);
  await sleep(300);
  await z(() => window.__zf.verbs.use());
  await sleep(1200);
  await page.screenshot({ path: `${OUT}/hold-ingredient-${i}.png` });
  await z(() => { window.__zf.teleport(0, 0, 7.3); window.__zf.look(0, -0.5); });
  await sleep(300);
  await z(() => window.__zf.verbs.use());
  await sleep(1200);
}
await page.screenshot({ path: `${OUT}/brew-coloured.png` });
await z(() => window.__zf.verbs.brew());
await sleep(700);
await page.screenshot({ path: `${OUT}/stir.png` });
await sleep(3000);
await z(() => window.__zf.verbs.use());
await sleep(1500);
await page.screenshot({ path: `${OUT}/hold-potion.png` });
console.log('verbs', await page.evaluate(() => Object.keys(window.__zf.verbs)));
await browser.close();
