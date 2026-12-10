// Who may spend the relay's Sepolia wallet: each on-chain room costs a createRoom (about 5.5 M gas)
// and a round of transactions. Only rooms a party launched get one, within a cap on concurrent
// rooms and an hourly budget of rounds; any other room plays with the local sealed grimoire.

const HOUR_MS = 3_600_000;

export class ChainBudget {
  /** @param {{ maxRooms: number, perHour: number }} options */
  constructor({ maxRooms, perHour }) {
    this.maxRooms = maxRooms;
    this.perHour = perHour;
    /** Rooms playing on chain now. */
    this.rooms = new Set();
    /** When each on-chain round of the last hour started. */
    this.rounds = [];
  }

  /** One on-chain round for room `name`: false over the concurrent cap or the hourly budget. */
  take(name, now = Date.now()) {
    this.rounds = this.rounds.filter((t) => now - t < HOUR_MS);
    if (this.rounds.length >= this.perHour) return false;
    if (!this.rooms.has(name) && this.rooms.size >= this.maxRooms) return false;
    this.rooms.add(name);
    this.rounds.push(now);
    return true;
  }

  /** The room is gone: its place under the cap is free again. */
  release(name) {
    this.rooms.delete(name);
  }
}
