import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lab } from '../lab.js';
import { createGrimoire } from '../grimoire.js';
import { CAULDRON, PEDESTALS, INGREDIENT_SPOTS, FOREST_RADIUS, EXIT, BLOCKS } from '../../shared/level.js';

const player = (id, p = [...CAULDRON]) => ({ id, name: `P${id}`, p, hand: null, belt: [], fx: null });

/** Lab whose potions are named h1, h2, ... so tests can see they never leave the server. */
function lab() {
  let n = 0;
  return new Lab(() => createGrimoire({ newHandle: () => `h${++n}` }));
}

function brewOne(l, pl) {
  for (const i of [0, 1]) {
    pl.p = [...PEDESTALS[i]];
    assert.ok(l.take(pl, i));
    pl.p = [...CAULDRON];
    assert.ok(l.pour(pl));
  }
  return l.brew(pl);
}

test('ingredients come from a nearby shelf, one at a time', () => {
  const l = lab();
  const pl = player(1, [...PEDESTALS[3]]);
  assert.ok(l.take(pl, 3));
  assert.equal(pl.hand, 'bluecap');
  assert.ok(!l.take(pl, 3), 'hands full');
  const far = player(2, [0, 0, -20]);
  assert.ok(!l.take(far, 3), 'too far from the shelf');
});

test('brewing needs 2-3 ingredients and gives the brewer the recipe, not the values', () => {
  const l = lab();
  const pl = player(1);
  const brewed = brewOne(l, pl);
  assert.deepEqual(brewed.recipe, ['mandrake', 'newt']);
  assert.deepEqual(l.cauldron, []);
  const pub = JSON.stringify(l.public());
  assert.ok(!pub.includes('h1'), 'potion handle stays server-side');
  assert.ok(!/size|gravity|instability/.test(pub), 'no hidden property leaks into public state');
  assert.equal(l.brew(pl), null, 'empty cauldron');
});

test('the cauldron holds at most 3 ingredients', () => {
  const l = lab();
  const pl = player(1);
  for (let k = 0; k < 4; k++) {
    pl.p = [...PEDESTALS[0]];
    l.take(pl, 0);
    pl.p = [...CAULDRON];
    assert.equal(l.pour(pl), k < 3);
  }
  assert.equal(l.cauldron.length, 3);
  assert.ok(l.empty(pl));
  assert.equal(l.cauldron.length, 0);
});

test('a potion is picked up, drunk once, and applies its effect to the target', () => {
  const l = lab();
  const a = player(1);
  const b = player(2, [CAULDRON[0] + 3, 0, CAULDRON[2]]);
  const { id } = brewOne(l, a);
  assert.ok(l.pick(a, id));
  assert.ok(!l.pick(b, id), 'already held');
  const result = l.drink(a, b, 0, 1000);
  assert.equal(result.id, id);
  assert.deepEqual(a.belt, []);
  assert.equal(l.potions.size, 0);
  if (result.effect.backfire) assert.equal(b.fx, null);
  else assert.deepEqual(b.fx, { scale: result.effect.scale, gravity: result.effect.gravity, speed: result.effect.speed, until: 31_000 });
  assert.equal(l.drink(a, b), null, 'nothing left to drink');
});

test('the satchel holds up to 3 potions, drunk or dropped by slot', () => {
  const l = lab();
  const pl = player(1);
  const ids = [];
  for (let k = 0; k < 4; k++) ids.push(brewOne(l, pl).id);
  pl.p = [...CAULDRON];
  assert.deepEqual(ids.map((id) => l.pick(pl, id)), [true, true, true, false]);
  assert.deepEqual(pl.belt, ids.slice(0, 3));
  assert.equal(l.drink(pl, pl, 1).id, ids[1]);
  assert.ok(l.drop(pl, [...CAULDRON], 1));
  assert.deepEqual(pl.belt, [ids[0]]);
  assert.equal(l.drink(pl, pl, 5), null, 'empty slot');
});

test('effects expire', () => {
  const l = lab();
  const pl = player(1);
  pl.fx = { scale: 0.5, gravity: 1, speed: 1, until: 500 };
  assert.deepEqual(l.expire([pl], 400), []);
  assert.deepEqual(l.expire([pl], 500), [pl]);
  assert.equal(pl.fx, null);
});

test('dropping a potion leaves it on the floor; leaving drops it too', () => {
  const l = lab();
  const pl = player(1);
  const { id } = brewOne(l, pl);
  l.pick(pl, id);
  assert.ok(l.drop(pl, [CAULDRON[0] + 2, 0, CAULDRON[2]]));
  assert.equal(l.potions.get(id).holder, null);
  assert.ok(!l.drop(pl, [0, 0, 0]), 'empty satchel');
  l.pick(pl, id);
  l.release(pl);
  assert.equal(l.potions.get(id).holder, null);
});

test('Night Forest is an open foraging level with 8 forest spots and no obstacle exit', () => {
  const l = lab();
  assert.equal(EXIT, null);
  assert.equal(BLOCKS.length, 0);
  assert.equal(INGREDIENT_SPOTS.length, 8);
  for (const spot of INGREDIENT_SPOTS) {
    const dist = Math.hypot(spot.pos[0] - CAULDRON[0], spot.pos[2] - CAULDRON[2]);
    assert.ok(dist > 12 && dist < FOREST_RADIUS - 3, `${spot.id} placed cleanly inside forest (${dist.toFixed(1)} m)`);
  }
  const a = player(1, [0, 0, -20]);
  assert.equal(l.checkVictory([a]), null, 'no obstacle exit triggers victory in open forest');
});

test('victory reveals the grimoire once when the whole team meets an exit predicate', () => {
  const l = lab();
  const exitZone = (p) => p[2] <= -18;
  const a = player(1, [0, 0, -20]);
  const b = player(2);
  assert.equal(l.checkVictory([a, b], Date.now(), exitZone), null);
  b.p = [0, 0, -20];
  const v = l.checkVictory([a, b], Date.now(), exitZone);
  assert.equal(v.reveal.table.length, 8);
  assert.equal(v.commitment, l.grimoire.commitment);
  assert.equal(l.checkVictory([a, b], Date.now(), exitZone), null, 'only once');
});
