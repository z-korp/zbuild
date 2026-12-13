// Movement check against the real relay (server/index.js, issue #80), without ZF_DEV: a client
// that walks gets where it goes and forages there; one that rewrites its position to stand on
// the island is held back, told where the relay keeps it, and cannot take the stone.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { FORAGE_SPOTS, STONE_SPOTS, STONE_RANGE } from '../../shared/level.js';
import { walk, SEND_HZ } from '../../tools/qa/walkPath.mjs';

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

async function join(room) {
  await listening;
  for (let i = 0; i < 50; i++) {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/room/${room}`);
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
