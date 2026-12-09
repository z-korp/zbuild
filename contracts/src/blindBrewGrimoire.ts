// Interface of BlindBrewGrimoire.sol for the game server's adapter (issue #4).
//
// ABI: contracts/abi/BlindBrewGrimoire.json (generated, checked by test/abi.ts).
// This file has no imports and only erasable TypeScript, so Node >= 22.18 can import it
// directly (type stripping) and so can any bundler.
//
// How server/grimoire.js maps onto the contract (host = the game server's wallet):
//
//   createGrimoire()  createRoom(locks, inputProof)            -> RoomCreated(roomId, host, tableHandles, lockHandles)
//                     locks: encryptedLocks(STONE_LOCKS) with the relayer SDK's createEncryptedInput(address, host).add8 x3
//                     commitment = the 11 handles (revealHandles(roomId))
//   mix(ingredients)  brew(roomId, ingredientIndexes)          -> PotionBrewed(roomId, potionId, ids, sumsHandle)
//   discard(handle)   discard(roomId, potionId)                -> PotionDiscarded
//   drink(handle)     drink(roomId, potionId)                  -> DrinkRequested(roomId, potionId, effectHandle)
//                     relayer.publicDecrypt([effectHandle])    -> { abiEncodedClearValues, decryptionProof }
//                     finalizeDrink(roomId, potionId, abiEncodedClearValues, decryptionProof)
//                                                              -> PotionDrunk(roomId, potionId, size, gravity, speed, backfire)
//                     effect for the game: server/grimoire.js effectOf({ size, gravity, speed, instability })
//                     with instability = backfire ? UNSTABLE_AT : 0 (see toGameSums)
//   unlocks(spot, fx) no potion active: false, no call (neutral reach opens nothing)
//                     else askStone(roomId, potionId, STONES.indexOf(spot))
//                       -> StoneAnswered(roomId, questionId, potionId, stone, opens) at once when the effect reaches no goal, or
//                       -> StoneAsked(roomId, questionId, potionId, stone, answerHandle), then
//                          relayer.publicDecrypt([answerHandle]) and finalizeStone(roomId, questionId, ...) -> StoneAnswered
//                     answers depend only on (potion, stone): cache them per potion.
//   reveal()          revealGrimoire(roomId)                   -> RevealRequested(roomId, handles[11])
//                     relayer.publicDecrypt(handles)           (order matters: revealHandles(roomId))
//                     finalizeReveal(roomId, abiEncodedClearValues, decryptionProof)
//                                                              -> GrimoireRevealed(roomId, table[8], locks[3])
//                     revealedTable(table, locks) gives the server/grimoire.js reveal() shape (minus salt).
//
// Every finalize* call is permissionless: the KMS proof is what the contract trusts.

/** Catalogue order of server/grimoire.js INGREDIENTS: contract ingredient index = position here. */
export const INGREDIENTS = [
  "bluecap",
  "crimsonroot",
  "marshfrog",
  "moonfin",
  "amethyst",
  "skullcandle",
  "grovehoney",
  "pumpkin",
] as const;
export type IngredientId = (typeof INGREDIENTS)[number];

/** shared/level.js POTION_GOALS order: lock values are indexes here. */
export const GOALS = ["leap", "giant", "tiny"] as const;
export type GoalId = (typeof GOALS)[number];

/** shared/level.js STONE_SPOTS order: the `stone` argument is an index here. */
export const STONES = ["island", "ledge", "burrow"] as const;
export type StoneId = (typeof STONES)[number];

export const PROPERTIES = ["size", "gravity", "speed", "instability"] as const;
export type Property = (typeof PROPERTIES)[number];

export const MIN_INGREDIENTS = 2;
export const MAX_INGREDIENTS = 3;
export const RANGE = 3;
export const UNSTABLE_AT = 3;
export const SEPOLIA_CHAIN_ID = 11155111;

/** Contract enums (Solidity returns them as bigint). */
export const RoomState = { None: 0, Active: 1, Revealing: 2, Revealed: 3 } as const;
export const PotionState = { None: 0, Brewed: 1, Drinking: 2, Drunk: 3, Discarded: 4 } as const;
export const QuestionState = { None: 0, Pending: 1, Answered: 2 } as const;

/** A drunk potion's verified effect as the contract publishes it (PotionDrunk / potionInfo). */
export type PotionEffect = { size: number; gravity: number; speed: number; backfire: boolean };

/** One revealed ingredient row. */
export type IngredientProfile = Record<Property, number>;

/** Deployed addresses, filled by scripts/deploy.ts (issue #3). */
export type Deployment = {
  chainId: number;
  address: `0x${string}`;
  blockNumber: number;
  transactionHash: `0x${string}`;
};

/** Ingredient ids of a recipe to the contract's indexes; throws on an unknown id. */
export function ingredientIndexes(recipe: readonly string[]): number[] {
  return recipe.map((id) => {
    const i = INGREDIENTS.indexOf(id as IngredientId);
    if (i < 0) throw new Error(`unknown ingredient ${id}`);
    return i;
  });
}

/** server/grimoire.js STONE_LOCKS ({ spot: goal }) to the 3 lock values createRoom encrypts. */
export function lockValues(stoneLocks: Record<StoneId, GoalId>): number[] {
  return STONES.map((s) => GOALS.indexOf(stoneLocks[s]));
}

/** Sums to feed server/grimoire.js effectOf(), which then yields the game effect exactly. */
export function toGameSums(e: PotionEffect): IngredientProfile {
  return e.backfire
    ? { size: 0, gravity: 0, speed: 0, instability: UNSTABLE_AT }
    : { size: e.size, gravity: e.gravity, speed: e.speed, instability: 0 };
}

/** Unpack one revealed table row: 5 bits per property, value + RANGE (bits 0-4 size ... 15-19 instability). */
export function unpackProfile(packed: number | bigint): IngredientProfile {
  const v = Number(packed);
  const out = {} as IngredientProfile;
  PROPERTIES.forEach((p, i) => (out[p] = ((v >>> (5 * i)) & 31) - RANGE));
  return out;
}

/** GrimoireRevealed(table, locks) to server/grimoire.js reveal()'s { table, locks } shape (no salt on-chain). */
export function revealedTable(table: readonly (number | bigint)[], locks: readonly (number | bigint)[]) {
  return {
    table: INGREDIENTS.map((id, i) => ({ id, ...unpackProfile(table[i]) })),
    locks: STONES.map((spot, s) => ({ spot, goal: GOALS[Number(locks[s])] })),
  };
}
