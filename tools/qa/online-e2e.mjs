// End-to-end check of a hosted build against the live relay: two browser contexts join the
// same ?room=, enter the forest with real clicks/keys, each walks to the cauldron (W) and pours
// an ingredient (E), then one stirs (R) and the other drinks the potion.
// Foraging is sent through the page's own WebSocket (aiming at a far-off plant with the mouse is
// not worth automating): the relay checks every move (server/movement.js), so the script walks
// there and back (tools/qa/walkPath.mjs) in the page's state messages. Everything else is real input,
// and the lab runs on the relay. The relay must never correct either player ('moved'): honest
// play does not rubber-band.
//   node tools/qa/online-e2e.mjs https://zbuild-ten.vercel.app qa-out/online
// Runs headed (headless WebGPU captures hang on macOS); pointer lock is emulated because two
// automated windows cannot both hold OS focus.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS, CAULDRON } from '../../shared/level.js';
import { walk, SEND_HZ } from './walkPath.mjs';

const URL_ = process.argv[2] ?? 'https://zbuild-ten.vercel.app';
const OUT = process.argv[3] ?? 'qa-out/online';
mkdirSync(OUT, { recursive: true });
const room = `e2e${Date.now() % 100000}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => {
  console.error('FAIL', m);
  process.exit(1);
};

const browser = await chromium.launch({ headless: false, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
// Enter (or resume) the game, retrying until the game takes the (emulated) pointer lock
const enter = async (page) => {
  for (let i = 0; i < 30; i++) {
    if (await page.evaluate(() => !!document.pointerLockElement)) return;
    await page.getByRole('button', { name: /enter the forest|resume/i }).first().click({ timeout: 10000 }).catch(() => {});
    await sleep(1000);
  }
  fail('could not enter the game');
};
const open = async (name) => {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(`[${name}] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && console.error(`[${name} console] ${m.text().slice(0, 300)}`));
  await page.addInitScript((n) => {
    localStorage.setItem('zfusion-name', n);
    // Two automated windows cannot both hold OS focus, so real pointer lock drops: emulate it
    let locked = null;
    Object.defineProperty(Document.prototype, 'pointerLockElement', { get: () => locked });
    Element.prototype.requestPointerLock = function () {
      locked = this;
      setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')));
      return Promise.resolve();
    };
    Document.prototype.exitPointerLock = function () {
      locked = null;
      setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')));
    };
    const Native = window.WebSocket;
    // pos: while set, the position every state message carries (the scripted walk)
    window.__e2e = { sockets: [], last: {}, out: null, frames: 0, sent: [], pos: null, moved: [] };
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf((t) => { window.__e2e.frames++; cb(t); });
    window.WebSocket = class extends Native {
      constructor(...a) {
        super(...a);
        window.__e2e.sockets.push(this);
        this.addEventListener('message', (ev) => {
          try {
            const m = JSON.parse(ev.data);
            window.__e2e.last[m.t] = m;
            if (m.t === 'moved') window.__e2e.moved.push(m);
          } catch {}
        });
        const send = this.send.bind(this);
        this.send = (d) => {
          try {
            const m = JSON.parse(d);
            window.__e2e.sent.push(m.t);
            if (m.t === 'state' && window.__e2e.pos) {
              m.p = window.__e2e.pos;
              d = JSON.stringify(m);
            }
            if (m.t === 'state') window.__e2e.out = m;
          } catch {}
          send(d);
        };
      }
    };
  }, name);
  await page.goto(`${URL_}/?room=${room}`);
  await page.waitForFunction(() => window.__e2e.last.welcome, null, { timeout: 60000 });
  await enter(page);
  await page.waitForFunction(() => window.__e2e.out, null, { timeout: 90000 }).catch(async (e) => {
    console.log(await page.evaluate(() => [window.__e2e.frames, window.__e2e.sent.slice(0, 20), window.__e2e.sockets.map((s) => [s.url, s.readyState]), Object.keys(window.__e2e.last), !!document.pointerLockElement, document.getElementById('overlay').className]));
    throw e;
  });
  return page;
};
const ev = (page, fn, arg) => page.evaluate(fn, arg);
const roomSocket = (page, msg) =>
  ev(page, (m) => window.__e2e.sockets.find((s) => s.url.includes('/room/')).send(JSON.stringify(m)), msg);
const myPos = (page) => ev(page, () => window.__e2e.out.p);
const myId = (page) => ev(page, () => window.__e2e.last.welcome.id);
const lab = (page) => ev(page, () => window.__e2e.last.lab);
const shot = async (page, name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured', `${OUT}/${name}.png`);
};

const A = await open('Alice');
const B = await open('Bob');
const [idA, idB] = [await myId(A), await myId(B)];
console.log('room', room, 'ids', idA, idB);
await sleep(1500);
await enter(A);
await sleep(800);
await shot(A, '01-alice-sees-bob');

