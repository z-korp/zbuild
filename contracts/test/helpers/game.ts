// Bridge to the game's own rules (server/grimoire.js, shared/*.js are ES modules), so the tests
// check the contract against the exact code the game server runs, not a re-implementation.

/* eslint-disable @typescript-eslint/no-explicit-any */
import path from "node:path";
import { pathToFileURL } from "node:url";

// TypeScript compiles `import()` to `require()` under commonjs; keep a real dynamic import.
const importEsm = new Function("specifier", "return import(specifier)") as (s: string) => Promise<any>;
const repo = path.resolve(__dirname, "../../..");
const load = (rel: string) => importEsm(pathToFileURL(path.join(repo, rel)).href);

export type Sums = { size: number; gravity: number; speed: number; instability: number };
export type Effect = { scale: number; gravity: number; speed: number; backfire: boolean };
export type Table = Record<string, Sums>;

export type Game = {
  INGREDIENTS: { id: string }[];
  PROPERTIES: (keyof Sums)[];
  RANGE: number;
  UNSTABLE_AT: number;
  MIN_INGREDIENTS: number;
  MAX_INGREDIENTS: number;
  MAX_CLUES: number;
  clueSubject(seed: number | bigint, index: number): { ingredient: string; property: keyof Sums };
  effectOf(sums: Sums): Effect;
  isFair(table: Table): boolean;
  allRecipes(): string[][];
  POTION_GOALS: { id: string; passes(r: unknown): boolean }[];
  STONE_SPOTS: { id: string }[];
  STONE_RULE: Record<string, string>;
  reach(fx?: { scale: number; gravity: number; speed: number }): unknown;
  NEUTRAL: { scale: number; gravity: number; speed: number };
  profileSets(): number[][];
  pack(p: Sums): number;
};

export async function loadGame(): Promise<Game> {
  const [grimoire, level, physics, gen] = await Promise.all([
    load("server/grimoire.js"),
    load("shared/level.js"),
    load("shared/physics.js"),
    load("contracts/scripts/gen-profiles.mjs"),
  ]);
  return {
    ...grimoire,
    POTION_GOALS: level.POTION_GOALS,
    STONE_SPOTS: level.STONE_SPOTS,
    reach: physics.reach,
    NEUTRAL: physics.NEUTRAL,
    profileSets: gen.profileSets,
    pack: gen.pack,
  };
}

const FIELD = 5;

/** Unpack one packed ingredient row (fields hold value + 3). */
export function unpack(game: Game, packed: number): Sums {
  const out = {} as Sums;
  game.PROPERTIES.forEach((p, i) => (out[p] = ((packed >> (FIELD * i)) & 31) - game.RANGE));
  return out;
}

/** Packed rows in catalogue order to a server/grimoire.js table. */
export function toTable(game: Game, rows: number[]): Table {
  return Object.fromEntries(game.INGREDIENTS.map(({ id }, i) => [id, unpack(game, rows[i])]));
}

export function sumOf(game: Game, table: Table, ingredientIds: number[]): Sums {
  const sums = { size: 0, gravity: 0, speed: 0, instability: 0 };
  for (const i of ingredientIds) for (const p of game.PROPERTIES) sums[p] += table[game.INGREDIENTS[i].id][p];
  return sums;
}

/** Bit mask of the goals (POTION_GOALS order) a drinker under `fx` reaches, per the game rules. */
export function jsGoalMask(game: Game, fx: Effect): number {
  const r = game.reach(fx.backfire ? game.NEUTRAL : fx);
  return game.POTION_GOALS.reduce((m, g, i) => (g.passes(r) ? m | (1 << i) : m), 0);
}
