import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChainBudget } from '../chainBudget.js';

test('chain budget: a cap on concurrent rooms, freed when a room is gone', () => {
  const budget = new ChainBudget({ maxRooms: 2, perHour: 100 });
  assert.ok(budget.take('a', 'x', 0));
  assert.ok(budget.take('b', 'x', 0));
  assert.equal(budget.take('c', 'x', 0), false, 'a third room at once');
  assert.ok(budget.take('a', 'x', 1), 'a room already on chain plays its next round');
  budget.release('b');
  assert.ok(budget.take('c', 'x', 2));
});

test('chain budget: so many rounds an hour, whatever the rooms', () => {
  const budget = new ChainBudget({ maxRooms: 10, perHour: 2 });
  assert.ok(budget.take('a', 'x', 0));
  assert.ok(budget.take('a', 'x', 1000));
  assert.equal(budget.take('b', 'y', 2000), false);
  assert.ok(budget.take('b', 'y', 3_600_001), 'the first round left the window');
});

test('chain budget: one launcher cannot spend the hour for everyone', () => {
  const budget = new ChainBudget({ maxRooms: 10, perHour: 20, perLauncherPerHour: 2 });
  assert.ok(budget.take('a', 'script', 0));
  assert.ok(budget.take('b', 'script', 1));
  assert.equal(budget.take('c', 'script', 2), false, 'the launcher spent its share');
  assert.match(budget.refusal('c', 'script', 2), /this host/);
  assert.ok(budget.take('d', 'judge', 3), 'another launcher still plays on chain');
  assert.equal(budget.refusal('d', 'judge', 4), null);
  assert.ok(budget.take('c', 'script', 3_600_001), 'its share comes back after an hour');
});
