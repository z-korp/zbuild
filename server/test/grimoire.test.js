import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createGrimoire,
  drawTable,
  effectOf,
  isFair,
  isRecipe,
  allRecipes,
  commit,
  INGREDIENTS,
  PROPERTIES,
  RANGE,
  UNSTABLE_AT,
  MAX_SOLUTION_SHARE,
} from '../grimoire.js';
import { reach } from '../../shared/physics.js';
import { POTION_GOALS } from '../../shared/level.js';

/** Deterministic rng(n) for reproducible draws. */
function seeded(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}

test('drawn table: every ingredient has every property in range', () => {
  const table = drawTable(seeded(1));
  for (const { id } of INGREDIENTS) {
    for (const p of PROPERTIES) {
      const v = table[id][p];
      assert.ok(Number.isInteger(v) && v >= -RANGE && v <= RANGE, `${id}.${p} = ${v}`);
    }
  }
});

test('drawn tables are fair: each potion goal has stable recipes reaching it, but not too many', () => {
  const recipes = allRecipes();
  for (let seed = 1; seed <= 25; seed++) {
    const table = drawTable(seeded(seed));
    assert.ok(isFair(table));
    for (const o of POTION_GOALS) {
      const winners = recipes.filter((r) => {
        const sums = { size: 0, gravity: 0, speed: 0, instability: 0 };
        for (const id of r) for (const p of PROPERTIES) sums[p] += table[id][p];
        const e = effectOf(sums);
        return !e.backfire && o.passes(reach(e));
      }).length;
      assert.ok(winners > 0, `seed ${seed}: no recipe for ${o.id}`);
      assert.ok(winners / recipes.length <= MAX_SOLUTION_SHARE, `seed ${seed}: ${o.id} too easy`);
    }
  }
});

test('no single potion reaches every goal: the team needs several recipes', () => {
  for (const scale of [0.4, 0.5, 1, 2, 2.5])
    for (const gravity of [0.3, 0.6, 1, 2])
      for (const speed of [0.5, 1, 2.5]) {
        const r = reach({ scale, gravity, speed });
        assert.ok(!POTION_GOALS.every((o) => o.passes(r)), `${scale}/${gravity}/${speed} reaches every goal`);
      }
});

test('an unaffected player reaches no potion goal', () => {
  const r = reach();
  for (const o of POTION_GOALS) assert.equal(o.passes(r), false, o.id);
});

test('effectOf: sums map to bounded factors, instability backfires', () => {
  assert.deepEqual(effectOf({ size: 0, gravity: 0, speed: 0, instability: 0 }), { scale: 1, gravity: 1, speed: 1, backfire: false });
  assert.equal(effectOf({ size: -3, gravity: 0, speed: 0, instability: 0 }).scale, 0.5);
  assert.equal(effectOf({ size: 3, gravity: 0, speed: 0, instability: 0 }).scale, 2);
  assert.equal(effectOf({ size: 9, gravity: 9, speed: 9, instability: 0 }).scale, 2.5);
  assert.equal(effectOf({ size: 0, gravity: -9, speed: 0, instability: 0 }).gravity, 0.3);
  assert.equal(effectOf({ size: 0, gravity: 0, speed: -9, instability: 0 }).speed, 0.5);
  assert.equal(effectOf({ size: -3, gravity: 0, speed: 0, instability: UNSTABLE_AT }).backfire, true);
  assert.equal(effectOf({ size: -3, gravity: 0, speed: 0, instability: UNSTABLE_AT - 1 }).backfire, false);
});

test('isRecipe: 2-3 known ingredients, repeats allowed', () => {
  assert.ok(isRecipe(['bluecap', 'crimsonroot']));
  assert.ok(isRecipe(['bluecap', 'bluecap', 'crimsonroot']));
  assert.ok(!isRecipe(['bluecap']));
  assert.ok(!isRecipe(['bluecap', 'crimsonroot', 'marshfrog', 'moonfin']));
  assert.ok(!isRecipe(['bluecap', 'unicorn']));
  assert.ok(!isRecipe('bluecap,crimsonroot'));
});

test('mix returns an opaque handle; drink reveals the effect once', () => {
  let n = 0;
  const g = createGrimoire({ rng: seeded(7), salt: 'salt', newHandle: () => `h${++n}` });
  const handle = g.mix(['bluecap', 'crimsonroot']);
  assert.equal(handle, 'h1');
  assert.equal(typeof handle, 'string');
  const effect = g.drink(handle);
  assert.deepEqual(Object.keys(effect).sort(), ['backfire', 'gravity', 'scale', 'speed']);
  assert.equal(g.drink(handle), null, 'a potion is drunk only once');
  assert.equal(g.drink('nope'), null);
  assert.throws(() => g.mix(['bluecap']));
});

test('the effect equals effectOf of the revealed sums (verifiable after the game)', () => {
  const g = createGrimoire({ rng: seeded(11) });
  const { table } = g.reveal();
  const byId = Object.fromEntries(table.map((row) => [row.id, row]));
  for (const recipe of [['bluecap', 'crimsonroot'], ['marshfrog', 'marshfrog', 'moonfin'], ['amethyst', 'skullcandle', 'pumpkin']]) {
    const sums = { size: 0, gravity: 0, speed: 0, instability: 0 };
    for (const id of recipe) for (const p of PROPERTIES) sums[p] += byId[id][p];
    assert.deepEqual(g.drink(g.mix(recipe)), effectOf(sums));
  }
});

test('commitment matches the reveal, and changes if the table is altered', () => {
  const g = createGrimoire({ rng: seeded(3) });
  const revealed = g.reveal();
  assert.equal(commit(revealed), g.commitment);
  revealed.table[0].size = revealed.table[0].size === 0 ? 1 : 0;
  assert.notEqual(commit(revealed), g.commitment);
});

test('reveal is a copy: mutating it does not change the grimoire', () => {
  const g = createGrimoire({ rng: seeded(5) });
  g.reveal().table[0].size = 99;
  assert.equal(commit(g.reveal()), g.commitment);
});
