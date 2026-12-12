// Close the tab and rejoin (issue #49), two browser contexts against a local relay and Vite dev server:
// Alice brews a potion, puts it in her satchel and holds an ingredient; she closes her tab, Bob sees
// her leave; she opens the link again (same browser) and is back in her seat with her potion, her
// ingredient and her notebook, under the same id. Then Bob reloads: same seat, same session key.
//   npm --prefix server start   (PORT=8890)
//   VITE_ROOM_URL=ws://localhost:8890 npx vite --port 5290
//   node tools/rejoin-e2e.mjs http://localhost:5290 docs/captures-rejoin
// Runs headed (headless WebGPU captures hang on macOS).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS, CAULDRON } from '../shared/level.js';

const URL_ = process.argv[2] ?? 'http://localhost:5290';
const OUT = process.argv[3] ?? 'docs/captures-rejoin';
mkdirSync(OUT, { recursive: true });
const room = `rejoin${Date.now() % 100000}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => {
  console.error('FAIL', m);
  process.exit(1);
};
const check = (ok, m) => (ok ? console.log('ok', m) : fail(m));

const browser = await chromium.launch({
  headless: false,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'],
});

/** Spy on the page's WebSockets: the last message of each kind, and every message. */
const spy = (name) => {
  localStorage.setItem('zfusion-name', name);
  const Native = window.WebSocket;
  window.__e2e = { last: {}, log: [], sockets: [] };
  window.WebSocket = class extends Native {
    constructor(...a) {
      super(...a);
      window.__e2e.sockets.push(this);
      this.addEventListener('message', (ev) => {
        const m = JSON.parse(ev.data);
        window.__e2e.last[m.t] = m;
        if (m.t !== 'snap') window.__e2e.log.push(m);
      });
    }
  };
};

/** Open the room in a tab of `ctx` and wait until the relay welcomed it. */
async function open(ctx, name) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(`[${name}] ${e.message}`));
  await page.addInitScript(spy, name);
  await page.goto(`${URL_}/?room=${room}`);
  await page.waitForFunction(() => window.__e2e.last.welcome && window.__zf?.net()?.id != null, null, { timeout: 90000 });
  // Play without pointer lock (two automated windows cannot both hold it): hide "Click to play"
  await page.evaluate(() => {
    window.__zf.onEnterGame();
    window.__zf.scripted = true;
    document.getElementById('overlay').classList.add('hidden');
  });
  return page;
}
const ev = (page, fn, arg) => page.evaluate(fn, arg);
const send = (page, msg) => ev(page, (m) => window.__zf.net().send(m), msg);
const teleport = async (page, [x, , z]) => {
  await page.bringToFront(); // a window in the background may stop rendering, and sending
  // Until the relay's snapshot has the new position (the game sends it with its next frame);
  // the move is repeated, as the character controller can hold it back for a frame
  for (let i = 0; i < 40; i++) {
    await ev(page, ([px, pz]) => window.__zf.teleport(px, 0, pz), [x, z]);
    await sleep(250);
    const there = await ev(
      page,
      ([px, pz]) => {
        const me = window.__e2e.last.snap?.players.find((p) => p.id === window.__zf.net().id);
        return me && Math.hypot(me.p[0] - px, me.p[2] - pz) < 0.6;
      },
      [x, z],
    );
    if (there) return;
  }
  fail(`could not move to ${x}, ${z}`);
};
const waitMsg = (page, t, pred = 'true') => page.waitForFunction(([kind, p]) => window.__e2e.log.some((m) => m.t === kind && new Function('m', `return ${p}`)(m)), [t, pred], { timeout: 15000 });
const shot = async (page, name) => {
  await page.bringToFront();
  await page.waitForFunction(() => !document.body.classList.contains('booting'), null, { timeout: 120000 });
  await sleep(1200);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured', `${OUT}/${name}.png`);
};

const ctxA = await browser.newContext({ viewport: { width: 960, height: 540 } });
const ctxB = await browser.newContext({ viewport: { width: 960, height: 540 } });
let A = await open(ctxA, 'Alice');
let B = await open(ctxB, 'Bob');
const idA = await ev(A, () => window.__e2e.last.welcome.id);
console.log('room', room, 'Alice', idA);

// Alice brews a potion of two ingredients, picks it up, then forages a third and holds it
for (const spot of FORAGE_SPOTS.slice(0, 2)) {
  await teleport(A, spot.pos);
  await send(A, { t: 'take', i: spot.index });
  await A.waitForFunction(() => window.__zf.lab.hand, null, { timeout: 5000 });
  await teleport(A, [CAULDRON[0] + 1.2, 0, CAULDRON[2] + 0.5]);
  await send(A, { t: 'pour' });
  await A.waitForFunction(() => !window.__zf.lab.hand, null, { timeout: 5000 });
}
await send(A, { t: 'brew' });
await waitMsg(A, 'brewed');
const potion = await ev(A, () => window.__e2e.last.brewed.id);
await send(A, { t: 'pick', id: potion });
await A.waitForFunction(() => window.__zf.lab.belt.length === 1, null, { timeout: 5000 });
await teleport(A, FORAGE_SPOTS[2].pos);
await send(A, { t: 'take', i: 2 });
await A.waitForFunction(() => window.__zf.lab.hand, null, { timeout: 5000 });
// Both stand near the spawn, facing each other
await teleport(A, [-1, 0, 2]);
await ev(A, () => window.__zf.look(-2.3, 0));
await teleport(B, [1.5, 0, 4.5]);
await ev(B, () => window.__zf.look(0.6, 0));
const before = await ev(A, () => ({ hand: window.__zf.lab.hand, belt: [...window.__zf.lab.belt], notes: window.__zf.notebook.entries.size }));
console.log('Alice before closing', before);
await shot(A, '01-alice-holding-before-close');
await shot(B, '02-bob-sees-alice');

// Alice closes her tab
await A.close();
await waitMsg(B, 'leave', `m.id === ${idA}`);
check(true, 'Bob saw Alice leave');
await shot(B, '03-bob-alice-gone');

// She opens the link again in the same browser: back in her seat
A = await open(ctxA, 'Alice');
const welcome = await ev(A, () => window.__e2e.last.welcome);
check(welcome.resumed === true && welcome.id === idA, `Alice resumed her seat (id ${welcome.id})`);
await A.waitForFunction(() => window.__zf.lab.belt.length === 1, null, { timeout: 5000 }).catch(async (e) => {
  console.log(await ev(A, () => [window.__zf.lab.belt, window.__zf.lab.hand, JSON.stringify(window.__e2e.last.welcome.you), window.__e2e.last.inventory]));
  throw e;
});
const afterA = await ev(A, () => ({ hand: window.__zf.lab.hand, belt: [...window.__zf.lab.belt], notes: window.__zf.notebook.entries.size, p: window.__zf.player.position.toArray() }));
console.log('Alice after rejoining', afterA);
check(afterA.hand === before.hand, 'held item back');
check(afterA.belt[0] === before.belt[0], 'potion back in the satchel');
check(afterA.notes === before.notes && afterA.notes > 0, 'notebook back');
check(Math.hypot(afterA.p[0] + 1, afterA.p[2] - 2) < 0.5, 'where she stood');
await waitMsg(B, 'join', `m.player.id === ${idA}`);
check(true, 'Bob saw Alice come back');
await shot(A, '04-alice-back-with-her-things');
await shot(B, '05-bob-sees-alice-back');

// Bob reloads: same seat, same session key (sessionStorage)
const idB = await ev(B, () => window.__e2e.last.welcome.id);
const keyB = await ev(B, () => sessionStorage.getItem('blindbrew-session-key'));
await B.reload();
await B.waitForFunction(() => window.__e2e?.last.welcome, null, { timeout: 90000 });
const wB = await ev(B, () => window.__e2e.last.welcome);
check(wB.resumed === true && wB.id === idB, 'Bob reloaded into his seat');
check((await ev(B, () => sessionStorage.getItem('blindbrew-session-key'))) === keyB, 'session key survived the reload');

console.log('PASS room', room);
await browser.close();
