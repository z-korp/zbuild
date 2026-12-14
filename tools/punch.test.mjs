import test from 'node:test';
import assert from 'node:assert/strict';
import { punch, PUNCH_COOLDOWN_MS, HIT_RECOVERY_MS } from '../shared/punch.js';
import { applyKnockback, body, createKnockback, knockbackDistance, resolveLevelCollision, stepKnockback } from '../shared/physics.js';
import { LocalRoom } from '../src/localRoom.js';
import { DemoBots } from '../src/bots.js';

const player = (id, x = 0, z = 5, scale = 1) => ({ id, p: [x, 0, z], hand: null, stone: null, belt: [], fx: { scale, gravity: 1, speed: 1 } });

test('punch hits only the nearest other player in its generous front cone', () => {
  const a = player(1), near = player(2, 1.2, 5.5), far = player(3, 1.8), behind = player(4, -0.5);
  const hit = punch(a, [a, far, behind, near], [2, 0], 1000);
  assert.equal(hit.to, near.id);
  assert.equal(hit.from, a.id);
  assert.deepEqual([hit.vx, hit.vy, hit.vz, hit.power], [10, 4.2, 0, 1]);
  assert.deepEqual(near.p, [1.2, 0, 5.5], 'authority emits an impulse, not a teleport');
});

test('misses behind, out of range, vertically separated, self, through the portal or across a solid obstacle', () => {
  for (const other of [player(2, -1), player(2, 2.11), { ...player(2, 1), p: [1, 3, 5] }, { ...player(2, 1), through: true }]) {
    const a = player(1);
    assert.equal(punch(a, [a, other], [1, 0], 1000), null);
  }
  const a = player(1);
  assert.equal(punch(a, [a], [1, 0], 1000), null);
  assert.equal(punch(player(1, -0.95, 0), [player(2, 0.95, 0)], [1, 0], 1000), null, 'cauldron blocks contact');
});

test('Giant/Tiny ratios clamp to 0.4..2.2, Giant reach increases, expired effects do not count', () => {
  for (const [as, ts, power] of [[1, 1, 1], [2, 1, 2], [3, 0.4, 2.2], [0.4, 3, 0.4]]) {
    const hit = punch(player(1, 0, 5, as), [player(2, 1, 5, ts)], [1, 0], 1000);
    assert.equal(hit.power, power);
    assert.equal(hit.vx, 10 * power);
  }
  assert.ok(punch(player(1, 0, 5, 2), [player(2, 3)], [1, 0], 1000));
  const expired = player(1, 0, 5, 3);
  expired.fx.until = 999;
  assert.equal(punch(expired, [player(2, 3)], [1, 0], 1000), null);
});

test('cooldown includes misses and recovery prevents a crowd from stun-locking the same victim', () => {
  const a = player(1), b = player(2, 1), c = player(3, 0.1);
  assert.equal(punch(a, [b], [-1, 0], 1000), null);
  assert.equal(punch(a, [b], [1, 0], 1000 + PUNCH_COOLDOWN_MS - 1), null);
  assert.ok(punch(a, [b], [1, 0], 1000 + PUNCH_COOLDOWN_MS));
  assert.equal(punch(c, [b], [1, 0], 1000 + PUNCH_COOLDOWN_MS + 1), null);
  assert.ok(punch(c, [b], [1, 0], 1000 + PUNCH_COOLDOWN_MS + HIT_RECOVERY_MS));
});

test('only bare fists can punch; malformed or forged client vectors never supply impulse/scale/target', () => {
  for (const held of [{ hand: 0 }, { hand: {} }, { stone: 0 }, { belt: [{}] }, { book: true }, { through: true }]) {
    assert.equal(punch({ ...player(1), ...held }, [player(2, 1)], [1, 0], 1000), null);
  }
  for (const dir of [null, {}, [], [0, 0], [1], [1, 0, 0], [Infinity, 0], [NaN, 0], ['1', 0], [1e8, 0]]) {
    const a = player(1);
    assert.equal(punch(a, [player(2, 1)], dir, 1000), null);
    assert.equal(a.punchAt, undefined);
  }
});

test('finite shove travels 4.45 m with identical tuning at 20, 60 and 144 FPS', () => {
  for (const hz of [20, 60, 144]) {
    const state = createKnockback();
    applyKnockback(state, { vx: 10, vz: 0 });
    let distance = 0;
    for (let i = 0; i < hz * 2; i++) distance += stepKnockback(state, 1 / hz).x;
    assert.ok(Math.abs(distance - knockbackDistance(10)) < 1e-10);
    assert.ok(distance > 4 && distance < 5);
    assert.deepEqual(state, createKnockback(), 'the impulse expires instead of drifting forever');
  }
});

test('offline room broadcasts a real bot hit; bot hops, slides, lands and resumes its errands', async () => {
  const room = new LocalRoom();
  const bots = new DemoBots('local://test', 1, () => room.connect());
  const ws = room.connect();
  const seen = [];
  ws.onmessage = ({ data }) => seen.push(JSON.parse(data));
  try {
    await new Promise(queueMicrotask);
    const bot = bots.bots[0];
    const human = seen.find((m) => m.t === 'welcome').id;
    bot.p.set(1.5, 0, 5);
    bot.target = null;
    bot.wait = 10;
    bot.flushState();
    ws.send(JSON.stringify({ t: 'state', p: [0, 0, 5] }));
    ws.send(JSON.stringify({ t: 'punch', dir: [1, 0], to: human, vx: 10000, power: 100 }));
    const hit = seen.find((m) => m.t === 'knockback');
    assert.equal(hit.to, bot.id);
    assert.equal(hit.vx, 10, 'room ignores forged impulse and target');
    assert.equal(bot.knockback.x, 10, 'actual bot socket received it');
    bots.update(0.05);
    assert.ok(bot.p.x > 1.9 && bot.p.y > 0);
    assert.equal(bot.anim, 'jump');
    for (let i = 0; i < 30; i++) bots.update(0.05);
    assert.ok(Math.abs(bot.p.x - 1.5 - knockbackDistance(10)) < 0.01);
    assert.equal(bot.p.y, 0);
    assert.equal(bot.anim, 'idle');
    assert.ok(Math.abs(room.players.get(bot.id).p[0] - bot.p.x) < 0.01, 'snapshots report the moved bot');
    assert.equal(seen.filter((m) => m.t === 'knockback').length, 1);
    room.ended = true;
    ws.send(JSON.stringify({ t: 'punch', dir: [1, 0] }));
    assert.equal(seen.filter((m) => m.t === 'knockback').length, 1);
  } finally { bots.close(); room.close(); }
});

test('even a Giant impulse respects thin walls and the ground through collision substeps', () => {
  const k = createKnockback();
  applyKnockback(k, { vx: 22, vz: 0 });
  const pos = { x: 0, y: 0, z: 0 };
  const wall = { min: [1, 0, -2], max: [1.1, 5, 2] };
  const b = body();
  let vy = 6;
  for (let i = 0; i < 180; i++) {
    pos.x += stepKnockback(k, 1 / 120).x;
    vy -= b.gravity / 120;
    pos.y += vy / 120;
    const { ground } = resolveLevelCollision(pos, b.radius, b.height, b.step, [wall], [], 100);
    if (pos.y <= ground) { pos.y = ground; vy = 0; }
    assert.ok(pos.x <= 0.701);
  }
  assert.equal(pos.y, 0);
});
