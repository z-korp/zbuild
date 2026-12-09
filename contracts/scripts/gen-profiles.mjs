// Regenerates the constants baked into BlindBrewGrimoire.sol from the game's own rules
// (server/grimoire.js, shared/physics.js), so the contract and the server cannot drift:
//
//   node scripts/gen-profiles.mjs
//
// 1. PROFILE_SETS: 4 fair ingredient tables drawn with server/grimoire.js's own drawTable().
//    Fairness (isFair) is a property of the multiset of profiles, not of which ingredient gets
//    which profile, so any permutation of a fair set is fair: the contract keeps the sets
//    public and hides which set was picked and which ingredient got which profile.
// 2. SCALE_X100: round2(2 ** (size / 3)) clamped to [0.4, 2.5], times 100, for size in [-9, 9].
//
// Packing (one euint32 per ingredient, 5 bits per property, value + 3 so fields are >= 0):
//   bits 0-4 size, 5-9 gravity, 10-14 speed, 15-19 instability.

import { drawTable, INGREDIENTS, PROPERTIES, RANGE } from "../../server/grimoire.js";

const SETS = 4;
const FIELD_BITS = 5;

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pack = (profile) =>
  PROPERTIES.reduce((acc, p, i) => acc + (profile[p] + RANGE) * 2 ** (FIELD_BITS * i), 0);

export function profileSets(seed = 0xb1b0b) {
  const rand = mulberry32(seed);
  const rng = (n) => Math.floor(rand() * n);
  return Array.from({ length: SETS }, () => {
    const table = drawTable(rng);
    return INGREDIENTS.map(({ id }) => pack(table[id]));
  });
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const scaleX100 = (size) => Math.round(clamp(Math.round(2 ** (size / 3) * 100) / 100, 0.4, 2.5) * 100);

if (import.meta.url === `file://${process.argv[1]}`) {
  const sets = profileSets();
  console.log("PROFILE_SETS (packed, catalogue order):");
  for (const s of sets) console.log("  [" + s.join(", ") + "]");
  console.log("SCALE_X100 (size -9..9):");
  console.log("  [" + Array.from({ length: 19 }, (_, i) => scaleX100(i - 9)).join(", ") + "]");
}
