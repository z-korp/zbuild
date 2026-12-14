// The Sepolia side of the FHEVM grimoire (server/fhevmGrimoire.js): BlindBrewGrimoire.sol through
// ethers, and @zama-fhe/sdk for the public decryptions with a KMS proof. Only loaded with
// GRIMOIRE_MODE=fhevm. The server wallet is every room's host: it pays the gas, and its key stays
// in server/.env.

import { AbiCoder, Contract, id, JsonRpcProvider, NonceManager, Transaction, Wallet, ZeroAddress } from 'ethers';
import { isRetryable, retryAfterSeconds, ZamaError, ZamaSDK } from '@zama-fhe/sdk';
import { sepolia } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/ethers';
import { node } from '@zama-fhe/sdk/node';
import GRIMOIRE_ABI from '../contracts/abi/BlindBrewGrimoire.json' with { type: 'json' };
import SKINS_ABI from '../contracts/abi/MushySkins.json' with { type: 'json' };
import { decodeEffect } from '../contracts/src/blindBrewGrimoire.ts';
import { retry } from './retry.js';

/** Failures that the same call cannot fix by trying again. */
const TERMINAL_ETHERS = new Set(['CALL_EXCEPTION', 'INSUFFICIENT_FUNDS', 'INVALID_ARGUMENT', 'UNSUPPORTED_OPERATION']);
const TERMINAL_ZAMA = new Set(['CONFIGURATION', 'TRANSACTION_REVERTED', 'HCU_TRANSACTION_LIMIT_EXCEEDED']);
/** Definite pre-broadcast rejections where the RPC never accepted the transaction into the mempool. */
const PRE_BROADCAST_REJECT = new Set(['CALL_EXCEPTION', 'INSUFFICIENT_FUNDS', 'INVALID_ARGUMENT', 'UNSUPPORTED_OPERATION', 'NONCE_EXPIRED', 'REPLACEMENT_UNDERPRICED']);
const PRE_BROADCAST_REJECT_MSG = /max fee per gas less than block base fee|fee cap less than block base fee|transaction underpriced|txpool is full|intrinsic gas too low/i;

function errorText(err) {
  return [err?.shortMessage, err?.message, err?.info?.error?.message, err?.error?.message, err?.cause?.message]
    .filter((s) => typeof s === 'string')
    .join(' ');
}

export function isPreBroadcastRejection(err) {
  return PRE_BROADCAST_REJECT.has(err?.code) || PRE_BROADCAST_REJECT_MSG.test(errorText(err));
}

/** Zama HCULimit host-contract custom error 4-byte selectors (not in our contract ABI). */
const HCU_SELECTORS = new Map([
  [id('HCUBlockLimitExceeded()').slice(0, 10), 'HCUBlockLimitExceeded'],
  [id('HCUTransactionLimitExceeded()').slice(0, 10), 'HCUTransactionLimitExceeded'],
  [id('HCUTransactionDepthLimitExceeded()').slice(0, 10), 'HCUTransactionDepthLimitExceeded'],
]);
const TERMINAL_HCU = new Set(['HCUTransactionLimitExceeded', 'HCUTransactionDepthLimitExceeded']);

/** First hex revert payload carried on an ethers/RPC error or its nested cause/info. */
function errorData(err) {
  for (const candidate of [err?.data, err?.info?.error?.data, err?.error?.data, err?.cause?.data]) {
    if (typeof candidate === 'string' && candidate.startsWith('0x') && candidate.length >= 10) return candidate;
  }
  return null;
}

