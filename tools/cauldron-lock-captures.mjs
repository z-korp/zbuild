// Issue #46, two players in one relay room, with screenshots: the cauldron refuses ingredients
// while a brew is in progress (server rule, also for a pour sent straight to the relay), takes
// them again once the potion is sealed; an ingredient put down stays on the ground, both players
// see it, and the other one picks it up again.
//
//   ZF_DEV=1 PORT=8893 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8893 npx vite --port 5293 --strictPort &
//   node tools/cauldron-lock-captures.mjs docs/captures-cauldron-lock http://localhost:5293
//
// ZF_DEV=1 lets the page ask for a slow seal (sealMs), like the FHEVM grimoire's on-chain brew.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { CAULDRON, FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-cauldron-lock';
const GAME_URL = process.argv[3] ?? 'http://localhost:5293';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const room = `lock${Date.now() % 100000}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
const errors = [];
const check = (ok, what) => {
  checks.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });

async function join(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${name} pageerror] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${name} console] ${m.text().slice(0, 300)}`));
  await page.addInitScript((n) => {
    localStorage.setItem('zfusion-name', n);
    window.__got = [];
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(...a) {
        super(...a);
        this.addEventListener('message', (ev) => {
          try {
            const t = JSON.parse(ev.data).t;
            if (t !== 'snap') window.__got.push(t);
          } catch {}
        });
      }
    };
  }, name);
  await page.goto(`${GAME_URL}/?room=${room}`, { timeout: 120000, waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(), null, { timeout: 90000 });
  await page.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });
  await sleep(2000);
  return page;
}

const at = (page, x, z, lookX, lookY, lookZ) =>
  page.evaluate(
    ([x, z, lx, ly, lz]) => {
      const zf = window.__zf;
      zf.teleport(x, 0, z);
      const c = zf.camera.position;
      const dx = lx - x;
      const dz = lz - z;
      zf.look(Math.atan2(-dx, -dz), Math.atan2(ly - (c.y || 1.6), Math.hypot(dx, dz)));
    },
    [x, z, lookX, lookY, lookZ],
  );
