// Captures all UI screens & HUD states for Blind Brew before/after comparison:
//   01-title-lobby.png   — initial title / lobby overlay over live moonlit clearing
//   02-hud-clearing.png  — in-game HUD (clock, seal, players, satchel, held item, cauldron hint, chat)
//   03-hud-effect.png    — active potion effect + carrying portal stone + late-night warning banner
//   04-pause.png         — pause screen (unlocked mid-game)
//   05-victory.png       — victory + unsealed grimoire reveal
//   06-game-over.png     — midnight game over + unsealed grimoire reveal
//
// Usage:
//   ZF_DEV=1 PORT=8894 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8894 npx vite --port 5294 --strictPort &
//   node tools/ui-captures.mjs docs/ui-direction/before http://localhost:5294
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { STONE_SPOTS, PORTAL, CAULDRON } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/ui-direction/after';
const GAME_URL = process.argv[3] ?? 'http://localhost:5294';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const browser = await chromium.launch({
  channel: 'chrome',
  headless: !headed,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Mushy'));

const shot = async (name) => {
  await sleep(300);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`saved ${OUT}/${name}.png`);
};

const dev = (msg) => page.evaluate((m) => window.__zf.net().send({ t: 'dev', ...m }), msg);

const lookAt = (x, y, z) =>
  page.evaluate(
    ([x, y, z]) => {
      const zf = window.__zf;
      const c = zf.camera.position;
      const dx = x - c.x;
      const dz = z - c.z;
      zf.look(Math.atan2(-dx, -dz), Math.atan2(y - c.y, Math.hypot(dx, dz)));
    },
    [x, y, z]
  );

async function open(room, hideOverlay = true) {
  await page.goto(`${GAME_URL}/?room=${room}`);
  await page.waitForFunction(
    () => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.() && window.__zf.quest.stones.length === 3,
    null,
    { timeout: 60000 }
  );
  await sleep(2200);
  if (hideOverlay) {
    await page.evaluate(() => {
      document.getElementById('overlay')?.classList.add('hidden');
      window.__zf.scripted = true;
    });
    await sleep(400);
  }
}

async function gatherSpot(idx) {
  await page.evaluate((i) => {
    const zf = window.__zf;
    const entry = zf.lab.forageItems[i];
    if (!entry) return;
    const [x, y, z] = entry.spot.pos;
    zf.teleport(x, Math.max(0, y - 0.1), z + 1.1);
  }, idx);
  await sleep(200);
  await page.evaluate((i) => window.__zf.net().send({ t: 'take', i }), idx);
  await sleep(250);
}

async function pourAtCauldron() {
  await page.evaluate(([cx, , cz]) => window.__zf.teleport(cx, 0, cz + 1.6), CAULDRON);
  await sleep(200);
  await page.evaluate(() => window.__zf.net().send({ t: 'pour' }));
  await sleep(250);
}

const room1 = `ui${Date.now() % 100000}`;

// 1. Title / Lobby screen over live moonlit forest
await open(room1, false);
await page.evaluate(() => {
  window.__zf.teleport(0, 0, 5.2);
  window.__zf.look(0, 0.12);
});
await sleep(500);
await shot('01-title-lobby');

// Enter game
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
  if (typeof window.__zf.onEnterGame === 'function') window.__zf.onEnterGame();
});
await sleep(400);

// 2. Clearing HUD: brew 2 potions into satchel, pour 1 ingredient in cauldron, hold 1 ingredient, chat message
await gatherSpot(0);
await pourAtCauldron();
await gatherSpot(1);
await pourAtCauldron();
await page.evaluate(() => window.__zf.net().send({ t: 'brew' }));
await sleep(1600);
await page.evaluate(() => {
  const zf = window.__zf;
  const firstPotion = [...zf.lab.potions.keys()][0];
  if (firstPotion !== undefined) zf.net().send({ t: 'pick', id: firstPotion });
});
await sleep(400);
await gatherSpot(2);
await pourAtCauldron();
await gatherSpot(3);
await pourAtCauldron();
await page.evaluate(() => window.__zf.net().send({ t: 'brew' }));
await sleep(1600);
await page.evaluate(() => {
  const zf = window.__zf;
  const nextPotion = [...zf.lab.potions.keys()][0];
  if (nextPotion !== undefined) zf.net().send({ t: 'pick', id: nextPotion });
});
await sleep(400);
// Leave 2 ingredients in cauldron + hold 1 in hand so cauldron brew hint + held item + 2 satchel slots all show
await gatherSpot(4);
await pourAtCauldron();
await gatherSpot(5);
await pourAtCauldron();
await gatherSpot(6);
await page.evaluate(([cx, , cz]) => {
  const zf = window.__zf;
  zf.net().send({ t: 'chat', text: 'Bluecap + Crimson Root gave me a huge leap!' });
  zf.teleport(cx + 0.4, 0, cz + 2.1);
  zf.look(0.14, 0.04);
}, CAULDRON);
await sleep(500);
await shot('02-hud-clearing');

