// Portal quest end to end, in a real browser against a real relay, with screenshots:
// portal at spawn, acid island failed without a potion then done with a long-leap potion,
// ledge (giant) and burrow (tiny) stones, portal activation, walking through (victory), and
// the midnight spectre (game over) in a second room.
//
//   ZF_DEV=1 PORT=8891 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8891 npx vite --port 5291 --strictPort &
//   node tools/portal-quest-captures.mjs docs/captures-portal-quest http://localhost:5291
//
// ZF_DEV=1 lets the page ask the server for a potion effect (instead of brewing a random recipe
// the secret grimoire decides) and for a short night. Movement, collisions, jumps and the
// server's stone rule are the real ones.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { ACID, STONE_SPOTS, PORTAL } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-portal-quest';
const GAME_URL = process.argv[3] ?? 'http://localhost:5291';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LEAP = { scale: 1, gravity: 1, speed: 2.2 };
const GIANT = { scale: 2, gravity: 1, speed: 1 };
const TINY = { scale: 0.5, gravity: 1, speed: 1 };

const errors = [];
const checks = [];
const check = (ok, what) => {
  checks.push(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Questor'));

async function open(room) {
  await page.goto(`${GAME_URL}/?room=${room}`);
  await page.waitForFunction(
    () => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.() && window.__zf.quest.stones.length === 3,
    null,
    { timeout: 60000 }
  );
  await page.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });
  await sleep(2500);
}

