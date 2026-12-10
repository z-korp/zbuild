import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChainBudget } from '../chainBudget.js';

test('chain budget: a cap on concurrent rooms, freed when a room is gone', () => {
  const budget = new ChainBudget({ maxRooms: 2, perHour: 100 });
  assert.ok(budget.take('a', 0));
  assert.ok(budget.take('b', 0));
  assert.equal(budget.take('c', 0), false, 'a third room at once');
  assert.ok(budget.take('a', 1), 'a room already on chain plays its next round');
  budget.release('b');
  assert.ok(budget.take('c', 2));
});

test('chain budget: so many rounds an hour, whatever the rooms', () => {
  const budget = new ChainBudget({ maxRooms: 10, perHour: 2 });
  assert.ok(budget.take('a', 0));
  assert.ok(budget.take('a', 1000));
  assert.equal(budget.take('b', 2000), false);
  assert.ok(budget.take('b', 3_600_001), 'the first round left the window');
});