/** Decode a Zama HCULimit revert from its 4-byte selector, revert name, or Zama SDK error code. */
export function decodeHcuError(err) {
  if (err?.code === 'HCU_BLOCK_LIMIT_EXCEEDED' || err?.revert?.name === 'HCUBlockLimitExceeded') return 'HCUBlockLimitExceeded';
  if (err?.code === 'HCU_TRANSACTION_LIMIT_EXCEEDED' || err?.revert?.name === 'HCUTransactionLimitExceeded') return 'HCUTransactionLimitExceeded';
  if (err?.revert?.name === 'HCUTransactionDepthLimitExceeded') return 'HCUTransactionDepthLimitExceeded';
  const data = errorData(err);
  return data ? (HCU_SELECTORS.get(data.slice(0, 10).toLowerCase()) ?? null) : null;
}

export const isHcuBlockLimit = (err) => decodeHcuError(err) === 'HCUBlockLimitExceeded';
export const isTerminalHcuLimit = (err) => TERMINAL_HCU.has(decodeHcuError(err));

/**
 * Retry policy for server/fhevmGrimoire.js's retry(). A transaction already sent (or whose
 * broadcast outcome is uncertain), a call whose adapter-level retry budget is spent, a terminal
 * revert (including per-tx and depth HCU limits), an empty wallet or a bad config stops at once;
 * HCUBlockLimitExceeded() and rate limits are retryable. Everything else is retried with backoff,
 * including relayer errors the SDK marks terminal: right after a drink the relayer may refuse a
 * handle the contract just made public, until it has seen that block.
 */
export function retryPolicy(err) {
  // A transaction already sent or ambiguous, or already retried to exhaustion inside send()
  if (err?.sent || err?.ambiguous || err?.retriesExhausted) return { retry: false };
  if (isTerminalHcuLimit(err)) return { retry: false };
  if (isHcuBlockLimit(err)) return { retry: true };
  if (TERMINAL_ETHERS.has(err?.code) || TERMINAL_ZAMA.has(err?.code)) return { retry: false };
  const seconds = isRetryable(err) ? retryAfterSeconds(err) : undefined;
  return { retry: true, delayMs: seconds === undefined ? undefined : seconds * 1000 };
}

const toEffect = ({ size, gravity, speed, backfire }) => ({ size: Number(size), gravity: Number(gravity), speed: Number(speed), backfire });

/** potionInfo(): the effect finalizeDrink stored, or null while the potion is not drunk. */
export function storedEffect(info) {
  return info.state === DONE_STATE /* PotionState.Drunk */ ? toEffect(info.effect) : null;
}

/** roomInfo() and revealedGrimoire(): the table finalizeReveal stored, or null while not revealed or incomplete. */
export function storedTable(info, table) {
  if (info?.state !== DONE_STATE /* RoomState.Revealed */) return null;
  if (!Array.isArray(table) || table.length !== 8 || !table.some((row) => BigInt(row) !== 0n)) return null;
  return [...table].map(Number);
}

/** How long one transaction may stay unmined before it is sent again with higher fees, and how often. */
const MINE_TIMEOUT_MS = 90_000;
const FEE_BUMPS = 2;
/** Spot the next block promptly; ethers otherwise polls every four seconds. */
const POLLING_INTERVAL_MS = 1000;
/** Bounded wait for a strictly higher block height after HCUBlockLimitExceeded(). */
const NEXT_BLOCK_MAX_WAIT_MS = 24_000;
const ESTIMATE_TRIES = 5;
const ESTIMATE_DELAY_MS = 3000;
const RECONCILE_TRIES = 3;
const RECONCILE_DELAY_MS = 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Public RPCs can suggest a 2-wei tip, below some Sepolia builders' inclusion threshold. */
const MIN_PRIORITY_FEE_PER_GAS = 100_000_000n; // 0.1 gwei, in test ETH
/** Gas limit = estimate + estimate / GAS_HEADROOM_DIV (20% over), see send(). */
const GAS_HEADROOM_DIV = 5n;

