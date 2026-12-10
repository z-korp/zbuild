// The secret grimoire: every piece of hidden state in the game, behind a narrow interface.
//
//   createGrimoire()  -> draws the secret table, publishes a commitment to it
//   mix(ingredients)  -> opaque potion handle (the sums stay inside)
//   drink(handle)     -> the effect, the only thing ever revealed during play
//   unlocks(spot, fx) -> whether a potion effect opens a portal stone's challenge (yes/no only)
//   reveal()          -> the table, the stone locks + salt, at the end, to check against the commitment
//
// Nothing outside this module reads the table or a potion's sums. That boundary is the one an
// FHEVM contract takes over later: the table becomes encrypted euint8s, mix() an FHE.add over
// them stored as a ciphertext handle, drink() a decryption of the derived effect only, and the
// commitment the on-chain ciphertexts themselves. No I/O here: randomness is injected.

import { createHash, randomBytes, randomInt } from 'node:crypto';
import { reach, NEUTRAL } from '../shared/physics.js';
import { POTION_GOALS, STONE_SPOTS } from '../shared/level.js';

/** Hidden properties of each ingredient, integers in [-RANGE, RANGE]. */
export const PROPERTIES = ['size', 'gravity', 'speed', 'instability'];
export const RANGE = 3;

/** Public catalogue: names and looks only (8 verified CC0 1.0 artist models). */
export const INGREDIENTS = [
  { id: 'bluecap', name: 'Bluecap', color: '#2d9cff', shape: 'cap' },
  { id: 'crimsonroot', name: 'Crimson Root', color: '#e63962', shape: 'root' },
  { id: 'marshfrog', name: 'Marsh Frog', color: '#52d65c', shape: 'blob' },
  { id: 'moonfin', name: 'Moonfin Fish', color: '#4ce4eb', shape: 'fish' },
  { id: 'amethyst', name: 'Amethyst Shard', color: '#a45eff', shape: 'crystal' },
  { id: 'skullcandle', name: 'Skull Candle', color: '#f5d878', shape: 'orb' },
  { id: 'grovehoney', name: 'Grove Honey', color: '#ffb428', shape: 'dust' },
  { id: 'pumpkin', name: 'Forest Pumpkin', color: '#ff7024', shape: 'orb' },
];
const INGREDIENT_IDS = new Set(INGREDIENTS.map((i) => i.id));

export const MIN_INGREDIENTS = 2;
export const MAX_INGREDIENTS = 3;
/** Total instability from which a potion blows up in the drinker's face instead. */
export const UNSTABLE_AT = 3;
export const EFFECT_MS = 30_000;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round2 = (v) => Math.round(v * 100) / 100;

/**
 * Public rule: property sums to effect. Players can learn it from the reveal screen; only the
 * per-ingredient values are secret.
 * @param {{ size: number, gravity: number, speed: number, instability: number }} sums
 */
export function effectOf(sums) {
  if (sums.instability >= UNSTABLE_AT) return { scale: 1, gravity: 1, speed: 1, backfire: true };
  return {
    scale: clamp(round2(2 ** (sums.size / 3)), 0.4, 2.5),
    gravity: clamp(round2(1 + 0.2 * sums.gravity), 0.3, 2),
    speed: clamp(round2(1 + 0.25 * sums.speed), 0.5, 2.5),
    backfire: false,
  };
}

/** Validate a cauldron's contents: 2-3 known ingredient ids, repeats allowed. */
export function isRecipe(ingredients) {
  return (
    Array.isArray(ingredients) &&
    ingredients.length >= MIN_INGREDIENTS &&
    ingredients.length <= MAX_INGREDIENTS &&
    ingredients.every((id) => INGREDIENT_IDS.has(id))
  );
}

function sumOf(table, ingredients) {
  const sums = Object.fromEntries(PROPERTIES.map((p) => [p, 0]));
  for (const id of ingredients) for (const p of PROPERTIES) sums[p] += table[id][p];
  return sums;
}