// Movement: Bob must see Alice's position change in its snapshots
const seen = () => ev(B, (id) => window.__e2e.last.snap?.players.find((p) => p.id === id)?.p, idA);
const before = await seen();
if (!before) fail('Bob does not see Alice');
await enter(A);
await A.keyboard.down('KeyD');
await sleep(3000);
await A.keyboard.up('KeyD');
await sleep(1000);
const after = await seen();
console.log('Alice as seen by Bob', before, '->', after);
if (Math.hypot(after[0] - before[0], after[2] - before[2]) < 0.5) fail('Alice did not move for Bob');
await shot(B, '02-bob-sees-alice-moved');

// Forage one ingredient each (different plants), then walk to the cauldron and pour with E
/** Walk the relay's idea of the player from `from` to `to`, one state message per step. */
const walkTo = async (page, from, to) => {
  for (const q of walk(from, to)) {
    await ev(page, (x) => {
      window.__e2e.pos = x;
      window.__e2e.sockets.find((s) => s.url.includes('/room/')).send(JSON.stringify({ t: 'state', p: x }));
    }, q);
    await sleep(1000 / SEND_HZ);
  }
};
const forage = async (page, spot) => {
  const back = await myPos(page);
  const at = [spot.pos[0], 0, spot.pos[2]];
  await walkTo(page, back, at);
  await roomSocket(page, { t: 'take', i: spot.index });
  await sleep(300);
  await walkTo(page, at, back);
  await ev(page, () => (window.__e2e.pos = null)); // the page's own position again, where it stood
  const inv = await ev(page, () => window.__e2e.last.inventory);
  if (!inv?.hand) fail(`take ${spot.id} failed`);
  console.log('holding', inv.hand);
};
const toCauldron = async (page) => {
  // The camera still faces -z (yaw 0): W/S move along z, A/D along x
  await enter(page);
  const held = new Set();
  const hold = async (key, on) => {
    if (on === held.has(key)) return;
    on ? held.add(key) : held.delete(key);
    await (on ? page.keyboard.down(key) : page.keyboard.up(key));
  };
  let d = Infinity;
  for (let i = 0; i < 300 && d > 1.8; i++) {
    const [x, , z] = await myPos(page);
    d = Math.hypot(x - CAULDRON[0], z - CAULDRON[2]);
    await hold('KeyW', z - CAULDRON[2] > 1.3);
    await hold('KeyS', z - CAULDRON[2] < -1.3);
    await hold('KeyA', x - CAULDRON[0] > 0.3);
    await hold('KeyD', x - CAULDRON[0] < -0.3);
    await sleep(100);
  }
  for (const k of [...held]) await hold(k, false);
  if (d > 2.3) fail(`could not reach the cauldron (d=${d.toFixed(2)})`);
};
await forage(A, FORAGE_SPOTS.find((s) => s.id === 'pumpkin'));
await forage(B, FORAGE_SPOTS.find((s) => s.id === 'bluecap'));
for (const page of [A, B]) {
  await toCauldron(page);
  await page.keyboard.press('KeyE');
  await sleep(800);
}
const pot = (await lab(A)).cauldron;
console.log('cauldron', pot);
if ((Array.isArray(pot) ? pot.length : pot) < 2) fail('cauldron did not get both ingredients');
await shot(B, '03-both-poured');

// Alice stirs (R); the relay brews and both clients see the potion
const potionsBefore = (await lab(B)).potions?.length ?? 0;
await enter(A);
await A.keyboard.press('KeyR');
await A.waitForFunction(() => window.__e2e.last.brewed, null, { timeout: 10000 }).catch(() => fail('no brewed'));
await B.waitForFunction((n) => (window.__e2e.last.lab?.potions?.length ?? 0) > n, potionsBefore, { timeout: 10000 });
console.log('brewed', await ev(A, () => window.__e2e.last.brewed));
await sleep(1500);
await shot(A, '04-alice-brewed');
await shot(B, '05-bob-sees-potion');

// Bob picks the potion up and drinks it; Alice sees the effect
const potion = (await lab(B)).potions.at(-1);
await roomSocket(B, { t: 'pick', id: potion.id });
await sleep(300);
await roomSocket(B, { t: 'drink', slot: 0 });
// A FHEVM relay answers after the drink tx and the KMS decryption (~15-60 s on Sepolia)
await A.waitForFunction((id) => window.__e2e.last.drank?.target === id, idB, { timeout: 90000 }).catch(() => fail('no drank'));
console.log('drank', await ev(A, () => window.__e2e.last.drank));
await sleep(800);
await shot(A, '06-alice-sees-bob-drink');
await shot(B, '07-bob-drank');
for (const [name, page] of [['Alice', A], ['Bob', B]]) {
  const moved = await ev(page, () => window.__e2e.moved);
  if (moved.length) fail(`${name} was corrected by the relay ${moved.length}x: ${JSON.stringify(moved.slice(0, 3))}`);
}
console.log('PASS room', room);
await browser.close();
