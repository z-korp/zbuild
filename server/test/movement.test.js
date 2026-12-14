// Server-side movement check (server/movement.js, issue #80): honest play stays smooth (lag
// bursts, speed and size effects, an effect wearing off mid-run, the long leap, the tunnel, the
// ledge), cheats do not get through (teleports, speed hacks, walking or hovering over the acid,
// walking through the tunnel roof or a wall).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MovementGuard, FX_GRACE_MS, SETTLE_MS } from '../movement.js';
import { BASE, body, reach } from '../../shared/physics.js';
import { HOME, ACID, BLOCKS, STONE_SPOTS, STONE_RANGE } from '../../shared/level.js';
import { opensStone } from '../../shared/grimoire.js';

const HZ = 20;
const DT = 1000 / HZ;
const [ISLAND, LEDGE, BURROW] = STONE_SPOTS;
const LEDGE_BLOCK = BLOCKS[2]; // the 1.6 m block, its front (min x) facing the clearing

const LEAP = { scale: 1, gravity: 0.45, speed: 1 };
const LOW_GRAVITY = { scale: 1, gravity: 0.3, speed: 1 };
const GIANT = { scale: 1.7, gravity: 1, speed: 1 };
const TINY = { scale: 0.5, gravity: 1, speed: 1 };
const FAST = { scale: 2.5, gravity: 1, speed: 2.5 };

const runSpeed = (fx) => BASE.runSpeed * body(fx ?? undefined).moveFactor;

/** Points every 1/HZ s from `a` to `b` at `speed` m/s (ground height kept from a to b). */
function line(a, b, speed) {
  const d = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const n = Math.max(1, Math.ceil(d / (speed / HZ)));
  return Array.from({ length: n }, (_, i) => {
    const t = (i + 1) / n;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  });
}

/** Feed `points` (one per state message) to a guard; returns the verdicts and the clock. */
function play(guard, points, fx, now, dt = DT) {
  const verdicts = [];
  for (const p of points) {
    now += dt;
    verdicts.push(guard.move(p, typeof fx === 'function' ? fx(now) : fx, now).verdict);
  }
  return { verdicts, now };
}

const allOk = (verdicts) => assert.deepEqual([...new Set(verdicts)], ['ok']);

test('honest: a run across the clearing and back, at full speed, passes untouched', () => {
  const g = new MovementGuard(HOME, 0);
  const far = [12, 0, -14];
  const { verdicts } = play(g, [...line(HOME, far, runSpeed()), ...line(far, HOME, runSpeed())], null, 0);
  allOk(verdicts);
  assert.ok(Math.hypot(g.p[0] - HOME[0], g.p[2] - HOME[2]) < 1e-9);
});

test('honest: a lag burst (1.5 s held back, then delivered at once) passes', () => {
  const g = new MovementGuard(HOME, 0);
  const path = line(HOME, [0, 0, -9], runSpeed());
  let { verdicts, now } = play(g, path.slice(0, 10), null, 0);
  now += 1500; // nothing arrives for 1.5 s while the client keeps running...
  const burst = play(g, path.slice(10, 40), null, now, 0); // ...then 30 messages land together
  allOk([...verdicts, ...burst.verdicts]);
});

test('honest: speed and size effects run at their own pace', () => {
  for (const fx of [FAST, GIANT, TINY, LOW_GRAVITY]) {
    const g = new MovementGuard(HOME, 0);
    allOk(play(g, line(HOME, [-10, 0, -12], runSpeed(fx)), fx, 0).verdicts);
  }
});

test('honest: an effect wearing off mid-run (the client hears it late) passes', () => {
  const g = new MovementGuard(HOME, 0);
  const fast = { ...FAST, until: 0 };
  const east = [25, 0, HOME[2]];
  const path = line(HOME, east, runSpeed(FAST)); // 1.6 s at 15.8 m/s, east past the ledge
  // The relay ends the effect after 0.5 s; the client keeps its speed until 'faded' lands
  const fx = (now) => (now < 500 ? fast : null);
  allOk(play(g, path, fx, 0).verdicts);
  // ...and once the grace is over, the plain run speed applies again
  const west = [-10, 0, 12];
  const back = [...line(east, west, runSpeed(FAST)), ...line(west, east, runSpeed(FAST))];
  const later = play(g, back, null, 500 + FX_GRACE_MS);
  assert.ok(later.verdicts.includes('clamped'), 'a fading speed boost does not last forever');
});

