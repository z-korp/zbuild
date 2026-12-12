// The secret grimoire: every piece of hidden state in the game, behind a narrow interface.
//
//   createGrimoire()  -> draws the secret table, publishes a commitment to it
//   mix(ingredients)  -> opaque potion handle (the sums stay inside)
//   drink(handle)     -> the effect, the only thing ever revealed during play
//   unlocks(spot, fx) -> whether a potion effect opens a portal stone's challenge (yes/no only)
//   clue(key)         -> one player's private clue: one property of one ingredient, theirs alone
//   reveal()          -> the table + salt, at the end, to check against the commitment
//
// Pure JavaScript (no Node-only imports) so both the WebSocket relay (server/) and the offline
// local room (src/localRoom.js) run the exact same grimoire logic and SHA-256 commitment.
//
// Both grimoires report their public trail for the HUD (shared/fheTelemetry.js): fheRoom() is the
// room event, `onTelemetry` receives each operation. Here the mode is 'local': nothing is on chain,
// 'sealed' means kept in the relay and 'verified' means answered by the relay, checkable against
// the SHA-256 commitment at the reveal. No secret goes in an event, only ids, stages and yes/no.
//
// server/fhevmGrimoire.js implements the same interface against BlindBrewGrimoire.sol on Sepolia.
// There, drink() and reveal() wait for the Zama KMS and return a Promise: callers await both.

import { reach, NEUTRAL } from './physics.js';
import { POTION_GOALS, STONE_SPOTS } from './level.js';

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
/** Private clues a round hands out: one per player of a full party. */
export const MAX_CLUES = 8;

/**
 * Public rule: what a round's clue number `index` (from 0) is about. The MAX_CLUES clues of a
 * round name MAX_CLUES different ingredients (3 is coprime with their count) and neighbours differ
 * in property, so every player holds a different fact. `seed` shifts the subjects from round to
 * round: the room id on chain (BlindBrewGrimoire.clueSubject is this function), a draw locally.
 * @param {number | bigint | string} seed
 * @param {number} index
 * @returns {{ ingredient: string, property: string }}
 */
export function clueSubject(seed, index) {
  const s = Number(BigInt(seed) % BigInt(INGREDIENTS.length * PROPERTIES.length));
  return {
    ingredient: INGREDIENTS[(s + 3 * index) % INGREDIENTS.length].id,
    property: PROPERTIES[(s + index) % PROPERTIES.length],
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round2 = (v) => Math.round(v * 100) / 100;

/** Cryptographic random bytes (works in both browsers and Node 19+). */
function randomHex(byteCount) {
  const buf = new Uint8Array(byteCount);
  globalThis.crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < buf.length; i++) out += buf[i].toString(16).padStart(2, '0');
  return out;
}

/** Unbiased cryptographic integer in [0, n). */
function defaultRng(n) {
  const max = Math.floor(0x100000000 / n) * n;
  const arr = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(arr);
    if (arr[0] < max) return arr[0] % n;
  }
}

// Synchronous FIPS 180-4 SHA-256 (UTF-8 string -> lowercase hex), identical to node:crypto sha256.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);
const utf8 = new TextEncoder();

function sha256Hex(text) {
  const bytes = utf8.encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array(SHA256_INIT);
  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h, (v) => v.toString(16).padStart(8, '0')).join('');
}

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
export function drawTable(rng = defaultRng) {
  for (;;) {
    const table = {};
    for (const { id } of INGREDIENTS) {
      table[id] = Object.fromEntries(PROPERTIES.map((p) => [p, rng(2 * RANGE + 1) - RANGE]));
    }
    if (isFair(table)) return table;
  }
}

/**
 * Public rule: which potion goal opens which portal stone's challenge spot, matching the level
 * geometry (the island needs a leap, the ledge a giant, the burrow a tiny drinker). It is not a
 * secret: the secret is which ingredients brew which effect. On chain, BlindBrewGrimoire.opensStone
 * states the same rule over the effect finalizeDrink proved.
 */