// 3. Active effect + carrying stone + late night warning banner
await page.evaluate(() => window.__zf.net().send({ t: 'discard' }));
await sleep(250);
await dev({ fx: { scale: 1, gravity: 0.7, speed: 2.2 } });
await dev({ nightLeft: 48000 });
await sleep(400);
const s0 = STONE_SPOTS[0].stone;
await page.evaluate(([x, z, h]) => {
  window.__zf.teleport(x + 0.75, h, z);
}, [s0[0], s0[2], STONE_SPOTS[0].height]);
await sleep(300);
await lookAt(s0[0], s0[1] + 0.25, s0[2]);
await sleep(250);
await page.evaluate(() => window.__zf.verbs.use());
await sleep(700);
await page.evaluate(() => window.__zf.look(-Math.PI / 2, -0.02));
await sleep(400);
await shot('03-hud-effect');

// 4. Pause screen (mid-game)
await page.evaluate(() => {
  window.__zf.scripted = false;
  if (typeof window.__zf.showPause === 'function') window.__zf.showPause();
  else document.getElementById('overlay')?.classList.remove('hidden');
});
await sleep(450);
await shot('04-pause');

// 5. Victory screen (place all 3 stones and walk through portal)
const room2 = `uivic${Date.now() % 100000}`;
await open(room2, true);
for (const [id, fx, stand] of [
  [0, { scale: 1, gravity: 1, speed: 2.2 }, [STONE_SPOTS[0].stone[0] + 0.7, STONE_SPOTS[0].height, STONE_SPOTS[0].stone[2]]],
  [1, { scale: 2, gravity: 1, speed: 1 }, [STONE_SPOTS[1].stone[0] - 0.85, STONE_SPOTS[1].height, STONE_SPOTS[1].stone[2]]],
  [2, { scale: 0.5, gravity: 1, speed: 1 }, [STONE_SPOTS[2].stone[0], 0, STONE_SPOTS[2].stone[2] - 0.8]],
]) {
  await dev({ fx });
  await sleep(450);
  await page.evaluate(([x, y, z]) => window.__zf.teleport(x, y, z), stand);
  await sleep(350);
  const s = STONE_SPOTS[id].stone;
  await lookAt(s[0], s[1] + 0.2, s[2]);
  await sleep(200);
  await page.evaluate(() => window.__zf.verbs.use());
  await sleep(650);
  const a = PORTAL.sockets[id];
  await page.evaluate(([x, z]) => window.__zf.teleport(x, 0, z + 1.3), [a[0], a[2]]);
  await sleep(350);
  await lookAt(a[0], a[1], a[2]);
  await sleep(200);
  await page.evaluate(() => window.__zf.verbs.use());
  await sleep(750);
}
await page.evaluate(([x, z]) => {
  const zf = window.__zf;
  zf.teleport(x, 0, z);
  zf.look(0, 0);
}, [PORTAL.x, PORTAL.z]);
await page.waitForFunction(() => document.getElementById('reveal').classList.contains('visible'), null, { timeout: 10000 }).catch(() => {});
await sleep(500);
await shot('05-victory');

// 6. Midnight game over screen
const room3 = `uimid${Date.now() % 100000}`;
await open(room3, true);
await dev({ nightLeft: 2000 });
await page.waitForFunction(() => document.getElementById('reveal').classList.contains('visible'), null, { timeout: 18000 }).catch(() => {});
await sleep(500);
await shot('06-game-over');

await browser.close();
if (errors.length) {
  console.error('Errors:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('All UI captures completed cleanly.');
