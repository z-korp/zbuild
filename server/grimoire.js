// Re-export the shared pure-JS grimoire so server/index.js and server tests stay unchanged.
export {
  PROPERTIES,
  RANGE,
  INGREDIENTS,
  MIN_INGREDIENTS,
  MAX_INGREDIENTS,
  UNSTABLE_AT,
  EFFECT_MS,
  effectOf,
  isRecipe,
  allRecipes,
  MAX_SOLUTION_SHARE,
  isFair,
  drawTable,
  STONE_LOCKS,
  commit,
  createGrimoire,
} from '../shared/grimoire.js';
