// Candidate grimoire tables, filtered by the effects drunk so far: the contract draws one of its 32
// public profile sets and shuffles it over the 8 ingredients (32 x 8! = 1,290,240 tables, README
// "Entropy, honestly"). Used by tools/qa/solo-chain-round.mjs to pick the next recipe.
import { readFileSync } from 'node:fs';
import { effectOf, UNSTABLE_AT } from '../../shared/grimoire.js';
import { reach } from '../../shared/physics.js';
import { POTION_GOALS } from '../../shared/level.js';

const sol = readFileSync(new URL('../../contracts/contracts/BlindBrewGrimoire.sol', import.meta.url), 'utf8');
const sets = [...sol.matchAll(/sets\[\d+\] = (0x[0-9a-f]+);/g)].map((m) => BigInt(m[1]));
if (sets.length !== 32) throw new Error('profile sets');
const unpack = (v) => [0, 1, 2, 3].map((i) => ((v >> (5 * i)) & 31) - 3);
const rowsOf = (set) => Array.from({ length: 8 }, (_, i) => unpack(Number((set >> BigInt(32 * i)) & 0xffffffffn)));

function perms(n) {
  const out = [];
  const a = [...Array(n).keys()];
  const rec = (k) => {
    if (k === n) return out.push([...a]);
    for (let i = k; i < n; i++) {
      [a[k], a[i]] = [a[i], a[k]];
      rec(k + 1);
      [a[k], a[i]] = [a[i], a[k]];
    }
  };
  rec(0);
  return out;
}

export function makeSolver() {
  const P = perms(8);
  const N = 32 * P.length;
  const T = new Int8Array(N * 32); // candidate c: ingredient i, property p at c*32 + i*4 + p
  let c = 0;
  for (const set of sets) {
    const rows = rowsOf(set);
    for (const p of P) {
      for (let i = 0; i < 8; i++) for (let k = 0; k < 4; k++) T[c * 32 + i * 4 + k] = rows[p[i]][k];
      c++;
    }
  }
  let alive = Uint32Array.from({ length: N }, (_, i) => i);
  const key = (e) => (e.backfire ? 'B' : `${e.scale}|${e.gravity}|${e.speed}`);
  const sums = (cand, recipe) => {
    const s = [0, 0, 0, 0];
    for (const i of recipe) for (let k = 0; k < 4; k++) s[k] += T[cand * 32 + i * 4 + k];
    return s;
  };
  const fxOf = (s) => effectOf({ size: s[0], gravity: s[1], speed: s[2], instability: s[3] });
  const goalMemo = new Map();
  const goals = (s) => {
    if (s[3] >= UNSTABLE_AT) return 0;
    const k = s[0] * 10000 + s[1] * 100 + s[2];
    let m = goalMemo.get(k);
    if (m === undefined) {
      const r = reach(fxOf(s));
      m = 0;
      POTION_GOALS.forEach((g, gi) => g.passes(r) && (m |= 1 << gi));
      goalMemo.set(k, m);
    }
    return m;
  };
  const recipes = [];
  for (let a = 0; a < 8; a++)
    for (let b = a; b < 8; b++) {
      recipes.push([a, b]);
      for (let d = b; d < 8; d++) recipes.push([a, b, d]);
    }
  return {
    goalIds: POTION_GOALS.map((g) => g.id),
    get count() {
      return alive.length;
    },
    observe(recipe, effect) {
      const want = key(effect);
      alive = alive.filter((cand) => key(fxOf(sums(cand, recipe))) === want);
      return alive.length;
    },
    /** Best recipe for one of `needed` goal ids: [recipe, goalId, probability]. */
    best(needed, exclude = () => false) {
      const mask = needed.reduce((m, id) => m | (1 << POTION_GOALS.findIndex((g) => g.id === id)), 0);
      const step = Math.max(1, Math.floor(alive.length / 20000)); // sample when many remain
      let best = null;
      for (const r of recipes) {
        if (exclude(r)) continue;
        const hits = new Array(POTION_GOALS.length).fill(0);
        let n = 0;
        for (let j = 0; j < alive.length; j += step) {
          const g = goals(sums(alive[j], r)) & mask;
          n++;
          for (let gi = 0; gi < hits.length; gi++) if (g & (1 << gi)) hits[gi]++;
        }
        for (let gi = 0; gi < hits.length; gi++) {
          const p = hits[gi] / n;
          if (p > 0 && (!best || p > best[2] || (p === best[2] && r.length < best[0].length))) best = [r, POTION_GOALS[gi].id, p];
        }
      }
      return best;
    },
    goalsOf(effect) {
      if (effect.backfire) return [];
      const r = reach(effect);
      return POTION_GOALS.filter((g) => g.passes(r)).map((g) => g.id);
    },
  };
}
