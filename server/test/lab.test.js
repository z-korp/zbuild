import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lab } from '../lab.js';
import { BREW_MS, MAX_GROUND, CARRY_SIZE, inventoryOf } from '../../shared/lab.js';
import { createGrimoire, EFFECT_MS, stoneRule } from '../grimoire.js';
import { CAULDRON, FORAGE_SPOTS, FORAGE_ZONES, FORAGE_RESPAWN_MS, FOREST_RADIUS, STONE_SPOTS, PORTAL, ACID } from '../../shared/level.js';

const player = (id, p = [...CAULDRON]) => ({ id, name: `P${id}`, p, hand: null, belt: [], stone: null, through: false, fx: null });

/** Lab whose potions are named h1, h2, ... so tests can see they never leave the server. */
function lab() {
  let n = 0;
  return new Lab(() => createGrimoire({ newHandle: () => `h${++n}` }));
}

function brewOne(l, pl, now = 100_000) {
  for (const i of [0, 1]) {
    pl.p = [...FORAGE_SPOTS[i].pos];
    assert.ok(l.take(pl, i, now));
    pl.p = [...CAULDRON];
    assert.ok(l.pour(pl, now));
  }
  return l.brew(pl, now);
}

test('ingredients come from nearby forest spots, vanish briefly, and softly regrow', () => {
  const l = lab();
  const pl = player(1, [...FORAGE_SPOTS[3].pos]);
  assert.ok(l.take(pl, 3, 1000));
  assert.equal(pl.hand, 'moonfin');
  assert.ok(!l.take(pl, 3, 1000), 'that spot is picked');
  assert.deepEqual(l.public(1000).picked, [3]);

  // Another player cannot re-pick the exact same spot until it regrows, but can pick a neighboring copy in the same patch
  const mate = player(2, [...FORAGE_SPOTS[3].pos]);
  assert.ok(!l.take(mate, 3, 2000), 'spot still regrowing');
  const neighborFish = FORAGE_SPOTS.find((s) => s.id === 'moonfin' && s.index !== 3);
  mate.p = [...neighborFish.pos];
  assert.ok(l.take(mate, neighborFish.index, 2000), 'neighboring copy in the same zone is available');
  assert.equal(mate.hand, 'moonfin');

  // After FORAGE_RESPAWN_MS, spot 3 has regrown
  const third = player(3, [...FORAGE_SPOTS[3].pos]);
  assert.ok(l.take(third, 3, 1000 + FORAGE_RESPAWN_MS));
  assert.equal(third.hand, 'moonfin');

  const far = player(4, [0, 0, -20]);
  assert.ok(!l.take(far, 3, 50_000), 'too far from the spot');
});

test('a whole recipe is carried in one trip: one ingredient in hand, two in the pouch, poured in order', () => {
  const l = lab();
  const spots = ['moonfin', 'marshfrog', 'moonfin', 'marshfrog'].map((id, n) => FORAGE_SPOTS.filter((s) => s.id === id)[n >> 1]);
  const pl = player(1);
  const took = spots.map((s) => {
    pl.p = [...s.pos];
    return l.take(pl, s.index, 1000);
  });
  assert.deepEqual(took, [true, true, true, false], `carries ${CARRY_SIZE}, not one more`);
  assert.equal(pl.hand, 'moonfin');
  assert.deepEqual(pl.pouch, ['marshfrog', 'moonfin']);
  assert.ok(!l.public(1000).picked.includes(spots[3].index), 'a refused spot is not picked');
  assert.deepEqual(inventoryOf(pl), { hand: 'moonfin', pouch: ['marshfrog', 'moonfin'], belt: [], stone: null });

  // Putting the one in hand down brings the next one out
  assert.ok(l.discard(pl));
  assert.equal(pl.hand, 'marshfrog');
  assert.deepEqual(pl.pouch, ['moonfin']);
  assert.ok(l.gather(pl, l.public(1000).ground[0].id), 'and it goes back behind the others');
  assert.deepEqual(pl.pouch, ['moonfin', 'moonfin']);

  pl.p = [...CAULDRON];
  for (let n = 0; n < 3; n++) assert.equal(l.pour(pl, 1000), true);
  assert.deepEqual(l.cauldron, ['marshfrog', 'moonfin', 'moonfin'], 'poured in the order carried');
  assert.equal(pl.hand, null);
  assert.deepEqual(pl.pouch, []);
  assert.deepEqual(l.brew(pl, 1000).recipe, ['marshfrog', 'moonfin', 'moonfin']);
});

