// One room's game: hands, cauldron, potions lying around, active effects, end of game. Nothing
// here is secret: every hidden value lives in the grimoire (shared/grimoire.js), which this
// module only reaches through mix() / drink() / unlocks() / reveal(). With the FHEVM grimoire
// (server/fhevmGrimoire.js) drink() and reveal() are asynchronous: drink() and takeStone() here
// await (unlocks() may be either), and the end-of-game summary carries the reveal as a Promise for the
// relay to await.
// Shared between the WebSocket relay (server/) and the offline local room (src/localRoom.js).

import { createGrimoire, INGREDIENTS, MAX_INGREDIENTS, isRecipe, EFFECT_MS } from './grimoire.js';
import { stoneLaunch, simulateStoneFlight, stonePosition } from './stoneFlight.js';
import {
  CAULDRON,
  CAULDRON_RANGE,
  FORAGE_SPOTS,
  FORAGE_RANGE,
  FORAGE_RESPAWN_MS,
  STONE_SPOTS,
  inStoneReach,
  inBurrow,
  PORTAL,
  nearPortal,
  near,
  inAcid,
  inPortalGate,
} from './level.js';

const PICK_RANGE = 2.6;
const THROW_RANGE = 14;
/** How far from their feet a player may set a carried stone down. */
const STONE_DROP_RANGE = 3;
/** Default length of the night, until midnight (ms); the relay reads NIGHT_MS to tune it. */
export const NIGHT_MS = 11 * 60_000;
/** Potions a player can carry in their satchel, on top of one ingredient in hand. */
export const BELT_SIZE = 3;
/**
 * Ingredients a player carries visibly across both hands, enough for a whole recipe in one trip.
 * `hand` is the next ingredient to pour; `pouch` stores the rest of the visible carry order.
 * Pouring or putting down the primary ingredient advances that order.
 */
export const CARRY_SIZE = MAX_INGREDIENTS;
/** What a player carries, as the relay tells them ('inventory' message, resumed seat). */
export const inventoryOf = (pl) => ({ hand: pl.hand, pouch: pl.pouch ?? [], belt: pl.belt, stone: pl.stone });
/** Both transports report every rejected pickup, including a stale position or expired Tiny. */
export function stoneTakeFeedback(pl, stone, took) {
  if (took === true) return null;
  if (took === 'locked') {
    const expired = stone?.spot === 'burrow' && inBurrow(pl.p) && (!pl.fx || pl.fx.until <= Date.now());
    return { t: 'locked', id: stone?.id, reason: expired ? 'tiny-expired' : 'potion-required' };
  }
  return { t: 'stoneRejected', id: stone?.id, reason: stone && !inStoneReach(pl.p, stone.p) ? 'out-of-reach' : 'unavailable' };
}
/** Take `ingredient`: in hand, or behind it in the pouch. False when the player carries CARRY_SIZE. */
function carry(pl, ingredient) {
  pl.pouch ??= [];
  if (!pl.hand) pl.hand = ingredient;
  else if (pl.pouch.length < CARRY_SIZE - 1) pl.pouch.push(ingredient);
  else return false;
  return true;
}
/** The ingredient in hand is gone: the next one comes out of the pouch. */
function nextInHand(pl) {
  pl.hand = pl.pouch?.shift() ?? null;
}
/**
 * Shortest brew (ms), the length of the brewer's stir: the cauldron takes no ingredient for this
 * long after a brew, even when the grimoire seals at once (src/brewLoader.js materializes the
 * potion meanwhile). With the FHEVM
 * grimoire it stays locked on until the potion is sealed on chain and any decryption of it is done.
 */
export const BREW_MS = 1_200;
/** Ingredients lying on the ground at once; dropping one more takes the oldest away. */
export const MAX_GROUND = 32;

/**
 * @typedef {{ id: number, name: string, p: number[], hand: string | null, pouch?: string[], belt: number[],
 *   stone?: number | null, through?: boolean, bot?: boolean, session?: string | null,
 *   fx: null | { scale: number, gravity: number, speed: number, until: number, potion?: string } }} LabPlayer
 * `hand` is an ingredient id, `pouch` the ingredients carried behind it, `belt` potion ids, `stone` the portal stone carried, `through`
 * whether they already walked through the open portal, `session` their verified session address
 * (the only one granted their potions' tasting notes). `fx.potion` is the grimoire handle of the
 * potion behind the effect: the FHEVM grimoire asks the contract about that potion.
 */