/** A run-up on the bank and a jump to the island under `fx`, as the client's physics flies it. */
function leapToIsland(fx) {
  const b = body(fx);
  const v = runSpeed(fx);
  const air = (2 * b.jumpSpeed) / b.gravity;
  const takeOff = 1.3 + v * air * 0.85 - 0.5; // lands on the island's far half
  assert.ok(takeOff > ACID.radius - 0.1, 'takes off from the bank');
  const start = [ISLAND.x + takeOff + 4, 0, ISLAND.z];
  const points = line(start, [ISLAND.x + takeOff, 0, ISLAND.z], v);
  let x = ISLAND.x + takeOff;
  let y = 0;
  let vy = b.jumpSpeed;
  for (;;) {
    x -= v / HZ;
    vy -= b.gravity / HZ;
    y += vy / HZ;
    const ground = Math.abs(x - ISLAND.x) < ISLAND.radius ? ISLAND.height : 0;
    if (y <= ground && vy < 0) {
      points.push([x, ground, ISLAND.z]);
      break;
    }
    points.push([x, y, ISLAND.z]);
  }
  return { start, points };
}

test('honest: a long-leap potion clears the acid to the island, and back', () => {
  for (const fx of [LEAP, LOW_GRAVITY, FAST]) {
    assert.ok(opensStone('island', fx), 'the effect opens the island');
    const { start, points } = leapToIsland(fx);
    const g = new MovementGuard(start, 0);
    const there = play(g, points, fx, 0);
    allOk(there.verdicts);
    assert.ok(Math.hypot(g.p[0] - ISLAND.stone[0], g.p[2] - ISLAND.stone[2]) <= STONE_RANGE);
    // The way back flies the same arc the other way
    allOk(play(g, [...points].reverse(), fx, there.now).verdicts);
  }
});

test('honest: walking round the pool on its bank passes', () => {
  const g = new MovementGuard([ISLAND.x + 6.5, 0, ISLAND.z], 0);
  const ring = Array.from({ length: 240 }, (_, i) => {
    const a = ((i + 1) / 240) * 2 * Math.PI; // 0.17 m a step: a walk
    return [ISLAND.x + 6.5 * Math.cos(a), 0, ISLAND.z + 6.5 * Math.sin(a)];
  });
  allOk(play(g, ring, null, 0).verdicts);
});

test('honest: a tiny apprentice walks the tunnel to the burrow stone', () => {
  const g = new MovementGuard(HOME, 0);
  const { verdicts } = play(g, line(HOME, [BURROW.stone[0], 0, BURROW.stone[2]], runSpeed(TINY)), TINY, 0);
  allOk(verdicts);
});

test('honest: Tiny expires inside the burrow (chamber or tunnel) -> apprentice walks out freely, then cannot re-enter', () => {
  for (const startAt of [
    [BURROW.stone[0], 0, BURROW.stone[2]], // inside closed chamber by the stone
    [0, 0, 18.0], // halfway inside the low tunnel roof
  ]) {
    const g = new MovementGuard(HOME, 0);
    const entered = play(g, line(HOME, startAt, runSpeed(TINY)), TINY, 0);
    allOk(entered.verdicts);

    // Tiny expires well past FX_GRACE_MS (10 s later, fx is null)
    const afterExpiry = entered.now + FX_GRACE_MS + 10_000;
    const exitPath = line(startAt, HOME, runSpeed(TINY));
    const exited = play(g, exitPath, null, afterExpiry);
    allOk(exited.verdicts);
    assert.ok(Math.hypot(g.p[0] - HOME[0], g.p[2] - HOME[2]) < 1e-6, 'reached clearing cleanly');

    // Once clear of the burrow, trying to walk back in without Tiny is blocked again
    const reenter = play(g, line(HOME, [BURROW.stone[0], 0, BURROW.stone[2]], runSpeed()), null, exited.now + 1000);
    assert.ok(reenter.verdicts.includes('blocked'), 'cannot re-enter burrow once clear without Tiny');
    assert.ok(Math.hypot(g.p[0] - BURROW.stone[0], g.p[2] - BURROW.stone[2]) > STONE_RANGE);
  }
});