test('taking a stone sets down all carried ingredients without losing them', async () => {
  const l = lab();
  const pl = player(1, [...FORAGE_SPOTS[0].pos]);
  assert.ok(l.take(pl, 0, 1000));
  pl.p = [...FORAGE_SPOTS[8].pos];
  assert.ok(l.take(pl, 8, 1000));
  pl.fx = { scale: 1, gravity: 0.3, speed: 2.5 };
  pl.p = [...l.stones[0].p];
  assert.equal(await l.takeStone(pl, 0), true, 'one action frees the hands and takes the stone');
  assert.equal(pl.hand, null);
  assert.deepEqual(pl.pouch, []);
  assert.equal(l.public(1000).ground.length, 2);
});

test('brewing needs 2-3 ingredients and gives the brewer the recipe, not the values', () => {
  const l = lab();
  const pl = player(1);
  const brewed = brewOne(l, pl);
  assert.deepEqual(brewed.recipe, ['bluecap', 'crimsonroot']);
  assert.deepEqual(l.cauldron, []);
  const pub = JSON.stringify(l.public());
  assert.ok(!pub.includes('h1'), 'potion handle stays server-side');
  assert.ok(!/size|gravity|instability/.test(pub), 'no hidden property leaks into public state');
  assert.equal(l.brew(pl), null, 'empty cauldron');
});

test('the cauldron holds at most 3 ingredients', () => {
  const l = lab();
  const pl = player(1);
  const bluecaps = FORAGE_SPOTS.filter((s) => s.id === 'bluecap');
  assert.ok(bluecaps.length >= 4);
  for (let k = 0; k < 4; k++) {
    pl.p = [...bluecaps[k].pos];
    assert.ok(l.take(pl, bluecaps[k].index, 1000));
    pl.p = [...CAULDRON];
    assert.equal(l.pour(pl), k < 3);
  }
  assert.equal(l.cauldron.length, 3);
  assert.ok(l.empty(pl));
  assert.equal(l.cauldron.length, 0);
});

test('a potion is picked up, drunk once, and applies its effect to the target', async () => {
  const l = lab();
  const a = player(1);
  const b = player(2, [CAULDRON[0] + 3, 0, CAULDRON[2]]);
  const { id } = brewOne(l, a);
  assert.ok(l.pick(a, id));
  assert.ok(!l.pick(b, id), 'already held');
  const result = await l.drink(a, b, 0, 1000);
  assert.equal(result.id, id);
  assert.deepEqual(a.belt, []);
  assert.equal(l.potions.size, 0);
  if (result.effect.backfire) assert.equal(b.fx, null);
  else assert.deepEqual(b.fx, { scale: result.effect.scale, gravity: result.effect.gravity, speed: result.effect.speed, until: 31_000, potion: 'h1' });
  assert.equal(await l.drink(a, b), null, 'nothing left to drink');
});

