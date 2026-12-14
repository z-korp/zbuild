// One solo on-chain round on the live site, headless (issue #72): a single player creates a party,
// launches it alone, plays a full FHEVM round and stays for the reveal and the skin offer.
// The lobby is clicked like a person would; the round is then played through the page's own relay
// socket (test automation: the script sends the player's walk itself, tools/qa/walkPath.mjs), choosing
// each recipe with tools/qa/grimoireSolver.mjs from the effects drunk so far. The page itself runs the
// end-of-round check on Sepolia (src/web3/verifyReveal.js). Every relay message, with the
// transaction hashes, goes to OUT/messages.jsonl; the end screen to OUT/gameover.txt and OUT/end.png.
//   node tools/qa/solo-chain-round.mjs https://zbuild-ten.vercel.app/ qa-out/solo-chain
// Headless needs the new headless mode (channel 'chromium') for a GPU adapter on macOS.
import { chromium } from 'playwright';
import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { FORAGE_SPOTS, CAULDRON, STONE_SPOTS, PORTAL, HOME } from '../../shared/level.js';
import { walk, SEND_HZ } from './walkPath.mjs';
import { STONE_RULE, INGREDIENTS } from '../../shared/grimoire.js';
import { makeSolver } from './grimoireSolver.mjs';

