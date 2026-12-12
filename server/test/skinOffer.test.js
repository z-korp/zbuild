// The skin offer after a won round (issue #44) against the real relay (server/index.js) on its own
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

async function listening() {
  await new Promise((resolve, reject) => {
    relay.stdout.on('data', (d) => String(d).includes('relay on') && resolve());
    relay.on('exit', (code) => reject(new Error(`relay exited ${code}`)));
  });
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
