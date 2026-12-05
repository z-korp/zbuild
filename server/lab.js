// One room's game: hands, cauldron, potions lying around, active effects, the exit. Nothing
// here is secret: every hidden value lives in the grimoire (server/grimoire.js), which this
// module only reaches through mix() / drink() / reveal().

import { createGrimoire, INGREDIENTS, MAX_INGREDIENTS, isRecipe, EFFECT_MS } from './grimoire.js';
import { CAULDRON, CAULDRON_RANGE, FORAGE_SPOTS, PEDESTAL_RANGE, FORAGE_RESPAWN_MS, near, inExit } from '../shared/level.js';

const PICK_RANGE = 2.6;
const THROW_RANGE = 14;
/** Potions a player can carry in their satchel, on top of one ingredient in hand. */
export const BELT_SIZE = 3;

/**
 * @typedef {{ id: number, name: string, p: number[], hand: string | null, belt: number[],
 *   fx: null | { scale: number, gravity: number, speed: number, until: number } }} LabPlayer
 * `hand` is an ingredient id, `belt` potion ids.
 */

export class Lab {
  constructor(makeGrimoire = createGrimoire) {
    this.makeGrimoire = makeGrimoire;
    this.reset();
  }

  reset() {
    this.grimoire = this.makeGrimoire();
    this.cauldron = []; // ingredient ids, public: everyone sees what goes in
    this.potions = new Map(); // id -> { id, handle, p, holder }
    this.regrowing = new Map(); // forage spot index -> timestamp (ms) when it grows back
    this.nextPotion = 1;
    this.startedAt = Date.now();
    this.brews = 0;
    this.drinks = 0;
    this.over = false;
  }

  public(now = Date.now()) {
    this.regrow(now);
    return {
      commitment: this.grimoire.commitment,
      cauldron: this.cauldron,
      potions: [...this.potions.values()].map(({ id, p, holder }) => ({ id, p, holder })),
      picked: [...this.regrowing.keys()],
      over: this.over,
    };
  }

  /** Clear regrowing timers that have elapsed; returns true if any spot just grew back. */
  regrow(now = Date.now()) {
    let changed = false;
    for (const [idx, until] of this.regrowing) {
      if (until <= now) {
        this.regrowing.delete(idx);
        changed = true;
      }
    }
    return changed;
  }

  /** Gather an ingredient from forest spot `index`; the spot vanishes briefly and softly regrows. */
  take(pl, index, now = Date.now()) {
    this.regrow(now);
    const spot = FORAGE_SPOTS[index];
    if (pl.hand || !spot || this.regrowing.has(index) || !near(pl.p, spot.pos, PEDESTAL_RANGE)) return false;
    pl.hand = INGREDIENTS[spot.ingredientIndex]?.id ?? spot.id;
    this.regrowing.set(index, now + FORAGE_RESPAWN_MS);
    return true;
  }

  pour(pl) {
    if (!pl.hand || !near(pl.p, CAULDRON, CAULDRON_RANGE) || this.cauldron.length >= MAX_INGREDIENTS) return false;
    this.cauldron.push(pl.hand);
    pl.hand = null;
    return true;
  }

  empty(pl) {
    if (!this.cauldron.length || !near(pl.p, CAULDRON, CAULDRON_RANGE)) return false;
    this.cauldron = [];
    return true;
  }

  /** Brew the cauldron's contents. Returns { id, recipe } for the brewer's notebook, or null. */
  brew(pl) {
    if (!isRecipe(this.cauldron) || !near(pl.p, CAULDRON, CAULDRON_RANGE)) return null;
    const recipe = this.cauldron;
    const id = this.nextPotion++;
    const angle = Math.random() * Math.PI * 2;
    const p = [CAULDRON[0] + Math.cos(angle) * 0.95, 0, CAULDRON[2] + Math.sin(angle) * 0.95];
    this.potions.set(id, { id, handle: this.grimoire.mix(recipe), p, holder: null });
    this.cauldron = [];
    this.brews += 1;
    return { id, recipe };
  }

  pick(pl, id) {
    const potion = this.potions.get(id);
    if (pl.belt.length >= BELT_SIZE || !potion || potion.holder !== null || !near(pl.p, potion.p, PICK_RANGE)) return false;
    potion.holder = pl.id;
    pl.belt.push(id);
    return true;
  }

  /** Discard the ingredient in hand. */
  discard(pl) {
    if (!pl.hand) return false;
    pl.hand = null;
    return true;
  }

  /** Put down (or lob, up to THROW_RANGE away) the potion in satchel slot `slot`. */
  drop(pl, p, slot = 0) {
    const id = pl.belt[slot];
    if (id === undefined || !near(pl.p, p, THROW_RANGE)) return false;
    const potion = this.potions.get(id);
    potion.holder = null;
    potion.p = p;
    pl.belt.splice(slot, 1);
    return true;
  }

  /**
   * The potion in satchel slot `slot` is drunk by `target` (the holder, or a teammate it was
   * thrown at). Returns { id, effect } or null.
   */
  drink(pl, target, slot = 0, now = Date.now()) {
    const id = pl.belt[slot];
    if (id === undefined || !near(pl.p, target.p, THROW_RANGE)) return null;
    const potion = this.potions.get(id);
    this.potions.delete(id);
    pl.belt.splice(slot, 1);
    const effect = this.grimoire.drink(potion.handle);
    this.drinks += 1;
    target.fx = effect.backfire ? null : { scale: effect.scale, gravity: effect.gravity, speed: effect.speed, until: now + EFFECT_MS };
    return { id: potion.id, effect };
  }

  /** Player left: their potions fall where they stood. */
  release(pl) {
    pl.hand = null;
    while (pl.belt.length) this.drop(pl, pl.p);
  }

  /** Clear expired effects; returns the players whose effect just ended. */
  expire(players, now = Date.now()) {
    const ended = [];
    for (const pl of players) {
      if (pl.fx && pl.fx.until <= now) {
        pl.fx = null;
        ended.push(pl);
      }
    }
    return ended;
  }

  /** The whole team is in the exit (when a level defines one): game over, grimoire revealed. */
  checkVictory(players, now = Date.now(), isExit = inExit) {
    if (this.over || !players.length || !players.every((pl) => isExit(pl.p))) return null;
    this.over = true;
    return {
      reveal: this.grimoire.reveal(),
      commitment: this.grimoire.commitment,
      ms: now - this.startedAt,
      brews: this.brews,
      drinks: this.drinks,
    };
  }
}