export const STONE_RULE = { island: 'leap', ledge: 'giant', burrow: 'tiny' };
const GOALS = new Map(POTION_GOALS.map((g) => [g.id, g]));

/** The public stone rule as a list, for the end-of-round screen. */
export const stoneRule = () => STONE_SPOTS.map(({ id }) => ({ spot: id, goal: STONE_RULE[id] }));

/** Does a player under effect `fx` (null: no potion) open the challenge spot `spot`? */
export function opensStone(spot, fx) {
  const goal = GOALS.get(STONE_RULE[spot]);
  return !!goal && goal.passes(reach(fx ?? NEUTRAL));
}

/** Commitment published at the start: sha256 of the canonical reveal document. */
export const commit = (revealed) => sha256Hex(JSON.stringify(revealed));

/**
 * @param {{ rng?: (n: number) => number, salt?: string, newHandle?: () => string,
 *   onTelemetry?: (event: object) => void }} [options]
 */
export function createGrimoire({ rng = defaultRng, salt = randomHex(16), newHandle, onTelemetry = () => {} } = {}) {
  const table = drawTable(rng);
  /** Canonical document: salt first, then ingredients in catalogue order, properties in order. */
  const revealed = {
    salt,
    table: INGREDIENTS.map(({ id }) => ({ id, ...Object.fromEntries(PROPERTIES.map((p) => [p, table[id][p]])) })),
  };
  const commitment = commit(revealed);
  const potions = new Map(); // handle -> property sums
  const clueSeed = rng(INGREDIENTS.length * PROPERTIES.length);
  const clues = new Map(); // player key -> { ingredient, property, value }
  const makeHandle = newHandle ?? (() => `p_${randomHex(8)}`);
  let ops = 0;
  const op = (name, stage, by, extra) => onTelemetry({ kind: 'op', id: `${name}-${++ops}`, op: name, stage, by, ...extra });

  return {
    commitment,

    /** The room event of the telemetry: a relay grimoire, nothing on chain. */
    fheRoom: () => ({ kind: 'room', mode: 'local' }),

    /** Brew: returns an opaque potion handle. Throws on an invalid recipe. `by`: brewer's name. */
    mix(ingredients, by) {
      if (!isRecipe(ingredients)) throw new Error('invalid recipe');
      const handle = makeHandle();
      potions.set(handle, sumOf(table, ingredients));
      op('brew', 'sealed', by);
      return handle;
    },

    /** Consume a potion and return its effect, or null for an unknown or already drunk handle. */
    drink(handle, by) {
      const sums = potions.get(handle);
      if (!sums) return null;
      potions.delete(handle);
      op('drink', 'verified', by);
      return effectOf(sums);
    },

    /** Forget a potion without revealing it (e.g. it shattered on the floor). */
    discard(handle) {
      potions.delete(handle);
    },

    /**
     * The private clue of the player `key` (their seat): one property of one ingredient, in clear,
     * for the caller to send to that player alone. The same clue on every call; a different
     * subject for each player (clueSubject); null once MAX_CLUES players have theirs.
     * @returns {{ ingredient: string, property: string, value: number } | null}
     */
    clue(key, by) {
      if (!clues.has(key)) {
        if (clues.size >= MAX_CLUES) return null;
        const subject = clueSubject(clueSeed, clues.size);
        clues.set(key, { ...subject, value: table[subject.ingredient][subject.property] });
        op('clue', 'sealed', by);
      }
      return { ...clues.get(key) };
    },

    /** Does a player under effect `fx` (null: no potion) open the challenge spot `spot`? */
    unlocks(spot, fx, by) {
      const opens = opensStone(spot, fx);
      if (fx) op('unlock', 'verified', by, { result: opens ? 'yes' : 'no' });
      return opens;
    },

    /** End of game: the full secret, checkable against `commitment`. */
    reveal() {
      op('reveal', 'verified');
      return structuredClone(revealed);
    },
  };
}
