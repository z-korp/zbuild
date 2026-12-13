// Movement check against the real relay (server/index.js, issue #80), without ZF_DEV: a client
// that walks gets where it goes and forages there; one that rewrites its position to stand on
// the island is held back, told where the relay keeps it, and cannot take the stone.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { BURROW, FORAGE_SPOTS, PORTAL, STONE_SPOTS, STONE_RANGE } from '../../shared/level.js';
import { walk, SEND_HZ } from '../../tools/qa/walkPath.mjs';
import { FX_GRACE_MS } from '../movement.js';

const PORT = 20_000 + Math.floor(Math.random() * 2000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const relay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', GRIMOIRE_MODE: 'local', ZF_DEV: '', SEAT_GRACE_MS: '1000' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
after(() => relay.kill());
const listening = new Promise((resolve, reject) => {
  relay.stdout.on('data', (d) => String(d).includes('relay on') && resolve());
  relay.on('exit', (code) => reject(new Error(`relay exited ${code}`)));
});

async function join(room, port = PORT, ready = listening) {
  await ready;
  for (let i = 0; i < 50; i++) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/room/${room}`);
    const seen = [];
    ws.on('message', (raw) => seen.push(JSON.parse(raw)));
    const ok = await new Promise((r) => {
      ws.on('open', () => r(true));
      ws.on('error', () => r(false));
    });
    if (!ok) {
      await sleep(100);
      continue;
    }
    while (!seen.some((m) => m.t === 'welcome')) await sleep(10);
    return {
      seen,
      send: (m) => ws.send(JSON.stringify(m)),
      last: (t) => seen.findLast((m) => m.t === t),
      me: () => seen.findLast((m) => m.t === 'snap')?.players.find((p) => p.id === seen.find((w) => w.t === 'welcome').id),
      close: () => ws.close(),
    };
  }
  throw new Error('relay not listening');
}

test('an honest walk reaches a plant and forages it', async () => {
  const c = await join(`walk${Date.now()}`);
  const spawnAt = c.last('welcome').spawn;
  const spot = [...FORAGE_SPOTS].sort((a, b) => Math.hypot(a.pos[0] - spawnAt[0], a.pos[2] - spawnAt[2]) - Math.hypot(b.pos[0] - spawnAt[0], b.pos[2] - spawnAt[2]))[0];
  for (const p of walk(spawnAt, spot.pos)) {
    c.send({ t: 'state', p });
    await sleep(1000 / SEND_HZ);
  }
  c.send({ t: 'take', i: spot.index });
  await sleep(200);
  assert.equal(c.seen.filter((m) => m.t === 'moved').length, 0, 'never corrected');
  assert.ok(c.last('inventory')?.hand, 'holds the ingredient');
  c.close();
});

test('a client that puts itself on the island is held back and cannot take the stone', async () => {
  const c = await join(`cheat${Date.now()}`);
  const island = STONE_SPOTS[0].stone;
  for (let i = 0; i < 10; i++) {
    c.send({ t: 'state', p: [...island] });
    await sleep(50);
  }
  c.send({ t: 'takeStone', id: 0 });
  await sleep(300);
  const moved = c.last('moved');
  assert.ok(moved, 'told where the relay keeps it');
  assert.ok(Math.hypot(moved.p[0] - island[0], moved.p[2] - island[2]) > STONE_RANGE);
  const me = c.me();
  assert.ok(Math.hypot(me.p[0] - island[0], me.p[2] - island[2]) > STONE_RANGE, 'others do not see it there');
  assert.equal(c.seen.some((m) => m.t === 'inventory' && m.stone === 0), false, 'no stone');
  assert.equal(c.seen.some((m) => m.t === 'locked'), false, 'not even asked: out of reach');
  c.close();
});

test('relay with MOVE_CHECK=1: walking out of the burrow after Tiny expires sends zero moved snap-backs and keeps the stone', async () => {
  const devPort = PORT + 1;
  const devRelay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: String(devPort), HOST: '127.0.0.1', GRIMOIRE_MODE: 'local', ZF_DEV: '1', MOVE_CHECK: '1', SEAT_GRACE_MS: '1000' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    const devListening = new Promise((resolve, reject) => {
      devRelay.stdout.on('data', (d) => String(d).includes('relay on') && resolve());
      devRelay.on('exit', (code) => reject(new Error(`dev relay exited ${code}`)));
    });
    const c = await join(`burrow${Date.now()}`, devPort, devListening);
    const { seen, send, last } = c;
    const spawnAt = last('welcome').spawn;
    const burrow = STONE_SPOTS[2];
    const burrowFloor = [burrow.stone[0], 0, burrow.stone[2]];

    // 1. Drink Tiny and walk into the burrow to grab the burrow stone
    send({ t: 'dev', fx: { scale: 0.5, gravity: 1, speed: 1 } });
    while (!seen.some((m) => m.t === 'drank')) await sleep(10);
    for (const p of walk(spawnAt, burrowFloor, 3.0)) {
      send({ t: 'state', p });
      await sleep(1000 / SEND_HZ);
    }
    send({ t: 'takeStone', id: 2 });
    await sleep(150);
    assert.equal(last('inventory')?.stone, 2, 'picked up the burrow stone while Tiny');

    // 2. Tiny wears off (back to normal scale 1) and FX_GRACE_MS elapses while still in the burrow
    send({ t: 'dev', fx: { scale: 1, gravity: 1, speed: 1 } });
    await sleep(FX_GRACE_MS + 250);

    // 3. Walk out of the burrow all the way to the portal carrying the stone — ZERO moved snap-backs!
    const portalAt = [PORTAL.x, 0, PORTAL.z + 2];
    for (const p of walk(burrowFloor, portalAt, 3.0)) {
      send({ t: 'state', p });
      await sleep(1000 / SEND_HZ);
    }
    await sleep(150);
    assert.equal(seen.filter((m) => m.t === 'moved').length, 0, 'never snapped back while exiting the burrow after Tiny expired');
    assert.equal(last('inventory')?.stone, 2, 'kept the burrow stone all the way out');

    // 4. Socket the stone at the portal
    send({ t: 'placeStone' });
    await sleep(150);
    assert.equal(last('socketed')?.count, 1, 'burrow stone socketed into portal');

    // 5. Now clear and normal-sized, walking back into the burrow without Tiny IS blocked
    for (const p of walk(portalAt, burrowFloor, 3.5)) {
      send({ t: 'state', p });
      await sleep(1000 / SEND_HZ);
    }
    await sleep(150);
    assert.ok(seen.filter((m) => m.t === 'moved').length > 0, 'non-tiny re-entry into burrow is blocked by relay');
    const finalPos = c.me()?.p;
    assert.ok(finalPos && finalPos[2] < BURROW.roof.min[2], `kept outside burrow mouth (z=${finalPos?.[2]})`);
    c.close();
  } finally {
    devRelay.kill();
  }
});
