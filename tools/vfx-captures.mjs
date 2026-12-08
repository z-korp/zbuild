// Live captures of the 3D VFX in the integrated workshop: bubbling cauldron, stir vortex, potion
// explosion (fireball then smoke), potion reaction, effect auras seen on a teammate and in POV,
// acid splash, throw trail, and a frame-time sample while an explosion plays.
//
//   npm run dev & (cd server && npm start) &
//   node tools/vfx-captures.mjs [captures dir] [game url]

import { chromium } from 'playwright';
import { PEDESTALS, CAULDRON } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-pc-integrated';
const GAME_URL = process.argv[3] ?? 'http://localhost:5173';
const ROOM = `vfx${Date.now() % 100000}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ANGLE = { darwin: 'metal', win32: 'd3d11' }[process.platform] ?? 'swiftshader';
const browser = await chromium.launch({ headless: true, args: [`--use-angle=${ANGLE}`] });

async function join(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name} pageerror]`, e.message));
  page.on('console', (m) => m.type() === 'error' && console.log(`[${name} console]`, m.text().slice(0, 200)));
  await page.addInitScript((n) => localStorage.setItem('zfusion-name', n), name);
  await page.goto(`${GAME_URL}/?room=${ROOM}`);
  await page.waitForFunction(() => window.__zf?.net()?.id != null && window.__zf.lab.ingredients.length === 8, null, { timeout: 30000 });
  await page.evaluate(() => {
    document.getElementById('overlay').classList.add('hidden');
    window.__zf.scripted = true;
  });
  return page;
}

let shot = 0;
async function snap(page, label) {
  const file = `${OUT}/${String(++shot).padStart(2, '0')}-${label}.png`;
  await page.screenshot({ path: file });
  console.log('shot', file);
}

const tp = (page, x, y, z) => page.evaluate(([x, y, z]) => window.__zf.teleport(x, y, z), [x, y, z]);
const look = (page, yaw, pitch = 0) => page.evaluate(([y, p]) => window.__zf.look(y, p), [yaw, pitch]);
const verb = (page, name, ...args) => page.evaluate(([n, a]) => window.__zf.verbs[n](...a), [name, args]);
const pos = (page) => page.evaluate(() => window.__zf.player.position.toArray());
const lookAt = async (page, target, pitch = -0.12) => {
  const p = await pos(page);
  await look(page, Math.atan2(-(target[0] - p[0]), -(target[2] - p[2])), pitch);
};
const hand = (page) => page.evaluate(() => window.__zf.lab.hand);

/** Mean and worst frame time over `ms` of real rendering. */
const frameTimes = (page, ms) =>
  page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const dts = [];
        let last = performance.now();
        const end = last + ms;
        const tick = (now) => {
          dts.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(tick);
          else resolve({ frames: dts.length, mean: dts.reduce((a, b) => a + b, 0) / dts.length, worst: Math.max(...dts) });
        };
        requestAnimationFrame(tick);
      }),
    ms
  );

async function pour(page, i) {
  const [x, , z] = PEDESTALS[i];
  await tp(page, x * 0.8, 0, z);
  await sleep(150);
  for (let k = 0; k < 6 && (await hand(page)) === null; k++) {
    await verb(page, 'use');
    await sleep(250);
  }
  await tp(page, CAULDRON[0], 0, CAULDRON[2] + 1.3);
  await sleep(150);
  for (let k = 0; k < 6 && (await hand(page)) !== null; k++) {
    await verb(page, 'use');
    await sleep(250);
  }
}

const alice = await join('Alice');
const bob = await join('Bob');
await sleep(1500);

// 1. Workshop overview: the cauldron already holds two ingredients and simmers
await pour(alice, 0);
await pour(alice, 4);
await tp(alice, 1.6, 0, CAULDRON[2] + 1.6);
await tp(bob, 2.6, 0, 10.2);
await lookAt(bob, [CAULDRON[0], 0.6, CAULDRON[2] - 4], -0.06);
await sleep(1200);
await snap(bob, 'workshop-overview');

// 2. Bubbling cauldron close-up
await tp(bob, CAULDRON[0] + 0.9, 0, CAULDRON[2] + 1.5);
await lookAt(bob, CAULDRON, -0.42);
await sleep(900);
await snap(bob, 'cauldron-bubbling');

