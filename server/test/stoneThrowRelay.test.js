// Real WebSocket relay with movement validation ENABLED. Dev grants a test potion only;
// both players walk through the level normally. GRIMOIRE_MODE=local never sends transactions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { STONE_SPOTS } from '../../shared/level.js';
import { walk, SEND_HZ } from '../../tools/qa/walkPath.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 5000) {
  const end = Date.now() + timeout;
  while (!fn()) {
    assert.ok(Date.now() < end, 'timed out waiting for relay');
    await sleep(20);
  }
  return fn();
}

test('relay: validated player throws 18m to a neutral teammate who picks up and sockets it', { timeout: 45000 }, async () => {
  const port = 25000 + Math.floor(Math.random() * 2000);
  const relay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', GRIMOIRE_MODE: 'local', ZF_DEV: '1', MOVE_CHECK: '1', SEAT_GRACE_MS: '1000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const sockets = [];
  try {
    let ready = false;
    relay.stdout.on('data', (d) => { if (String(d).includes('relay on')) ready = true; });
    await until(() => ready);
    async function join() {
      for (let attempt = 0; attempt < 50; attempt++) {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/room/stonethrow`);
        sockets.push(ws);
        const seen = [];
        ws.on('message', (d) => seen.push(JSON.parse(d)));
        const opened = await new Promise((resolve) => {
          ws.on('open', () => resolve(true));
          ws.on('error', () => resolve(false));
        });
        if (!opened) { await sleep(100); continue; }
        const last = (t) => seen.findLast((m) => m.t === t);
        await until(() => last('welcome'));
        return { seen, last, send: (msg) => ws.send(JSON.stringify(msg)) };
      }
      throw new Error('relay did not accept connections');
    }
    const ada = await join(), bob = await join();
    const move = async (c, from, to, speed = 3) => {
      for (const p of walk(from, to, speed)) { c.send({ t: 'state', p }); await sleep(1000 / SEND_HZ); }
    };
    ada.send({ t: 'dev', fx: { scale: 0.5, gravity: 1, speed: 1 } });
    await until(() => ada.last('drank'));
    const home = [0, 0, STONE_SPOTS[2].stone[2]];
    await Promise.all([
      move(ada, ada.last('welcome').spawn, home),
      move(bob, bob.last('welcome').spawn, [0, 0, -10]),
    ]);
    ada.send({ t: 'takeStone', id: 2 });
    await until(() => ada.last('inventory')?.stone === 2);
    await move(ada, home, [0, 0, 8]);
    ada.send({ t: 'dev', fx: { scale: 1, gravity: 1, speed: 1 } });
    await until(() => ada.last('drank')?.effect.scale === 1);
    bob.send({ t: 'throwStone', aim: [0, 0, -1] });
    await sleep(100);
    assert.equal(bob.last('lab').stones[2].at, 'held', 'a non-holder cannot throw');
    ada.send({ t: 'throwStone', aim: [0, 0, -1] });
    await until(() => ada.last('lab').stones[2].at === 'flying');
    await until(() => bob.last('lab').stones[2].at === 'flying');
    assert.equal(ada.last('inventory').stone, null);
    assert.deepEqual(ada.last('lab').stones[2], bob.last('lab').stones[2]);
    await until(() => bob.last('stoneLanded'));
    const landing = bob.last('stoneLanded');
    assert.equal(landing.reason, null);
    assert.ok(Math.hypot(landing.p[0], landing.p[2] - 8) >= 14);
    assert.deepEqual(ada.last('stoneLanded'), landing);
    assert.deepEqual(ada.last('lab').stones[2].p, bob.last('lab').stones[2].p);
    bob.send({ t: 'takeStone', id: 2 });
    await until(() => bob.last('inventory')?.stone === 2);
    bob.send({ t: 'placeStone' });
    await until(() => bob.last('lab').sockets[2] === 2);
    for (const c of [ada, bob]) assert.equal(c.seen.filter((m) => m.t === 'moved').length, 0, 'no movement correction or stone rollback');
  } finally {
    for (const ws of sockets) ws.close();
    relay.kill();
  }
});