export class Lab {
  /**
   * @param {typeof createGrimoire} [makeGrimoire]
   * @param {{ nightMs?: number, now?: number }} [options]
   */
  constructor(makeGrimoire = createGrimoire, { nightMs = NIGHT_MS, now = Date.now() } = {}) {
    this.makeGrimoire = makeGrimoire;
    this.nightMs = nightMs;
    this.reset(now);
  }

  reset(now = Date.now()) {
    this.grimoire = this.makeGrimoire();
    this.cauldron = []; // ingredient ids, public: everyone sees what goes in
    this.brewing = null; // { handle, until }: the last brew, while it locks the cauldron
    this.ground = new Map(); // id -> { id, ingredient, p }: ingredients dropped on the ground
    this.nextGround = 1;
    this.potions = new Map(); // id -> { id, handle, p, holder }
    this.regrowing = new Map(); // forage spot index -> timestamp (ms) when it grows back
    this.nextPotion = 1;
    this.startedAt = now;
    this.midnightAt = now + this.nightMs;
    this.brews = 0;
    this.drinks = 0;
    this.over = false;
    // Portal quest: each stone starts at home on its challenge spot
    this.stones = STONE_SPOTS.map((spot, id) => ({ id, spot: spot.id, at: 'home', p: [...spot.stone], holder: null }));
    this.sockets = PORTAL.sockets.map(() => null); // stone id set in each socket
  }

  get portalOpen() {
    return this.sockets.every((s) => s !== null);
  }

  public(now = Date.now()) {
    this.regrow(now);
    return {
      commitment: this.grimoire.commitment,
      cauldron: this.cauldron,
      brewing: this.brewBusy(now), // the cauldron takes no ingredient while true
      ground: [...this.ground.values()],
      // chain: FHEVM status; fresh: never taken since brewed, it floats over the cauldron
      // (src/brewLoader.js); ready: sealed (at once locally; FHEVM: its brew is mined)
      potions: [...this.potions.values()].map(({ id, p, holder, fresh, handle }) => {
        const chain = this.grimoire.potionInfo?.(handle);
        return { id, p, holder, chain, fresh: !!fresh, ready: this.grimoire.ready?.(handle) ?? chain?.state !== 'brewing' };
      }),
      picked: [...this.regrowing.keys()],
      over: this.over,
      stones: this.stones.map(({ id, at, p, holder, flight }) => ({ id, at, p, holder,
        ...(flight ? { flight: { ...flight.launch, elapsed: Math.max(0, (now - flight.startedAt) / 1000) } } : {}),
      })),
      sockets: this.sockets,
      portalOpen: this.portalOpen,
      nightLeft: this.nightLeft(now),
      nightMs: this.nightMs,
      chain: this.grimoire.info?.() ?? null, // FHEVM mode: contract, room, pending brews and decryptions
    };
  }

  /**
   * Test hook (dev 'nightMs' message, ?clock=Nx): a night of `nightMs` from now on, keeping how far
   * into the night the room already is. Later nights keep that length.
   */
  setNightLength(nightMs, now = Date.now()) {
    const progress = 1 - this.nightLeft(now) / this.nightMs;
    this.nightMs = nightMs;
    this.midnightAt = now + nightMs * (1 - progress);
  }

  /** Time left until midnight (ms). */
  nightLeft(now = Date.now()) {
    return Math.max(0, this.midnightAt - now);
  }

