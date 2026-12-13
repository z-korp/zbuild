// How an effect is told to the player (shared/effectRead.js): the steps behind it and the stones
// it opens must say exactly what the rules compute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepsOf, describeEffect, stoneGauges, gaugeText, shortGauge, gaugesLine, opensText, opened } from '../shared/effectRead.js';
import { effectOf, opensStone, RANGE, MAX_INGREDIENTS } from '../shared/grimoire.js';
import { STONE_SPOTS } from '../shared/level.js';

const MAX = RANGE * MAX_INGREDIENTS;
const fx = (sums) => effectOf({ size: 0, gravity: 0, speed: 0, instability: 0, ...sums });

test('the steps read back from an effect are the sums that made it, or their clamp', () => {
  const exact = { size: [-3, 3], gravity: [-3, 4], speed: [-1, 5] }; // sums that sit off every clamp
  for (const id of ['size', 'gravity', 'speed']) {
    for (let v = -MAX; v <= MAX; v++) {
      const s = stepsOf(fx({ [id]: v })).find((x) => x.id === id);
      if (v >= exact[id][0] && v <= exact[id][1]) assert.deepEqual([s.steps, s.beyond], [v, false], `${id} ${v}`);
      else assert.ok(s.beyond && Math.sign(s.steps) === Math.sign(v) && Math.abs(v) >= Math.abs(s.steps), `${id} ${v}: ${s.steps} or further`);
    }
  }
});

test('an effect is written in steps with a word per direction', () => {
  assert.equal(describeEffect(null), '?');
  assert.equal(describeEffect({ backfire: true }), 'EXPLOSION');
  assert.equal(describeEffect(fx({})), 'no effect');
  assert.equal(describeEffect(fx({ size: -3, gravity: 2, speed: 1 })), 'small −3 · heavy +2 · fast +1');
  assert.equal(describeEffect(fx({ size: 2, gravity: -1, speed: -1 })), 'giant +2 · light −1 · slow −1');
  assert.equal(describeEffect(fx({ size: -9, gravity: 9, speed: 9 })), 'small ≤−4 · heavy ≥+5 · fast ≥+6');
});

test('the gauges agree with the stone rule for every effect a potion can have', () => {
  for (let size = -MAX; size <= MAX; size++)
    for (let gravity = -MAX; gravity <= MAX; gravity++)
      for (let speed = -MAX; speed <= MAX; speed++) {
        const e = fx({ size, gravity, speed });
        for (const g of stoneGauges(e)) assert.equal(g.opens, opensStone(g.spot, e), `${g.spot} at ${size},${gravity},${speed}`);
      }
  assert.deepEqual(stoneGauges(null).map((g) => g.spot), STONE_SPOTS.map((s) => s.id));
  assert.deepEqual(opened(null), [], 'a plain apprentice opens nothing');
});

test('the readout says which stone opens and how far the others are', () => {
  const tiny = fx({ size: -3 });
  assert.equal(opensText(tiny), 'opens the burrow');
  assert.equal(opensText(fx({})), 'opens no stone');
  assert.equal(opensText(fx({ size: 3, gravity: -3, speed: 3 })), 'opens the acid island and the ledge');
  assert.deepEqual(stoneGauges(fx({})).map(gaugeText), ['leap 2.96 m of 6.25 m', 'reach 1.07 m of 1.7 m', 'height 1.6 m, needs 0.95 m or less']);
  assert.equal(gaugeText(stoneGauges(tiny)[2]), 'height 0.8 m, needs 0.95 m or less');
  assert.equal(gaugesLine(null), '');
  assert.equal(gaugesLine({ backfire: true }), '');
  assert.equal(gaugesLine(tiny), 'leap 1.48/6.25 m · reach 0.54/1.7 m · ✓ height 0.8 ≤ 0.95 m');
  assert.equal(shortGauge(stoneGauges(fx({ size: 3 }))[1]), '✓ reach 2.15/1.7 m');
});
