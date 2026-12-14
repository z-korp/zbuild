// Real WebSocket protocol, always local grimoire: no wallet, RPC or chain transactions.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { applyKnockback, createKnockback, stepKnockback } from '../../shared/physics.js';

const port = 26000 + Math.floor(Math.random() * 2000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const relay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), GRIMOIRE_MODE: 'local', ZF_DEV: '1', MOVE_CHECK: '1', SEAT_GRACE_MS: '1000' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const sockets = new Set();
after(() => { for (const ws of sockets) ws.terminate(); relay.kill(); });
const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('local relay did not start')), 10000);
  relay.stdout.on('data', (data) => {
    if (String(data).includes('relay on')) { clearTimeout(timer); resolve(); }
  });
  relay.on('exit', (code) => { clearTimeout(timer); reject(new Error(`local relay exited: ${code}`)); });
});
async function until(fn) {
  const start = Date.now();
  while (!fn()) {
    assert.ok(Date.now() - start < 5000, 'timed out waiting for relay');
    await sleep(10);
  }
}
async function join(room) {
  await ready;
  for (let attempt = 0; attempt < 30; attempt++) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/room/${room}`);
    sockets.add(ws);
    const seen = [];
    ws.on('message', (raw) => seen.push(JSON.parse(raw)));
    const opened = await new Promise((resolve) => {
      ws.once('open', () => resolve(true));
      ws.on('error', () => resolve(false));
    });
    if (!opened) { await sleep(100); continue; }
    await until(() => seen.some((m) => m.t === 'welcome'));
    const welcome = seen.find((m) => m.t === 'welcome');
    return { ws, seen, id: welcome.id, spawn: welcome.spawn, send: (msg) => ws.send(JSON.stringify(msg)), hits: () => seen.filter((m) => m.t === 'knockback') };
  }
  throw new Error('local relay did not accept connections');
}
async function setup(t, targetX = 1.5) {
  const room = `punch${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const clients = await Promise.all([join(room), join(room), join(room)]);
  t.after(() => clients.forEach((c) => c.ws.close()));
  const xs = [0, targetX, -1.5];
  // Walk from random spawn using the production movement guard, without a teleport bypass.
  for (let i = 1; i <= 30; i++) {
    clients.forEach((c, n) => c.send({ t: 'state', p: [c.spawn[0] + (xs[n] - c.spawn[0]) * i / 30, 0, c.spawn[2] + (5 - c.spawn[2]) * i / 30] }));
    await sleep(50);
  }
  for (const c of clients) assert.equal(c.seen.filter((m) => m.t === 'moved').length, 0, 'setup walked honestly');
  return clients;
}

test('relay authorizes an in-range hit and broadcasts the same impulse to attacker, victim and witness', async (t) => {
  const [a, b, witness] = await setup(t);
  a.send({ t: 'punch', dir: [1, 0], to: a.id, vx: 999, power: 999 });
  await until(() => witness.hits().length);
  const hit = a.hits()[0];
  assert.deepEqual(b.hits(), [hit]);
  assert.deepEqual(witness.hits(), [hit]);
  assert.deepEqual([hit.from, hit.to, hit.vx, hit.vy, hit.vz, hit.power], [a.id, b.id, 10, 4.2, 0, 1]);
  for (let i = 0; i < 10; i++) a.send({ t: 'punch', dir: [1, 0] });
  a.send({ t: 'knockback', from: a.id, to: b.id, vx: 10000, vy: 10000, vz: 0 });
  await sleep(100);
  assert.equal(b.hits().length, 1, 'spam and client-authored hits are ignored');
});

test('Giant punches Tiny; resulting flight snapshots produce zero moved corrections', async (t) => {
  const [a, b] = await setup(t);
  a.send({ t: 'dev', fx: { scale: 3, gravity: 1, speed: 1 } });
  b.send({ t: 'dev', fx: { scale: 0.4, gravity: 1, speed: 1 } });
  await until(() => b.seen.some((m) => m.t === 'drank') && a.seen.some((m) => m.t === 'drank'));
  a.send({ t: 'punch', dir: [1, 0] });
  await until(() => b.hits().length);
  const hit = b.hits()[0];
  assert.equal(hit.power, 2.2);
  const state = createKnockback();
  applyKnockback(state, hit);
  let x = 1.5, y = 0, vy = hit.vy;
  for (let i = 0; i < 26; i++) {
    x += stepKnockback(state, 0.05).x;
    vy -= 14 * 0.05;
    y = Math.max(0, y + vy * 0.05);
    if (y === 0) vy = 0;
    b.send({ t: 'state', p: [x, y, 5], anim: y > 0 ? 'jump' : 'idle' });
    await sleep(50);
  }
  assert.equal(b.seen.filter((m) => m.t === 'moved').length, 0);
  const remote = a.seen.findLast((m) => m.t === 'snap').players.find((p) => p.id === b.id);
  assert.ok(Math.abs(remote.p[0] - x) < 0.01);
  assert.ok(x > 11, 'Tiny travelled almost ten metres');
});

test('relay ignores out-of-range, behind-back, malformed, held-item and self punches', async (t) => {
  const [a, b, witness] = await setup(t, 3);
  // Both other players are outside the forward reach; sender cannot target itself.
  for (const dir of [[1, 0], [0, 0], [null, 1]]) a.send({ t: 'punch', dir, to: a.id });
  await sleep(800);
  a.send({ t: 'state', book: true });
  a.send({ t: 'punch', dir: [-1, 0] }); // witness would be in range, but hands hold the book
  await sleep(100);
  assert.deepEqual([a.hits().length, b.hits().length, witness.hits().length], [0, 0, 0]);
  a.send({ t: 'state', book: false });
  a.send({ t: 'punch', dir: [-1, 0] });
  await until(() => witness.hits().length);
  assert.equal(witness.hits()[0].to, witness.id, 'same nearby player is hittable once facing them empty-handed');
});

test('Tiny punches Giant with the clamped gentle impulse', async (t) => {
  const [a, b] = await setup(t);
  a.send({ t: 'dev', fx: { scale: 0.4, gravity: 1, speed: 1 } });
  b.send({ t: 'dev', fx: { scale: 3, gravity: 1, speed: 1 } });
  await until(() => b.seen.some((m) => m.t === 'drank') && a.seen.some((m) => m.t === 'drank'));
  a.send({ t: 'punch', dir: [1, 0] });
  await until(() => b.hits().length);
  assert.equal(b.hits()[0].power, 0.4);
  assert.equal(b.hits()[0].vx, 4);
});