/** Keep the RPC's base-fee headroom while raising a negligible tip to the Sepolia floor. */
export function sepoliaFees({ maxFeePerGas, maxPriorityFeePerGas }) {
  if (maxFeePerGas == null || maxPriorityFeePerGas == null) throw new Error('Sepolia RPC did not return EIP-1559 fee data');
  const tip = maxPriorityFeePerGas < MIN_PRIORITY_FEE_PER_GAS ? MIN_PRIORITY_FEE_PER_GAS : maxPriorityFeePerGas;
  return { maxFeePerGas: maxFeePerGas + tip - maxPriorityFeePerGas, maxPriorityFeePerGas: tip };
}

/** A replacement fee: 30 % over the last one (nodes want at least 10 %), or the current fee if higher. */
export function bumpFee(last, current) {
  const bumped = ((last ?? 0n) * 13n) / 10n;
  return current != null && current > bumped ? current : bumped;
}

/**
 * Retry policy for sending one transaction: failed gas estimations (stale RPC state or full-block
 * HCU limit) are retried, unless the work is already done or a terminal HCU limit (per-tx or depth)
 * was hit. An estimation never reaches the chain, so trying again cannot send the transaction twice.
 */
export const estimateGasPolicy = (err, iface, method) => {
  if (isTerminalHcuLimit(err) || alreadyDone(err, iface, method)) return { retry: false };
  return { retry: err?.action === 'estimateGas' || isHcuBlockLimit(err) };
};

/** RoomState.Revealing: another sender already triggered revealGrimoire. */
const REVEALING_STATE = 2n;
/** PotionState.Drunk and RoomState.Revealed: what a finalize another sender mined first leaves. */
const DONE_STATE = 3n;

/**
 * A revert that says the call's work was already done (by another sender's finalize, a third-party
 * revealGrimoire, or by this relay before a restart): a stale node never reports a later state than
 * the chain's, so trying again cannot help.
 */
export function alreadyDone(err, iface, method) {
  const revert = decodeRevert(err, iface);
  if (!revert) return false;
  if (revert.name === 'WrongRoomState' && method === 'revealGrimoire') {
    return revert.args[0] === REVEALING_STATE || revert.args[0] === DONE_STATE;
  }
  if (revert.name === 'WrongPotionState' || revert.name === 'WrongRoomState') return revert.args[0] === DONE_STATE;
  return revert.name === 'StoneAlreadyOpen' || revert.name === 'AlreadyRevealed';
}

/**
 * Wait until `provider.getBlockNumber()` is strictly greater than `failingBlock`, bounded by
 * `maxWaitMs`. Returns the new block number, or null if the deadline expires first.
 */
export async function waitForNextBlock(provider, failingBlock, { maxWaitMs = NEXT_BLOCK_MAX_WAIT_MS, pollMs = POLLING_INTERVAL_MS, wait = sleep } = {}) {
  const started = Date.now();
  let elapsed = 0;
  while (true) {
    const current = await provider.getBlockNumber().catch(() => null);
    if (current != null && current > failingBlock) return current;
    const remaining = maxWaitMs - Math.max(elapsed, Date.now() - started);
    if (remaining <= 0) return null;
    const step = Math.min(pollMs, remaining);
    await wait(step);
    elapsed += step;
  }
}

/** The contract's custom error in `err` ({ name, args }), or null. */
function decodeRevert(err, iface) {
  if (err?.revert?.name) return err.revert;
  if (typeof err?.data !== 'string' || !iface) return null;
  try {
    return iface.parseError(err.data);
  } catch {
    return null; // not one of the contract's errors
  }
}

/**
 * Retry policy for handing a transaction to the RPC: its nonce was already used, by another sender
 * on the same wallet (a second relay, a script) or a transaction this relay lost track of. The
 * nonce manager reads the nonce again before the retry; nothing was sent with this nonce.
 */
export const nonceRetryPolicy = (err) => ({ retry: err?.code === 'NONCE_EXPIRED' || err?.code === 'REPLACEMENT_UNDERPRICED' });

/**
 * A readable failure for `chain.error`: the contract's custom error name (decoded with its ABI),
 * the Zama SDK error code, or the message.
 * @param {unknown} err
 * @param {import('ethers').Interface} iface
 */
