// Real sockets exercise successful transitions, duplicate requests, reconnects and round outcomes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { PORTAL } from '../../shared/level.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 250; i++) {
    const result = await check();
    if (result) return result;
    await sleep(20);
  }
  throw new Error('Timed out waiting for relay activity');
}

test('relay logs party changes, named joins, rejected/full sockets, takeover, rounds and departures once', { timeout: 20_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zfusion-visit-relay-'));
  const path = join(dir, 'visits.jsonl');
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const relay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), GRIMOIRE_MODE: 'local', ZF_DEV: '1', MOVE_CHECK: '0', SEAT_GRACE_MS: '100', NIGHT_MS: '60000', VISIT_LOG_PATH: path },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '', stderr = '';
  relay.stdout.on('data', (data) => { stdout += data; });
  relay.stderr.on('data', (data) => { stderr += data; });
  const sockets = new Set();
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    if (relay.exitCode === null && relay.signalCode === null) {
      const exited = once(relay, 'exit');
      relay.kill();
      await exited;
    }
    await rm(dir, { recursive: true, force: true });
  });
  await until(() => {
    if (relay.exitCode !== null) throw new Error(`Relay exited: ${stderr}`);
    return stdout.includes('relay on');
  });

  async function connect(route) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${route}`, {
      headers: { origin: 'https://judge.example', 'x-forwarded-for': '198.51.100.42, 10.0.0.1' },
    });
    sockets.add(ws);
    const seen = [];
    const closed = new Promise((resolve) => ws.once('close', (code) => resolve(code)));
    ws.on('message', (raw) => seen.push(JSON.parse(raw)));
    await once(ws, 'open');
    return {
      seen, closed,
      send: (msg) => ws.send(JSON.stringify(msg)),
      next: (type, pred = () => true) => until(() => seen.findLast((msg) => msg.t === type && pred(msg))),
      async call(msg, type = 'party') {
        const from = seen.length;
        ws.send(JSON.stringify(msg));
        return until(() => seen.slice(from).find((reply) => reply.t === type));
      },
      close() { ws.close(1000); return closed; },
    };
  }
  async function rows() {
    try {
      const text = await readFile(path, 'utf8');
      return text.slice(0, text.lastIndexOf('\n')).split('\n').filter(Boolean).map(JSON.parse);
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  }
  const logged = (pred) => until(async () => (await rows()).find(pred));
  const host = await until(() => connect('/party').catch(() => null));
  const first = await host.call({ t: 'party', op: 'create', name: 'Old host' });
  const second = await host.call({ t: 'party', op: 'create', name: 'Host' });
  assert.notEqual(first.code, second.code);
  const guest = await connect('/party');
  const own = await guest.call({ t: 'party', op: 'create', name: 'Guest' });
  await guest.call({ t: 'party', op: 'join', code: 'invalid', name: 'Guest' }, 'partyError');
  await guest.call({ t: 'party', op: 'join', code: second.code, name: 'Guest' });
  await guest.call({ t: 'party', op: 'join', code: second.code, name: 'Guest' });
  await guest.call({ t: 'party', op: 'ready', ready: true });
  const launched = await host.call({ t: 'party', op: 'start' });
  await Promise.all([host.close(), guest.close()]);

  const room = launched.room;
  const route = `/room/${room}?seat=secret-seat-token-12345`;
  const a = await connect(route);
  await a.next('welcome');
  a.send({ t: 'hello', name: 'Ada' });
  await logged((r) => r.event === 'room_join' && r.playerName === 'Ada');
  const b = await connect(route);
  await b.next('welcome', (m) => m.resumed);
  assert.equal(await a.closed, 4000);
  b.send({ t: 'hello', name: 'Noé' });
  b.send({ t: 'hello', name: 'Noé' });
  b.send({ t: 'dev', nightLeft: -1 });
  await b.next('midnight');
  b.send({ t: 'again' });
  b.send({ t: 'again' });
  await b.next('restart');
  b.send({ t: 'dev', openPortal: true });
  b.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z] });
  await b.next('victory');
  await b.next('skinOffer'); // Activity logging leaves the existing NFT offer path intact.
  await b.close();

  // Full rooms still count the refused WebSocket, but it never joined the room.
  const occupants = [];
  for (let i = 0; i < 8; i++) {
    const client = await connect('/room/full');
    await client.next('welcome');
    client.send({ t: 'hello', name: `Player-${i}` });
    occupants.push(client);
  }
  const refused = await connect('/room/full');
  await refused.next('full');
  assert.equal(await refused.closed, 1013);
  await Promise.all(occupants.map((client) => client.close()));
  await logged((r) => r.event === 'round_end' && r.room === 'full' && r.outcome === 'abandoned');

  // No hello: a close still records its room membership, and the empty round expires.
  const silent = await connect('/room/silent');
  await silent.next('welcome');
  await silent.close();
  await logged((r) => r.event === 'round_end' && r.room === 'silent');
  const all = await rows();
  const event = (type) => all.filter((r) => r.event === type);
  assert.equal(event('party_create').length, 3);
  assert.equal(event('party_join').length, 1, 'failed and repeated joins do not inflate activity');
  assert.equal(event('party_leave').length, 4);
  assert.ok(event('party_leave').some((r) => r.partyCode === first.code && r.playerName === 'Old host'));
  assert.ok(event('party_leave').some((r) => r.partyCode === own.code));
  const game = all.filter((r) => r.room === room);
  assert.deepEqual(game.filter((r) => r.event === 'room_join').map((r) => r.playerName), ['Ada', 'Noé']);
  assert.deepEqual(game.filter((r) => r.event === 'round_end').map((r) => [r.outcome, r.stoneCount]), [['midnight', 0], ['win', 3]]);
  assert.equal(game.filter((r) => r.event === 'round_start').length, 2);
  assert.equal(game.filter((r) => r.event === 'room_leave').length, 2, 'a replaced socket also leaves');
  assert.ok(game.filter((r) => r.event.startsWith('round_')).every((r) => r.partyCode === second.code && r.mode === 'local'));
  const full = all.filter((r) => r.room === 'full');
  assert.equal(full.filter((r) => r.event === 'ws_connect').length, 9);
  assert.equal(full.filter((r) => r.event === 'room_join').length, 8);
  assert.equal(full.find((r) => r.event === 'ws_disconnect' && r.code === 1013).playersOnline, 8);
  assert.ok(all.some((r) => r.event === 'room_join' && r.room === 'silent'));
  assert.equal(event('ws_connect').length, event('ws_disconnect').length);
  assert.equal(event('ws_disconnect').at(-1).playersOnline, 0);
  assert.ok(event('ws_disconnect').every((r) => r.durationMs >= 0 && r.ip === '198.51.100.42' && r.origin === 'https://judge.example'));
  assert.ok(event('ws_disconnect').every((r) => event('ws_connect').some((c) => c.connId === r.connId)));
  assert.equal(stdout.split('\n').filter((line) => line.startsWith('[visit]')).length, all.length);
  assert.doesNotMatch(stdout + await readFile(path, 'utf8'), /secret-seat-token/);
  assert.equal(stderr, '');
});
