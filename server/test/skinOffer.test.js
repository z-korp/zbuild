// The skin offer after a won round (issue #44), and who may wear an NFT skin, against the real relay (server/index.js) on its own
// port, with ZF_DEV's simulated rewards: every winner is offered a skin, and a winner who reloads
// during the end screen gets the offer again (rejoin, issue #49); a newcomer to the room does not.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { PORTAL } from '../../shared/level.js';

const PORT = 20_000 + Math.floor(Math.random() * 2000);
const URL_ = `ws://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const relay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', GRIMOIRE_MODE: 'local', ZF_DEV: '1', SEAT_GRACE_MS: '5000' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
after(() => relay.kill());

const started = new Promise((resolve, reject) => {
  relay.stdout.on('data', (d) => String(d).includes('relay on') && resolve());
  relay.on('exit', (code) => reject(new Error(`relay exited ${code}`)));
});

async function listening() {
  await started;
  for (let i = 0; i < 50; i++) {
    const ok = await new Promise((r) => {
      const ws = new WebSocket(`${URL_}/party`);
      ws.on('open', () => r(ws.close() ?? true));
      ws.on('error', () => r(false));
    });
    if (ok) return;
    await sleep(100);
  }
  throw new Error('relay not listening');
}

/** A client of room `room` in seat `seat`: every message kept, `next(t)` waits for one of a kind. */
function join(room, seat) {
  const ws = new WebSocket(`${URL_}/room/${room}?seat=${seat}`);
  const seen = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    seen.push(msg);
    for (const w of [...waiters]) if (w.t === msg.t) waiters.splice(waiters.indexOf(w), 1) && w.resolve(msg);
  });
  const opened = new Promise((r) => ws.on('open', r));
  const closed = new Promise((r) => ws.on('close', r));
  return {
    seen,
    send: (msg) => opened.then(() => ws.send(JSON.stringify(msg))),
    next: (t, timeout = 4000) =>
      new Promise((resolve, reject) => {
        waiters.push({ t, resolve });
        setTimeout(() => reject(new Error(`no ${t} within ${timeout} ms`)), timeout);
      }),
    close: () => (ws.close(), closed),
  };
}

test('a winner who reloads during the end screen is offered their skin again', async () => {
  await listening();
  const room = `skins${Date.now()}`;
  const token = `seat-winner-${Math.random().toString(36).slice(2, 12)}`;
  const a = join(room, token);
  await a.next('welcome');
  a.send({ t: 'dev', openPortal: true });
  await sleep(100);
  const offered = a.next('skinOffer');
  a.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z] });
  const offer = await offered;
  assert.equal(offer.mode, 'mock');
  assert.match(offer.roomId, /^mock-/);

  await a.close();
  const back = join(room, token);
  const welcome = await back.next('welcome');
  assert.equal(welcome.resumed, true);
  const again = await back.next('skinOffer');
  assert.equal(again.roomId, offer.roomId, 'the same won room');

  // Someone who was not in the round is not a winner of it
  const newcomer = join(room, `seat-late-${Math.random().toString(36).slice(2, 12)}`);
  await newcomer.next('welcome');
  await sleep(300);
  assert.ok(!newcomer.seen.some((m) => m.t === 'skinOffer'));
  await Promise.all([back.close(), newcomer.close()]);
});

test('the relay refuses an NFT skin to a player whose wallet does not hold it; starters pass', async () => {
  await listening();
  // No chain in ZF_DEV: no wallet holds any NFT skin
  const { SKINS } = await import('../../shared/skins.js');
  const starter = SKINS.find((s) => s.starter).id;
  const nft = SKINS.find((s) => !s.starter).id;
  // The lobby: a member asking for an NFT skin with no wallet gets a free starter instead
  const party = new WebSocket(`${URL_}/party`);
  const views = [];
  party.on('message', (raw) => views.push(JSON.parse(raw)));
  await new Promise((r) => party.on('open', r));
  const view = async (pred) => {
    for (let i = 0; i < 40; i++) {
      const v = views.findLast((m) => m.t === 'party');
      if (v && pred(v)) return v;
      await sleep(50);
    }
    throw new Error('no such party view');
  };
  party.send(JSON.stringify({ t: 'party', op: 'create', name: 'Ada', skin: nft }));
  const me = (v) => v.members.find((m) => m.id === v.you);
  const first = await view((v) => me(v));
  assert.notEqual(me(first).skin, nft);
  assert.ok(SKINS.find((s) => s.id === me(first).skin).starter);
  party.send(JSON.stringify({ t: 'party', op: 'profile', skin: starter }));
  await view((v) => me(v).skin === starter);
  party.send(JSON.stringify({ t: 'party', op: 'profile', skin: nft }));
  await sleep(300);
  assert.equal(me(views.findLast((m) => m.t === 'party')).skin, starter, 'the NFT skin is refused, the pick stays');
  party.close();

  // In game: the hello's NFT skin is refused, the starter stays in every snapshot
  const a = join('skin-owner', 'a');
  await a.next('welcome');
  a.send({ t: 'hello', name: 'Ada', hue: 1, skin: nft });
  await sleep(400);
  const snap = await a.next('snap');
  const mine = snap.players.find((p) => p.name === 'Ada');
  assert.ok(mine && mine.skin !== nft && SKINS.find((s) => s.id === mine.skin).starter, `in game wears ${mine?.skin}`);
  await a.close();
});

test('the end screen stays until a player asks to play again (issue #78)', async () => {
  await listening();
  const room = `again${Date.now()}`;
  const a = join(room, `seat-again-${Math.random().toString(36).slice(2, 12)}`);
  await a.next('welcome');
  a.send({ t: 'dev', openPortal: true });
  await sleep(100);
  const won = a.next('victory');
  const offered = a.next('skinOffer');
  a.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z] });
  const victory = await won;
  assert.equal(victory.restartIn, undefined, 'no restart countdown');
  await offered;
  // The skin offer follows the end screen, never ahead of it
  assert.ok(a.seen.findIndex((m) => m.t === 'skinOffer') > a.seen.findIndex((m) => m.t === 'victory'));
  await sleep(600);
  assert.ok(!a.seen.some((m) => m.t === 'restart'), 'no next night on its own');
  const restarted = a.next('restart');
  a.send({ t: 'again' });
  await restarted;
  // A second ask in the new night changes nothing
  a.send({ t: 'again' });
  await sleep(300);
  assert.equal(a.seen.filter((m) => m.t === 'restart').length, 1);
  await a.close();
});