const shot = async (name) => {
  await sleep(250);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const dev = (msg) => page.evaluate((m) => window.__zf.net().send({ t: 'dev', ...m }), msg);
const state = () =>
  page.evaluate(() => {
    const z = window.__zf;
    return { p: z.player.position.toArray(), stone: z.lab.stone, placed: z.quest.placed, open: z.quest.open };
  });

/** In the page: aim the camera at a world point. */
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

/**
 * Run (W + Shift) along yaw from (x, z); jump when `jumpWhen(p)` turns true, let go of the keys
 * once `releaseWhen(p)`; resolves when grounded again after the jump (or after `ms`).
 */
const runAndJump = (from, yaw, jumpWhen, releaseWhen, { ms = 6000, brakeAbove = null } = {}) =>
  page.evaluate(
    ({ from, yaw, jumpWhen, releaseWhen, ms, brakeAbove }) =>
      new Promise((resolve) => {
        const zf = window.__zf;
        const jw = new Function('p', `return ${jumpWhen}`);
        const rw = new Function('p', `return ${releaseWhen}`);
        zf.teleport(from[0], from[1], from[2]);
        zf.look(yaw, 0);
        zf.keys.add('KeyW');
        zf.keys.add('ShiftLeft');
        let jumped = false;
        let jumpT = 0;
        let released = false;
        const t0 = performance.now();
        const tick = () => {
          const p = zf.player.position;
          const now = performance.now();
          if (!jumped && jw(p)) {
            jumped = true;
            jumpT = now;
            zf.keys.add('Space');
            setTimeout(() => zf.keys.delete('Space'), 120);
          }
          if (jumped && !released && (rw(p) || now - jumpT > 1000)) {
            released = true;
            zf.keys.delete('KeyW');
            zf.keys.delete('ShiftLeft');
            // Air brake (hold S) until touching down on a target at height `brakeAbove`
            if (brakeAbove !== null) zf.keys.add('KeyS');
          }
          if (zf.keys.has('KeyS') && now - jumpT > 250 && p.y <= brakeAbove + 0.02) zf.keys.delete('KeyS');
          if (now - t0 > ms || (jumped && now - jumpT > 1700)) {
            zf.keys.clear();
            setTimeout(() => resolve(zf.player.position.toArray()), 500);
            return;
          }
          requestAnimationFrame(tick);
        };
        tick();
      }),
    { from, yaw, jumpWhen, releaseWhen, ms, brakeAbove }
  );

/** Take the stone `id` in front of you, wait for the server's answer. */
async function takeStone(id) {
  const s = STONE_SPOTS[id].stone;
  await lookAt(s[0], s[1] + 0.3, s[2]);
  await page.evaluate(() => window.__zf.verbs.use());
  await sleep(900);
  return (await state()).stone;
}

/**
 * Walk the carried stone into the portal's snap zone (5.5 m out, off to one side, no aiming at
 * any hole) and press E: it snaps into its own hole (stone N fits hole N).
 */
async function carryToSocket(id, { promptShot = null, snapShot = null } = {}) {
  await page.evaluate(([x, z]) => window.__zf.teleport(x, 0, z), [PORTAL.x + 2.2 - id * 2.2, PORTAL.z + 5.5]);
  await sleep(250); // the camera follows the player on the next frame
  await lookAt(PORTAL.x, 3.2, PORTAL.z);
  await sleep(700);
  if (promptShot) await shot(promptShot);
  check(/set the stone in the portal/.test(await page.textContent('#hud-hint')), `stone ${id + 1}: snap prompt in the zone, no aiming`);
  await page.evaluate(() => window.__zf.verbs.use());
  if (snapShot) {
    await page.waitForFunction((i) => !!window.__zf.quest.stones[i].snap, id, { timeout: 3000 }).catch(() => {});
    await sleep(150);
    await page.screenshot({ path: `${OUT}/${snapShot}.png` });
  }
  await sleep(1600);
}

/** The whole portal, from the clearing. */
async function portalShot(name) {
  await page.evaluate(([x, z]) => window.__zf.teleport(x + 0.4, 0, z + 9.5), [PORTAL.x, PORTAL.z]);
  await sleep(250);
  await lookAt(PORTAL.x, 3.8, PORTAL.z);
  await sleep(900);
  await shot(name);
}

// --- Room 1: the quest ------------------------------------------------------------------
await open(`quest${Date.now() % 100000}`);

// 1. Portal, visible right away from the spawn
await page.evaluate(() => window.__zf.look(0, 0.12));
await shot('01-spawn-portal');
await portalShot('01b-portal-0-stones');
const first = await state();
check(first.placed === 0 && !first.open, 'portal starts broken: 0/3 stones');

// 2. Acid island without a potion: falls short in the acid, back to the clearing
const edge = ACID.x + ACID.radius;
const west = Math.PI / 2;
await page.evaluate(() => window.__zf.look(Math.PI / 2, -0.15));
await page.evaluate(([x]) => window.__zf.teleport(x, 0, 0), [edge + 1.2]);
await shot('02-acid-island');
const plain = await runAndJump([edge + 3, 0, 0], west, `p.x <= ${edge + 0.12}`, `p.x <= ${ACID.x + 1}`);
const respawned = await state();
check(respawned.p[2] > 3 && Math.abs(respawned.p[0]) < 8, `no potion: jump lands in the acid, back to spawn (${plain.map((v) => v.toFixed(2))})`);

// 3. Same jump with a long-leap potion: lands on the island, takes the stone
await dev({ fx: LEAP });
await sleep(600);
const island = STONE_SPOTS[0];
const leapt = await runAndJump([edge + 3, 0, 0], west, `p.x <= ${edge + 0.3}`, `p.x <= ${ACID.x + 0.2}`);
const onIsland = Math.hypot(leapt[0] - ACID.x, leapt[2] - ACID.z) < island.radius && leapt[1] > 0.2;
check(onIsland, `long-leap potion: lands on the island (${leapt.map((v) => v.toFixed(2))})`);
await lookAt(...STONE_SPOTS[0].stone);
await shot('03-island-with-potion');
check((await takeStone(0)) === 0, 'island stone taken with the long-leap potion');
await page.evaluate(() => window.__zf.look(-Math.PI / 2, -0.1));
await shot('04-carrying-stone');
// Leap back out over the acid, still under the potion
const back = await runAndJump([ACID.x - 1.0, island.height, 0], -west, `p.x >= ${ACID.x + island.radius - 0.15}`, `p.x >= ${edge + 0.4}`, { brakeAbove: 0 });
check(back[0] > edge && (await state()).stone === 0, `leapt back over the acid with the stone (${back.map((v) => v.toFixed(2))})`);
await carryToSocket(0, { promptShot: '04b-snap-prompt', snapShot: '04b2-snap-flying' });
check((await state()).placed === 1, 'stone 1/3 set in its hole in the arch');
await portalShot('04c-portal-1-stone');

// 4. Ledge: locked to a long leap, open to a giant
const ledge = STONE_SPOTS[1];
const east = -Math.PI / 2;
await dev({ fx: GIANT });
await sleep(600);
const climbed = await runAndJump([ledge.x - 7.5, 0, 0], east, `p.x >= ${ledge.x - 4.0}`, `p.x >= ${ledge.x - 1.6}`);
check(climbed[1] > 1.5, `giant potion: jumps up the 1.6 m ledge (${climbed.map((v) => v.toFixed(2))})`);
// Step up to the stone
await page.evaluate(() => {
  window.__zf.look(-Math.PI / 2, 0);
  window.__zf.keys.add('KeyW');
});
await page.waitForFunction((x) => window.__zf.player.position.x >= x, ledge.stone[0] - 1.1, { timeout: 3000 }).catch(() => {});
await page.evaluate(() => window.__zf.keys.clear());
await lookAt(...ledge.stone);
await shot('05-ledge-giant');
check((await takeStone(1)) === 1, 'ledge stone taken as a giant');
await carryToSocket(1);
check((await state()).placed === 2, 'stone 2/3 set in the portal');
await portalShot('05c-portal-2-stones');

// 5. Burrow: a plain apprentice does not fit; a tiny one walks in
const burrow = STONE_SPOTS[2];
await page.evaluate(() => window.__zf.effect.until = performance.now()); // let the giant effect lapse client side
await sleep(2000);
await page.evaluate(([z]) => {
  const zf = window.__zf;
  zf.teleport(0, 0, z);
  zf.look(Math.PI, 0);
  zf.keys.add('KeyW');
}, [burrow.tunnel.mouth[2] - 1.5]);
await sleep(1500);
await page.evaluate(() => window.__zf.keys.clear());
const blocked = await state();
check(blocked.p[2] < burrow.tunnel.mouth[2], `no potion: blocked at the burrow mouth (z = ${blocked.p[2].toFixed(2)})`);
await dev({ fx: TINY });
await sleep(1200);
await page.evaluate(() => window.__zf.keys.add('KeyW'));
await page.waitForFunction((z) => window.__zf.player.position.z > z, burrow.stone[2] - 0.9, { timeout: 8000 }).catch(() => {});
await page.evaluate(() => window.__zf.keys.clear());
const inside = await state();
check(inside.p[2] > burrow.tunnel.mouth[2] + 4.5, `tiny potion: crawls into the burrow (z = ${inside.p[2].toFixed(2)})`);
await lookAt(...burrow.stone);
await shot('06-burrow-tiny');
check((await takeStone(2)) === 2, 'burrow stone taken while tiny');
await carryToSocket(2);
await sleep(1500); // let the veil swell before the 3/3 shot
await portalShot('06b-portal-3-stones');
const opened = await state();
check(opened.placed === 3 && opened.open, 'stone 3/3: the portal opens');
await page.evaluate(([x, z]) => {
  window.__zf.teleport(x + 3.2, 0, z + 9.5);
  window.__zf.look(0.3, 0.32);
}, [PORTAL.x, PORTAL.z]);
await sleep(1500);
await shot('07-portal-open');

// 6. Walk through: victory, with the grimoire revealed
await page.evaluate(([x, z]) => {
  const zf = window.__zf;
  zf.teleport(x + 1.5, 0, z + 2.5);
  zf.look(0, 0);
  zf.keys.add('KeyW');
}, [PORTAL.x, PORTAL.z]);
await page.waitForFunction(() => document.getElementById('reveal').classList.contains('visible'), null, { timeout: 8000 }).catch(() => {});
await page.evaluate(() => window.__zf.keys.clear());
const won = await page.evaluate(() => document.querySelector('#reveal h2')?.textContent ?? '');
check(/portal is open/i.test(won), `walking through the portal wins: "${won}"`);
check(await page.evaluate(() => /Acid island/.test(document.getElementById('reveal').textContent)), 'victory screen reveals what opened each stone');
await shot('08-victory');

// --- Room 2: midnight -----------------------------------------------------------------------
await open(`midnight${Date.now() % 100000}`);
await dev({ nightLeft: 9000 });
await page.evaluate(() => {
  window.__zf.teleport(0.5, 0, 6);
  window.__zf.look(0, 0.5);
});
await sleep(5000);
await shot('09-midnight-trembles');
await page.waitForFunction(() => window.__zf.spectre.t > 1.5, null, { timeout: 15000 });
await shot('10-midnight-spectre');
await page.waitForFunction(() => window.__zf.spectre.t > 4.2, null, { timeout: 10000 });
await shot('11-grabbed');
await page.waitForFunction(() => document.getElementById('gameover').classList.contains('visible'), null, { timeout: 10000 });
const lost = await page.evaluate(() => document.querySelector('#gameover h2')?.textContent ?? '');
check(/game over/i.test(lost), `midnight game over: "${lost}"`);
await shot('12-game-over');

await browser.close();
console.log(`\n${checks.filter((c) => c.startsWith('PASS')).length}/${checks.length} checks passed`);
if (errors.length) console.log(`page errors:\n${errors.join('\n')}`);
process.exit(checks.every((c) => c.startsWith('PASS')) && !errors.length ? 0 : 1);