export function describeError(err, iface) {
  const revert = decodeRevert(err, iface)?.name;
  if (revert) return `reverted with ${revert}`;
  if (err instanceof ZamaError) return `${err.code}: ${err.message}`;
  const hcu = decodeHcuError(err);
  if (hcu) return `reverted with ${hcu}`;
  return err?.shortMessage ?? err?.message ?? String(err);
}

/**
 * @param {{ rpcUrl: string, privateKey: string, address: string, skinsAddress?: string | null,
 *   relayerApiKey?: string, confirmations?: number }} options
 * `skinsAddress`: the MushySkins contract (shared/skinsContract.js); none, no skin rewards.
 * `confirmations`: blocks to wait per transaction. One: a stale load-balanced RPC that estimates the
 * next call before it sees this block fails the estimation, which send() tries again (estimateGasPolicy).
 * `log.info` gets one line per step of each transaction, with its timing (never a key).
 * `relayerApiKey`: the Zama relayer API key, sent as its x-api-key header (server side only).
 * @returns {Promise<import('./fhevmGrimoire.js').GrimoireChain>}
 */
export async function connectSepolia({
  rpcUrl,
  privateKey,
  address,
  skinsAddress,
  relayerApiKey,
  confirmations = 1,
  log = console,
  estimateTries = ESTIMATE_TRIES,
  estimateDelayMs = ESTIMATE_DELAY_MS,
  blockPollMs = POLLING_INTERVAL_MS,
  maxBlockWaitMs = NEXT_BLOCK_MAX_WAIT_MS,
  reconcileTries = RECONCILE_TRIES,
  reconcileDelayMs = RECONCILE_DELAY_MS,
  wait = sleep,
}) {
  const provider = new JsonRpcProvider(rpcUrl, undefined, { pollingInterval: POLLING_INTERVAL_MS });
  const wallet = new Wallet(privateKey, provider);
  // One wallet serves every room: the nonce manager keeps their concurrent transactions in order
  const signer = new NonceManager(wallet);
  const contract = new Contract(address, GRIMOIRE_ABI, signer);
  const skins = skinsAddress ? new Contract(skinsAddress, SKINS_ABI, signer) : null;
  const { chainId } = await provider.getNetwork();
  if (Number(chainId) !== sepolia.id) throw new Error(`SEPOLIA_RPC_URL is chain ${chainId}, not Sepolia (${sepolia.id})`);
  const fheChain = { ...sepolia, network: rpcUrl, ...(relayerApiKey && { auth: { __type: 'ApiKeyHeader', value: relayerApiKey } }) };
  const zama = new ZamaSDK(createConfig({ chains: [fheChain], provider, signer: wallet, relayers: { [sepolia.id]: node() } }));


  // The relay's chain log: one line per step of each transaction (never a key or a secret value)
  const say = (line) => log.info(`[chain] ${new Date().toISOString()} ${line}`);
  const why = (err, on = contract) => describeError(err, on.interface);

  const blockWaitOpts = { maxWaitMs: maxBlockWaitMs, pollMs: blockPollMs, wait };

  /**
   * Reconcile an ambiguous wait failure by checking whether `txHash` was already mined on chain.
   * Returns the receipt if mined with status 1, throws with `{ sent: true }` if mined as a revert,
   * or returns null if no receipt is available yet.
   */
  async function reconcileReceipt(method, txHash) {
    if (typeof txHash !== 'string') return null;
    const receipt = await provider.getTransactionReceipt(txHash).catch(() => null);
    if (!receipt) return null;
    if (receipt.status !== 1) throw Object.assign(new Error(`${method} reverted (${receipt.hash ?? txHash})`), { sent: true });
    say(`${method} reconciled receipt ${receipt.hash} in block ${receipt.blockNumber}`);
    return receipt;
  }

  /**
   * Reconcile an ambiguous broadcast by polling for either a mined receipt or a pending
   * transaction for `txHash`. Returns `{ receipt }` if mined with status 1, `{ tx }` if found
   * in the mempool, throws with `{ sent: true }` if mined as a revert, or returns null.
   */
  async function reconcileBroadcast(method, txHash) {
    if (typeof txHash !== 'string') return null;
    for (let check = 1; check <= reconcileTries; check++) {
      const receipt = await reconcileReceipt(method, txHash);
      if (receipt) return { receipt };
      const pendingTx = await provider.getTransaction(txHash).catch(() => null);
      if (pendingTx) {
        say(`${method} reconciled pending tx ${pendingTx.hash} nonce ${pendingTx.nonce}`);
        return { tx: pendingTx };
      }
      if (check < reconcileTries) await wait(reconcileDelayMs);
    }
    return null;
  }

  /**
   * Send `method(...args)` and wait for its receipt. `progress({ step: 'checked' })` fires once its
   * gas estimate passed, that is once the contract ran the call (for a finalize*, the KMS proof
   * check) on the latest state without reverting; `progress({ step: 'mining', tx })` once the
   * transaction is out, so the HUD can link it while the block comes. `on`: the contract called.
   */
  async function send(method, args, progress = () => {}, on = contract) {
    const started = Date.now();
    // Single pre-broadcast retry budget covering stale RPC state on estimateGas and
    // HCUBlockLimitExceeded() (waiting for a strictly higher block height before retrying).
    // Estimated apart, before the nonce manager hands out a nonce: a failed estimation inside
    // sendTransaction would leave a nonce gap that stalls every later transaction of the wallet.
    let estimated;
    for (let attempt = 1; ; attempt++) {
      const beforeBlock = provider.getBlockNumber().catch(() => null);
      try {
        estimated = await on[method].estimateGas(...args);
        break;
      } catch (err) {
        if (!estimateGasPolicy(err, on.interface, method).retry) throw err;
        if (attempt >= estimateTries) throw Object.assign(err, { retriesExhausted: true });
        if (isHcuBlockLimit(err)) {
          const failingBlock = await beforeBlock;
          say(`${method} hit HCUBlockLimitExceeded at block ${failingBlock ?? '?'}, waiting for next block (retry ${attempt}/${estimateTries - 1})`);
          if (failingBlock != null) {
            const nextBlock = await waitForNextBlock(provider, failingBlock, blockWaitOpts);
            if (nextBlock == null) throw Object.assign(err, { retriesExhausted: true });
          } else {
            await wait(blockPollMs);
          }
        } else {
          const ms = estimateDelayMs * 2 ** (attempt - 1);
          say(`${method} estimateGas failed (${why(err, on)}), retry ${attempt} in ${ms} ms`);
          await wait(ms);
        }
      }
    }
    progress({ step: 'checked' });
    // Headroom over the estimate, which is exact for the state it ran on: a concurrent transaction
    // of the same room can change the path before this one mines (two stones set at once: the one
    // that mines last also emits RoomWon and ran out of gas on an exact limit). Only gas used is paid.
    const gasLimit = estimated + estimated / GAS_HEADROOM_DIV;
    // Fetch fees before assigning a nonce. Raising only the tip would leave ethers' old max fee
    // too small to pay it (the live RPC suggested just 2 wei).
    const fees = sepoliaFees(await provider.getFeeData());
    let tx;
    let broadcastTxHash = null;
    let broadcastAttempted = false;
    try {
      tx = await retry(
        async () => {
          broadcastTxHash = null;
          broadcastAttempted = false;
          const fn = on[method];
          if (typeof fn.populateTransaction === 'function') {
            // Prepare and sign locally before broadcast so we always know txHash even when the
            // RPC error carries no hash, and pre-broadcast failures stay retryable.
            let signed;
            let nonceClaimed = false;
            try {
              const populated = await fn.populateTransaction(...args, { gasLimit, ...fees, chainId, type: 2 });
              const noncePromise = signer.getNonce('pending');
              signer.increment();
              nonceClaimed = true;
              const nonce = await noncePromise;
              signed = await wallet.signTransaction({ ...populated, nonce, chainId, type: 2 });
              broadcastTxHash = Transaction.from(signed).hash;
            } catch (prepErr) {
              if (nonceClaimed) signer.reset();
              throw prepErr;
            }
            broadcastAttempted = true;
            return await provider.broadcastTransaction(signed);
          }
          broadcastAttempted = true;
          return await fn(...args, { gasLimit, ...fees });
        },
        {
          tries: 3,
          delayMs: 1000,
          wait,
          policy: nonceRetryPolicy,
          // Another sender used this wallet's nonce (a second relay, a script): read it again
          onRetry: (err, nonceAttempt) => {
            signer.reset();
            say(`${method} nonce taken (${err.code}), nonce read again, retry ${nonceAttempt}`);
          },
        },
      );
    } catch (err) {
      if (!broadcastAttempted) throw err;
      if (isPreBroadcastRejection(err)) {
        signer.reset();
        throw err;
      }
      // Ambiguous broadcast: RPC/network dropped while submitting the signed tx; it may already
      // be in the mempool or mined. Reconcile via receipt or pending tx, never resend.
      const txHash = broadcastTxHash ?? err?.transactionHash ?? err?.hash ?? err?.transaction?.hash;
      const recovered = await reconcileBroadcast(method, txHash);
      if (recovered?.receipt) return recovered.receipt;
      if (recovered?.tx) {
        tx = recovered.tx;
      } else {
        signer.reset();
        throw Object.assign(err, { sent: true, ambiguous: true });
      }
    }
    say(`${method} sent ${tx.hash} nonce ${tx.nonce}, estimated in ${Date.now() - started} ms, priority fee ${tx.maxPriorityFeePerGas} wei, max fee ${tx.maxFeePerGas} wei`);
    progress({ step: 'mining', tx: tx.hash });
    let receipt;
    try {
      receipt = await mined(method, tx, progress);
    } catch (err) {
      receipt = await reconcileReceipt(method, tx.hash);
      if (!receipt) {
        // Out on the chain: sending it again could do it twice (a second room, a second potion)
        throw Object.assign(err, { sent: true });
      }
    }
    if (receipt?.status !== 1) throw Object.assign(new Error(`${method} reverted (${receipt?.hash ?? tx.hash})`), { sent: true });
    say(`${method} mined in block ${receipt.blockNumber}, ${confirmations} confirmations after ${Date.now() - started} ms`);
    return receipt;
  }

  /**
   * The receipt of `tx`, or of the replacement that mined in its place. A transaction still
   * unmined after MINE_TIMEOUT_MS (fees risen since, a dropped transaction) is sent again with
   * the same nonce and data and higher fees, up to FEE_BUMPS times; then the failure is reported.
   */
  async function mined(method, tx, progress) {
    let current = tx;
    for (let bump = 1; ; bump++) {
      try {
        return await current.wait(confirmations, MINE_TIMEOUT_MS);
      } catch (err) {
        // An earlier copy of this transaction mined: its receipt counts
        if (err?.code === 'TRANSACTION_REPLACED' && err.reason === 'repriced') return err.receipt;
        if (err?.code !== 'TIMEOUT' || bump > FEE_BUMPS) throw err;
      }
      const fees = sepoliaFees(await provider.getFeeData());
      try {
        current = await wallet.sendTransaction({
          to: current.to,
          data: current.data,
          nonce: current.nonce,
          gasLimit: current.gasLimit,
          chainId: current.chainId,
          maxFeePerGas: bumpFee(current.maxFeePerGas, fees.maxFeePerGas),
          maxPriorityFeePerGas: bumpFee(current.maxPriorityFeePerGas, fees.maxPriorityFeePerGas),
        });
        say(`${method} unmined after ${MINE_TIMEOUT_MS} ms, sent again with higher fees: ${current.hash}`);
        progress({ step: 'mining', tx: current.hash });
      } catch (err) {
        // The nonce was used meanwhile, most likely by the transaction itself: wait for it again
        if (!nonceRetryPolicy(err).retry) throw err;
      }
    }
  }

  /** Args of the first `name` event the contract `on` emitted in `receipt`, or null. */
  function event(receipt, name, on = contract) {
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== on.target.toLowerCase()) continue;
      const parsed = on.interface.parseLog(log);
      if (parsed?.name === name) return parsed.args;
    }
    return null;
  }

  function mustEvent(receipt, name, on = contract) {
    const args = event(receipt, name, on);
    if (!args) throw new Error(`${name} not emitted (${receipt.hash})`);
    return args;
  }

  const finalize = (method, args, d, progress) => send(method, [...args, d.abiEncodedClearValues, d.decryptionProof], progress);

  /**
   * finalize* are permissionless: anyone holding the public KMS proof can mine it first, and ours
   * then reverts. The contract stored that result after checking the same proof, so it is the
   * answer: `stored()` reads it (null while not finalized), and only a finalize nobody mined fails.
   */
  async function finalizedBy(method, err, stored, on = contract) {
    const result = await stored().catch(() => null);
    if (!result) throw err;
    say(`${method} already finalized by another sender (${why(err, on)}): the stored result counts`);
    return { ...result, txHash: null };
  }

  return {
    chainId: Number(chainId),
    address,
    retryPolicy,
    describeError: (err) => describeError(err, contract.interface),

    async createRoom(progress) {
      const receipt = await send('createRoom', [], progress);
      const { roomId, tableHandles } = mustEvent(receipt, 'RoomCreated');
      return { roomId, handle: tableHandles[0], txHash: receipt.hash };
    },

    /**
     * `brewer`: the brewing player's session address, granted the potion's private tasting note
     * (TastingNoteSealed); null brews without one. `noteHandle` is null then.
     */
    async brew(roomId, ingredientIds, brewer, progress) {
      const receipt = await send('brew', [roomId, ingredientIds, brewer ?? ZeroAddress], progress);
      const { potionId, sumsHandle } = mustEvent(receipt, 'PotionBrewed');
      const note = brewer ? mustEvent(receipt, 'TastingNoteSealed') : null;
      return { potionId, handle: sumsHandle, noteHandle: note?.noteHandle ?? null, txHash: receipt.hash };
    },

    /**
     * Seal `player`'s private clue (ClueSealed): one property of one ingredient, picked by the
     * contract and granted to that session address alone. Only its handle comes back.
     */
    async sealClue(roomId, player, progress) {
      const receipt = await send('sealClue', [roomId, player], progress);
      return { handle: mustEvent(receipt, 'ClueSealed').clueHandle, txHash: receipt.hash };
    },

    async discard(roomId, potionId) {
      return { txHash: (await send('discard', [roomId, potionId])).hash };
    },

    async drink(roomId, potionId, progress) {
      const receipt = await send('drink', [roomId, potionId], progress);
      return { handle: mustEvent(receipt, 'DrinkRequested').effectHandle, txHash: receipt.hash };
    },

    /**
     * `progress({ step: 'checked', effect })`: the contract accepted the KMS proof in simulation, and
     * `effect` is what this finalize will publish, decoded from the proven clear value.
     */
    /** `ingredientCount` from the brew decodes the proven effect early, with no view call that a lagging RPC could answer stale. */
    async finalizeDrink(roomId, potionId, ingredientCount, decrypted, progress = () => {}) {
      const packed = AbiCoder.defaultAbiCoder().decode(['uint32'], decrypted.abiEncodedClearValues)[0];
      let receipt;
      try {
        receipt = await finalize('finalizeDrink', [roomId, potionId], decrypted, (p) =>
          progress(p.step === 'checked' ? { ...p, effect: decodeEffect(packed, ingredientCount) } : p),
        );
      } catch (err) {
        return finalizedBy('finalizeDrink', err, async () => {
          const effect = storedEffect(await contract.potionInfo(roomId, potionId));
          return effect && { effect };
        });
      }
      return { effect: toEffect(mustEvent(receipt, 'PotionDrunk')), txHash: receipt.hash };
    },

    /** Record a taken stone; the contract checks the rule on the potion's stored effect. */
    async openStone(roomId, potionId, stone, progress) {
      const receipt = await send('openStone', [roomId, potionId, stone], progress);
      mustEvent(receipt, 'StoneOpened');
      return { won: event(receipt, 'RoomWon') !== null, txHash: receipt.hash };
    },

    async revealGrimoire(roomId, progress) {
      let receipt;
      try {
        receipt = await send('revealGrimoire', [roomId], progress);
      } catch (err) {
        const info = await contract.roomInfo(roomId).catch(() => null);
        if (info?.state === REVEALING_STATE || info?.state === DONE_STATE) {
          const handles = await contract.revealHandles(roomId).catch(() => null);
          if (handles) {
            const stored = info.state === DONE_STATE
              ? await contract.revealedGrimoire(roomId).catch(() => null)
              : null;
            const table = storedTable(info, stored);
            say(`revealGrimoire already triggered by another sender (${why(err)}): reconciling room state ${info.state}`);
            return { handles: [...handles], txHash: null, ...(table && { table }) };
          }
        }
        throw err;
      }
      return { handles: [...mustEvent(receipt, 'RevealRequested').handles], txHash: receipt.hash };
    },

    async finalizeReveal(roomId, decrypted, progress) {
      let receipt;
      try {
        receipt = await finalize('finalizeReveal', [roomId], decrypted, progress);
      } catch (err) {
        return finalizedBy('finalizeReveal', err, async () => {
          const [info, table] = await Promise.all([contract.roomInfo(roomId), contract.revealedGrimoire(roomId)]);
          const stored = storedTable(info, table);
          return stored && { table: stored };
        });
      }
      return { table: [...mustEvent(receipt, 'GrimoireRevealed').table], txHash: receipt.hash };
    },

    /**
     * MushySkins (contracts/contracts/MushySkins.sol), null when none is deployed. This wallet hosts
     * every room, so it may mint the rewards of the rooms it won on chain.
     */
    skins: skins && {
      address: skinsAddress,
      describeError: (err) => describeError(err, skins.interface),

      /** Mint `to`'s token for won room `roomId`; its skin is drawn encrypted, public to decrypt. */
      async mintSkin(roomId, to, progress) {
        const receipt = await send('mintSkin', [roomId, to], progress, skins);
        const { tokenId, drawHandle } = mustEvent(receipt, 'SkinDrawn', skins);
        return { tokenId, handle: drawHandle, txHash: receipt.hash };
      },

      /** Publish a token's skin with its KMS proof (permissionless: another sender may be first). */
      async revealSkin(tokenId, decrypted, progress) {
        let receipt;
        try {
          receipt = await send('revealSkin', [tokenId, decrypted.abiEncodedClearValues, decrypted.decryptionProof], progress, skins);
        } catch (err) {
          return finalizedBy(
            'revealSkin',
            err,
            async () => {
              const info = await skins.skinInfo(tokenId);
              return info.revealed && { skin: Number(info.skin) };
            },
            skins,
          );
        }
        return { skin: Number(mustEvent(receipt, 'SkinRevealed', skins).skin), txHash: receipt.hash };
      },
    },

    async publicDecrypt(handles) {
      const started = Date.now();
      const decrypted = await zama.decryption.decryptPublicValues(handles);
      say(`publicDecrypt of ${handles.length} handle(s) in ${Date.now() - started} ms`);
      return decrypted;
    },
  };
}