  /**
   * Take portal stone `id`. A stone still on its challenge spot only comes away for a player
   * whose potion effect the grimoire says opens that spot: resolves to 'locked' otherwise.
   * @returns {Promise<boolean | 'locked'>}
   */
  async takeStone(pl, id) {
    const grimoire = this.grimoire;
    const stone = this.stones[id];
    const reachable = () =>
      this.grimoire === grimoire && !this.over && stone && pl.stone == null && stone.holder === null && (stone.at === 'home' || stone.at === 'ground') &&
      inStoneReach(pl.p, stone.p);
    if (!reachable()) return false;
    if (stone.at === 'home') {
      if (!(await grimoire.unlocks(stone.spot, pl.fx, pl.name))) return this.grimoire === grimoire ? 'locked' : false;
      if (!reachable()) return false; // the game moved on while the grimoire answered
    }
    // Taking a stone frees the whole hand/pouch in one action, only after it succeeds.
    // Keep them recoverable even when the island stone is grabbed mid-jump over the acid.
    const ingredientsAt = inAcid([pl.p[0], 0, pl.p[2]]) ? stone.p : pl.p;
    if (!pl.hand) nextInHand(pl);
    while (pl.hand) this.discard(pl, ingredientsAt);
    if (stone.at === 'home') stone.openedBy = pl.fx?.potion; // the answer that let it leave its spot
    stone.at = 'held';
    stone.holder = pl.id;
    pl.stone = id;
    return true;
  }

  /**
   * The grimoire took back an effect it gave early (server/fhevmGrimoire.js `onRevoked`): the
   * effect of potion `potion` is gone from whoever has it, and every stone taken under it goes back
   * home, out of its socket if it was set. Returns the players whose effect or carried stone changed.
   * @param {{ kind: 'drink', potion: string }} ev
   * @param {LabPlayer[]} players
   */
  revoke(ev, players) {
    const changed = new Set();
    for (const pl of players) {
      if (pl.fx?.potion !== ev.potion) continue;
      pl.fx = null;
      changed.add(pl);
    }
    for (const stone of this.stones) {
      if (stone.openedBy !== ev.potion || stone.at === 'home') continue;
      const holder = players.find((pl) => pl.id === stone.holder);
      if (holder) {
        holder.stone = null;
        changed.add(holder);
      }
      if (this.sockets[stone.id] === stone.id) this.sockets[stone.id] = null;
      this.sendHome(stone);
    }
    return [...changed];
  }

  /**
   * Set the carried stone, standing anywhere in the portal's snap zone: it snaps into its own hole
   * (stone N fits socket N, the only hole shaped like it, so always the free one for it).
   */
  placeStone(pl) {
    const stone = this.stones[pl.stone];
    const socket = stone && PORTAL.sockets[stone.id];
    if (this.over || !socket || stone.at !== 'held' || stone.holder !== pl.id || this.sockets[stone.id] !== null || !nearPortal(pl.p)) return false;
    this.sockets[stone.id] = stone.id;
    stone.at = 'socket';
    stone.holder = null;
    stone.p = [...socket];
    pl.stone = null;
    return true;
  }

  /** Put the carried stone down at `p` (in reach); a stone dropped in the acid floats back home. */
  dropStone(pl, p) {
    const stone = this.stones[pl.stone];
    if (!stone || stone.at !== 'held' || stone.holder !== pl.id || !p || !near(pl.p, p, STONE_DROP_RANGE)) return false;
    pl.stone = null;
    stone.holder = null;
    if (inAcid([p[0], 0, p[2]])) this.sendHome(stone);
    else {
      stone.at = 'ground';
      stone.p = [p[0], Math.max(0, p[1]), p[2]];
    }
    return true;
  }

  /** Hurl a held stone; never accepts a client destination or movement claim. */
  throwStone(pl, aim, now = Date.now()) {
    const stone = this.stones[pl.stone];
    if (this.over || !stone || stone.at !== 'held' || stone.holder !== pl.id) return false;
    const launch = stoneLaunch(pl.p, aim, pl.fx);
    if (!launch) return false;
    stone.flight = { launch, path: simulateStoneFlight(launch), startedAt: now, by: pl.id };
    stone.at = 'flying';
    stone.p = [...launch.start];
    stone.holder = null;
    pl.stone = null;
    return true;
  }

  /** Room tick: settle authoritatively and emit one landing/recovery cue per throw. */
  stepStones(now = Date.now()) {
    const landed = [];
    for (const stone of this.stones) {
      const flight = stone.flight;
      if (!flight) continue;
      const elapsed = Math.max(0, (now - flight.startedAt) / 1000);
      stone.p = stonePosition(flight.path, elapsed);
      if (elapsed < flight.path.duration) continue;
      const { reason, landing } = flight.path;
      if (reason) this.sendHome(stone);
      else {
        stone.at = 'ground';
        stone.p = landing;
        delete stone.flight;
      }
      landed.push({ id: stone.id, p: [...stone.p], reason, by: flight.by });
    }
    return landed;
  }

