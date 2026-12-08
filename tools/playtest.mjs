// Two-client playthrough of the game: discover recipes, cross every obstacle with real
// movement physics, reach the exit, capture the reveal. The bots only use what a player sees
// (their own effect, their notebook); ingredients and potions are moved by teleporting.
//
//   npm run dev & (cd server && npm start) &
//   node tools/playtest.mjs [captures dir] [game url]

import { chromium } from 'playwright';
import { reach } from '../shared/physics.js';
import { OBSTACLES, PEDESTALS, CAULDRON } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures';
const GAME_URL = process.argv[3] ?? 'http://localhost:5173';
const ROOM = `demo${Date.now() % 100000}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Headless WebGPU is unreliable: let three.js fall back to its WebGL2 backend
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
const state = (page) =>
  page.evaluate(() => {
    const z = window.__zf;
    return { p: z.player.position.toArray(), hand: z.lab.hand, belt: [...z.lab.belt], fx: z.effect.fx, until: z.effect.until, potions: [...z.lab.potions.values()].map((e) => e.state) };
  });
const lookAt = async (page, target) => {
  const s = await state(page);
  await look(page, Math.atan2(-(target[0] - s.p[0]), -(target[2] - s.p[2])), -0.12);
};

/** Retry `act` until `ok(state)` holds (messages can cross a 20 Hz position update). */
async function until(page, act, ok, what) {
  for (let k = 0; k < 6; k++) {
    await act();
    for (let w = 0; w < 10; w++) {
      await sleep(40);
      const s = await state(page);
      if (ok(s)) return s;
    }
  }
  throw new Error(`${what} failed: ${JSON.stringify(await state(page))}`);
}
const cauldron = (page) => page.evaluate(() => window.__zf.lab.cauldron ?? []);

/** Fetch ingredients by index into the cauldron, brew, pick up the potion. Returns its id. */
async function brew(page, recipe) {
  await tp(page, CAULDRON[0], 0, CAULDRON[2] + 1.3);
  await sleep(120);
  if ((await cauldron(page)).length) await until(page, () => verb(page, 'empty'), async () => true, 'empty');
  for (const i of recipe) {
    const [x, , z] = PEDESTALS[i];
    await tp(page, x * 0.8, 0, z);
    await sleep(100);
    await until(page, () => verb(page, 'use'), (s) => s.hand !== null, 'take');
    await tp(page, CAULDRON[0], 0, CAULDRON[2] + 1.3);
    await sleep(100);
    await until(page, () => verb(page, 'use'), (s) => s.hand === null, 'pour');
  }
  await sleep(100);
  const before = (await state(page)).potions.map((p) => p.id);
  const s = await until(page, () => verb(page, 'brew'), (s) => s.potions.some((p) => !before.includes(p.id) && p.holder === null), 'brew');
  const potion = s.potions.find((p) => !before.includes(p.id) && p.holder === null);
  await tp(page, potion.p[0], 0, potion.p[2] + 0.4);
  await sleep(100);
  await until(page, () => verb(page, 'use'), (s) => s.belt.includes(potion.id), 'pick');
  return potion.id;
}

async function drinkSlot(page, id) {
  const s = await state(page);
  await verb(page, 'select', s.belt.indexOf(id));
  await verb(page, 'drink');
  await sleep(350);
  return state(page);
}

const pages = { alice: await join('Alice'), bob: await join('Bob') };
const { alice, bob } = pages;
await sleep(1500);

// --- 1. Lab overview: Bob watches Alice at the cauldron ------------------------------------------
await tp(bob, 2.5, 0, 9);
await tp(alice, 0, 0, 6.8);
await sleep(300);
await lookAt(bob, [0, 0, 5.5]);
await sleep(500);
await snap(bob, 'lab-seen-by-bob');

// --- 1b. First-person arms: each action plays its clip; Bob watches Alice's apprentice -----------
{
  const pov = async (label, act, ms) => {
    await act();
    await sleep(ms);
    await snap(alice, `pov-${label}`);
  };
  await tp(alice, PEDESTALS[1][0] * 0.8, 0, PEDESTALS[1][2]);
  await lookAt(alice, PEDESTALS[1]);
  await sleep(400);
  await snap(alice, 'pov-idle');
  await alice.evaluate(() => window.__zf.keys.add('Space'));
  await sleep(200);
  await alice.evaluate(() => window.__zf.keys.delete('Space'));
  await snap(alice, 'pov-jump');
  await sleep(900);
  await pov('grab', () => verb(alice, 'use'), 380);
  await sleep(1200);
  await snap(alice, 'pov-hold-ingredient');
  await tp(alice, CAULDRON[0], 0, CAULDRON[2] + 1.3);
  await lookAt(alice, CAULDRON);
  await sleep(300);
  await pov('pour-into-cauldron', () => verb(alice, 'use'), 300);
  await sleep(900);
  await until(alice, () => verb(alice, 'use'), (s) => s.hand === null, 'pour');
  for (const i of [2]) {
    await tp(alice, PEDESTALS[i][0] * 0.8, 0, PEDESTALS[i][2]);
    await sleep(100);
    await until(alice, () => verb(alice, 'use'), (s) => s.hand !== null, 'take');
    await tp(alice, CAULDRON[0], 0, CAULDRON[2] + 1.3);
    await sleep(100);
    await until(alice, () => verb(alice, 'use'), (s) => s.hand === null, 'pour');
  }
  await lookAt(alice, CAULDRON);
  await sleep(1300);
  const before = (await state(alice)).potions.map((p) => p.id);
  await pov('stir', () => verb(alice, 'brew'), 500);
  const s = await until(alice, async () => {}, (s) => s.potions.some((p) => !before.includes(p.id) && p.holder === null), 'brew');
  const potion = s.potions.find((p) => !before.includes(p.id) && p.holder === null);
  await sleep(1200);
  await tp(alice, potion.p[0], 0, potion.p[2] + 0.6);
  await lookAt(alice, potion.p);
  await sleep(300);
  await pov('pick-up-from-floor', () => verb(alice, 'use'), 560);
  await sleep(1300);
  await snap(alice, 'pov-hold-potion');
  // Bob sees Alice's apprentice, in her colours, walking then jumping
  await tp(bob, 1.5, 0, 9.5);
  await tp(alice, -1, 0, 7.5);
  await lookAt(bob, [-1, 0.9, 7.5]);
  await alice.evaluate(() => window.__zf.keys.add('KeyD'));
  await sleep(500);
  await snap(bob, 'alice-walking-seen-by-bob');
  await alice.evaluate(() => window.__zf.keys.add('Space'));
  await sleep(250);
  await snap(bob, 'alice-jumping-seen-by-bob');
  await alice.evaluate(() => window.__zf.keys.clear());
  await sleep(800);
  await lookAt(alice, [1.5, 1.2, 9.5]);
  await pov('drink', () => verb(alice, 'drink'), 700);
  await sleep(1500);
}

// --- 2. Discovery: Alice tries recipes until each obstacle has one -----------------------------
const recipes = [];
for (let a = 0; a < 8; a++) for (let b = a; b < 8; b++) recipes.push([a, b]);
for (let a = 0; a < 8; a++) for (let b = a; b < 8; b++) for (let c = b; c < 8; c++) recipes.push([a, b, c]);
const found = {}; // obstacle id -> recipe
const tried = [];
let combo = null; // one recipe for pit + ledge
for (const recipe of recipes) {
  if (found.tunnel && (combo || (found.pit && found.ledge))) break;
  const id = await brew(alice, recipe);
  if (tried.length === 3) {
    // Mid-discovery: holding a fresh potion next to the cauldron, notebook filling up
    await tp(alice, 0, 0, 7.6);
    await look(alice, 0, -0.35);
    await verb(alice, 'book');
    await sleep(1800);
    await snap(alice, 'alice-notebook');
    await verb(alice, 'book');
    await sleep(1500);
  }
  const s = await drinkSlot(alice, id);
  const fresh = s.until > 0;
  const fx = fresh ? s.fx : null;
  tried.push({ recipe, fx });
  if (!fx) continue;
  const r = reach(fx);
  const passes = OBSTACLES.filter((o) => o.passes(r)).map((o) => o.id);
  console.log('tried', recipe.join('+'), JSON.stringify(fx), passes.join(',') || '-');
  for (const o of passes) found[o] ??= recipe;
  if (passes.includes('pit') && passes.includes('ledge')) combo ??= recipe;
  if (fx.scale >= 1.6 && !found.giantShot) {
    found.giantShot = true;
    await tp(bob, 1.5, 0, 9.5);
    await lookAt(bob, s.p);
    await sleep(900);
    await snap(bob, 'alice-giant');
  }
  if (fx.scale <= 0.6 && !found.smallShot) {
    found.smallShot = true;
    await tp(bob, 1.5, 0, 8.5);
    await lookAt(bob, s.p);
    await sleep(900);
    await snap(bob, 'alice-tiny');
  }
}
console.log(`discovery: ${tried.length} potions, explosions ${tried.filter((t) => !t.fx).length}`, JSON.stringify(found), 'combo', combo);
await tp(alice, 0, 0, 7.6);
await look(alice, 0, -0.3);
await verb(alice, 'book');
await sleep(1800);
await snap(alice, 'alice-notebook-full');
await verb(alice, 'flip');
await sleep(500);
await snap(alice, 'pov-book-flip');
await sleep(800);
await snap(alice, 'alice-notebook-page-2');
await verb(alice, 'book');
await sleep(1500);

// Alice shares her recipes with the team in chat
const names = await alice.evaluate(() => window.__zf.lab.ingredients.map((i) => i.name));
const say = (r) => r.map((i) => names[i]).join(' + ');
const plan = combo ? [['pit', combo], ['tunnel', found.tunnel]] : [['pit', found.pit], ['ledge', found.ledge], ['tunnel', found.tunnel]];
for (const [o, r] of plan) await alice.evaluate((t) => window.__zf.net().send({ t: 'chat', text: t }), `${o === 'pit' && combo ? 'pit+ledge' : o}: ${say(r)}`);

// --- 3. Bob throws a potion at Alice ---------------------------------------------------------------
await tp(alice, -1.5, 0, 3);
const gift = await brew(bob, found.tunnel);
await tp(bob, 1.5, 0, 8.5);
await lookAt(bob, [-1.5, 0.9, 3]);
await sleep(300);
await bob.evaluate((id) => window.__zf.verbs.select(window.__zf.lab.belt.indexOf(id)), gift);
await verb(bob, 'throw');
await sleep(250);
await snap(bob, 'bob-throws-potion');
await sleep(900);
await snap(bob, 'alice-hit');

// --- 4. Each player brews their kit and crosses with real movement --------------------------------
async function cross(page, who, kit) {
  const hold = (keys) => page.evaluate((k) => k.forEach((c) => window.__zf.keys.add(c)), keys);
  const release = () => page.evaluate(() => window.__zf.keys.clear());
  // Press Space from inside the page on the frame the take-off line is crossed (a round trip
  // per poll would take off late when the page renders slowly)
  const jumpAt = (z) =>
    page.evaluate(
      (z) =>
        new Promise((done) => {
          const tick = () => {
            if (window.__zf.player.position.z < z) {
              window.__zf.keys.add('Space');
              done();
            } else requestAnimationFrame(tick);
          };
          tick();
        }),
      z
    );
  const waitFor = async (pred, ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      const s = await state(page);
      if (pred(s)) return s;
      if (Date.now() > end) throw new Error(`${who}: stuck at ${s.p.map((v) => v.toFixed(2))}`);
      await sleep(16);
    }
  };
  await tp(page, 0, 0, 3.5);
  await look(page, 0, 0);
  await sleep(200);
  await drinkSlot(page, kit.pit);
  await sleep(600);
  // Running jump over the pit
  await hold(['KeyW', 'ShiftLeft']);
  await jumpAt(0.35);
  await sleep(120);
  await page.evaluate(() => window.__zf.keys.delete('Space'));
  if (who === 'Alice') {
    await sleep(250);
    await snap(page, 'pit-jump');
  }
  let s = await waitFor((s) => s.p[2] < -4.6 || s.p[2] > 1, 6000);
  if (s.p[2] > 1) throw new Error(`${who} fell in the pit`);
  // Ledge
  await waitFor((s) => s.p[2] < -6.5);
  await release();
  if (kit.ledge !== kit.pit) {
    await drinkSlot(page, kit.ledge);
    await sleep(600);
  }
  await hold(['KeyW', 'ShiftLeft']);
  await jumpAt(-8.4);
  s = await waitFor((s) => s.p[1] > 1.6, 4000);
  await page.evaluate(() => window.__zf.keys.delete('Space'));
  await waitFor((s) => s.p[2] < -11.5 && s.p[1] > 1.6);
  await release();
  if (who === 'Alice') {
    await look(page, Math.PI, -0.25);
    await sleep(500);
    await snap(page, 'on-the-ledge');
    await look(page, 0, 0);
  }
  // Tunnel: shrink, walk through
  await tp(page, 0, 1.7, -12.2);
  await drinkSlot(page, kit.tunnel);
  await sleep(1200);
  await hold(['KeyW', 'ShiftLeft']);
  if (who === 'Alice') {
    await waitFor((s) => s.p[2] < -14, 20000);
    await snap(page, 'in-the-tunnel');
  }
  await waitFor((s) => s.p[2] < -19, 30000);
  await release();
  console.log(`${who} reached the exit`);
}

async function kit(page) {
  const k = {};
  for (const [o, r] of plan) k[o] = await brew(page, r);
  if (combo) k.ledge = k.pit;
  return k;
}
const kitA = await kit(alice);
const kitB = await kit(bob);
await tp(bob, 0, 0, 6);
await cross(alice, 'Alice', kitA);
await lookAt(alice, [0, 1.7, -13]);
await cross(bob, 'Bob', kitB);
await sleep(1500);
await snap(alice, 'reveal-alice');
await snap(bob, 'reveal-bob');
console.log('victory');
await browser.close();
