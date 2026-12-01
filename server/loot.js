// Loot rules for one room, with a mock "oracle" standing in for the future FHE contract:
// item attributes and prices live only here; players get ranges for the one attribute their
// scanner reads, and prices are revealed only when the crew sells what's in the ship.

/** Loot catalogue: base value in credits. Models are /models/loot/<type>.glb on the client. */
export const LOOT_TYPES = {
  desk_lamp: 40,
  portable_speaker: 70,
  binoculars: 90,
  electric_kettle: 35,
  desk_globe: 110,
  watch_box: 130,
  claw_hammer: 25,
  corked_bottle: 55,
  multimeter: 80,
  toaster: 45,
};

/** Attributes a scanner can read, each 0..100. */
export const ATTRIBUTES = ['rarity', 'condition', 'age', 'mass'];
const RANGE_WIDTH = 20; // scanners report the 20-wide bucket the value falls in

import { SHIP } from '../shared/level.js';
import { generateMaze } from '../shared/maze.js';

export { SHIP }; // crew ship cargo hold (x/z box)

const ITEMS_PER_ROUND = 10;
export const ROUND_MS = Number(process.env.ROUND_SECONDS ?? 360) * 1000;
const QUOTA_SHARE = 0.4; // quota = 40% of what the round's loot is worth
const GRAB_RANGE = 3;

const rand = (n) => Math.floor(Math.random() * n);
const inShip = ([x, , z]) => x > SHIP.minX && x < SHIP.maxX && z > SHIP.minZ && z < SHIP.maxZ;

function price(type, a) {
  const base = LOOT_TYPES[type];
  return Math.round(
    base * (0.5 + (a.rarity / 100) * 1.5) * (0.3 + (a.condition / 100) * 0.7) * (0.8 + a.age / 250)
  );
}

export class Loot {
  constructor() {
    this.round = 0;
    this.bank = 0; // credits banked by the crew across the rounds of the current run
    this.items = new Map();
    this.spawn();
  }

  spawn() {
    this.round += 1;
    this.items.clear();
    // New facility layout every round; items sit in its dead ends and rooms
    this.seed = Math.floor(Math.random() * 2 ** 31);
    this.maze = generateMaze(this.seed);
    const types = Object.keys(LOOT_TYPES);
    const spots = this.maze.lootSpots.slice(0, ITEMS_PER_ROUND);
    spots.forEach((p, i) => {
      const type = types[(i + rand(types.length)) % types.length];
      const attrs = Object.fromEntries(ATTRIBUTES.map((a) => [a, rand(101)]));
      this.items.set(i + 1, { id: i + 1, type, p: [...p], holder: null, deposited: false, attrs, price: price(type, attrs), tags: [] });
    });
    const worth = [...this.items.values()].reduce((s, i) => s + i.price, 0);
    this.quota = Math.max(10, Math.round((worth * QUOTA_SHARE) / 10) * 10);
    this.endsAt = Date.now() + ROUND_MS;
  }

  /** Mock of the encrypted comparison the contract will answer: cargo value >= quota, as a bare yes/no. */
  quotaMet() {
    return this.cargoValue() >= this.quota;
  }

  cargoValue() {
    return [...this.items.values()].filter((i) => i.deposited && i.holder === null).reduce((s, i) => s + i.price, 0);
  }

  /** What every client may know about the items (never attributes or prices). */
  public() {
    return [...this.items.values()].map(({ id, type, p, holder, deposited, tags }) => ({ id, type, p, holder, deposited, tags }));
  }

  grab(player, id) {
    const item = this.items.get(id);
    if (!item || item.holder !== null) return false;
    if ([...this.items.values()].some((i) => i.holder === player.id)) return false; // one at a time
    const [dx, dy, dz] = item.p.map((v, k) => v - player.p[k]);
    if (Math.hypot(dx, dy, dz) > GRAB_RANGE) return false;
    item.holder = player.id;
    item.deposited = false;
    return true;
  }

  drop(player, p) {
    const item = [...this.items.values()].find((i) => i.holder === player.id);
    if (!item) return false;
    const [dx, , dz] = p.map((v, k) => v - player.p[k]);
    item.p = Math.hypot(dx, dz) <= GRAB_RANGE ? p : [...player.p];
    item.holder = null;
    item.deposited = inShip(item.p);
    return true;
  }

  /** A player left: whatever they carried falls where they stood. */
  release(player) {
    for (const item of this.items.values()) {
      if (item.holder !== player.id) continue;
      item.holder = null;
      item.p = [player.p[0], 0, player.p[2]];
      item.deposited = inShip(item.p);
    }
  }

  /** Mock oracle: the range of `attr` for item `id` (what the FHE contract will decrypt for one player). */
  scan(id, attr) {
    const item = this.items.get(id);
    if (!item || !ATTRIBUTES.includes(attr)) return null;
    const lo = Math.min(Math.floor(item.attrs[attr] / RANGE_WIDTH) * RANGE_WIDTH, 100 - RANGE_WIDTH);
    return { type: item.type, attr, lo, hi: lo + RANGE_WIDTH };
  }

  /**
   * A player chose to publish their clue on an item: their own range, attributed to them.
   * One tag per player and attribute; republishing replaces it.
   */
  tag(player, id) {
    const item = this.items.get(id);
    const clue = item && this.scan(id, player.role);
    if (!clue) return false;
    item.tags = item.tags.filter((t) => !(t.by === player.name && t.attr === clue.attr));
    item.tags.push({ attr: clue.attr, lo: clue.lo, hi: clue.hi, by: player.name });
    return true;
  }

  /**
   * Sell the cargo: reveal what each deposited item was worth, then start the next round.
   * A missed quota ends the run: the crew is fired, the bank and round counter start over.
   */
  sell() {
    const sold = [...this.items.values()].filter((i) => i.deposited && i.holder === null);
    const total = sold.reduce((s, i) => s + i.price, 0);
    const met = total >= this.quota;
    this.bank += total;
    const result = {
      round: this.round,
      total,
      quota: this.quota,
      met,
      bank: this.bank,
      gameOver: !met,
      items: sold.map(({ type, price, attrs }) => ({ type, price, attrs })),
    };
    if (!met) {
      this.round = 0;
      this.bank = 0;
    }
    this.spawn();
    return result;
  }
}