test('the satchel holds up to 3 potions, drunk or dropped by slot', async () => {
  const l = lab();
  const pl = player(1);
  const ids = [];
  for (let k = 0; k < 4; k++) ids.push(brewOne(l, pl, 100_000 + k * (FORAGE_RESPAWN_MS + 1000)).id);
  pl.p = [...CAULDRON];
  assert.deepEqual(ids.map((id) => l.pick(pl, id)), [true, true, true, false]);
  assert.deepEqual(pl.belt, ids.slice(0, 3));
  assert.equal((await l.drink(pl, pl, 1)).id, ids[1]);
  assert.ok(l.drop(pl, [...CAULDRON], 1));
  assert.deepEqual(pl.belt, [ids[0]]);
  assert.equal(await l.drink(pl, pl, 5), null, 'empty slot');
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

test('a fresh brew floats over the cauldron: public as fresh and ready, taken from anywhere around the rim', () => {
  const l = lab();
  const pl = player(1);
  const { id } = brewOne(l, pl);
  const pub = () => l.public().potions.find((p) => p.id === id);
  assert.deepEqual([pub().fresh, pub().ready], [true, true]);
  // Opposite side of the rim from its floor spot: 2.3 m from the centre
  const p = l.potions.get(id).p;
  const a = Math.atan2(p[2] - CAULDRON[2], p[0] - CAULDRON[0]) + Math.PI;
  pl.p = [CAULDRON[0] + Math.cos(a) * 2.3, 0, CAULDRON[2] + Math.sin(a) * 2.3];
  assert.ok(l.pick(pl, id));
  assert.equal(pub().fresh, false, 'taken once, it is an ordinary potion');
  assert.ok(l.drop(pl, [...pl.p]));
  assert.equal(pub().fresh, false);
});

test("an FHEVM brew is not ready until its brew transaction is mined (potionInfo state 'brewing')", () => {
  const states = new Map();
  let n = 0;
  const l = new Lab(() => {
    const g = createGrimoire({ newHandle: () => `h${++n}` });
    g.potionInfo = (handle) => ({ state: states.get(handle) ?? 'brewing', handle: null, tx: null });
    return g;
  });
  const { id } = brewOne(l, player(1));
  const pub = () => l.public().potions.find((p) => p.id === id);
  assert.deepEqual([pub().fresh, pub().ready], [true, false]);
  states.set(l.potions.get(id).handle, 'sealed');
  assert.equal(pub().ready, true);
});

test('Night Forest is a foraging level with 4 natural ecological zones and 32 concentrated spots', () => {
  const l = lab();
  assert.equal(FORAGE_ZONES.length, 4);
  assert.equal(FORAGE_SPOTS.length, 32);
  for (const spot of FORAGE_SPOTS) {
    const dist = Math.hypot(spot.pos[0] - CAULDRON[0], spot.pos[2] - CAULDRON[2]);
    assert.ok(dist > 11 && dist < FOREST_RADIUS - 3, `${spot.id}#${spot.index} placed cleanly inside forest (${dist.toFixed(1)} m)`);
  }
  const a = player(1, [0, 0, -20]);
  assert.equal(l.checkVictory([a]), null, 'no exit triggers victory in the open forest');
});

// --- Portal quest ---------------------------------------------------------------

const LEAP = { scale: 1, gravity: 1, speed: 2.2, until: Infinity }; // long leap only
const GIANT = { scale: 1.6, gravity: 1, speed: 1, until: Infinity }; // high reach only
const TINY = { scale: 0.5, gravity: 1, speed: 1, until: Infinity }; // tiny form
const spot = (id) => STONE_SPOTS.find((s) => s.id === id);
const at = (id) => [...spot(id).stone];
/** Standing in front of socket `i` (stone i fits socket i). */
const atSocket = (i) => [PORTAL.sockets[i][0], 0, PORTAL.sockets[i][2] + 1.4];

/** Carry every stone to the portal with the right potion; returns the lab. */
async function rebuildPortal(l, pl) {
  for (const [id, fx] of [['island', LEAP], ['ledge', GIANT], ['burrow', TINY]]) {
    pl.fx = fx;
    pl.p = at(id);
    assert.equal(await l.takeStone(pl, STONE_SPOTS.indexOf(spot(id))), true, id);
    pl.p = atSocket(pl.stone);
    assert.ok(l.placeStone(pl), `${id} placed`);
  }
}

test('each stone only comes off its challenge spot for the potion the grimoire keeps secret', async () => {
  const l = lab();
  const pl = player(1);
  const cases = [
    ['island', LEAP, [GIANT, TINY, null]],
    ['ledge', GIANT, [LEAP, TINY, null]],
    ['burrow', TINY, [LEAP, GIANT, null]],
  ];
  for (const [id, right, wrong] of cases) {
    const index = STONE_SPOTS.indexOf(spot(id));
    pl.p = at(id);
    for (const fx of wrong) {
      pl.fx = fx;
      assert.equal(await l.takeStone(pl, index), 'locked', `${id} stays locked without the right potion`);
    }
    pl.fx = right;
    assert.equal(await l.takeStone(pl, index), true, `${id} opens with its potion`);
    assert.equal(pl.stone, index);
    assert.ok(l.dropStone(pl, at(id)));
    pl.fx = null;
    assert.equal(await l.takeStone(pl, index), true, 'once off its spot, anyone can carry it');
    assert.ok(l.fall(pl));
    assert.equal(l.stones[index].at, 'home', 'falling in the acid sends it home');
  }
});

test('the stone rule is public, and lists every stone', () => {
  assert.deepEqual(
    stoneRule().map((x) => x.spot),
    STONE_SPOTS.map((s) => s.id)
  );
  assert.equal(lab().grimoire.reveal().locks, undefined, 'not part of the sealed reveal');
});

test('stones must be near: no taking from afar, no placing away from the portal', async () => {
  const l = lab();
  const pl = player(1, [0, 0, 0]);
  pl.fx = LEAP;
  assert.equal(await l.takeStone(pl, 0), false, 'too far from the island');
  pl.p = at('island');
  assert.equal(await l.takeStone(pl, 0), true);
  pl.p = [0, 0, 6];
  assert.ok(!l.placeStone(pl), 'too far from the portal');
  pl.p = [PORTAL.x + 1, 0, PORTAL.z + 6];
  assert.ok(l.placeStone(pl), 'anywhere in the snap zone, no aiming: the stone snaps in');
  assert.deepEqual(l.sockets, [0, null, null], 'into its own hole (stone 1 fits socket 1), even standing by socket 3');
  assert.deepEqual(l.stones[0].p, PORTAL.sockets[0]);
  assert.equal(await l.takeStone(pl, 0), false, 'a set stone stays in the portal');
});

test('a carried stone: hands full, dropped in reach, home from the acid', async () => {
  const l = lab();
  const pl = player(1, at('island'));
  pl.fx = LEAP;
  assert.equal(await l.takeStone(pl, 0), true);
  pl.hand = null;
  assert.equal(l.take(pl, 0, 1000), false, 'hands full with a stone');
  assert.ok(!l.dropStone(pl, [10, 0, 10]), 'out of reach');
  assert.ok(l.dropStone(pl, [ACID.x + 2.5, 0, ACID.z]), 'tossed into the acid');
  assert.equal(l.stones[0].at, 'home', 'a stone dropped in the acid floats back to the island');
});

test('3 stones open the portal; walking through it with the whole team wins', async () => {
  const l = lab();
  const a = player(1);
  const b = player(2);
  await rebuildPortal(l, a);
  assert.ok(l.portalOpen);
  assert.deepEqual(l.public().sockets, [0, 1, 2]);
  const gate = [PORTAL.x, 0, PORTAL.z];
  a.p = gate;
  assert.equal(l.checkVictory([a, b]), null, 'waiting for the teammate');
  a.p = atSocket(1); // came back out: still counted as through
  b.p = gate;
  const v = l.checkVictory([a, b]);
  assert.equal(v.reveal.table.length, 8);
  assert.equal(v.stones, 3);
  assert.equal(v.commitment, l.grimoire.commitment);
  assert.equal(l.checkVictory([a, b]), null, 'only once');
});

test('the portal stays shut until all 3 stones are set', () => {
  const l = lab();
  const a = player(1, [PORTAL.x, 0, PORTAL.z]);
  assert.equal(l.checkVictory([a]), null);
  assert.equal(a.through, false);
});

test('midnight ends the game when the portal is not rebuilt', async () => {
  let n = 0;
  const l = new Lab(() => createGrimoire({ newHandle: () => `h${++n}` }), { nightMs: 60_000, now: 0 });
  assert.equal(l.nightLeft(30_000), 30_000);
  assert.equal(l.checkMidnight(59_999), null);
  const end = l.checkMidnight(60_000);
  assert.equal(end.stones, 0);
  assert.equal(end.reveal.table.length, 8);
  assert.equal(l.checkMidnight(70_000), null, 'only once');
  const pl = player(1, at('island'));
  pl.fx = LEAP;
  assert.equal(await l.takeStone(pl, 0), false, 'nothing moves after the end');
  l.reset(100_000);
  assert.equal(l.nightLeft(100_000), 60_000, 'a new night after the restart');
  assert.ok(l.stones.every((s) => s.at === 'home'));
});

test('challenge geometry: impossible for a plain apprentice, open to the matching potion goal', async () => {
  const { reach } = await import('../../shared/physics.js');
  const { POTION_GOALS } = await import('../../shared/level.js');
  const plain = reach();
  const [island, ledge, burrow] = STONE_SPOTS;
  const gap = ACID.radius - island.radius;
  assert.ok(plain.leap < gap - 1.5, `plain leap ${plain.leap.toFixed(2)} m vs ${gap} m of acid`);
  assert.ok(plain.climb < ledge.height - 0.3, `plain climb ${plain.climb.toFixed(2)} m vs ${ledge.height} m ledge`);
  assert.ok(plain.height > burrow.tunnel.ceiling, 'a plain apprentice does not fit in the burrow');
  assert.equal(gap, 4.7, 'gap from the rim to the island, as modelled');
  // Thresholds of the goals (passes() at its boundary) clear each obstacle
  const goal = (id) => POTION_GOALS.find((g) => g.id === id);
  assert.ok(goal('leap').passes({ leap: 6.25 }) && 6.25 > gap);
  assert.ok(goal('giant').passes({ climb: 1.7 }) && 1.7 > ledge.height);
  assert.ok(goal('tiny').passes({ height: burrow.tunnel.ceiling }));
  assert.equal(goal('tiny').need, burrow.tunnel.ceiling, 'the tunnel and stone share the exact threshold');
  assert.ok(burrow.ridgeHeight > 2.8, 'the ridge is too tall to climb over');
});

test('an effect lasts EFFECT_MS from when the grimoire answers, and not at all after the end', async () => {
  const slow = (ms) => () => {
    const g = createGrimoire();
    const drink = g.drink;
    g.drink = (handle, by) => new Promise((resolve) => setTimeout(() => resolve(drink(handle, by)), ms));
    return g;
  };
  const l = new Lab(slow(60), { now: 0 });
  const pl = player(1);
  const { id } = brewOne(l, pl);
  l.pick(pl, id);
  const clicked = Date.now();
  const result = await l.drink(pl, pl);
  assert.ok(result);
  if (!result.effect.backfire) assert.ok(pl.fx.until - EFFECT_MS >= clicked + 50, 'counted from the answer, not the click');

  const l2 = new Lab(slow(20), { now: 0 });
  const p2 = player(2);
  l2.pick(p2, brewOne(l2, p2).id);
  const drinking = l2.drink(p2, p2);
  l2.finish(Date.now());
  assert.equal(await drinking, null, 'the round ended while the grimoire answered');
  assert.equal(p2.fx, null);
});

test('the cauldron refuses ingredients while a brew is in progress, for every player', () => {
  const l = lab();
  const brewer = player(1);
  const t = 100_000;
  brewOne(l, brewer, t);
  assert.equal(l.public(t).brewing, true, 'everyone sees the cauldron brewing');
  const mate = player(2, [...FORAGE_SPOTS[2].pos]);
  assert.ok(l.take(mate, 2, t));
  mate.p = [...CAULDRON];
  assert.equal(l.pour(mate, t + BREW_MS - 1), 'busy');
  assert.ok(mate.hand, 'the ingredient stays in hand');
  assert.deepEqual(l.cauldron, []);
  assert.equal(l.brewSettled(t + BREW_MS - 1), false);
  assert.equal(l.brewSettled(t + BREW_MS), true, 'the relay tick hears the cauldron unlock once');
  assert.equal(l.brewSettled(t + BREW_MS), false);
  assert.equal(l.public(t + BREW_MS).brewing, false);
  assert.equal(l.pour(mate, t + BREW_MS), true);
  assert.equal(l.cauldron.length, 1);
});

test('the cauldron stays locked while the grimoire seals the potion, then while it is decrypted', () => {
  // A grimoire that seals and decrypts later (like server/fhevmGrimoire.js)
  const states = new Map();
  const l = new Lab(() => {
    const g = createGrimoire({ newHandle: () => 'h1' });
    const mix = g.mix.bind(g);
    g.mix = (...args) => {
      const h = mix(...args);
      states.set(h, 'brewing');
      return h;
    };
    g.potionInfo = (h) => (states.has(h) ? { state: states.get(h) } : null);
    return g;
  });
  const pl = player(1);
  const t = 100_000;
  brewOne(l, pl, t);
  const later = t + BREW_MS * 10;
  assert.equal(l.public(later).brewing, true, 'still sealing on chain');
  states.set('h1', 'sealed');
  assert.equal(l.public(later).brewing, false);
  states.set('h1', 'decrypting');
  assert.equal(l.public(later).brewing, true, 'decrypting its drink');
  states.set('h1', 'drunk');
  assert.equal(l.brewSettled(later), true);
});

test('a dropped ingredient stays on the ground for anyone to pick up again', () => {
  const l = lab();
  const pl = player(1, [...FORAGE_SPOTS[0].pos]);
  assert.ok(l.take(pl, 0, 1000));
  const ingredient = pl.hand;
  const at = [pl.p[0] + 1, 0, pl.p[2]];
  assert.ok(l.discard(pl, at));
  assert.equal(pl.hand, null);
  const [item] = l.public(1000).ground;
  assert.deepEqual(item, { id: item.id, ingredient, p: at }, 'every player sees it where it was put down');

  const far = player(2, [pl.p[0] + 20, 0, pl.p[2]]);
  assert.equal(l.gather(far, item.id), false, 'out of reach');
  const mate = player(3, [...at]);
  mate.hand = 'bluecap';
  mate.pouch = ['bluecap', 'bluecap'];
  assert.equal(l.gather(mate, item.id), false, 'hand and pouch full');
  mate.hand = null;
  mate.pouch = [];
  assert.equal(l.gather(mate, item.id), true);
  assert.equal(mate.hand, ingredient);
  assert.deepEqual(l.public(1000).ground, []);
  assert.equal(l.gather(pl, item.id), false, 'already taken');
});

test('a dropped ingredient lands at the feet when aimed out of reach, dissolves in the acid, and a leaver drops theirs', () => {
  const l = lab();
  const pl = player(1, [0, 0, 0]);
  pl.hand = 'bluecap';
  assert.ok(l.discard(pl, [50, 0, 50]));
  assert.deepEqual(l.public().ground[0].p, [0, 0, 0]);

  const swimmer = player(2, [ACID.x + (ACID.radius + STONE_SPOTS[0].radius) / 2, 0, ACID.z]);
  swimmer.hand = 'moonfin';
  const before = l.ground.size;
  assert.ok(l.discard(swimmer, swimmer.p));
  assert.equal(l.ground.size, before, 'gone in the acid');

  const leaver = player(3, [2, 0, 2]);
  leaver.hand = 'amethyst';
  l.release(leaver);
  assert.ok(l.public().ground.some((g) => g.ingredient === 'amethyst'));

  for (let k = 0; k < MAX_GROUND + 5; k++) {
    pl.hand = 'bluecap';
    l.discard(pl);
  }
  assert.equal(l.ground.size, MAX_GROUND, 'the ground keeps the latest drops only');
  l.reset();
  assert.equal(l.ground.size, 0);
});

test('in-flight async drink and takeStone from a previous round never leak into a restarted round', async () => {
  let resolveDrink;
  let resolveUnlock;
  const makeAsyncGrimoire = () => {
    const g = createGrimoire();
    return {
      ...g,
      drink: () => new Promise((r) => (resolveDrink = r)),
      unlocks: () => new Promise((r) => (resolveUnlock = r)),
    };
  };
  const l = new Lab(makeAsyncGrimoire);
  const pl = player(1);
  const brewed = brewOne(l, pl, 1000);
  assert.ok(l.pick(pl, brewed.id));

  // Start an async drink, then reset the round before the grimoire answers
  const drinking = l.drink(pl, pl, 0, 2000);
  l.reset(3000);
  pl.fx = null;
  resolveDrink({ scale: 2, gravity: 0.5, speed: 1.5, backfire: false });
  assert.equal(await drinking, null);
  assert.equal(pl.fx, null, 'stale drink must not apply effect to the new round');
  assert.equal(l.drinks, 0, 'stale drink must not count in the new round');

  // Start an async takeStone, then reset the round before unlocks() answers
  pl.p = [...l.stones[0].p];
  pl.fx = { scale: 1, gravity: 0.3, speed: 2.5 };
  const taking = l.takeStone(pl, 0);
  l.reset(4000);
  resolveUnlock(true);
  assert.equal(await taking, false);
  assert.equal(pl.stone, null, 'stale takeStone must not hand out a stone in the new round');
});
