import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Loot, SHIP } from '../loot.js';

const hold = [(SHIP.minX + SHIP.maxX) / 2, 0.25, (SHIP.minZ + SHIP.maxZ) / 2];

/** Carry every item of the round into the hold. */
function depositAll(loot) {
  const pl = { id: 1, p: [0, 0, 0] };
  for (const item of loot.items.values()) {
    pl.p = [...item.p];
    assert.ok(loot.grab(pl, item.id));
    pl.p = [...hold];
    assert.ok(loot.drop(pl, hold));
  }
}

test('a met quota banks the takings and moves to the next round', () => {
  const loot = new Loot();
  depositAll(loot);
  const worth = loot.cargoValue();
  const r = loot.sell();
  assert.equal(r.met, true);
  assert.equal(r.gameOver, false);
  assert.equal(r.bank, worth);
  assert.equal(loot.round, 2);
  assert.equal(loot.bank, worth);
});

test('a missed quota ends the run and starts over from round 1', () => {
  const loot = new Loot();
  depositAll(loot);
  const first = loot.sell().total;
  const r = loot.sell(); // empty hold
  assert.equal(r.met, false);
  assert.equal(r.gameOver, true);
  assert.equal(r.round, 2);
  assert.equal(r.bank, first);
  assert.equal(loot.round, 1);
  assert.equal(loot.bank, 0);
});
