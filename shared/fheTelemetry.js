// FHE telemetry: the public trail of the sealed grimoire, shown to players in the HUD.
//
// This is the interface between the relay (server/index.js, and the Sepolia FHEVM adapter of
// issue #4) and the client HUD (src/web3/). The relay sends one WebSocket message per step:
//
//   { t: 'fhe', kind: 'room', mode, chainId?, contract?, roomId?, handle?, tx? }
//       The room's grimoire: 'fhevm' (on chain), 'local' (in the relay, sealed by a SHA-256
//       commitment) or 'mock' (simulated by the client, see src/web3/mockChain.js). `handle` is
//       the room's ciphertext handle (bytes32), `tx` the createRoom transaction.
//
//   { t: 'fhe', kind: 'op', id, op, stage, by?, handle?, tx?, proof?, result? }
//       One encrypted operation, sent again at each stage under the same `id`:
//       op:    'brew' | 'drink' | 'unlock' | 'reveal' | 'clue'
//       stage: 'pending'    transaction sent, waiting for the block (brew, drink, unlock, reveal)
//              'sealed'     the ciphertext exists on chain (brew; clue: a player's private clue,
//                           its handle granted to that player alone)
//              'decrypting' public decryption requested from the Zama KMS (drink, reveal)
//              'verified'   decrypted value and KMS proof checked on chain (finalize tx)
//              'failed'
//       handle: the operation's ciphertext handle; tx: its latest transaction hash;
//       proof:  digest of the KMS decryption proof checked on chain; result: 'yes' for an unlock,
//       a stone opened by the public rule on the taker's proven effect: in FHEVM mode it is then
//       recorded on chain by openStone (its tx), where the contract checks the rule again; the
//       local grimoire also reports 'no' answers, checked in the relay.
//       step:   where a pending or decrypting operation waits, for the HUD's progress line:
//              'sending'  the relay prepares the transaction (gas estimate, nonce)
//              'mining'   the transaction is out (tx), waiting for its block
//              'kms'      waiting for the Zama KMS public decryption
//              'proving'  the finalize transaction (tx) checks the KMS proof on chain
//
// Every field here is already public on chain. What must never travel in it: a recipe, an
// ingredient's properties, a potion's sums, a stone's lock. `normalize` keeps only the fields
// listed above, so a field added by mistake on the relay never reaches the HUD.

export const SEPOLIA = { chainId: 11155111, name: 'Sepolia', explorer: 'https://sepolia.etherscan.io' };
export const MODES = ['fhevm', 'local', 'mock'];
export const OPS = ['createRoom', 'brew', 'drink', 'unlock', 'reveal', 'clue'];
export const STAGES = ['pending', 'sealed', 'decrypting', 'verified', 'failed'];
export const STEPS = ['sending', 'mining', 'kms', 'proving'];
/** Most recent operations kept for the inspector. */
export const MAX_OPS = 24;

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const hash = (v) => (typeof v === 'string' && HASH.test(v) ? v.toLowerCase() : undefined);
const text = (v, max = 40) => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined);
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** A relay message reduced to the telemetry fields, or null when it is not valid telemetry. */
export function normalize(msg) {
  if (msg?.t !== 'fhe') return null;
  if (msg.kind === 'room') {
    if (!MODES.includes(msg.mode)) return null;
    return drop({
      kind: 'room',
      mode: msg.mode,
      chainId: Number.isSafeInteger(msg.chainId) ? msg.chainId : undefined,
      contract: typeof msg.contract === 'string' && ADDRESS.test(msg.contract) ? msg.contract : undefined,
      roomId: text(msg.roomId, 80),
      handle: hash(msg.handle),
      tx: hash(msg.tx),
    });
  }
  if (msg.kind === 'op') {
    if (!OPS.includes(msg.op) || !STAGES.includes(msg.stage) || !text(msg.id, 80)) return null;
    return drop({
      kind: 'op',
      id: text(msg.id, 80),
      op: msg.op,
      stage: msg.stage,
      by: text(msg.by, 20),
      handle: hash(msg.handle),
      tx: hash(msg.tx),
      proof: hash(msg.proof),
      result: msg.result === 'yes' || msg.result === 'no' ? msg.result : undefined,
      step: STEPS.includes(msg.step) ? msg.step : undefined,
    });
  }
  return null;
}

export const emptyTelemetry = () => ({ room: null, ops: [] });

/**
 * Does room event `ev` complete the pending room `prev` rather than start a new one? An FHEVM
 * room is announced before createRoom is mined (no roomId yet), then again with its roomId,
 * handle and tx: same grimoire, so its operations already in flight stay.
 */
const completes = (prev, ev) =>
  prev != null && prev.roomId === undefined && ev.roomId !== undefined && prev.mode === ev.mode && prev.chainId === ev.chainId && prev.contract === ev.contract;

/**
 * Fold one normalized event into the telemetry state (a new state; the input is not changed).
 * A room event starts over (new grimoire), unless it only completes the pending room. An op
 * event updates its earlier stages in place, so a handle or tx seen at one stage stays when a
 * later stage omits it.
 */
export function reduce(state, ev, now = Date.now()) {
  if (!ev) return state;
  if (ev.kind === 'room') return completes(state.room, ev) ? { ...state, room: ev } : { room: ev, ops: [] };
  const prev = state.ops.find((o) => o.id === ev.id);
  const merged = { ...prev, ...ev, started: prev?.started ?? now, updated: now };
  const ops = [merged, ...state.ops.filter((o) => o.id !== ev.id)].slice(0, MAX_OPS);
  return { ...state, ops };
}

export const isPending = (op) => op.stage === 'pending' || op.stage === 'decrypting';

/** Explorer links, only for real chain data (never for a simulated room). */
export function txUrl(room, tx) {
  return room?.mode === 'fhevm' && room.chainId === SEPOLIA.chainId && tx ? `${SEPOLIA.explorer}/tx/${tx}` : null;
}
export function addressUrl(room, address) {
  return room?.mode === 'fhevm' && room.chainId === SEPOLIA.chainId && address ? `${SEPOLIA.explorer}/address/${address}` : null;
}

/** 0x1234…cdef */
export const short = (h, head = 6, tail = 4) => (typeof h === 'string' && h.length > head + tail + 1 ? `${h.slice(0, head)}…${h.slice(-tail)}` : h ?? '');
