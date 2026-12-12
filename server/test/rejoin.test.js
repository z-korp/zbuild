// Rejoining a round (issue #49), against the real relay (server/index.js) on its own port:
// a closed tab comes back to its seat, a seat nobody comes back to is freed, an empty room waits,
// a second connection takes a seat over, a late joiner gets the round as it is, the party host
// leaving does not end the game, and a relay restart starts a new round.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { FORAGE_SPOTS, CAULDRON } from '../../shared/level.js';

const GRACE_MS = 1200;
const PORT = 18_000 + Math.floor(Math.random() * 2000);
const URL_ = `ws://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let relay = null;
async function startRelay() {
  relay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
    cwd: new URL('..', import.meta.url),
    // ZF_DEV: the test puts its players by the plants and the cauldron at once (no movement check)
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', GRIMOIRE_MODE: 'local', ZF_DEV: '1', SEAT_GRACE_MS: String(GRACE_MS) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    relay.stdout.on('data', (d) => String(d).includes('relay on') && resolve());
    relay.on('exit', (code) => reject(new Error(`relay exited ${code}`)));
  });
  // Printed before the socket listens: wait until it accepts a connection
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
async function stopRelay() {
  if (!relay) return;
  const exited = new Promise((r) => relay.once('exit', r));
  relay.kill();
  await exited;
  relay = null;
}
after(stopRelay);

/** A client: every message kept, `next(t)` waits for the next one of a kind. */
function client(path) {
  const ws = new WebSocket(`${URL_}${path}`);
  const seen = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    seen.push(msg);
    for (const w of [...waiters]) if (w.match(msg)) waiters.splice(waiters.indexOf(w), 1) && w.resolve(msg);
  });
  const closed = new Promise((r) => ws.on('close', (code) => r(code)));
  const opened = new Promise((r) => ws.on('open', r));
  return {
    ws,
    seen,
    closed,
    send: (msg) => opened.then(() => ws.send(JSON.stringify(msg))),
    next(t, pred = () => true, timeout = 4000) {
      return new Promise((resolve, reject) => {
        const match = (m) => m.t === t && pred(m);
        waiters.push({ match, resolve });
        setTimeout(() => reject(new Error(`no ${t} within ${timeout} ms`)), timeout);
      });
    },
    last: (t) => seen.findLast((m) => m.t === t),
    close() {
      ws.close();
      return closed;
    },
  };
}
const seat = (n) => `seat-${n}-${Math.random().toString(36).slice(2, 12)}`;
async function join(room, token) {
  const c = client(`/room/${room}${token ? `?seat=${token}` : ''}`);
  [c.welcome, c.lab] = await Promise.all([c.next('welcome'), c.next('lab')]);
  return c;
}
/** Walk to forage spot `i` and pick its ingredient. */
async function forage(c, i) {
  c.send({ t: 'state', p: FORAGE_SPOTS[i].pos });
  await sleep(60);
  c.send({ t: 'take', i });
  return c.next('inventory', (m) => m.hand);
}
async function pourAtCauldron(c) {
  c.send({ t: 'state', p: [CAULDRON[0] + 1, 0, CAULDRON[2]] });
  await sleep(60);
  c.send({ t: 'pour' });
  return c.next('inventory', (m) => !m.hand);
}

test('relay', async (t) => {
  await startRelay();

  await t.test('each player gets a private clue of their own, and the same one after a rejoin', async () => {
    const room = `clue${Date.now()}`;
    const token = seat('a');
    const a = await join(room, token);
    const b = await join(room, seat('b'));
    const bot = await join(room, seat('bot'));
    a.send({ t: 'hello', name: 'Ada' });
    b.send({ t: 'hello', name: 'Bob' });
    bot.send({ t: 'hello', name: 'Bot', bot: true });
    const [mine, theirs] = (await Promise.all([a.next('clue'), b.next('clue')])).map((m) => m.clue);
    for (const c of [mine, theirs]) {
      assert.match(c.property, /^(size|gravity|speed|instability)$/);
      assert.ok(Number.isInteger(c.value) && Math.abs(c.value) <= 3);
    }
    assert.notEqual(mine.ingredient, theirs.ingredient, 'two players, two different ingredients');
    // Sent to its holder alone: nobody received anybody else's clue
    await sleep(100);
    assert.equal(a.seen.filter((m) => m.t === 'clue').length, 1);
    assert.equal(b.seen.filter((m) => m.t === 'clue').length, 1);
    assert.equal(bot.last('clue'), undefined, 'a bot gets no clue');

    await a.close();
    const back = await join(room, token);
    back.send({ t: 'hello', name: 'Ada' });
    assert.deepEqual((await back.next('clue')).clue, mine);
    await Promise.all([back.close(), b.close(), bot.close()]);
  });

  await t.test('close the tab and rejoin: same character, held item, potions and notebook', async () => {
    const room = `rejoin${Date.now()}`;
    const token = seat('a');
    const a = await join(room, token);
    const b = await join(room, seat('b'));
    // A brews a potion (two ingredients), picks it up, and holds a third ingredient
    for (const i of [0, 1]) {
      await forage(a, i);
      await pourAtCauldron(a);
    }
    a.send({ t: 'brew' });
    const brewed = await a.next('brewed');
    a.send({ t: 'pick', id: brewed.id });
    await a.next('inventory', (m) => m.belt.length === 1);
    await forage(a, 2);
    a.send({ t: 'state', p: [3, 0, 3], yaw: 1.2, pitch: -0.3 });
    await sleep(80);

    const left = b.next('leave');
    await a.close();
    assert.equal((await left).id, a.welcome.id);

    const back = b.next('join');
    const a2 = await join(room, token);
    assert.equal(a2.welcome.resumed, true);
    assert.equal(a2.welcome.id, a.welcome.id, 'same character');
    assert.deepEqual(a2.welcome.spawn, [3, 0, 3], 'where they stood');
    assert.equal(a2.welcome.you.yaw, 1.2);
    assert.ok(a2.welcome.you.hand, 'held item');
    assert.equal(a2.welcome.you.belt.length, 1, 'potion in the satchel');
    assert.deepEqual(a2.welcome.you.brewed, [{ id: brewed.id, recipe: brewed.recipe }], 'notebook');
    assert.equal((await back).player.id, a.welcome.id);
    // And they play on from there: they drink the potion, the notebook learns its effect
    a2.send({ t: 'drink', slot: 0 });
    const drank = await a2.next('drank');
    assert.equal(drank.potion, brewed.id);
    await a2.close();
    const a3 = await join(room, token);
    assert.deepEqual(a3.welcome.you.drunk, [{ potion: brewed.id, effect: drank.effect }]);
    await Promise.all([a3.close(), b.close()]);
  });

  await t.test('a seat nobody comes back to is freed after the grace time', async () => {
    const room = `vacate${Date.now()}`;
    const token = seat('a');
    const a = await join(room, token);
    const b = await join(room, seat('b'));
    await forage(a, 0);
    await pourAtCauldron(a);
    await forage(a, 1);
    await a.close();
    await sleep(GRACE_MS + 200);
    const a2 = await join(room, token);
    assert.equal(a2.welcome.resumed, undefined, 'a new seat');
    assert.notEqual(a2.welcome.id, a.welcome.id);
    // What they held fell to the ground, for anyone to pick up
    assert.equal(a2.lab.ground.length, 1, 'the held ingredient lies where they stood');
    await Promise.all([a2.close(), b.close()]);
  });

  await t.test('the lab as the others left it: ingredients on the ground, cauldron locked by a brew', async () => {
    const room = `labstate${Date.now()}`;
    const token = seat('a');
    const a = await join(room, token);
    const b = await join(room, seat('b'));
    // B puts an ingredient down, then brews: the cauldron locks for a while
    await forage(b, 3);
    b.send({ t: 'discard', p: [2, 0, 3] });
    await b.next('lab', (m) => m.ground.length === 1);
    for (const i of [0, 1]) {
      await forage(b, i);
      await pourAtCauldron(b);
    }
    await a.close();
    b.send({ t: 'brew' });
    await b.next('brewed');
    // A comes back during the brew: same seat, the ground item and the lock as everyone sees them
    const a2 = await join(room, token);
    assert.equal(a2.welcome.resumed, true);
    assert.equal(a2.lab.ground.length, 1);
    assert.equal(a2.lab.brewing, true, 'cauldron locked');
    await forage(a2, 2);
    a2.send({ t: 'state', p: [CAULDRON[0] + 1, 0, CAULDRON[2]] });
    await sleep(60);
    a2.send({ t: 'pour' });
    await a2.next('busy');
    await Promise.all([a2.close(), b.close()]);
  });

  await t.test('everyone leaves: the round waits for them, then is dropped', async () => {
    const room = `empty${Date.now()}`;
    const token = seat('a');
    const a = await join(room, token);
    await forage(a, 0);
    await pourAtCauldron(a);
    await a.close();
    await sleep(GRACE_MS / 3);
    const a2 = await join(room, token);
    assert.equal(a2.welcome.resumed, true);
    assert.deepEqual(a2.lab.cauldron.length, 1, 'same round: the cauldron kept its ingredient');
    await a2.close();
    await sleep(GRACE_MS + 300);
    const a3 = await join(room, token);
    assert.equal(a3.welcome.resumed, undefined);
    assert.equal(a3.lab.cauldron.length, 0, 'a fresh round');
    await a3.close();
  });

  await t.test('a second connection with the same seat takes it over (dropped network, duplicated tab)', async () => {
    const room = `takeover${Date.now()}`;
    const token = seat('a');
    const a = await join(room, token);
    const a2 = await join(room, token);
    assert.equal(await a.closed, 4000);
    assert.equal(a2.welcome.id, a.welcome.id);
    assert.equal(a2.welcome.players.length, 0, 'not listed twice');
    await a2.close();
  });

  await t.test('a player joining mid-round gets the round as it stands', async () => {
    const room = `late${Date.now()}`;
    const a = await join(room, seat('a'));
    await forage(a, 0);
    await pourAtCauldron(a);
    const late = await join(room, seat('late'));
    assert.equal(late.welcome.players.length, 1);
    assert.equal(late.lab.cauldron.length, 1);
    assert.ok((await a.next('join')).player.id === late.welcome.id);
    await Promise.all([a.close(), late.close()]);
  });

  await t.test('the party host leaves: the game goes on, and the code still leads to the room', async () => {
    const host = client('/party');
    const guest = client('/party');
    host.send({ t: 'party', op: 'create', name: 'Host' });
    const { code } = await host.next('party');
    guest.send({ t: 'party', op: 'join', code, name: 'Guest' });
    await guest.next('party', (m) => m.members.length === 2);
    guest.send({ t: 'party', op: 'ready', ready: true });
    await host.next('party', (m) => m.members.every((x) => x.ready || x.id === m.host));
    host.send({ t: 'party', op: 'start' });
    const { room } = await guest.next('party', (m) => m.room);
    // Both leave the lobby for the game, as the browser does
    await Promise.all([host.close(), guest.close()]);
    const h = await join(room, seat('h'));
    const g = await join(room, seat('g'));
    await h.close();
    await forage(g, 0);
    await pourAtCauldron(g);
    assert.equal((await g.next('lab')).cauldron.length, 1, 'the guest plays on alone');
    // A closed tab reopened on ?party=<code> lands in the same room
    const back = client('/party');
    back.send({ t: 'party', op: 'join', code, name: 'Host' });
    assert.equal((await back.next('party')).room, room);
    await Promise.all([back.close(), g.close()]);
  });

  await t.test('relay restart during a round: the seat is unknown, a new round starts', async () => {
    const room = `restart${Date.now()}`;
    const token = seat('a');
    const a = await join(room, token);
    await forage(a, 0);
    await stopRelay();
    await a.closed;
    await startRelay();
    const a2 = await join(room, token);
    assert.equal(a2.welcome.resumed, undefined);
    assert.equal(a2.lab.cauldron.length, 0);
    await a2.close();
  });
});
