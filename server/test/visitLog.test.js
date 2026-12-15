import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createVisitLog, visitIp } from '../visitLog.js';
import { visitSummary } from '../visit-summary.mjs';

const request = (headers = {}, ip = '127.0.0.1') => ({ headers, socket: { remoteAddress: ip } });
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'zfusion-visits-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const records = async (path) => (await readFile(path, 'utf8')).trim().split('\n').map(JSON.parse);

test('IP preference: first forwarded hop, real IP, socket, unknown', () => {
  assert.equal(visitIp(request({ 'x-forwarded-for': ' 198.51.100.1, 10.0.0.1 ', 'x-real-ip': '192.0.2.1' })), '198.51.100.1');
  assert.equal(visitIp(request({ 'x-forwarded-for': ['2001:db8::1, 10.0.0.1', '192.0.2.1'] })), '2001:db8::1');
  assert.equal(visitIp(request({ 'x-forwarded-for': ' ', 'x-real-ip': ' 192.0.2.1 ' })), '192.0.2.1');
  assert.equal(visitIp(request({ 'x-forwarded-for': '', 'x-real-ip': '' }, '::1')), '::1');
  assert.equal(visitIp({}), 'unknown');
});

test('appends ordered JSONL, creates parent directories, logs safe single-line stdout and disconnect metadata', async (t) => {
  const path = join(await fixture(t), 'nested', 'visits.jsonl');
  const stdout = [];
  let time = Date.UTC(2026, 11, 15, 12);
  const logger = createVisitLog({ path, stdout: (line) => stdout.push(line), now: () => time });
  const a = logger.connect(request({ origin: 'https://game.example', 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }));
  assert.match(stdout[0], /^\[visit\] 2026-12-15T12:00:00\.000Z ws_connect /);
  assert.match(stdout[0], /playersOnline=1/);
  a.update({ playerName: 'Noé\n\u001b[31m', partyCode: 'ABCD', mode: 'local' });
  a.log('party_create', { privateKey: 'secret-key', sig: 'raw-signature', session: { sig: 'session-signature' }, seat: 'secret-seat' });
  const b = logger.connect(request());
  time += 1500;
  a.disconnect(1000);
  a.disconnect(1001); // Close notifications cannot double-count visits.
  b.disconnect(4000);
  await logger.flush();
  const rows = await records(path);
  assert.deepEqual(rows.map((r) => r.event), ['ws_connect', 'party_create', 'ws_connect', 'ws_disconnect', 'ws_disconnect']);
  assert.deepEqual(rows.map((r) => r.playersOnline), [1, 1, 2, 1, 0]);
  assert.equal(rows[3].durationMs, 1500);
  assert.equal(rows[3].code, 1000);
  assert.equal(rows[3].ip, '198.51.100.1');
  assert.equal(rows[3].origin, 'https://game.example');
  assert.equal(rows[3].playerName, 'Noé[31m');
  assert.equal(rows[3].partyCode, 'ABCD');
  assert.equal(rows[3].mode, 'local');
  assert.match(rows[0].connId, /^[0-9a-f]{10}$/);
  assert.equal(rows[3].connId, rows[0].connId);
  assert.notEqual(rows[0].connId, rows[2].connId);
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal(stdout.length, rows.length);
  assert.ok(stdout.every((line) => !/[\n\r\u001b]/.test(line)));
  assert.doesNotMatch((await readFile(path, 'utf8')) + stdout.join(''), /secret-key|raw-signature|session-signature|secret-seat/);

  // Starting another logger appends; it never truncates the previous visits.
  const next = createVisitLog({ path, stdout: () => {} });
  next.log('round_start', { room: 'test', stoneCount: 0 });
  await next.flush();
  assert.equal((await records(path)).length, 6);
});

test('stdout-only mode and malformed metadata cannot interrupt play', async () => {
  const stdout = [];
  const logger = createVisitLog({ path: '', stdout: (line) => stdout.push(line) });
  logger.connect(request()).disconnect(1000);
  assert.doesNotThrow(() => logger.log('round_start', null));
  assert.doesNotThrow(() => logger.log('round_start', { get room() { throw new Error('bad metadata'); } }));
  logger.log('unknown', { room: 'ignored' });
  await logger.flush();
  assert.equal(stdout.length, 2);
});

