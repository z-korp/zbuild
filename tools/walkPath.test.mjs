// tools/qa/walkPath.mjs: the walks test automation sends through the relay pass its movement check
// (server/movement.js) everywhere the solo round goes: plants, cauldron, the three stones (under
// the potion that opens each), the portal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walk, SEND_HZ } from './qa/walkPath.mjs';
import { MovementGuard } from '../server/movement.js';
import { FORAGE_SPOTS, CAULDRON, STONE_SPOTS, PORTAL, HOME } from '../shared/level.js';
import { opensStone } from '../shared/grimoire.js';

const FX = {
  island: { scale: 1, gravity: 0.45, speed: 1 },
  ledge: { scale: 1.7, gravity: 1, speed: 1 },
  burrow: { scale: 0.5, gravity: 1, speed: 1 },
};

/** Walk `from` to `to` through a fresh guard; returns the verdicts that were not 'ok'. */
function refused(from, to, fx = null) {
  const g = new MovementGuard(from, 0);
  let now = 0;
  const bad = [];
  for (const p of walk(from, to)) {
    now += 1000 / SEND_HZ;
    const { verdict } = g.move(p, fx, now);
    if (verdict !== 'ok') bad.push({ p, verdict });
  }
  return bad;
}

test('every plant, the cauldron and the portal are walked to and from without a refusal', () => {
  const cauldron = [CAULDRON[0] + 1, 0, CAULDRON[2] + 1];
  const portal = [PORTAL.x, 0, PORTAL.z + 2];
  for (const s of FORAGE_SPOTS) {
    assert.deepEqual(refused(cauldron, s.pos), [], `to ${s.id}`);
    assert.deepEqual(refused(s.pos, cauldron), [], `back from ${s.id}`);
  }
  assert.deepEqual(refused(HOME, portal), []);
});

test('each stone is reached, under the potion that opens it, and carried to the portal', () => {
  const portal = [PORTAL.x, 0, PORTAL.z + 2];
  for (const spot of STONE_SPOTS) {
    const fx = FX[spot.id];
    assert.ok(opensStone(spot.id, fx), spot.id);
    const at = [spot.stone[0], spot.height ?? 0, spot.stone[2]];
    assert.deepEqual(refused([CAULDRON[0] + 1, 0, CAULDRON[2] + 1], at, fx), [], `to ${spot.id}`);
    assert.deepEqual(refused(at, portal, fx), [], `from ${spot.id} to the portal`);
  }
});

test('walking out of the burrow to the portal after Tiny expires is accepted without refusal', () => {
  const portal = [PORTAL.x, 0, PORTAL.z + 2];
  const burrow = STONE_SPOTS.find((s) => s.id === 'burrow');
  const at = [burrow.stone[0], 0, burrow.stone[2]];
  const g = new MovementGuard([CAULDRON[0] + 1, 0, CAULDRON[2] + 1], 0);
  let now = 0;
  for (const p of walk([CAULDRON[0] + 1, 0, CAULDRON[2] + 1], at)) {
    now += 1000 / SEND_HZ;
    assert.equal(g.move(p, FX.burrow, now).verdict, 'ok');
  }
  // Tiny expires well past grace period while still in the burrow chamber
  now += 10_000;
  for (const p of walk(at, portal)) {
    now += 1000 / SEND_HZ;
    assert.equal(g.move(p, null, now).verdict, 'ok');
  }
});

test('a walk ends where it was headed', () => {
  const to = [STONE_SPOTS[1].stone[0], 1.6, STONE_SPOTS[1].stone[2]];
  const end = walk(HOME, to).at(-1);
  assert.ok(end.every((v, i) => Math.abs(v - to[i]) < 0.006), `${end} vs ${to}`);
});