// 3. Ingredient splash, then the stir vortex while Alice brews
await tp(alice, CAULDRON[0] - 0.2, 0, CAULDRON[2] + 1.3);
await lookAt(alice, CAULDRON, -0.3);
await pour(alice, 2);
await tp(bob, CAULDRON[0] + 1.3, 0, CAULDRON[2] + 1.2);
await lookAt(bob, CAULDRON, -0.38);
await bob.evaluate(() => window.__zf.vfx.cauldronSplash(0x7cd7ff));
await sleep(120);
await snap(bob, 'ingredient-splash');
await tp(alice, CAULDRON[0], 0, CAULDRON[2] + 1.3);
await lookAt(alice, CAULDRON, -0.3);
await verb(alice, 'brew');
await sleep(700);
await snap(alice, 'pov-stir-vortex');
await sleep(300);
await snap(bob, 'stir-vortex-seen-by-bob');

// 4. Potion explosion (fireball, then billowing smoke) a few metres in front of Bob
await tp(bob, 2.6, 0, 9.4);
await look(bob, Math.atan2(2.6, 9.4 - 6), -0.05);
await sleep(600);
const boomAt = [0.8, 0.9, 6.2];
const perf = frameTimes(bob, 1500);
await bob.evaluate((p) => window.__zf.vfx.explosion(new window.__zf.player.position.constructor(...p), { distance: 3 }), boomAt);
await sleep(70);
await snap(bob, 'potion-explosion-fireball');
await sleep(260);
await snap(bob, 'potion-explosion-smoke');
console.log('frame time during explosion (ms):', await perf);

// 5. Potion reaction (giant) on Alice, seen by Bob
await tp(alice, 0.8, 0, 6.2);
await sleep(300);
await bob.evaluate((p) => window.__zf.vfx.potionReaction(new window.__zf.player.position.constructor(...p), { scale: 2, gravity: 1, speed: 1 }), [0.8, 1, 6.2]);
await sleep(150);
await snap(bob, 'potion-reaction-giant');

// 6. Effect auras: Alice under low gravity, then shrunk, as Bob sees her
const setRemoteFx = (fx) =>
  bob.evaluate((fx) => {
    clearInterval(window.__fxPin);
    window.__fxPin = setInterval(() => {
      for (const r of window.__zf.net().remotes.values()) r.fx = fx;
    }, 10);
  }, fx);
await tp(alice, 0.4, 0, 6.6);
await setRemoteFx({ scale: 1, gravity: 0.5, speed: 1 });
await sleep(1600);
await snap(bob, 'aura-low-gravity');
await setRemoteFx({ scale: 1, gravity: 1, speed: 1.6 });
await sleep(1400);
await snap(bob, 'aura-speed');
await setRemoteFx({ scale: 2, gravity: 1, speed: 1 });
await sleep(1400);
await snap(bob, 'aura-giant');
await bob.evaluate(() => clearInterval(window.__fxPin));

// 7. Local POV aura (shrunk) and low-gravity jump boost
await alice.evaluate(() => {
  window.__zf.effect.fx = { scale: 0.5, gravity: 1, speed: 1 };
  window.__zf.effect.until = Date.now() + 60_000;
});
await tp(alice, 0, 0, 9);
await look(alice, 0, -0.05);
await sleep(1400);
await snap(alice, 'pov-aura-small');
await alice.evaluate(() => {
  window.__zf.effect.fx = { scale: 1, gravity: 0.5, speed: 1 };
  window.__zf.vfx.jumpBoost(window.__zf.player.position, window.__zf.effect.fx);
});
await sleep(200);
await snap(alice, 'pov-low-gravity-jump-boost');

// 8. Acid splash and a thrown flask's trail, seen by Bob
const { PIT } = await import('../shared/level.js');
const pitMid = [(PIT.minX + PIT.maxX) / 2, 0, (PIT.minZ + PIT.maxZ) / 2];
await tp(bob, 2.4, 0, PIT.maxZ + 3.2);
await lookAt(bob, pitMid, -0.2);
await sleep(500);
await bob.evaluate((p) => window.__zf.vfx.acidSplash(new window.__zf.player.position.constructor(...p)), [pitMid[0], -0.1, pitMid[2]]);
await sleep(140);
await snap(bob, 'acid-splash');

await tp(bob, 3.2, 0, 9.8);
await tp(alice, -1.8, 0, 5.2);
await lookAt(bob, [-1.8, 1, 5.2], -0.05);
await sleep(500);
await bob.evaluate(() => {
  const V = window.__zf.player.position.constructor;
  window.__zf.lab.throwFlask(new V(3.0, 1.4, 9.4), new V(-1.8, 1.1, 5.2), 0x4fc3f7, { scale: 0.5, gravity: 1, speed: 1 }, { distance: 5 });
});
await sleep(260);
await snap(bob, 'throw-trail');
await sleep(500);
await snap(bob, 'throw-impact');

await browser.close();
