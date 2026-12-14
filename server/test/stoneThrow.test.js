import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lab, inventoryOf } from '../../shared/lab.js';
import { STONE_SPOTS } from '../../shared/level.js';

const player = (id = 1) => ({ id, name: `P${id}`, p: [...STONE_SPOTS[0].stone], fx: { scale: 1, gravity: 0.3, speed: 2, potion: 'proven' }, hand: null, stone: null, belt: [] });

test('only the holder can throw; aim is validated, inventory clears once and teammate can take and socket', async () => {
  const lab = new Lab();
  const p = player();
  assert.equal(await lab.takeStone(p, 0), true);
  const imposter = { ...player(2), stone: 0 };
  assert.equal(lab.throwStone(imposter, [1, 0, 0]), false);
  assert.equal(lab.dropStone(imposter, imposter.p), false);
  assert.equal(lab.throwStone(p, [NaN, 0, 0]), false);
  p.p = [0, 0, 5];
  assert.equal(lab.throwStone(p, [0, 0, -1], 1000), true);
  assert.equal(inventoryOf(p).stone, null);
  assert.equal(lab.throwStone(p, [0, 0, -1], 1001), false);
  assert.equal(lab.stones[0].holder, null);
  const mate = { ...player(2), p: [...lab.stones[0].p], fx: null };
  assert.equal(await lab.takeStone(mate, 0), false, 'cannot catch an airborne stone through a wall');
  const midway = lab.public(1500).stones[0];
  assert.equal(midway.flight.elapsed, 0.5);
  assert.equal('path' in midway.flight, false, 'only a small launch descriptor crosses the wire');
  assert.deepEqual(lab.stepStones(1100), []);
  const events = lab.stepStones(7000);
  assert.equal(events.length, 1);
  assert.equal(events[0].reason, null);
  assert.equal(lab.stones[0].openedBy, 'proven');
  mate.p = [...lab.stones[0].p];
  assert.equal(await lab.takeStone(mate, 0), true, 'no potion required after legitimate unlock');
  assert.equal(lab.placeStone(mate), true, 'throw landed in portal snap zone');
  assert.equal(lab.sockets[0], 0);
  assert.deepEqual(lab.stepStones(8000), [], 'one landing event');
});

test('acid and out-of-bounds return to the pedestal and can be taken again', async () => {
  for (const [p, aim, reason] of [[[-11, 0, 0], [-1, -1, 0], 'acid'], [[28, 0, 0], [1, 0, 0], 'boundary']]) {
    const lab = new Lab();
    const pl = player();
    assert.equal(await lab.takeStone(pl, 0), true);
    pl.p = p;
    assert.equal(lab.throwStone(pl, aim, 0), true);
    assert.equal(lab.stepStones(7000)[0].reason, reason);
    assert.equal(lab.stones[0].at, 'home');
    assert.deepEqual(lab.stones[0].p, STONE_SPOTS[0].stone);
    pl.p = [...STONE_SPOTS[0].stone];
    assert.equal(await lab.takeStone(pl, 0), true);
  }
});

test('revocation and restart cancel in-flight stones; leaving never rewinds a released stone', async () => {
  const lab = new Lab();
  const p = player();
  await lab.takeStone(p, 0);
  p.p = [0, 0, 5];
  lab.throwStone(p, [0, 0, -1], 0);
  lab.release(p);
  assert.equal(lab.stones[0].at, 'flying');
  lab.revoke({ potion: 'proven' }, [p]);
  assert.equal(lab.stones[0].at, 'home');
  assert.deepEqual(lab.stepStones(7000), []);
  lab.reset();
  assert.ok(lab.stones.every((s) => s.at === 'home' && !s.flight));
});
