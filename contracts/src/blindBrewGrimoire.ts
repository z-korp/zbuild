// Interface of BlindBrewGrimoire.sol for the game server's adapter (server/fhevmGrimoire.js).
//
// ABI: contracts/abi/BlindBrewGrimoire.json (generated, checked by test/abi.ts).
// This file has no imports and only erasable TypeScript, so Node >= 22.18 can import it
// directly (type stripping) and so can any bundler.
//
// How shared/grimoire.js maps onto the contract (host = the game server's wallet):
//
//   createGrimoire()  createRoom()                             -> RoomCreated(roomId, host, tableHandles)
//                     commitment = the createRoom transaction; its 8 handles are revealHandles(roomId)
//   mix(ingredients)  brew(roomId, ingredientIndexes, brewer)  -> PotionBrewed(roomId, potionId, ids, sumsHandle)
//                     brewer = the player's session address (zero for a bot): its private note
//                                                              -> TastingNoteSealed(roomId, potionId, brewer, noteHandle)
//                     noteHandle is an ebool (true: the potion backfires) granted to `brewer` alone;
//                     the brewer reads it with Zama user decryption, tastingNote(roomId, potionId)
//   clue(key, player) sealClue(roomId, player)                 -> ClueSealed(roomId, player, index, ingredient, property, clueHandle)
//                     player = the player's session address; clueHandle is one property of one
//                     ingredient (value + RANGE), granted to `player` alone. The contract picks the
//                     subject (clueSubject(roomId, index)); the player reads clueOf(roomId, player)
//                     and decrypts it with Zama user decryption
//   discard(handle)   discard(roomId, potionId)                -> PotionDiscarded
//   drink(handle)     drink(roomId, potionId)                  -> DrinkRequested(roomId, potionId, effectHandle)
//                     relayer.publicDecrypt([effectHandle])    -> { abiEncodedClearValues, decryptionProof }
//                     finalizeDrink(roomId, potionId, abiEncodedClearValues, decryptionProof)
//                                                              -> PotionDrunk(roomId, potionId, size, gravity, speed, backfire)
//                     effect for the game: shared/grimoire.js effectOf({ size, gravity, speed, instability })
//                     with instability = backfire ? UNSTABLE_AT : 0 (see toGameSums)
//   unlocks(spot, fx) public rule: stone s opens with goal s (STONE_GOALS), from the proven effect;
//                     then openStone(roomId, potionId, s)      -> StoneOpened(roomId, s, potionId)
//                     the contract checks the rule on the stored effect; the third stone also
//                     emits RoomWon(roomId), and roomInfo(roomId) reports stonesOpened and won
//   reveal()          revealGrimoire(roomId)                   -> RevealRequested(roomId, handles[8])
//                     relayer.publicDecrypt(handles)           (order matters: revealHandles(roomId))
//                     finalizeReveal(roomId, abiEncodedClearValues, decryptionProof)
//                                                              -> GrimoireRevealed(roomId, table[8])
//                     revealedTable(table) gives the shared/grimoire.js reveal() table (no salt on chain).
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

/** shared/level.js POTION_GOALS order: goal indexes. */
export const GOALS = ["leap", "giant", "tiny"] as const;
export type GoalId = (typeof GOALS)[number];

/** shared/level.js STONE_SPOTS order: the `stone` argument of openStone and opensStone is an index here. */
export const STONES = ["island", "ledge", "burrow"] as const;
export type StoneId = (typeof STONES)[number];

/** Public rule, the contract's openStone(): stone STONES[s] opens with goal GOALS[STONE_GOALS[s]]. */
export const STONE_GOALS = [0, 1, 2] as const;

export const PROPERTIES = ["size", "gravity", "speed", "instability"] as const;
export type Property = (typeof PROPERTIES)[number];

/** Private clues a room can seal (the contract's MAX_CLUES). */
export const MAX_CLUES = 8;
export const MIN_INGREDIENTS = 2;
export const MAX_INGREDIENTS = 3;
export const RANGE = 3;
export const UNSTABLE_AT = 3;
export const SEPOLIA_CHAIN_ID = 11155111;

/** Contract enums (Solidity returns them as bigint). */
export const RoomState = { None: 0, Active: 1, Revealing: 2, Revealed: 3 } as const;
export const PotionState = { None: 0, Brewed: 1, Drinking: 2, Drunk: 3, Discarded: 4 } as const;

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

/** The contract's _decodeEffect(packed, ingredientCount): 5 bits per field, offset by RANGE per ingredient. */
export function decodeEffect(packed: number | bigint, ingredientCount: number | bigint): PotionEffect {
  const v = Number(packed);
  if (v & (1 << 15)) return { size: 0, gravity: 0, speed: 0, backfire: true };
  const offset = RANGE * Number(ingredientCount);
  return {
    size: (v & 31) - offset,
    gravity: ((v >> 5) & 31) - offset,
    speed: ((v >> 10) & 31) - offset,
    backfire: false,
  };
}

/** One private clue, in the game's terms: `ingredient`'s `property` is `value`. */
export type Clue = { ingredient: IngredientId; property: Property; value: number };

/**
 * clueOf(roomId, player)'s subject and the decrypted clue field (value + RANGE) to a game clue;
 * throws on anything the contract cannot have sealed.
 */
export function decodeClue(ingredient: number | bigint, property: number | bigint, field: number | bigint): Clue {
  const clue = {
    ingredient: INGREDIENTS[Number(ingredient)],
    property: PROPERTIES[Number(property)],
    value: Number(field) - RANGE,
  };
  if (!clue.ingredient || !clue.property || !Number.isInteger(clue.value) || Math.abs(clue.value) > RANGE)
    throw new Error("clue out of range");
  return clue;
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

/** GrimoireRevealed(table) to shared/grimoire.js reveal()'s { table } shape (no salt on chain). */
export function revealedTable(table: readonly (number | bigint)[]) {
  return { table: INGREDIENTS.map((id, i) => ({ id, ...unpackProfile(table[i]) })) };
}

/** The public stone rule as a list, for the end-of-round screen: which goal opens which stone. */
export function stoneRule() {
  return STONES.map((spot, s) => ({ spot, goal: GOALS[STONE_GOALS[s]] }));
}