/** Every distinct recipe (multisets of 2 and 3 ingredients). */
export function allRecipes() {
  const ids = INGREDIENTS.map((i) => i.id);
  const out = [];
  for (let a = 0; a < ids.length; a++)
    for (let b = a; b < ids.length; b++) {
      out.push([ids[a], ids[b]]);
      for (let c = b; c < ids.length; c++) out.push([ids[a], ids[b], ids[c]]);
    }
  return out;
}

/** Share of all recipes that may reach one potion goal: above it, the puzzle solves itself. */
export const MAX_SOLUTION_SHARE = 0.25;

/**
 * A table is fair when each potion goal has a stable recipe that reaches it, without most recipes
 * doing so, and blowing up is a real but not overwhelming risk.
 */
export function isFair(table) {
  const recipes = allRecipes();
  const effects = recipes.map((r) => effectOf(sumOf(table, r)));
  const unstable = effects.filter((e) => e.backfire).length / effects.length;
  if (unstable < 0.1 || unstable > 0.45) return false;
  return POTION_GOALS.every((o) => {
    const share = effects.filter((e) => !e.backfire && o.passes(reach(e))).length / effects.length;
    return share > 0 && share <= MAX_SOLUTION_SHARE;
  });
}

/** Draw a random table (rejection-sampled until fair). `rng(n)` returns an integer in [0, n). */
export function drawTable(rng = randomInt) {
  for (;;) {
    const table = {};
    for (const { id } of INGREDIENTS) {
      table[id] = Object.fromEntries(PROPERTIES.map((p) => [p, rng(2 * RANGE + 1) - RANGE]));
    }
    if (isFair(table)) return table;
  }
}

/**
 * Secret: which potion goal opens which portal stone's challenge spot. The client never gets
 * this table; the server only answers "does this effect open that stone?" when a player tries
 * to take it. Under FHE this becomes an encrypted goal index per stone and an encrypted
 * comparison of the drinker's reach with the goal's threshold, decrypting only the boolean.
 */
export const STONE_LOCKS = { island: 'leap', ledge: 'giant', burrow: 'tiny' };
const GOALS = new Map(POTION_GOALS.map((g) => [g.id, g]));

/** Commitment published at the start: sha256 of the canonical reveal document. */
export const commit = (revealed) => createHash('sha256').update(JSON.stringify(revealed)).digest('hex');

/**
 * @param {{ rng?: (n: number) => number, salt?: string, newHandle?: () => string }} [options]
 */
export function createGrimoire({ rng = randomInt, salt = randomBytes(16).toString('hex'), newHandle } = {}) {
  const table = drawTable(rng);
  /** Canonical document: salt first, then ingredients in catalogue order, properties in order. */
  const revealed = {
    salt,
    table: INGREDIENTS.map(({ id }) => ({ id, ...Object.fromEntries(PROPERTIES.map((p) => [p, table[id][p]])) })),
    locks: STONE_SPOTS.map(({ id }) => ({ spot: id, goal: STONE_LOCKS[id] })),
  };
  const commitment = commit(revealed);
  const potions = new Map(); // handle -> property sums
  const makeHandle = newHandle ?? (() => `p_${randomBytes(8).toString('hex')}`);

  return {
    commitment,

    /** Brew: returns an opaque potion handle. Throws on an invalid recipe. */
    mix(ingredients) {
      if (!isRecipe(ingredients)) throw new Error('invalid recipe');
      const handle = makeHandle();
      potions.set(handle, sumOf(table, ingredients));
      return handle;
    },

    /** Consume a potion and return its effect, or null for an unknown or already drunk handle. */
    drink(handle) {
      const sums = potions.get(handle);
      if (!sums) return null;
      potions.delete(handle);
      return effectOf(sums);
    },

    /** Forget a potion without revealing it (e.g. it shattered on the floor). */
    discard(handle) {
      potions.delete(handle);
    },

    /** Does a player under effect `fx` (null: no potion) open the challenge spot `spot`? */
    unlocks(spot, fx) {
      const goal = GOALS.get(STONE_LOCKS[spot]);
      return !!goal && goal.passes(reach(fx ?? NEUTRAL));
    },

    /** End of game: the full secret, checkable against `commitment`. */
    reveal() {
      return structuredClone(revealed);
    },
  };
}