const send = (page, msg) => page.evaluate((m) => window.__zf.net().send(m), msg);
const hand = (page) => page.evaluate(() => window.__zf.lab.hand);
const shot = async (page, name) => {
  await sleep(300);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
/** Walk to forest spot `i` and gather it (the relay checks the player's reported position). */
async function forage(page, i) {
  const [x, , z] = FORAGE_SPOTS[i].pos;
  await at(page, x + 0.5, z, x, 0.2, z);
  await sleep(400);
  await send(page, { t: 'take', i });
  await sleep(400);
  return hand(page);
}
const [cx, , cz] = CAULDRON;
const toCauldron = (page, dx = 1.4) => at(page, cx + dx, cz + 0.6, cx, 1.1, cz);

const alice = await join('Alice');
const bob = await join('Bob');

// --- 1. Alice brews; for the seal's duration the cauldron is locked for everyone --------------
await send(alice, { t: 'dev', sealMs: 9000 });
for (const i of [0, 1]) {
  check(!!(await forage(alice, i)), `Alice gathers ingredient ${i}`);
  await toCauldron(alice);
  await sleep(400);
  await send(alice, { t: 'pour' });
  await sleep(400);
}
check(!!(await forage(bob, 2)), 'Bob gathers an ingredient');
await toCauldron(bob, -1.4);
await sleep(500);
await send(alice, { t: 'brew' });
await bob.waitForFunction(() => window.__zf.lab.brewing === true, null, { timeout: 5000 });
check(await alice.evaluate(() => window.__zf.lab.brewing), 'Alice sees the cauldron brewing');

const before = await hand(bob);
await bob.evaluate(() => window.__zf.verbs.use()); // E at the cauldron while it brews
await sleep(200);
await shot(bob, '01-bob-pour-refused-while-brewing');
check((await hand(bob)) === before, 'Bob keeps his ingredient: the client refuses the pour');

await bob.evaluate(() => (window.__got.length = 0));
await send(bob, { t: 'pour' }); // straight to the relay, past the client's check
await sleep(500);
check(await bob.evaluate(() => window.__got.includes('busy')), "the relay answers a forced pour with 'busy'");
check((await hand(bob)) === before && (await alice.evaluate(() => window.__zf.lab.cauldron.length)) === 0, 'the relay keeps the cauldron empty');
await shot(alice, '02-alice-cauldron-brewing');

// --- 2. Sealed: the cauldron takes ingredients again ------------------------------------------
await bob.waitForFunction(() => window.__zf.lab.brewing === false, null, { timeout: 20000 });
await bob.evaluate(() => window.__zf.verbs.use());
await sleep(900);
check((await hand(bob)) === null && (await alice.evaluate(() => window.__zf.lab.cauldron.length)) === 1, 'once sealed, Bob pours his ingredient');
await shot(bob, '03-bob-pours-once-sealed');
await send(bob, { t: 'empty' });

// --- 3. A dropped ingredient stays on the ground, seen by both, and the other picks it up -----
const dropped = await forage(bob, 3);
check(!!dropped, `Bob gathers ${dropped}`);
const spot = [cx + 6, cz + 4];
await at(bob, spot[0], spot[1], spot[0] - 3, 0, spot[1]);
await sleep(400);
await bob.evaluate(() => window.__zf.verbs.use()); // E away from the cauldron: put it down
await sleep(1000);
check((await hand(bob)) === null, 'Bob puts it down');
const ground = await alice.evaluate(() => [...window.__zf.lab.ground.values()].map((e) => ({ ...e.state, shown: !!e.mesh.parent })));
check(ground.length === 1 && ground[0].ingredient === dropped && ground[0].shown, 'Alice sees it lying on the ground');
const g = ground[0].p;
await at(bob, g[0] + 2.2, g[2] + 1.2, g[0], 0.1, g[2]);
await shot(bob, '04-bob-ingredient-on-the-ground');

await at(alice, g[0] + 1.3, g[2] + 0.4, g[0], 0.1, g[2]);
await sleep(500);
await shot(alice, '05-alice-aims-at-dropped-ingredient');
await alice.evaluate(() => window.__zf.verbs.use());
await sleep(1200);
check((await hand(alice)) === dropped, `Alice picks up the ${dropped} Bob dropped`);
check(await bob.evaluate(() => window.__zf.lab.ground.size === 0), 'it is gone from the ground for Bob too');
await shot(alice, '06-alice-holds-it');

// --- 4. At the cauldron, E takes what the crosshair aims at: the ingredient by the fresh potion --
check(await alice.evaluate(() => [...window.__zf.lab.potions.values()].some((e) => e.state.holder === null)), "Alice's potion still floats over the cauldron");
const rim = [cx + 1.5, 0, cz + 1.3];
await at(alice, cx + 2.0, cz + 0.6, rim[0], 0, rim[2]);
await sleep(400);
await send(alice, { t: 'discard', p: rim });
await sleep(800);
const byPot = await alice.evaluate(() => [...window.__zf.lab.ground.values()][0]?.state.p);
await at(alice, cx + 2.0, cz + 0.6, byPot[0], byPot[1] + 0.1, byPot[2]);
await sleep(500);
const aimedAt = await alice.evaluate(() => window.__zf.lab.aimedPickup(window.__zf.camera, window.__zf.player.position));
check(!!aimedAt?.ground, 'crosshair on the ingredient: E targets the ingredient, not the potion next to it');
await shot(alice, '07-alice-aims-ingredient-by-fresh-potion');
await alice.evaluate(() => window.__zf.verbs.use());
await sleep(1200);
check((await hand(alice)) === dropped && (await alice.evaluate(() => window.__zf.lab.belt.length)) === 0, 'Alice picks up the ingredient and leaves the potion');
await send(alice, { t: 'discard', p: [cx + 3.6, 0, cz + 1.6] }); // hands free again, the fish behind her
await at(alice, cx + 2.0, cz + 0.6, cx, 1.6, cz);
await sleep(900);
check(!!(await alice.evaluate(() => window.__zf.lab.aimedPickup(window.__zf.camera, window.__zf.player.position)))?.potion, 'crosshair on the potion: E targets the potion');
await shot(alice, '08-alice-aims-fresh-potion');

for (const e of errors) console.log(e);
await browser.close();
const failed = checks.filter((ok) => !ok).length;
console.log(`${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
