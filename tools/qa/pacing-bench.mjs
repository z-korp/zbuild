// Pacing and balance bench (issue #89): how long one try takes (forage, brew, drink, know what the
// potion does) and how a whole solo round goes, headless and in a few seconds.
//
//   node tools/qa/pacing-bench.mjs                 this checkout's rules, relay grimoire
//   node tools/qa/pacing-bench.mjs --before        the rules before #89, for the comparison
//   node tools/qa/pacing-bench.mjs --chain         adds the on-chain waits (seal, then KMS decryption)
//   node tools/qa/pacing-bench.mjs --rounds 400    rounds per strategy (default 300)
//
// A scripted apprentice plays the real rules (shared/lab.js `Lab`, with its ranges, regrowth and
// cauldron lock) on a virtual clock: every take, pour, brew, pick, drink, stone and portal step is
// a call the relay would make, refused by the same code. Only the body is modelled: it sprints in
// straight lines at shared/physics.js speeds (under the effect it carries), and each press of a
// key costs HANDLE_S. Trees and aiming are ignored, so real play is somewhat slower: the figures
// compare two sets of rules, they do not predict a person's stopwatch.
//
// Tables are the contract's: one of its 32 public sets, shuffled (tools/qa/grimoireSolver.mjs).
// Three ways to choose recipes:
//   solver    tools/qa/grimoireSolver.mjs, which enumerates the 1,290,240 tables: the floor
//   notebook  a person with the notebook: brews one ingredient doubled to read its values in
//             steps, then brews what the sums say opens a stone. It needs the step readout.
//   random    no reasoning at all: any recipe not tried yet
import { readFileSync } from 'node:fs';
import { Lab, NIGHT_MS, BREW_MS, CARRY_SIZE } from '../../shared/lab.js';
import { effectOf, INGREDIENTS, PROPERTIES, STONE_RULE, EFFECT_MS } from '../../shared/grimoire.js';
import { CAULDRON, CAULDRON_RANGE, FORAGE_SPOTS, FORAGE_RANGE, STONE_SPOTS, STONE_RANGE, PORTAL, PORTAL_SNAP_RANGE } from '../../shared/level.js';
import { BASE, body, NEUTRAL } from '../../shared/physics.js';
import { stepsOf, opened } from '../../shared/effectRead.js';
import { makeSolver } from './grimoireSolver.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const has = (name) => process.argv.includes(`--${name}`);
const src = (file, re) => Number(readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8').match(re)[1]);

/** The client's own waits (seconds), read from its source so the bench cannot drift from it. */
const STIR_S = src('viewmodel.js', /stir: \{ duration: ([\d.]+)/);
const NOW = { carry: CARRY_SIZE, brewMs: BREW_MS, buildS: src('brewFx.js', /MIN_BUILD = ([\d.]+)/), readout: true };
/** main before #89: one ingredient per trip, and a walk to a stone to learn what a potion opens. */
const BEFORE = { carry: 1, brewMs: 2000, buildS: 0.9, readout: false };
const RULES = has('before') ? BEFORE : NOW;
/** On chain (README: an effect lands 20 to 60 s after the drink): brew mined, then drink, KMS, finalize. */
const CHAIN = has('chain') ? { sealS: 12, decryptS: 30 } : { sealS: 0, decryptS: 0 };
const ROUNDS = Number(arg('rounds', 300));
/** One key press by a person: aim, press, see it happen. */
const HANDLE_S = 0.3;

const sets = [...readFileSync(new URL('../../contracts/contracts/BlindBrewGrimoire.sol', import.meta.url), 'utf8').matchAll(/sets\[\d+\] = (0x[0-9a-f]+);/g)].map((m) => BigInt(m[1]));
const rowsOf = (set) =>
  Array.from({ length: 8 }, (_, i) => {
    const v = Number((set >> BigInt(32 * i)) & 0xffffffffn);
    return Object.fromEntries(PROPERTIES.map((p, k) => [p, ((v >> (5 * k)) & 31) - 3]));
  });

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffled = (a, rand) => {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const RECIPES = [];
for (let a = 0; a < 8; a++)
  for (let b = a; b < 8; b++) {
    RECIPES.push([a, b]);
    for (let c = b; c < 8; c++) RECIPES.push([a, b, c]);
  }
const keyOf = (r) => r.join();
const GOAL_SPOT = Object.fromEntries(Object.entries(STONE_RULE).map(([spot, goal]) => [goal, spot]));

/** A grimoire with a known table, same interface as shared/grimoire.js createGrimoire(). */
function fixedGrimoire(rows) {
  const potions = new Map();
  let n = 0;
  return {
    commitment: 'bench',
    mix(ingredients) {
      const sums = Object.fromEntries(PROPERTIES.map((p) => [p, 0]));
      for (const id of ingredients) for (const p of PROPERTIES) sums[p] += rows[INGREDIENTS.findIndex((i) => i.id === id)][p];
      potions.set(`h${++n}`, sums);
      return `h${n}`;
    },
    drink(handle) {
      const sums = potions.get(handle);
      potions.delete(handle);
      return sums ? effectOf(sums) : null;
    },
    unlocks: (spot, fx) => opened(fx).includes(spot),
    reveal: () => ({}),
  };
}

// --- Recipe choosers: next(needed spots) -> recipe, seen(recipe, effect) --------------------
function solverChooser() {
  const solver = makeSolver();
  const tried = new Set();
  const goalOf = (spot) => STONE_RULE[spot];
  return {
    next(needed) {
      const [recipe] = solver.best(needed.map(goalOf), (r) => tried.has(keyOf(r)));
      tried.add(keyOf(recipe));
      return recipe;
    },
    seen: (recipe, effect) => solver.observe(recipe, effect),
  };
}

function randomChooser(rand) {
  const order = shuffled(RECIPES, rand);
  return { next: () => order.pop(), seen() {} };
}

function notebookChooser(rand) {
  const probes = shuffled([...Array(8).keys()], rand);
  const known = new Map(); // ingredient -> { size, gravity, speed } read from its double
  const tried = new Set();
  const untried = shuffled(RECIPES, rand);
  return {
    next(needed) {
      // What the sums of known ingredients say opens a stone still missing (instability unknown)
      const plan = RECIPES.find((r) => {
        if (tried.has(keyOf(r)) || !r.every((i) => known.has(i))) return false;
        const sums = { size: 0, gravity: 0, speed: 0, instability: 0 };
        for (const i of r) for (const p of ['size', 'gravity', 'speed']) sums[p] += known.get(i)[p];
        return opened(effectOf(sums)).some((spot) => needed.includes(spot));
      });
      let recipe = plan;
      if (!recipe && probes.length) {
        const i = probes.pop();
        recipe = [i, i];
      }
      while (!recipe || tried.has(keyOf(recipe))) recipe = untried.pop();
      tried.add(keyOf(recipe));
      return recipe;
    },
    seen(recipe, effect) {
      if (recipe.length !== 2 || recipe[0] !== recipe[1] || effect.backfire) return;
      // Half the doubled sum; a clamped reading only bounds it, and an odd half rounds toward zero
      known.set(recipe[0], Object.fromEntries(stepsOf(effect).map((s) => [s.id, Math.trunc(s.steps / 2)])));
    },
  };
}

// --- One round on the virtual clock ----------------------------------------------------------
async function playRound(rows, chooser) {
  let t = 0; // ms
  const lab = new Lab(() => fixedGrimoire(rows), { now: 0 });
  const pl = { id: 1, name: 'Bench', p: [0, 0, 5], hand: null, pouch: [], belt: [], stone: null, through: false, fx: null };
  const must = (ok, what) => {
    if (!ok || ok === 'busy' || ok === 'locked') throw new Error(`refused: ${what}`);
    return ok;
  };
  const wait = (s) => {
    t += s * 1000;
    lab.expire([pl], t);
    lab.brewSettled(t);
  };
  /** Sprint in a straight line until within `range` of `to` (a little inside it, like a person). */
  const go = (to, range) => {
    const d = Math.hypot(to[0] - pl.p[0], to[2] - pl.p[2]);
    const stop = range * 0.8;
    if (d <= stop) return;
    const k = (d - stop) / d;
    const speed = BASE.runSpeed * body(pl.fx ?? NEUTRAL).moveFactor;
    pl.p = [pl.p[0] + (to[0] - pl.p[0]) * k, 0, pl.p[2] + (to[2] - pl.p[2]) * k];
    wait((d - stop) / speed);
  };
  const press = () => wait(HANDLE_S);

  const forage = (ingredient) => {
    for (;;) {
      lab.regrow(t);
      const spots = FORAGE_SPOTS.filter((s) => s.ingredientIndex === ingredient && !lab.regrowing.has(s.index));
      if (!spots.length) {
        wait(1);
        continue;
      }
      const spot = spots.reduce((a, b) => (Math.hypot(a.pos[0] - pl.p[0], a.pos[2] - pl.p[2]) <= Math.hypot(b.pos[0] - pl.p[0], b.pos[2] - pl.p[2]) ? a : b));
      go(spot.pos, FORAGE_RANGE);
      press();
      must(lab.take(pl, spot.index, t), 'take');
      return;
    }
  };
  const pourAll = () => {
    go(CAULDRON, CAULDRON_RANGE);
    while (pl.hand) {
      while (lab.brewBusy(t)) wait(0.1);
      press();
      must(lab.pour(pl, t), 'pour');
    }
  };

  const tries = [];
  let drinks = 0;
  let needed = STONE_SPOTS.map((s) => s.id);
  while (needed.length && t < NIGHT_MS) {
    const start = t;
    const recipe = chooser.next(needed);
    // Forage: as many trips as the hands need
    for (let i = 0; i < recipe.length; i += RULES.carry) {
      for (const ingredient of recipe.slice(i, i + RULES.carry)) forage(ingredient);
      pourAll();
    }
    press();
    const brewed = must(lab.brew(pl, t), 'brew');
    if (lab.brewing) lab.brewing.until = t + RULES.brewMs;
    wait(Math.max(STIR_S, CHAIN.sealS)); // the stir holds the brewer; on chain, the brew is mined
    press();
    must(lab.pick(pl, brewed.id), 'pick');
    press();
    const landing = t + Math.max(RULES.buildS, CHAIN.decryptS) * 1000;
    const { effect } = must(await lab.drink(pl, pl, 0, landing), 'drink'); // the effect lands after the build-up
    drinks += 1;
    wait(Math.max(RULES.buildS, CHAIN.decryptS));
    chooser.seen(recipe, effect);

    const opens = pl.fx ? opened(pl.fx).filter((spot) => needed.includes(spot)) : [];
    // Without the readout the only test is a stone: the drinker walks to the one their body
    // suggests (small: the burrow; tall: the ledge; else the island). Nothing visible: no walk.
    let target = opens[0] ?? null;
    if (!RULES.readout && !target && pl.fx) {
      const s = Object.fromEntries(stepsOf(pl.fx).map((x) => [x.id, x.steps]));
      const guess = s.size < 0 ? 'burrow' : s.size > 0 ? 'ledge' : s.gravity < 0 || s.speed > 0 ? 'island' : null;
      if (guess && needed.includes(guess)) target = guess;
    }
    tries.push({ s: (t - start) / 1000, opens: opens.length > 0 }); // the potion's effect is known here, or not
    if (target) {
      const stone = lab.stones.find((st) => st.spot === target);
      go(stone.p, STONE_RANGE);
      pl.p = [stone.p[0], stone.p[1], stone.p[2]]; // the jump, climb or crawl itself: the last metre
      press();
      if (!RULES.readout) tries[tries.length - 1].s = (t - start) / 1000; // only now do they know
      if ((await lab.takeStone(pl, stone.id)) === true) {
        go([PORTAL.x, 0, PORTAL.z], PORTAL_SNAP_RANGE);
        press();
        must(lab.placeStone(pl), 'place');
        needed = needed.filter((spot) => spot !== target);
      }
      pl.p = [pl.p[0], 0, pl.p[2]];
    }
  }
  const won = !needed.length;
  if (won) go([PORTAL.x, 0, PORTAL.z], 0.5);
  return { won: won && t <= NIGHT_MS, s: t / 1000, drinks, tries };
}

// --- Report ----------------------------------------------------------------------------------
const q = (values, p) => {
  const a = [...values].sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN;
};
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

console.log(
  `Rules: ${has('before') ? 'before #89' : 'this checkout'}${has('chain') ? ', on chain (seal 12 s, decryption 30 s)' : ', relay grimoire'}: ` +
    `${RULES.carry} ingredient(s) per trip, stir ${STIR_S} s, drink build-up ${RULES.buildS} s, stone readout ${RULES.readout ? 'on the effect' : 'by walking to a stone'}`,
);
console.log(`Night: ${mmss(NIGHT_MS / 1000)}. ${ROUNDS} rounds per strategy, tables from the contract's 32 sets.\n`);
console.log('strategy  | try: median  p90 (s) | drinks: median  p90 | round: median   p90 | won before midnight');
const out = {};
for (const [name, make, rounds] of [
  ['solver', () => solverChooser(), Math.min(ROUNDS, Number(arg('solver-rounds', 24)))],
  ['notebook', (rand) => notebookChooser(rand), RULES.readout ? ROUNDS : 0],
  ['random', (rand) => randomChooser(rand), ROUNDS],
]) {
  if (!rounds) {
    console.log(`${name.padEnd(9)} | needs the step readout: not playable under these rules`);
    continue;
  }
  const rand = mulberry32(0x89);
  const results = [];
  for (let n = 0; n < rounds; n++) results.push(await playRound(shuffled(rowsOf(sets[Math.floor(rand() * sets.length)]), rand), make(rand)));
  const tries = results.flatMap((r) => r.tries.map((x) => x.s));
  const wins = results.filter((r) => r.won);
  out[name] = { tryMedian: q(tries, 0.5), tryP90: q(tries, 0.9), drinksMedian: q(results.map((r) => r.drinks), 0.5), roundMedian: q(wins.map((r) => r.s), 0.5), won: wins.length / results.length };
  console.log(
    `${name.padEnd(9)} | ${q(tries, 0.5).toFixed(1).padStart(11)} ${q(tries, 0.9).toFixed(1).padStart(4)}     | ` +
      `${String(q(results.map((r) => r.drinks), 0.5)).padStart(14)} ${String(q(results.map((r) => r.drinks), 0.9)).padStart(4)} | ` +
      `${(wins.length ? mmss(q(wins.map((r) => r.s), 0.5)) : '-').padStart(13)} ${(wins.length ? mmss(q(wins.map((r) => r.s), 0.9)) : '-').padStart(5)} | ` +
      `${((100 * wins.length) / results.length).toFixed(0)} % (${rounds} rounds)`,
  );
}
console.log(`\nEffect lasts ${EFFECT_MS / 1000} s. "try": from leaving the cauldron for ingredients to knowing what the potion opens. "round": winning rounds only.`);
if (has('json')) console.log(JSON.stringify(out));
