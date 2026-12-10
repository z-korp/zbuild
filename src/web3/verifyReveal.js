// The browser's own check of an FHEVM reveal: everything the relay says about the end of the round
// is read again from Sepolia, at the contract address this build ships (shared/contract.js). A
// relay that lies about the table, the room or the contract gets a red verdict, not a green one.

import { createPublicClient, http, parseEventLogs } from 'viem';
import { sepolia } from 'viem/chains';
import GRIMOIRE_ABI from '../../contracts/abi/BlindBrewGrimoire.json' with { type: 'json' };
import { GRIMOIRE_CONTRACT } from '../../shared/contract.js';
import { revealedTable } from '../../contracts/src/blindBrewGrimoire.ts';

/** Any public Sepolia RPC that allows browser requests; VITE_SEPOLIA_RPC_URL overrides it. */
const RPC_URL = import.meta.env?.VITE_SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
const REVEALED = 3; // RoomState.Revealed

let client;
const defaultClient = () => (client ??= createPublicClient({ chain: sepolia, transport: http(RPC_URL) }));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * Check `reveal` (the relay's end-of-round reveal, FHEVM mode) against Sepolia:
 *   1. its contract is the deployed one, and its room is the one whose createRoom transaction
 *      `createTxSeen` the browser accepted at the start of the round;
 *   2. that transaction created this room on this contract, and the room's ciphertexts are still
 *      the ones it sealed;
 *   3. the room is Revealed: finalizeReveal passed the contract's check of the Zama KMS proof;
 *   4. the table shown is the one the contract stored from that proof, and the stone locks shown
 *      are the contract's public rule.
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
export async function verifyChainReveal(reveal, createTxSeen, publicClient = defaultClient()) {
  const fail = (reason) => ({ ok: false, reason });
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
    const [info, handles, table] = await Promise.all([read('roomInfo'), read('revealHandles'), read('revealedGrimoire')]);
    const sealed = created.args.tableHandles;
    if (handles.length !== sealed.length || handles.some((h, i) => !same(h, sealed[i]))) return fail('the room no longer holds the ciphertexts sealed at the start');
    if (Number(info[2]) !== REVEALED) return fail('the room is not revealed on chain');
    const stored = revealedTable(table);
    if (JSON.stringify(stored.table) !== JSON.stringify(reveal.table) || JSON.stringify(stored.locks) !== JSON.stringify(reveal.locks))
      return fail('the grimoire shown differs from the one decrypted on chain');
    return { ok: true };
  } catch (err) {
    return fail(`Sepolia could not be read (${err?.shortMessage ?? err?.message ?? err})`);
  }
}
