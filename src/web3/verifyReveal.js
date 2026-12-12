// The browser's own check of an FHEVM round: everything the relay says about it is read again
// from Sepolia, at the contract address this build ships (shared/contract.js). A relay that lies
// about the table, an effect, the stones, the room or the contract gets a red verdict.

import { createPublicClient, http, parseEventLogs } from 'viem';
import { sepolia } from 'viem/chains';
import GRIMOIRE_ABI from '../../contracts/abi/BlindBrewGrimoire.json' with { type: 'json' };
import { GRIMOIRE_CONTRACT } from '../../shared/contract.js';
import { effectOf } from '../../shared/grimoire.js';
import { revealedTable, toGameSums } from '../../contracts/src/blindBrewGrimoire.ts';

/** Any public Sepolia RPC that allows browser requests; VITE_SEPOLIA_RPC_URL overrides it. */
export const RPC_URL = import.meta.env?.VITE_SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
const REVEALED = 3; // RoomState.Revealed
/**
 * A player who saw the round from its start accepted the seal within this many seconds of the
 * room's createRoom block: a room the relay created earlier, and could have played to learn the
 * table from its public effects, fails.
 */
export const FRESH_ROOM_S = 180;

let client;
const defaultClient = () => (client ??= createPublicClient({ chain: sepolia, transport: http(RPC_URL) }));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const sameEffect = (a, b) =>
  !!a && !!b && a.backfire === b.backfire && (a.backfire || (a.scale === b.scale && a.gravity === b.gravity && a.speed === b.speed));
const before = (a, b) => a.blockNumber < b.blockNumber || (a.blockNumber === b.blockNumber && a.logIndex < b.logIndex);

/**
 * What this browser saw of the round, recorded by src/main.js:
 *   sealAt      ms (Date.now()) when it accepted the room's seal
 *   fromStart   it accepted the seal at the start of the round (not joining mid-round)
 *   drinks      every 'drank' it received: [{ potionId, effect }] (the on-chain potion id, the effect applied)
 * @typedef {{ sealAt?: number, fromStart?: boolean, drinks?: { potionId: string, effect: object }[] }} RoundSeen
 */

/**
 * Check `reveal` (the relay's end-of-round reveal, FHEVM mode) and the round `seen` against Sepolia:
 *   1. its contract is the deployed one, and its room is the one whose createRoom transaction
 *      `createTxSeen` the browser accepted at the start of the round;
 *   2. that transaction created this room on this contract, and the room's ciphertexts are still
 *      the ones it sealed;
 *   3. for a player there from the start: the room was fresh (created just before the seal was
 *      shown), and no potion was drunk in it before the first drink this player saw;
 *   4. every effect this player saw applied is the one finalizeDrink stored after its KMS proof;
 *   5. the stones the end screen counts were opened on chain (openStone checks the public rule on
 *      the stored effect), and a victory is the contract's RoomWon;
 *   6. the room is Revealed (finalizeReveal passed the KMS proof check) and the table shown is the
 *      one the contract stored.
 * @param {object} end the end-of-round message (victory or midnight): reveal, stones, t
 * @param {{ tries?: number, delayMs?: number }} [lag] the relay sends the reveal once its
 *   finalizeReveal is mined, but a load-balanced public RPC can answer from a node a block behind:
 *   the room's state and table are read again, up to `tries` times, until the room shows Revealed
 * @returns {Promise<{ ok: true, effects: number, stones: number, won: boolean } | { ok: false, reason: string }>}
 */
export async function verifyChainReveal(end, createTxSeen, seen = {}, publicClient = defaultClient(), { tries = 10, delayMs = 3000 } = {}) {
  const fail = (reason) => ({ ok: false, reason });
  const reveal = end?.reveal;
  const chain = reveal?.chain;
  const address = GRIMOIRE_CONTRACT.address;
  if (!chain || !same(chain.contract, address)) return fail(`the relay names contract ${chain?.contract}, not the deployed ${address}`);
  if (!createTxSeen || !same(chain.createTx, createTxSeen)) return fail('this is not the room sealed when the round started');
  try {
    const roomId = BigInt(chain.roomId);
    const receipt = await publicClient.getTransactionReceipt({ hash: createTxSeen });
    const created = parseEventLogs({ abi: GRIMOIRE_ABI, logs: receipt.logs, eventName: 'RoomCreated' }).find(
      (log) => same(log.address, address) && log.args.roomId === roomId,
    );
    if (receipt.status !== 'success' || !created) return fail('the transaction seen at the start did not create this room');
    const read = (functionName) => publicClient.readContract({ address, abi: GRIMOIRE_ABI, functionName, args: [roomId] });
    const events = (eventName) =>
      publicClient.getContractEvents({ address, abi: GRIMOIRE_ABI, eventName, args: { roomId }, fromBlock: receipt.blockNumber, toBlock: 'latest' });
    let [info, handles, table, requested, drunk, opened, won] = await Promise.all([
      read('roomInfo'),
      read('revealHandles'),
      read('revealedGrimoire'),
      events('DrinkRequested'),
      events('PotionDrunk'),
      events('StoneOpened'),
      events('RoomWon'),
    ]);
    const sealed = created.args.tableHandles;
    if (handles.length !== sealed.length || handles.some((h, i) => !same(h, sealed[i]))) return fail('the room no longer holds the ciphertexts sealed at the start');

    // 3. A fresh room, not one played before it was shown
    const seenDrinks = seen.drinks ?? [];
    if (seen.fromStart && seen.sealAt) {
      const age = seen.sealAt / 1000 - Number(info[1]);
      if (age > FRESH_ROOM_S) return fail(`the room was created ${Math.round(age)} s before this round started`);
      const firstSeen = requested
        .filter((log) => seenDrinks.some((d) => String(d.potionId) === String(log.args.potionId)))
        .sort((a, b) => (before(a, b) ? -1 : 1))[0];
      const early = requested.filter((log) => (firstSeen ? before(log, firstSeen) : true) && !seenDrinks.some((d) => String(d.potionId) === String(log.args.potionId)));
      if (firstSeen && early.length) return fail(`${early.length} potion(s) were drunk in this room before the round this browser saw`);
    }

    // 4. Every effect applied is the proven one
    for (const { potionId, effect } of seenDrinks) {
      const log = drunk.find((l) => String(l.args.potionId) === String(potionId));
      if (!log) return fail(`potion ${potionId}'s effect was never proven on chain`);
      const proven = effectOf(toGameSums({ size: Number(log.args.size), gravity: Number(log.args.gravity), speed: Number(log.args.speed), backfire: log.args.backfire }));
      if (!sameEffect(proven, effect)) return fail(`potion ${potionId}'s effect differs from the one proven on chain`);
    }

    // 5. The outcome
    if ((end.stones ?? 0) > opened.length) return fail(`${end.stones} stone(s) shown, ${opened.length} opened on chain`);
    if (end.t === 'victory' && !won.length) return fail('a victory the contract never recorded (no RoomWon)');

    // 6. The table
    for (let i = 1; i < tries && Number(info[2]) !== REVEALED; i++) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      [info, table] = await Promise.all([read('roomInfo'), read('revealedGrimoire')]);
    }
    if (Number(info[2]) !== REVEALED) return fail('the room is not revealed on chain');
    if (JSON.stringify(revealedTable(table).table) !== JSON.stringify(reveal.table)) return fail('the grimoire shown differs from the one decrypted on chain');
    return { ok: true, effects: seenDrinks.length, stones: opened.length, won: won.length > 0 };
  } catch (err) {
    return fail(`Sepolia could not be read (${err?.shortMessage ?? err?.message ?? err})`);
  }
}