test('bad directories, append failures and stdout errors are swallowed; later writes recover', async (t) => {
  const dir = await fixture(t);
  const parent = join(dir, 'parent');
  await writeFile(parent, 'not a directory');
  const path = join(parent, 'visits.jsonl');
  const stdout = [];
  const logger = createVisitLog({ path, stdout: (line) => stdout.push(line) });
  assert.doesNotThrow(() => logger.log('round_start'));
  await assert.doesNotReject(logger.flush());
  assert.equal(stdout.length, 1);
  await rm(parent);
  await mkdir(path, { recursive: true }); // Parent works, but appendFile cannot append to a directory.
  logger.log('round_end');
  await assert.doesNotReject(logger.flush());
  await rm(path, { recursive: true });
  logger.log('round_start');
  await logger.flush();
  assert.equal((await records(path)).length, 1);

  const brokenStdout = createVisitLog({ path, stdout: () => { throw new Error('closed stdout'); } });
  assert.doesNotThrow(() => brokenStdout.log('round_end'));
  await brokenStdout.flush();
  assert.equal((await records(path)).length, 2, 'file logging survives stdout failures');
});

test('bounded asynchronous backlog keeps stdout available and accepts later file writes', async (t) => {
  const path = join(await fixture(t), 'visits.jsonl');
  const stdout = [];
  const logger = createVisitLog({ path, maxPending: 2, stdout: (line) => stdout.push(line) });
  for (let i = 0; i < 10; i++) logger.log('round_start');
  assert.equal(stdout.length, 10, 'stdout is immediate, without awaiting disk IO');
  await logger.flush();
  assert.equal((await records(path)).length, 2);
  logger.log('round_end');
  await logger.flush();
  assert.equal((await records(path)).length, 3);
});

test('summary counts visits, IPs, parties and rounds, keeps ten events and skips damaged lines', async (t) => {
  const path = join(await fixture(t), 'visits.jsonl');
  const logger = createVisitLog({ path, stdout: () => {} });
  const a = logger.connect(request({}, '198.51.100.1'));
  const b = logger.connect(request({}, '198.51.100.1'));
  const c = logger.connect(request({}, '198.51.100.2'));
  a.log('party_create');
  a.log('round_start');
  a.log('round_end', { outcome: 'win', stoneCount: 3 });
  a.log('round_start');
  a.log('round_end', { outcome: 'midnight', stoneCount: 1 });
  a.log('round_start');
  a.log('round_end', { outcome: 'abandoned', stoneCount: 0 });
  a.disconnect(1000);
  b.disconnect(1000);
  c.disconnect(1000);
  await logger.flush();
  await writeFile(path, '\nnot JSON\nnull\n{}\n{"event":', { flag: 'a' });
  const summary = await visitSummary(path);
  assert.match(summary, /Total visits \(WebSocket connections\): 3\nUnique IPs: 2\nParties created: 1\nRounds started: 3\nRounds won: 1/);
  assert.match(summary, /Skipped malformed lines: 4/);
  assert.equal(summary.split('\n').filter((line) => line.startsWith('[visit]')).length, 10);
  assert.doesNotMatch(summary, /ws_connect/);
  assert.match(summary, /outcome="win".*stoneCount=3/);

  const cli = spawnSync(process.execPath, ['server/visit-summary.mjs', path], { cwd: new URL('../..', import.meta.url), encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout.trimEnd(), summary);
});

test('summary CLI handles empty logs, env path, usage errors and missing files', async (t) => {
  const path = join(await fixture(t), 'visits.jsonl');
  await writeFile(path, '');
  const run = (args, value = '') => spawnSync(process.execPath, ['server/visit-summary.mjs', ...args], {
    cwd: new URL('../..', import.meta.url), encoding: 'utf8', env: { ...process.env, VISIT_LOG_PATH: value },
  });
  const empty = run([], path);
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /Total visits \(WebSocket connections\): 0/);
  assert.match(empty.stdout, /Last 10 events:\n\(none\)/);
  const usage = run([]);
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /Usage:/);
  const missing = run([`${path}-missing`]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Cannot read visit log: ENOENT/);
  assert.doesNotMatch(missing.stderr, /Unhandled|Error:/);
});