  sendHome(stone) {
    const spot = STONE_SPOTS.find((s) => s.id === stone.spot);
    stone.openedBy = undefined;
    delete stone.flight;
    stone.at = 'home';
    stone.holder = null;
    stone.p = [...spot.stone];
  }

  /**
   * Player went back to the clearing on their own: a carried stone does not come along (it would
   * skip the acid), it stays where they stood. Returns true when a stone was put down.
   */
  goHome(pl) {
    return pl.stone != null && this.dropStone(pl, pl.p);
  }

  /** Player fell in the acid: the stone they carried goes back to its challenge spot. */
  fall(pl) {
    const stone = this.stones[pl.stone];
    pl.stone = null;
    if (!stone) return false;
    this.sendHome(stone);
    return true;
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

  /**
   * Gather an ingredient from forest spot `index`, up to CARRY_SIZE carried; the spot vanishes
   * briefly and softly regrows.
   */
  take(pl, index, now = Date.now()) {
    this.regrow(now);
    const spot = FORAGE_SPOTS[index];
    if (pl.stone != null || !spot || this.regrowing.has(index) || !near(pl.p, spot.pos, FORAGE_RANGE)) return false;
    if (!carry(pl, INGREDIENTS[spot.ingredientIndex]?.id ?? spot.id)) return false;
    this.regrowing.set(index, now + FORAGE_RESPAWN_MS);
    return true;
  }

  /**
   * Whether the last brew still locks the cauldron: for BREW_MS, then while the grimoire has not
   * sealed its potion or is decrypting it (FHEVM: brew and drink transactions, KMS proof).
   */
  brewBusy(now = Date.now()) {
    const b = this.brewing;
    if (!b) return false;
    if (now < b.until) return true;
    const state = this.grimoire.potionInfo?.(b.handle)?.state;
    if (state === 'brewing' || state === 'decrypting') return true;
    return this.grimoire.ready ? !this.grimoire.ready(b.handle) : false;
  }

  /** Clear the lock of a brew that has settled; returns true when the cauldron just unlocked. */
  brewSettled(now = Date.now()) {
    if (!this.brewing || this.brewBusy(now)) return false;
    this.brewing = null;
    return true;
  }

  /** Pour the ingredient in hand into the cauldron; 'busy' while a brew locks it. */
  pour(pl, now = Date.now()) {
    if (!pl.hand || !near(pl.p, CAULDRON, CAULDRON_RANGE) || this.cauldron.length >= MAX_INGREDIENTS) return false;
    if (this.brewBusy(now)) return 'busy';
    this.cauldron.push(pl.hand);
    nextInHand(pl);
    return true;
  }

  empty(pl, now = Date.now()) {
    if (!this.cauldron.length || !near(pl.p, CAULDRON, CAULDRON_RANGE) || this.brewBusy(now)) return false;
    this.cauldron = [];
    return true;
  }

  /** Brew the cauldron's contents. Returns { id, recipe } for the brewer's notebook, or null. */
  brew(pl, now = Date.now()) {
    if (!isRecipe(this.cauldron) || !near(pl.p, CAULDRON, CAULDRON_RANGE) || this.brewBusy(now)) return null;
    const recipe = this.cauldron;
    const id = this.nextPotion++;
    const angle = Math.random() * Math.PI * 2;
    const p = [CAULDRON[0] + Math.cos(angle) * 0.95, 0, CAULDRON[2] + Math.sin(angle) * 0.95];
    // A player's verified session address gets the potion's private tasting note (FHEVM grimoire);
    // a bot or a player without a session gets none
    const handle = this.grimoire.mix(recipe, pl.name, (!pl.bot && pl.session) || null);
    this.potions.set(id, { id, handle, p, holder: null, fresh: true });
    this.brewing = { handle, until: now + BREW_MS };
    this.cauldron = [];
    this.brews += 1;
    return { id, recipe };
  }

  pick(pl, id) {
    const potion = this.potions.get(id);
    if (pl.belt.length >= BELT_SIZE || !potion || potion.holder !== null) return false;
    // A fresh brew floats over the middle of the cauldron: reach it from anywhere around the rim
    if (!near(pl.p, potion.fresh ? CAULDRON : potion.p, PICK_RANGE)) return false;
    potion.holder = pl.id;
    potion.fresh = false;
    pl.belt.push(id);
    return true;
  }

  /**
   * Drop the ingredient in hand at `p` (in reach, else at the player's feet): it stays there for
   * anyone to pick up again, unless it falls in the acid, which dissolves it.
   */
  discard(pl, p = pl.p) {
    if (!pl.hand) return false;
    const at = p && near(pl.p, p, STONE_DROP_RANGE) ? p : pl.p;
    if (!inAcid([at[0], 0, at[2]])) {
      const id = this.nextGround++;
      this.ground.set(id, { id, ingredient: pl.hand, p: [at[0], Math.max(0, at[1] ?? 0), at[2]] });
      if (this.ground.size > MAX_GROUND) this.ground.delete(this.ground.keys().next().value);
    }
    nextInHand(pl);
    return true;
  }

  /** Pick up ingredient `id` lying on the ground, within reach and with room to carry it. */
  gather(pl, id) {
    const item = this.ground.get(id);
    if (this.over || !item || pl.stone != null || !near(pl.p, item.p, PICK_RANGE)) return false;
    if (!carry(pl, item.ingredient)) return false;
    this.ground.delete(id);
    return true;
  }

  /** Put down (or lob, up to THROW_RANGE away) the potion in satchel slot `slot`. */
  drop(pl, p, slot = 0) {
    const id = pl.belt[slot];
    if (id === undefined || !near(pl.p, p, THROW_RANGE)) return false;
    const potion = this.potions.get(id);
    if (!potion) return false;
    potion.holder = null;
    potion.p = p;
    pl.belt.splice(slot, 1);
    return true;
  }

  /**
   * The potion in satchel slot `slot` is drunk by `target` (the holder, or a teammate it was
   * thrown at). Resolves to { id, effect }, or null when there is nothing to drink, the
   * grimoire could not decrypt it or the round ended first (the potion is gone either way).
   * `now` (tests): when the effect lands; by default, once the grimoire has answered.
   */
  async drink(pl, target, slot = 0, now) {
    const id = pl.belt[slot];
    if (id === undefined || !near(pl.p, target.p, THROW_RANGE)) return null;
    const grimoire = this.grimoire;
    const potion = this.potions.get(id);
    if (!potion) return null;
    this.potions.delete(id);
    pl.belt.splice(slot, 1);
    const effect = await grimoire.drink(potion.handle, pl.name);
    // The FHEVM grimoire answers seconds later: the round may have ended or restarted meanwhile
    if (!effect || this.over || this.grimoire !== grimoire) return null;
    this.drinks += 1;
    // The effect lasts EFFECT_MS from when it lands, not from the click
    const landed = now ?? Date.now();
    target.fx = effect.backfire
      ? null
      : { scale: effect.scale, gravity: effect.gravity, speed: effect.speed, until: landed + EFFECT_MS, potion: potion.handle };
    return { id: potion.id, effect };
  }

  /** Player left: their ingredients and potions fall where they stood. */
  release(pl) {
    while (pl.hand) this.discard(pl);
    while (pl.belt.length) this.drop(pl, pl.p);
    if (pl.stone != null) this.dropStone(pl, pl.p);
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

  /** End of the game (either way): the grimoire is revealed (`reveal` may be a Promise). */
  finish(now) {
    this.over = true;
    return {
      reveal: this.grimoire.reveal(),
      commitment: this.grimoire.commitment,
      ms: now - this.startedAt,
      brews: this.brews,
      drinks: this.drinks,
      stones: this.sockets.filter((s) => s !== null).length,
    };
  }

  /**
   * Players walking through the open portal are marked `through`; once the whole team has
   * gone through, the game is won. Returns the end-of-game summary once, else null.
   */
  checkVictory(players, now = Date.now()) {
    if (this.over || !this.portalOpen || !players.length) return null;
    for (const pl of players) if (inPortalGate(pl.p)) pl.through = true;
    return players.every((pl) => pl.through) ? this.finish(now) : null;
  }

  /** Midnight with the portal still broken: the monster comes. Returns the summary once, else null. */
  checkMidnight(now = Date.now()) {
    if (this.over || now < this.midnightAt) return null;
    return this.finish(now);
  }
}