const URL_ = process.argv[2] ?? 'https://zbuild-ten.vercel.app/';
const OUT = process.argv[3] ?? 'qa-out/solo-chain';
mkdirSync(OUT, { recursive: true });
const LOG = `${OUT}/messages.jsonl`;
writeFileSync(LOG, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const say = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

const browser = await chromium.launch({ headless: true, channel: 'chromium', args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on('pageerror', (e) => say('pageerror', e.message.slice(0, 200)));
await page.exposeFunction('__out', (s) => appendFileSync(LOG, s + '\n'));
await page.addInitScript(() => {
  localStorage.setItem('zfusion-name', 'Judge');
  const Native = window.WebSocket;
  window.__t = { room: null, msgs: [], pos: null };
  window.WebSocket = class extends Native {
    constructor(...a) {
      super(...a);
      const url = String(a[0]);
      if (url.includes('/room/')) window.__t.room = this;
      this.addEventListener('message', (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.t === 'snap') return;
          window.__t.msgs.push(m);
          window.__out(JSON.stringify({ at: Date.now(), url: url.includes('/room/') ? 'room' : 'party', m }));
        } catch {}
      });
      const send = this.send.bind(this);
      this.send = (d) => {
        if (window.__t.pos && url.includes('/room/')) {
          try {
            const m = JSON.parse(d);
            if (m.t === 'state') {
              m.p = window.__t.pos;
              d = JSON.stringify(m);
            }
          } catch {}
        }
        send(d);
      };
    }
  };
});

const url = new URL(URL_);
url.searchParams.set('tutorial', '0');
await page.goto(url.href);
await page.locator('#party-create').click({ timeout: 120000 });
await page.locator('#party-launch').waitFor({ state: 'visible', timeout: 60000 });
say('lobby:', await page.locator('#party-wait').textContent());
await page.locator('#party-launch').click();
await page.waitForFunction(() => window.__t.msgs.some((m) => m.t === 'welcome'), null, { timeout: 120000 });
const me = await page.evaluate(() => window.__t.msgs.find((m) => m.t === 'welcome').id);
say('in room as', me, await page.evaluate(() => window.__t.room.url));
await page.getByRole('button', { name: /enter the forest|play|resume/i }).first().click({ timeout: 5000 }).catch(() => {});

let seen = 0;
const msgs = async () => page.evaluate(() => window.__t.msgs.length);
const since = async (from) => page.evaluate((f) => window.__t.msgs.slice(f), from);
const waitFor = async (pred, ms, label) => {
  const end = Date.now() + ms;
  for (;;) {
    const all = await since(0);
    for (let i = seen; i < all.length; i++) if (pred(all[i])) return all[i];
    if (Date.now() > end) throw new Error(`timeout: ${label}`);
    await sleep(500);
  }
};
const lab = async () => (await since(0)).filter((m) => m.t === 'lab').pop();
const send = (m) => page.evaluate((x) => window.__t.room.send(JSON.stringify(x)), m);
/** Where the relay has the player: the welcome spawn, then each walk's end. */
let here = null;
/** Walk to `p` (the relay checks every move, server/movement.js): one state message per step. */
const at = async (p) => {
  here ??= (await since(0)).findLast((m) => m.t === 'welcome' || m.t === 'restart')?.spawn ?? HOME;
  for (const q of walk(here, p)) {
    await page.evaluate((x) => {
      window.__t.pos = x;
      window.__t.room.send(JSON.stringify({ t: 'state', p: x, yaw: 0, pitch: 0, anim: 'walk' }));
    }, q);
    await sleep(1000 / SEND_HZ);
  }
  here = p;
  await sleep(250);
};
const hand = async () => (await since(0)).filter((m) => m.t === 'inventory').pop()?.hand ?? null;

const fhe = (await since(0)).find((m) => m.t === 'fhe' && m.kind === 'room');
say('fhe room', JSON.stringify(fhe));

const solver = makeSolver();
let needed = ['leap', 'giant', 'tiny'];
const stoneOfGoal = Object.fromEntries(Object.entries(STONE_RULE).map(([spot, goal]) => [goal, spot]));
const placed = new Set();
const drinks = [];

async function gatherIngredient(idx) {
  for (let tries = 0; tries < 40; tries++) {
    const l = await lab();
    const picked = new Set(l?.picked ?? []);
    const spots = FORAGE_SPOTS.map((s, i) => ({ s, i })).filter(({ s, i }) => s.ingredientIndex === idx && !picked.has(i));
    for (const { s, i } of spots) {
      await at([s.pos[0], s.pos[1], s.pos[2]]);
      await send({ t: 'take', i });
      await sleep(700);
      if (await hand()) return;
    }
    await sleep(1000);
  }
  throw new Error(`no ${INGREDIENTS[idx].id} to gather`);
}

async function brewAndDrink(recipe) {
  for (const idx of recipe) {
    await gatherIngredient(idx);
    await at([CAULDRON[0] + 1, 0, CAULDRON[2] + 1]);
    for (let i = 0; i < 120; i++) {
      seen = await msgs();
      await send({ t: 'pour' });
      await sleep(700);
      if (!(await hand())) break;
      await sleep(1500); // busy: a previous brew still seals or decrypts
    }
  }
  seen = await msgs();
  await send({ t: 'brew' });
  const brewed = await waitFor((m) => m.t === 'brewed', 20000, 'brewed');
  say('brewed potion', brewed.id, brewed.recipe.join('+'));
  await waitFor((m) => m.t === 'lab' && m.potions?.some((p) => p.id === brewed.id && p.ready), 240000, 'potion sealed on chain');
  seen = await msgs();
  await send({ t: 'pick', id: brewed.id });
  await waitFor((m) => m.t === 'inventory' && m.belt?.includes(brewed.id), 10000, 'picked');
  seen = await msgs();
  await send({ t: 'drink', slot: 0 });
  const r = await waitFor((m) => (m.t === 'drank' || m.t === 'fizzled') && m.target === me, 300000, 'drink');
  return r.t === 'drank' ? r.effect : null;
}

async function takeAndPlace(goal) {
  const spot = stoneOfGoal[goal];
  const id = STONE_SPOTS.findIndex((s) => s.id === spot);
  const st = (await lab()).stones[id];
  if (st.at === 'socket') return true;
  // Stand by the stone, on the ground of its spot (the island rock, the ledge top, the burrow floor)
  await at([st.p[0], st.at === 'home' ? STONE_SPOTS[id].height ?? 0 : 0, st.p[2]]);
  seen = await msgs();
  await send({ t: 'takeStone', id });
  const res = await waitFor((m) => (m.t === 'inventory' && m.stone === id) || (m.t === 'locked' && m.id === id), 20000, 'take stone').catch(() => null);
  if (!res || res.t === 'locked') return say('stone', spot, 'refused', JSON.stringify(res)), false;
  await at([PORTAL.x, 0, PORTAL.z + 2]);
  seen = await msgs();
  await send({ t: 'placeStone' });
  const s = await waitFor((m) => m.t === 'socketed', 20000, 'socketed');
  say('stone', spot, 'set', JSON.stringify(s));
  placed.add(goal);
  return true;
}

let ended = null;
try {
  while (needed.length) {
    const l = await lab();
    if (l?.over) break;
    const [recipe, goal, p] = solver.best(needed);
    say(`next: ${recipe.map((i) => INGREDIENTS[i].id).join('+')} for ${goal} (p=${p.toFixed(2)}, ${solver.count} tables left, night left ${Math.round((l?.nightLeft ?? 0) / 1000)}s)`);
    const effect = await brewAndDrink(recipe);
    if (!effect) {
      say('fizzled');
      continue;
    }
    drinks.push({ recipe, effect });
    solver.observe(recipe, effect);
    const got = solver.goalsOf(effect).filter((g) => needed.includes(g));
    say('drank', JSON.stringify(effect), 'opens', got.join(',') || 'nothing');
    for (const g of got) if (await takeAndPlace(g)) needed = needed.filter((x) => x !== g);
  }
  if (!needed.length) {
    await sleep(500);
    await at([PORTAL.x, 0, PORTAL.z]);
    ended = await waitFor((m) => m.t === 'victory' || m.t === 'midnight', 30000, 'victory');
  } else ended = await waitFor((m) => m.t === 'victory' || m.t === 'midnight', 900000, 'midnight');
  say('ended', ended.t);
  const revealed = await waitFor((m) => m.t === 'revealed', 600000, 'revealed');
  say('revealed', JSON.stringify(revealed).slice(0, 400));
  if (ended.t === 'victory') {
    const skin = await waitFor((m) => m.t === 'skinOffer' || m.t === 'skin', 300000, 'skin offer').catch((e) => (say(e.message), null));
    say('skin', JSON.stringify(skin));
  }
  await sleep(20000); // the browser's own end-of-round check on Sepolia
} catch (e) {
  say('ERROR', e.message);
}
writeFileSync(`${OUT}/drinks.json`, JSON.stringify(drinks, null, 1));
writeFileSync(`${OUT}/gameover.txt`, (await page.locator('body').innerText().catch(() => '')).slice(0, 20000));
await page.screenshot({ path: `${OUT}/end.png`, timeout: 20000 }).catch((e) => say('screenshot', e.message));
await browser.close();
say('done');
