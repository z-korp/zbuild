// Who may spend the relay's Sepolia wallet: each on-chain room costs a createRoom (about 5.1 M gas)
// and a round of transactions. Only rooms a party launched get one, within a cap on concurrent
// rooms, an hourly budget of rounds for the whole relay, and a smaller hourly budget per launcher
// (the launching host's address), so one script cannot spend the hour for everyone. Any other
// room plays with the local sealed grimoire, and the lobby says so before the game starts.

const HOUR_MS = 3_600_000;

export class ChainBudget {
  /** @param {{ maxRooms: number, perHour: number, perLauncherPerHour?: number }} options */
  constructor({ maxRooms, perHour, perLauncherPerHour = perHour }) {
    this.maxRooms = maxRooms;
    this.perHour = perHour;
    this.perLauncherPerHour = perLauncherPerHour;
    /** Rooms playing on chain now. */
    this.rooms = new Set();
    /** Each on-chain round of the last hour: when it started, and who launched its room. */
    this.rounds = [];
  }

  /** Why room `name`, launched by `launcher`, cannot play its next round on chain now, or null. */
  refusal(name, launcher, now = Date.now()) {
    this.rounds = this.rounds.filter((r) => now - r.at < HOUR_MS);
    if (this.rounds.length >= this.perHour) return 'the relay spent its hourly on-chain budget';
    if (launcher != null && this.rounds.filter((r) => r.launcher === launcher).length >= this.perLauncherPerHour)
      return 'this host launched its hourly share of on-chain rounds';
    if (!this.rooms.has(name) && this.rooms.size >= this.maxRooms) return 'too many on-chain rooms at once';
    return null;
  }

  /** One on-chain round for room `name`: false when refused (see refusal). */
  take(name, launcher, now = Date.now()) {
    if (this.refusal(name, launcher, now)) return false;
    this.rooms.add(name);
    this.rounds.push({ at: now, launcher });
    return true;
  }

  /** The room is gone: its place under the cap is free again. */
  release(name) {
    this.rooms.delete(name);
  }
}
