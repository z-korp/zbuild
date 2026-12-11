// Look check for the acid pool, its island and the quest rocks (before/after screenshots).
//   PORT=8891 node server/index.js & VITE_ROOM_URL=ws://127.0.0.1:8891 npx vite --port 5291 --strictPort &
//   node tools/acid-look-captures.mjs <out dir> http://localhost:5291 --headed
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { ACID, QUEST_PIECES } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-acid';
const GAME_URL = process.argv[3] ?? 'http://localhost:5291';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ headless: !process.argv.includes('--headed'), args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', (e) => !/popErrorScope/.test(e.message) && errors.push(e.message));
await page.goto(`${GAME_URL}/?room=look${Date.now() % 100000}`);
await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(), null, { timeout: 60000 });
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
// The boot screen stays up until assets and shader warm-up are done
await page.waitForFunction(() => !document.body.classList.contains('booting'), null, { timeout: 90000 }).catch(() => {});
await sleep(4000);
const view = async (name, [x, y, z], [tx, ty, tz]) => {
  await page.evaluate(
    ([x, y, z, tx, ty, tz]) => {
      const zf = window.__zf;
      zf.teleport(x, y, z);
      zf.timeScale = 0; // hold the pose (rendering goes on)
      zf.camera.position.set(x, y + 1.26, z);
      const dx = tx - x, dz = tz - z;
      zf.look(Math.atan2(-dx, -dz), Math.atan2(ty - (y + 1.26), Math.hypot(dx, dz)));
    },
    [x, y, z, tx, ty, tz]
  );
  await sleep(1200);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await page.evaluate(() => (window.__zf.timeScale = 1));
};
const { x, z } = ACID;
await view('acid-1-from-path', [x + 11, 0, z + 2], [x, 0, z]);
await view('acid-2-shore', [x + 7.6, 0, z - 3], [x, 0.4, z]);
await view('acid-3-island-close', [x + 4, 0.6, z + 1.5], [x, 0.6, z]);
await view('acid-4-high', [x + 7, 4.5, z + 4], [x, 0, z]);
if (!process.argv.includes('--rocks')) {
  await browser.close();
  if (errors.length) console.log(errors.join('\n'));
  console.log('done');
  process.exit(0);
}
const l = QUEST_PIECES.ledge;
await view('rocks-ledge', [l.x - 7, 0, l.z + 3], [l.x, 1.5, l.z]);
const t = QUEST_PIECES.tunnel;
await view('rocks-tunnel', [t.x + 3, 0, t.z - 7], [t.x, 1.2, t.z]);
await browser.close();
if (errors.length) console.log(errors.join('\n'));
console.log('done');
