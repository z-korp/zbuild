import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceObjective, initialObjectiveProgress, objectiveEvent } from '../src/ui/objectiveHint.js';

const active = { active: true };
const start = () => initialObjectiveProgress();
const step = (state, progress = start()) => advanceObjective(progress, { ...active, ...state });

test('complete first-potion journey uses real controls, then hides at 3/3', () => {
  let progress = start();
  const check = (state, id, text) => {
    const result = step(state, progress);
    progress = result.progress;
    assert.equal(result.hint?.id, id);
    if (text) assert.match(result.hint.text, text);
  };
  check({}, 'forage', /forest \[E\] \(0\/2\)/);
  check({ carried: 1 }, 'cauldron', /\[E\] \(1\/2 collected\)/);
  check({ carried: 0, cauldron: 1 }, 'forage', /1\/2/);
  check({ carried: 1, cauldron: 1 }, 'cauldron', /2\/2/);
  check({ cauldron: 2 }, 'brew', /\[R\]/);
  check({ brewing: true }, 'brewing');
  check({ availablePotion: true }, 'pickup', /\[E\]/);
  check({ potions: 1 }, 'drink', /\[Left click\]/);
  progress = objectiveEvent(progress, { t: 'drinking', target: 7 }, 7);
  check({}, 'revealing');
  progress = objectiveEvent(progress, { t: 'drank', target: 7 }, 7);
  check({}, 'grimoire', /\[N\]/);
  check({ bookOpen: true }, 'stones', /0\/3/);
  check({ placed: 1 }, 'stones', /1\/3/);
  check({ placed: 2 }, 'stones', /2\/3/);
  check({ placed: 3 }, undefined);
  assert.equal(progress.complete, true);
  check({}, undefined);
});

test('a teammate can fill the cauldron, but only the local drink advances discovery', () => {
  assert.equal(step({ cauldron: 2 }).hint.id, 'brew');
  assert.equal(step({ availablePotion: true }).hint.id, 'pickup');
  let progress = objectiveEvent(start(), { t: 'drank', by: 7, target: 9 }, 7);
  assert.equal(progress.drank, false, 'throwing to a teammate is not tasting locally');
  progress = objectiveEvent(progress, { t: 'drank', by: 9, target: 7 }, 7);
  assert.equal(step({}, progress).hint.id, 'grimoire', 'a potion received from a teammate reveals an effect');
});

test('Sepolia pending brews/reveals and failed decryptions never falsely complete a drink', () => {
  assert.equal(step({ potions: 1, potionReady: false }).hint.id, 'sealing');
  let progress = objectiveEvent(start(), { t: 'drinking', target: 7 }, 7);
  assert.equal(step({}, progress).hint.id, 'revealing');
  progress = objectiveEvent(progress, { t: 'fizzled', target: 7 }, 7);
  assert.equal(step({}, progress).hint.id, 'forage');
  assert.equal(progress.drank, false);
  // Backfires still reveal a secret effect, without needing an active buff.
  progress = objectiveEvent(progress, { t: 'drank', target: 7, effect: { backfire: true } }, 7);
  assert.equal(step({}, progress).hint.id, 'grimoire');
});

test('inventory loss recovers actionable hints and counts inventory plus cauldron without double-counting', () => {
  let progress = step({ carried: 2 }).progress;
  assert.equal(step({ carried: 0 }, progress).hint.id, 'forage');
  assert.match(step({ carried: 1, cauldron: 1 }, progress).hint.text, /2\/2/);
  assert.match(step({ carried: 3 }, progress).hint.text, /2\/2/);
  progress = step({ potions: 1 }, progress).progress;
  assert.equal(step({}, progress).hint.id, 'forage', 'dropping a potion is not drinking it');
  assert.equal(step({ carried: 1, potions: 1 }, progress).hint.id, 'free-hands', 'click does not drink with an ingredient held');
  assert.match(step({ carried: 1, availablePotion: true }).hint.text, /Put down your ingredients/);
});

test('opening the book before tasting does not skip the new-recipe hint', () => {
  let progress = step({ bookOpen: true }).progress;
  assert.equal(progress.reading, false);
  progress = objectiveEvent(progress, { t: 'drank', target: 7 }, 7);
  assert.equal(step({}, progress).hint.id, 'grimoire');
  progress = step({ bookOpen: true }, progress).progress;
  assert.equal(step({ bookOpen: false }, progress).hint.id, 'stones');
});

test('runestone zero, a stone picked up early, or a teammate slotting a stone skips onboarding', () => {
  let progress = step({ stone: 0 }).progress;
  assert.equal(step({}, progress).hint.id, 'stones', 'putting the stone down retains progress');
  assert.equal(step({ placed: 1 }).hint.id, 'stones');
  progress = objectiveEvent(start(), { t: 'drank', target: 7 }, 7);
  assert.equal(step({ stone: 0 }, progress).hint.id, 'stones', 'stone pickup completes the grimoire hint');
});

test('lobby, tutorial, pause and end screens stay hidden without losing progress', () => {
  const progress = objectiveEvent(start(), { t: 'drank', target: 7 }, 7);
  assert.equal(advanceObjective(progress, { active: false }).hint, null);
  assert.deepEqual(advanceObjective(progress, { active: false, placed: 3 }).progress, progress, 'hidden stale world snapshots do not advance a new session');
  assert.equal(step({}, progress).hint.id, 'grimoire');
  for (const msg of [{ t: 'victory' }, { t: 'midnight' }, { t: 'lab', over: true }]) {
    assert.equal(step({}, objectiveEvent(progress, msg, 7)).hint, null);
  }
});

test('rejoins restore personal discovery; a fresh round/session resets it', () => {
  let progress = objectiveEvent(start(), { t: 'welcome', resumed: true, you: { drunk: [{ potion: 1 }] } }, null);
  assert.equal(step({}, progress).hint.id, 'grimoire');
  assert.equal(step({}, objectiveEvent(start(), { t: 'welcome', resumed: true, you: { stone: 0 } }, null)).hint.id, 'stones');
  progress = step({ placed: 3 }, progress).progress;
  for (const msg of [{ t: 'restart' }, { t: 'welcome', resumed: false }]) {
    const reset = objectiveEvent(progress, msg, 7);
    assert.deepEqual(reset, start());
    assert.equal(step({}, reset).hint.id, 'forage');
  }
});
