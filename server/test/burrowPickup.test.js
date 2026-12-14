import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lab, stoneTakeFeedback } from '../lab.js';
import { STONE_SPOTS, PORTAL, BURROW } from '../../shared/level.js';
import { effectOf } from '../../shared/grimoire.js';
import { NEUTRAL, createBurrowState, stepBurrowBody } from '../../shared/physics.js';
import { MovementGuard } from '../movement.js';

const tiny = { scale: 0.5, gravity: 1, speed: 1 };
const player = () => ({ id: 1, name: 'Noe', p: [0, 0, STONE_SPOTS[2].stone[2]], hand: 'bluecap', pouch: ['moonfin', 'amethyst'], belt: [], stone: null, fx: tiny });

test('final burrow stone takes one E with a full hand and pouch, then throw/recover/socket opens the portal', async () => {
  const lab = new Lab();
  const pl = player();
  for (const [id, fx] of [[0, { scale: 1, gravity: 0.3, speed: 2 }], [1, { scale: 2.4, gravity: 1, speed: 1 }]]) {
    pl.hand = null; pl.pouch = []; pl.fx = fx; pl.p = [...STONE_SPOTS[id].stone];
    assert.equal(await lab.takeStone(pl, id), true);
    pl.p = [PORTAL.x, 0, PORTAL.z + 2];
    assert.equal(lab.placeStone(pl), true);
  }
  Object.assign(pl, player());
  assert.equal(await lab.takeStone(pl, 2), true);
  assert.equal(pl.stone, 2);
  assert.equal(pl.hand, null);
  assert.deepEqual(pl.pouch, []);
  assert.deepEqual([...lab.ground.values()].map((g) => g.ingredient), ['bluecap', 'moonfin', 'amethyst']);
  for (const g of lab.ground.values()) assert.deepEqual(g.p, pl.p, 'ingredients remain recoverable at the feet');
  assert.equal(lab.portalOpen, false, 'taking the last stone is not socketing it');

  // PR #104: leave, throw, and pick up the landed stone after Tiny has expired.
  pl.p = [0, 0, 8]; pl.fx = null;
  assert.equal(lab.throwStone(pl, [0, 0, -1], 1000), true);
  assert.equal(await lab.takeStone(pl, 2), false, 'no catching a stone mid-flight');
  lab.stepStones(10000);
  assert.equal(lab.stones[2].at, 'ground');
  pl.p = [...lab.stones[2].p];
  assert.equal(await lab.takeStone(pl, 2), true, 'landed stones require no new potion');
  pl.p = [PORTAL.x, 0, PORTAL.z + 2];
  assert.equal(lab.placeStone(pl), true);
  assert.equal(lab.portalOpen, true);
});

test('live round regression: size -2 is rejected, and an expired escape crouch cannot substitute for Tiny', async () => {
  const lab = new Lab();
  const pl = player();
  pl.fx = effectOf({ size: -2, gravity: -6, speed: -4, instability: 0 });
  assert.equal(pl.fx.scale, 0.63);
  assert.equal(await lab.takeStone(pl, 2), 'locked');
  assert.deepEqual(pl.pouch, ['moonfin', 'amethyst'], 'failed attempts keep ingredients');
  assert.equal(lab.ground.size, 0);
  const state = createBurrowState();
  pl.fx = { ...tiny, until: 1000 };
  stepBurrowBody(state, pl.p, pl.fx);
  lab.expire([pl], 1001);
  const crouch = stepBurrowBody(state, pl.p, NEUTRAL);
  assert.equal(crouch.deferred, true);
  const took = await lab.takeStone(pl, 2);
  assert.equal(took, 'locked');
  assert.equal(stoneTakeFeedback(pl, lab.stones[2], took).reason, 'tiny-expired');
  pl.fx = { ...tiny, until: Date.now() + 30000 };
  assert.equal(await lab.takeStone(pl, 2), true, 'a new Tiny permits the pickup');
});

test('pouch-only inventory is set down too; out-of-range attempts keep it and report a reason', async () => {
  const lab = new Lab();
  const pl = player();
  pl.hand = null; pl.p = [0, 0, 0];
  const result = await lab.takeStone(pl, 2);
  assert.equal(result, false);
  assert.equal(stoneTakeFeedback(pl, lab.stones[2], result).reason, 'out-of-reach');
  assert.equal(pl.pouch.length, 2);
  pl.p = [0, 0, STONE_SPOTS[2].stone[2]];
  assert.equal(await lab.takeStone(pl, 2), true);
  assert.equal(lab.ground.size, 2);
  assert.equal(pl.pouch.length, 0);
});

test('MovementGuard blocks size -2 at the same tunnel where an eligible Tiny walks through', () => {
  for (const scale of [0.63, 0.5]) {
    const guard = new MovementGuard([0, 0, BURROW.mouth[2] - 0.5], 0);
    let result;
    for (let i = 1; i < 250; i++) result = guard.move([0, 0, Math.min(STONE_SPOTS[2].stone[2], guard.p[2] + 0.04)], { ...tiny, scale }, i * 50);
    if (scale === 0.63) assert.ok(result.p[2] <= BURROW.mouth[2]);
    else assert.equal(result.p[2], STONE_SPOTS[2].stone[2]);
  }
});

test('taking the island stone mid-jump sets ingredients on the island instead of dissolving them in acid', async () => {
  const lab = new Lab();
  const pl = player();
  const island = STONE_SPOTS[0].stone;
  pl.p = [island[0] + 1.4, 0.5, island[2]];
  pl.fx = { scale: 1, gravity: 0.3, speed: 2 };
  assert.equal(await lab.takeStone(pl, 0), true);
  assert.equal(lab.ground.size, 3);
  for (const item of lab.ground.values()) assert.deepEqual(item.p, island);
});