test('honest: jumping while crouched under the tunnel roof after Tiny expires still passes movement check', () => {
  const minTiny = { scale: 0.4, gravity: 1, speed: 1 };
  const g = new MovementGuard(HOME, 0);
  const entered = play(g, line(HOME, [0, 0, 18.0], runSpeed(minTiny)), minTiny, 0);
  allOk(entered.verdicts);

  // Tiny expires; player hops up to the current ceiling clearance while walking out.
  const clearance = BURROW.tunnel.ceiling - body(minTiny).height;
  const t0 = entered.now + FX_GRACE_MS + 5000;
  const hopped = play(
    g,
    [
      [0, 0.25, 17.85],
      [0, clearance, 17.7],
      [0, 0.15, 17.55],
      [0, 0, 17.4],
      ...line([0, 0, 17.4], HOME, runSpeed(minTiny)),
    ],
    null,
    t0
  );
  allOk(hopped.verdicts);
});

test('honest: rejoining inside the burrow after Tiny expired still allows walking out', () => {
  const g = new MovementGuard([BURROW.stone[0], 0, BURROW.stone[2]], 0);
  const { verdicts } = play(g, line([BURROW.stone[0], 0, BURROW.stone[2]], HOME, runSpeed(TINY)), null, 0);
  allOk(verdicts);
});

test('cheat: creeping up to the tunnel mouth without Tiny never unlocks burrow exit', () => {
  const g = new MovementGuard(HOME, 0);
  const approach = play(g, line(HOME, [0, 0, 15.65], runSpeed()), null, 0);
  allOk(approach.verdicts);
  const intrude = play(g, line([0, 0, 15.65], [0, 0, 18.0], runSpeed()), null, approach.now);
  assert.ok(intrude.verdicts.includes('blocked'), 'creeping to mouth edge still cannot enter without Tiny');
});

test('cheat: exiting the burrow after Tiny expires still cannot walk through tunnel side walls', () => {
  const g = new MovementGuard([0, 0, 18.0], 0);
  const sideways = play(g, line([0, 0, 18.0], [2.0, 0, 18.0], runSpeed(TINY)), null, 0);
  assert.ok(sideways.verdicts.includes('blocked'), 'tunnel side walls remain solid while exiting');
});

test('honest: a giant jumps onto the ledge and walks to its stone', () => {
  const fx = GIANT;
  const b = body(fx);
  const wallX = LEDGE_BLOCK.min[0] - b.radius; // the client keeps the body this far from the face
  const start = [wallX - 3, 0, LEDGE.stone[2]];
  const g = new MovementGuard(start, 0);
  const points = line(start, [wallX, 0, LEDGE.stone[2]], runSpeed(fx));
  const top = LEDGE_BLOCK.max[1];
  let x = wallX;
  let y = 0;
  let vy = b.jumpSpeed;
  while (!(y === top && x > LEDGE_BLOCK.min[0] + 0.5)) {
    vy -= b.gravity / HZ;
    y = Math.max(0, y + vy / HZ);
    // Pushed out of the block until the feet are within a step of its top, then onto it
    if (y >= top - b.step) x += runSpeed(fx) / HZ;
    if (x >= LEDGE_BLOCK.min[0] && y < top) {
      y = top;
      vy = 0;
    }
    assert.ok(y > 0 || vy > 0 || x < LEDGE_BLOCK.min[0], 'the jump reaches the top');
    points.push([x, y, LEDGE.stone[2]]);
  }
  points.push(...line([x, y, LEDGE.stone[2]], [LEDGE.stone[0], LEDGE_BLOCK.max[1], LEDGE.stone[2]], runSpeed(fx)));
  allOk(play(g, points, fx, 0).verdicts);
});

test('cheat: a teleport to the island stone is cut short and never lands there', () => {
  const g = new MovementGuard(HOME, 0);
  const { verdicts } = play(g, [[...ISLAND.stone]], LEAP, 0);
  assert.deepEqual(verdicts, ['clamped']);
  assert.ok(Math.hypot(g.p[0] - ISLAND.stone[0], g.p[2] - ISLAND.stone[2]) > 15);
});

test('cheat: spamming the island position drags the player into the acid, not onto the island', () => {
  const g = new MovementGuard(HOME, 0);
  let now = 0;
  let verdict = null;
  for (let i = 0; i < 60 * 10 && verdict !== 'acid'; i++) {
    now += 1000 / 60;
    verdict = g.move([...ISLAND.stone], null, now).verdict;
    assert.ok(Math.hypot(g.p[0] - ISLAND.x, g.p[2] - ISLAND.z) > STONE_RANGE, 'never within reach of the stone');
  }
  assert.equal(verdict, 'acid');
});

