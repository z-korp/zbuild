// First-person arms captures: every key POV state, each one frozen on the exact clip time that
// matters (window.__zf.timeScale = 0 stops the game, not the rendering), so the shots don't depend
// on the frame rate of the machine taking them.
//
//   npm run dev & (cd server && npm start) &
//   node tools/pc-fps-arms-captures.mjs [captures dir] [game url]

import fs from 'node:fs';
import { chromium } from 'playwright';

const OUT = process.argv[2] ?? 'docs/captures-pc-fps-arms';
const URL = process.argv[3] ?? 'http://localhost:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

// Hardware rendering: ANGLE on Direct3D 11 (Windows) or Metal (macOS); the software fallback
// runs at a few frames per second
const angle = process.platform === 'win32' ? 'd3d11' : process.platform === 'darwin' ? 'metal' : 'gl';
const browser = await chromium.launch({ headless: true, args: [`--use-angle=${angle}`, '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

await page.goto(`${URL}/?room=arms${Date.now() % 1e5}`);
await page.waitForFunction(() => window.__zf?.net()?.id != null && window.__zf.lab.ingredients.length === 8 && window.__zf.viewmodel(), null, {
  timeout: 60000,
});
await page.evaluate(() => {
  document.getElementById('overlay').classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(2500); // models dress in

const z = (fn, arg) => page.evaluate(fn, arg);
let n = 0;
const shots = [];
async function shot(label) {
  const file = `${OUT}/${String(++n).padStart(2, '0')}-${label}.png`;
  await page.screenshot({ path: file });
  shots.push(file);
  console.log('shot', file);
}
const place = (x, zz, yaw, pitch) =>
  z(([x, zz, yaw, pitch]) => {
    window.__zf.teleport(x, 0, zz);
    window.__zf.look(yaw, pitch);
  }, [x, zz, yaw, pitch]);
const verb = (name, ...args) => z(([n, a]) => window.__zf.verbs[n](...a), [name, args]);
const freeze = () => z(() => (window.__zf.timeScale = 0));
const resume = () => z(() => (window.__zf.timeScale = 1));
/** Wait for the one-shot `name` to reach `t` seconds, then freeze the game there. */
async function at(name, t) {
  await page.waitForFunction(
    ([name, t]) => {
      const s = window.__zf.viewmodel().oneShot;
      if (s?.name === name && s.action.time >= t) return (window.__zf.timeScale = 0), true;
      return false;
    },
    [name, t],
    { timeout: 10000, polling: 'raf' }
  );
  await sleep(120); // a rendered frame of the frozen pose
}
const state = () =>
  z(() => ({
    hand: window.__zf.lab.hand,
    belt: window.__zf.lab.belt.length,
    cauldron: window.__zf.lab.cauldron?.length ?? 0,
    potions: [...window.__zf.lab.potions.values()].map((p) => [p.state, ...p.root.position.toArray().map((v) => +v.toFixed(2))]),
  }));
async function until(ok, what) {
  for (let i = 0; i < 100; i++) {
    if (ok(await state())) return;
    await sleep(50);
  }
  throw new Error(`${what}: ${JSON.stringify(await state())}`);
}

const PEDESTALS = [
  [-3.8, 2.0], [-3.8, 4.3], [-3.8, 6.6], [-3.8, 8.9],
  [3.8, 2.0], [3.8, 4.3], [3.8, 6.6], [3.8, 8.9],
];
async function standAt(i) {
  const [px, pz] = PEDESTALS[i];
  await place(px < 0 ? px + 1.05 : px - 1.05, pz, px < 0 ? Math.PI / 2 : -Math.PI / 2, -0.22);
  await sleep(250);
}
const ids = await z(() => window.__zf.lab.ingredients.map((g) => g.id));
await place(0, 7.3, 0, -0.35);
await verb('empty');

// Idle, walk, jump
await place(0, 9.2, 0, -0.1);
await sleep(900);
await shot('idle-breathing');
await z(() => window.__zf.keys.add('KeyW'));
await sleep(500);
await freeze();
await sleep(120);
await shot('walk-bob');
await resume();
await z(() => window.__zf.keys.delete('KeyW'));
await sleep(500);
await z(() => window.__zf.keys.add('Space'));
await sleep(230);
await freeze();
await sleep(120);
await shot('jump-airborne');
await resume();
await z(() => window.__zf.keys.delete('Space'));
await sleep(900);

// Punches: wind-up, then impact, on both fists
await verb('punch');
await at('punch', 0.06);
await shot('punch-right-windup');
await resume();
await at('punch', 0.2);
await shot('punch-right-impact');
await resume();
await sleep(700);
await verb('punch');
await at('punchLeft', 0.2);
await shot('punch-left-impact');
await resume();
await sleep(700);

// Each of the 8 ingredients: grab (the reach, for the first), then held in front of the cauldron
for (const [k, id] of ids.entries()) {
  await standAt(k);
  await verb('use');
  if (k === 0) {
    await at('grab', 0.4);
    await shot(`grab-${id}`);
    await resume();
  }
  await until((s) => s.hand !== null, `take ${id}`);
  await sleep(900);
  await place(0, 7.7, 0, -0.2);
  await sleep(500);
  await shot(`hold-${id}`);
  if (k === 0) {
    // Pour it: the throw's whip, mid-release
    await place(0, 7.3, 0, -0.35);
    await sleep(250);
    await verb('use');
    await at('throw', 0.4);
    await shot(`pour-${id}-whip`);
    await resume();
  } else if (k === 4) {
    await place(0, 7.3, 0, -0.35);
    await sleep(250);
    await verb('use');
  } else {
    await place(0, 12, 0, -0.2); // away from the cauldron: dropped, not poured
    await sleep(200);
    await verb('use');
  }
  await until((s) => s.hand === null, `let go of ${id}`);
  await sleep(1000);
}

// Stir: three points of the ladle's circle
await until((s) => s.cauldron >= 2, 'two ingredients in the cauldron');
await place(0, 7.3, 0, -0.35);
await sleep(300);
await verb('brew');
for (const [t, label] of [[0.35, 'stir-near'], [0.75, 'stir-far'], [1.1, 'stir-back']]) {
  await at('stir', t);
  await shot(label);
  await resume();
}
await sleep(1500);

// Potions: pick this one up, brew a second (two more ingredients), hold one
async function pickPotion(count) {
  // Stand over the loose potion (brews land around the cauldron) and look down at it
  for (let i = 0; i < 8 && (await state()).belt < count; i++) {
    const loose = (await state()).potions.find(([p]) => p.holder == null);
    if (loose) {
      const [, x, , pz] = loose;
      const side = pz > 5.5 ? 1 : -1; // stay out of the cauldron
      await place(x, pz + side * 0.9, side > 0 ? 0 : Math.PI, -0.75);
      await sleep(300);
      await verb('use');
    }
    await sleep(600);
  }
  await until((s) => s.belt >= count, 'pick up the potion');
  await sleep(1200);
}
await pickPotion(1);
for (const k of [1, 5]) {
  await standAt(k);
  await verb('use');
  await until((s) => s.hand !== null, 'take');
  await sleep(900);
  await place(0, 7.3, 0, -0.35);
  await sleep(250);
  await verb('use');
  await until((s) => s.hand === null, 'pour');
  await sleep(1000);
}
await until((s) => s.cauldron >= 2, 'two ingredients in the cauldron');
await verb('brew');
await sleep(2200);
await pickPotion(2);
await place(0, 8.4, 0, -0.12);
await sleep(500);
await shot('hold-potion');

// Grimoire: open, flip mid-turn, closing
await verb('book');
await at('bookOpen', 0.6);
await shot('grimoire-opening');
await resume();
await sleep(1600);
await shot('grimoire-open');
await verb('flip');
await at('bookFlip', 0.5);
await shot('grimoire-flip');
await resume();
await sleep(1000);
await verb('book');
await at('bookClose', 0.5);
await shot('grimoire-closing');
await resume();
await sleep(1500);

await verb('drink');
await at('drink', 0.95);
await shot('drink');
await resume();
await sleep(1600);

await place(0, 8.4, 0, -0.05);
await sleep(300);
await verb('throw');
await at('throw', 0.25);
await shot('throw-potion-cock');
await resume();
await at('throw', 0.5);
await shot('throw-potion-release');
await resume();
await sleep(800);

await browser.close();
if (errors.length) {
  console.error('errors:', errors);
  process.exit(1);
}
console.log(`${shots.length} captures, no runtime error`);
