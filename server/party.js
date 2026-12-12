// Party lobby: create a party, share its code, friends join, ready up, the host launches the game.
// Pure (no sockets, injected randomness): server/index.js wires it to the `/party` WebSocket.
import { randomInt, randomBytes } from 'node:crypto';
import { CODE_ALPHABET, CODE_LENGTH, MAX_PARTY } from '../shared/party.js';
import { freeSkin } from '../shared/skins.js';

/** A launched party's code keeps working this long, so a late friend still lands in the game. */
export const STARTED_TTL_MS = 2 * 60 * 60_000;

/**
 * @typedef {{ id: number, name: string, hue: number, skin?: string, ready: boolean, wallet: string | null }} Member
 * A member who has not picked a skin is given one nobody in the party wears yet.
 * @typedef {{ code: string, host: number, members: Member[], room: string | null, startedAt: number,
 *   launcher?: string, chain?: { mode: 'fhevm' | 'local', reason?: string } }} Party
 * `launcher`: the launching host's network address, for the per-launcher chain budget; `chain`: what
 * the lobby tells the members about the on-chain play, set by server/index.js at launch.
 */

export class Parties {
  /** @param {{ rng?: (n: number) => number, newRoom?: (code: string) => string }} [options] */
  constructor({ rng = randomInt, newRoom = (code) => `party-${code}-${randomBytes(4).toString('hex')}` } = {}) {
    this.rng = rng;
    this.newRoom = newRoom;
    /** @type {Map<string, Party>} */
    this.byCode = new Map();
    /** @type {Map<number, Party>} member id -> party */
    this.byMember = new Map();
  }

  newCode() {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[this.rng(CODE_ALPHABET.length)];
      if (!this.byCode.has(code)) return code;
    }
  }

  /** @param {Member} member the creator, who hosts */
  create(member, now = Date.now()) {
    this.sweep(now);
    this.leave(member.id, now);
    const party = { code: this.newCode(), host: member.id, members: [{ skin: freeSkin([]), ...member, ready: false }], room: null, startedAt: 0 };
    this.byCode.set(party.code, party);
    this.byMember.set(member.id, party);
    return party;
  }

  /** @returns {Party | 'unknown' | 'full'} */
  join(code, member, now = Date.now()) {
    this.sweep(now);
    const party = this.byCode.get(code);
    if (!party) return 'unknown';
    if (party.members.some((m) => m.id === member.id)) return party;
    if (party.members.length >= MAX_PARTY) return 'full';
    this.leave(member.id, now);
    party.members.push({ skin: freeSkin(party.members.map((m) => m.skin)), ...member, ready: false });
    this.byMember.set(member.id, party);
    return party;
  }

  /** The member's party, or null. */
  of(id) {
    return this.byMember.get(id) ?? null;
  }

  setReady(id, ready) {
    const m = this.of(id)?.members.find((x) => x.id === id);
    if (!m) return null;
    m.ready = !!ready;
    return this.of(id);
  }

  /** @param {Partial<Pick<Member, 'name' | 'hue' | 'skin' | 'wallet'>>} fields */
  update(id, fields) {
    const m = this.of(id)?.members.find((x) => x.id === id);
    if (!m) return null;
    Object.assign(m, fields);
    return this.of(id);
  }

  /**
   * The host launches: every other member must be ready (the host's click is their ready).
   * @returns {Party | 'not-host' | 'not-ready' | null}
   */
  start(id, now = Date.now()) {
    const party = this.of(id);
    if (!party) return null;
    if (party.host !== id) return 'not-host';
    if (party.room) return party;
    if (party.members.some((m) => m.id !== id && !m.ready)) return 'not-ready';
    party.room = this.newRoom(party.code);
    party.startedAt = now;
    return party;
  }

  /** A member leaves (closed the lobby): the next one hosts; an empty lobby party is gone. */
  leave(id, now = Date.now()) {
    const party = this.of(id);
    if (!party) return null;
    this.byMember.delete(id);
    party.members = party.members.filter((m) => m.id !== id);
    if (party.host === id && party.members.length) party.host = party.members[0].id;
    if (!party.members.length && !party.room) this.byCode.delete(party.code);
    this.sweep(now);
    return party;
  }

  /** Whether a party launched room `name` (only those may play on chain). */
  launched(name) {
    return this.launchOf(name) !== null;
  }

  /** The party that launched room `name`, or null. */
  launchOf(name) {
    for (const p of this.byCode.values()) if (p.room === name) return p;
    return null;
  }

  /** Forget launched parties nobody can still be joining. */
  sweep(now = Date.now()) {
    for (const [code, p] of this.byCode) if (p.room && !p.members.length && now - p.startedAt > STARTED_TTL_MS) this.byCode.delete(code);
  }

  /** What every member is sent. */
  static view(party, you) {
    return {
      t: 'party',
      code: party.code,
      you,
      host: party.host,
      room: party.room,
      chain: party.chain ?? null,
      members: party.members.map(({ id, name, hue, skin, ready, wallet }) => ({ id, name, hue, skin, ready, wallet })),
    };
  }
}