test('cheat: a hop from the bank to the island without the leap for it is a fall', () => {
  const gap = ACID.radius - ISLAND.radius;
  for (const fx of [null, TINY]) {
    assert.ok(reach(fx ?? undefined).leap < gap, 'no leap for the gap');
    const bank = [ISLAND.x + 6.2, 0, ISLAND.z];
    const g = new MovementGuard(bank, 0);
    const { verdicts } = play(g, [[ISLAND.x + 0.5, ISLAND.height, ISLAND.z]], fx, 3000);
    assert.deepEqual(verdicts, ['acid']);
  }
});

test('cheat: walking on the acid, or hovering over it, is a fall', () => {
  const bank = [ISLAND.x + 7, 0, ISLAND.z];
  for (const y of [0, 0.3, 2]) {
    const g = new MovementGuard(bank, 0);
    const { verdicts } = play(g, line(bank, [ISLAND.x, y, ISLAND.z], 3), null, 0);
    const fell = verdicts.indexOf('acid');
    assert.ok(fell >= 0, `at y=${y}`);
    assert.ok(Math.hypot(g.p[0] - ISLAND.x, g.p[2] - ISLAND.z) > ISLAND.radius, 'kept off the island');
  }
});

test('cheat: a full-size apprentice cannot walk the tunnel under its roof', () => {
  for (const x of [0, 0.3, 0.575]) {
    const g = new MovementGuard(HOME, 0);
    const { verdicts } = play(g, line(HOME, [x, 0, BURROW.stone[2]], runSpeed()), null, 0);
    assert.ok(verdicts.includes('blocked'), `x=${x}`);
    assert.ok(Math.hypot(g.p[0] - BURROW.stone[0], g.p[2] - BURROW.stone[2]) > STONE_RANGE);
  }
});

test('cheat: walking through the ledge block is blocked', () => {
  const start = [LEDGE_BLOCK.min[0] - 2, 0, LEDGE.stone[2]];
  const g = new MovementGuard(start, 0);
  const { verdicts } = play(g, line(start, [LEDGE.stone[0], 0, LEDGE.stone[2]], 3), null, 0);
  assert.ok(verdicts.includes('blocked'));
  assert.ok(g.p[0] < LEDGE_BLOCK.min[0]);
});

test('cheat: a speed hack is held to the run speed', () => {
  const g = new MovementGuard(HOME, 0);
  const far = [0, 0, -25];
  const { verdicts, now } = play(g, line(HOME, far, runSpeed() * 3), null, 0);
  assert.ok(verdicts.includes('clamped'));
  const covered = Math.hypot(g.p[0] - HOME[0], g.p[2] - HOME[2]);
  // At most the 1 m start allowance plus the sustained allowance over the run's duration
  assert.ok(covered <= 1 + (runSpeed() * 1.25 + 0.5) * (now / 1000), `${covered} m in ${now} ms`);
  assert.ok(covered < Math.hypot(far[0] - HOME[0], far[2] - HOME[2]));
});

test('reset: the relay placing a player (spawn, home) is accepted as is', () => {
  const g = new MovementGuard([ISLAND.x, ISLAND.height, ISLAND.z], 0);
  g.reset(HOME, 10);
  assert.deepEqual(play(g, [[HOME[0] + 0.1, 0, HOME[2]]], null, 10).verdicts, ['ok']);
});

test('after a correction, the stale positions still in flight are dropped quietly', () => {
  const g = new MovementGuard(HOME, 0);
  const far = [12, 0, -14];
  const first = play(g, [far], null, 0);
  assert.deepEqual(first.verdicts, ['clamped']); // one correction...
  const kept = [...g.p];
  const { verdicts, now } = play(g, [far, far, [kept[0], 0, kept[2] - 0.1]], null, first.now);
  assert.deepEqual(verdicts, ['settling', 'settling', 'ok']); // ...not one per stale message; then it carries on
  assert.equal(play(g, [far], null, now + SETTLE_MS).verdicts[0], 'clamped');
});

test('reset with settle: positions still in flight from before are dropped quietly, then checked again', () => {
  const g = new MovementGuard(HOME, 0);
  const old = [12, 0, -14]; // where the client was when the relay started a new round
  g.reset(HOME, 0, true);
  let { verdicts, now } = play(g, [old, old, [HOME[0] + 0.2, 0, HOME[2]]], null, 0);
  assert.deepEqual(verdicts, ['settling', 'settling', 'ok']);
  assert.deepEqual(play(g, [old], null, now + SETTLE_MS).verdicts, ['clamped']);
});
