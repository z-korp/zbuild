// The Sepolia side of the FHEVM grimoire (server/fhevmGrimoire.js): BlindBrewGrimoire.sol through
// ethers, and @zama-fhe/sdk for the encrypted stone locks and the public decryptions with a KMS
// proof. Only loaded with GRIMOIRE_MODE=fhevm. The server wallet is every room's host: it pays the
// gas, and its key stays in server/.env.

import { AbiCoder, Contract, JsonRpcProvider, NonceManager, Wallet } from 'ethers';
import { isRetryable, retryAfterSeconds, ZamaError, ZamaSDK } from '@zama-fhe/sdk';
import { sepolia } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/ethers';
import { node } from '@zama-fhe/sdk/node';
import GRIMOIRE_ABI from '../contracts/abi/BlindBrewGrimoire.json' with { type: 'json' };
import { lockValues } from '../contracts/src/blindBrewGrimoire.ts';
import { STONE_LOCKS } from './grimoire.js';
import { retry } from './fhevmGrimoire.js';

/** Failures that the same call cannot fix by trying again. */
const TERMINAL_ETHERS = new Set(['CALL_EXCEPTION', 'INSUFFICIENT_FUNDS', 'INVALID_ARGUMENT', 'UNSUPPORTED_OPERATION']);
const TERMINAL_ZAMA = new Set(['CONFIGURATION', 'TRANSACTION_REVERTED', 'HCU_BLOCK_LIMIT_EXCEEDED', 'HCU_TRANSACTION_LIMIT_EXCEEDED']);

/**
 * Retry policy for server/fhevmGrimoire.js's retry(). A transaction already sent, a revert, an
 * empty wallet or a bad config stops at once; a rate limit waits as long as the server asked (Retry-After). Everything else
 * is retried with backoff, including relayer errors the SDK marks terminal: right after a drink
 * the relayer may refuse a handle the contract just made public, until it has seen that block.
 */
export function retryPolicy(err) {
  // A transaction already sent: retrying the call would send it twice
  if (err?.sent) return { retry: false };
  if (TERMINAL_ETHERS.has(err?.code) || TERMINAL_ZAMA.has(err?.code)) return { retry: false };
  const seconds = isRetryable(err) ? retryAfterSeconds(err) : undefined;
  return { retry: true, delayMs: seconds === undefined ? undefined : seconds * 1000 };
}

/** The contract's decodeEffect(packed, ingredientCount): 5 bits per field, offset by RANGE per ingredient. */
export function decodeEffect(packed, ingredientCount) {
  const v = Number(packed);
  if (v & (1 << 15)) return { size: 0, gravity: 0, speed: 0, backfire: true };
  const offset = 3 * Number(ingredientCount);
  return { size: (v & 31) - offset, gravity: ((v >> 5) & 31) - offset, speed: ((v >> 10) & 31) - offset, backfire: false };
}

const toEffect = ({ size, gravity, speed, backfire }) => ({ size: Number(size), gravity: Number(gravity), speed: Number(speed), backfire });

/** potionInfo(): the effect finalizeDrink stored, or null while the potion is not drunk. */
export function storedEffect(info) {
  return info.state === 3n /* PotionState.Drunk */ ? toEffect(info.effect) : null;
}

/** questionInfo(): the answer finalizeStone stored, or null while the question is pending. */
export function storedAnswer(question) {
  return question.state === 2n /* QuestionState.Answered */ ? question.opens : null;
}

/** How long one transaction may stay unmined before it is sent again with higher fees, and how often. */
const MINE_TIMEOUT_MS = 90_000;
const FEE_BUMPS = 2;

/** A replacement fee: 30 % over the last one (nodes want at least 10 %), or the current fee if higher. */
export function bumpFee(last, current) {
  const bumped = ((last ?? 0n) * 13n) / 10n;
  return current != null && current > bumped ? current : bumped;
}

/**
 * Retry policy for sending one transaction: only a failed gas estimation is tried again. A
 * load-balanced RPC can estimate from a node a block behind, which reverts on stale state (seen
 * live on Sepolia: drink() reverting WrongPotionState(None) right after its brew). An estimation
 * never reaches the chain, so trying again cannot send the transaction twice.
 */
export const estimateGasPolicy = (err) => ({ retry: err?.action === 'estimateGas' });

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
  let revert = err?.revert?.name;
  if (!revert && typeof err?.data === 'string') {
    try {
      revert = iface.parseError(err.data)?.name;
    } catch {
      // not one of the contract's errors
    }
  }
  if (revert) return `reverted with ${revert}`;
  if (err instanceof ZamaError) return `${err.code}: ${err.message}`;
  return err?.shortMessage ?? err?.message ?? String(err);
}

/**
 * @param {{ rpcUrl: string, privateKey: string, address: string, relayerApiKey?: string,
 *   confirmations?: number }} options
 * `confirmations`: blocks to wait per transaction. One: a stale load-balanced RPC that estimates the
 * next call before it sees this block fails the estimation, which send() tries again (estimateGasPolicy).
 * `log.info` gets one line per step of each transaction, with its timing (never a key).
 * `relayerApiKey`: the Zama relayer API key, sent as its x-api-key header (server side only).
 * @returns {Promise<import('./fhevmGrimoire.js').GrimoireChain>}
 */
export async function connectSepolia({ rpcUrl, privateKey, address, relayerApiKey, confirmations = 1, log = console }) {
  const provider = new JsonRpcProvider(rpcUrl);
  const wallet = new Wallet(privateKey, provider);
  // One wallet serves every room: the nonce manager keeps their concurrent transactions in order
  const signer = new NonceManager(wallet);
  const contract = new Contract(address, GRIMOIRE_ABI, signer);
  const { chainId } = await provider.getNetwork();
  if (Number(chainId) !== sepolia.id) throw new Error(`SEPOLIA_RPC_URL is chain ${chainId}, not Sepolia (${sepolia.id})`);
  const fheChain = { ...sepolia, network: rpcUrl, ...(relayerApiKey && { auth: { __type: 'ApiKeyHeader', value: relayerApiKey } }) };
  const zama = new ZamaSDK(createConfig({ chains: [fheChain], provider, signer: wallet, relayers: { [sepolia.id]: node() } }));


  // The relay's chain log: one line per step of each transaction (never a key or a secret value)
  const say = (line) => log.info(`[chain] ${new Date().toISOString()} ${line}`);
  const why = (err) => describeError(err, contract.interface);

  /**
   * Send `method(...args)` and wait for its receipt. `progress({ step: 'checked' })` fires once its
   * gas estimate passed, that is once the contract ran the call (for a finalize*, the KMS proof
   * check) on the latest state without reverting; `progress({ step: 'mining', tx })` once the
   * transaction is out, so the HUD can link it while the block comes.
   */
  async function send(method, args, progress = () => {}) {
    const started = Date.now();
    // Estimated apart, before the nonce manager hands out a nonce: a failed estimation inside
    // sendTransaction would leave a nonce gap that stalls every later transaction of the wallet
    const gasLimit = await retry(() => contract[method].estimateGas(...args), {
      tries: 5,
      delayMs: 3000,
      policy: estimateGasPolicy,
      onRetry: (err, attempt, ms) => say(`${method} estimateGas failed (${why(err)}), retry ${attempt} in ${ms} ms`),
    });
    progress({ step: 'checked' });
    let tx;
    try {
      tx = await retry(() => contract[method](...args, { gasLimit }), {
        tries: 3,
        delayMs: 1000,
        policy: nonceRetryPolicy,
        // Another sender used this wallet's nonce (a second relay, a script): read it again
        onRetry: (err, attempt) => {
          signer.reset();
          say(`${method} nonce taken (${err.code}), nonce read again, retry ${attempt}`);
        },
      });
    } catch (err) {
      // The nonce manager counted this nonce before the send failed: without a reset, every later
      // transaction of the wallet would wait behind a nonce that never comes
      signer.reset();
      throw err;
    }
    say(`${method} sent ${tx.hash} nonce ${tx.nonce}, estimated in ${Date.now() - started} ms`);
    progress({ step: 'mining', tx: tx.hash });
    try {
      const receipt = await mined(method, tx, progress);
      if (receipt?.status !== 1) throw new Error(`${method} reverted (${receipt?.hash ?? tx.hash})`);
      say(`${method} mined in block ${receipt.blockNumber}, ${confirmations} confirmations after ${Date.now() - started} ms`);
      return receipt;
    } catch (err) {
      // Out on the chain: sending it again could do it twice (a second room, a second potion)
      throw Object.assign(err, { sent: true });
    }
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
      const fees = await provider.getFeeData();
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

  /** Args of the first `name` event the contract emitted in `receipt`, or null. */
  function event(receipt, name) {
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== address.toLowerCase()) continue;
      const parsed = contract.interface.parseLog(log);
      if (parsed?.name === name) return parsed.args;
    }
    return null;
  }

  function mustEvent(receipt, name) {
    const args = event(receipt, name);
    if (!args) throw new Error(`${name} not emitted (${receipt.hash})`);
    return args;
  }

  const finalize = (method, args, d, progress) => send(method, [...args, d.abiEncodedClearValues, d.decryptionProof], progress);

  /**
   * finalize* are permissionless: anyone holding the public KMS proof can mine it first, and ours
   * then reverts. The contract stored that result after checking the same proof, so it is the
   * answer: `stored()` reads it (null while not finalized), and only a finalize nobody mined fails.
   */
  async function finalizedBy(method, err, stored) {
    const result = await stored().catch(() => null);
    if (!result) throw err;
    say(`${method} already finalized by another sender (${why(err)}): the stored result counts`);
    return { ...result, txHash: null };
  }

  return {
    chainId: Number(chainId),
    address,
    retryPolicy,
    describeError: (err) => describeError(err, contract.interface),

    async createRoom(progress) {
      const started = Date.now();
      // The stone locks are encrypted here, bound to the contract and the host wallet
      const { encryptedValues, inputProof } = await zama.encrypt({
        values: lockValues(STONE_LOCKS).map((v) => ({ type: 'euint8', value: BigInt(v) })),
        contractAddress: address,
        userAddress: wallet.address,
      });
      say(`createRoom: stone locks encrypted by the relayer in ${Date.now() - started} ms`);
      const receipt = await send('createRoom', [encryptedValues, inputProof], progress);
      const { roomId, tableHandles } = mustEvent(receipt, 'RoomCreated');
      return { roomId, handle: tableHandles[0], txHash: receipt.hash };
    },

    async brew(roomId, ingredientIds, progress) {
      const receipt = await send('brew', [roomId, ingredientIds], progress);
      const { potionId, sumsHandle } = mustEvent(receipt, 'PotionBrewed');
      return { potionId, handle: sumsHandle, txHash: receipt.hash };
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
    async finalizeDrink(roomId, potionId, decrypted, progress = () => {}) {
      const count = contract.potionInfo(roomId, potionId).then((info) => info.ingredientCount);
      count.catch(() => {}); // only needed once the proof is checked
      const packed = AbiCoder.defaultAbiCoder().decode(['uint32'], decrypted.abiEncodedClearValues)[0];
      let receipt;
      try {
        receipt = await finalize('finalizeDrink', [roomId, potionId], decrypted, (p) =>
          p.step === 'checked' ? count.then((n) => progress({ ...p, effect: decodeEffect(packed, n) }), () => {}) : progress(p),
        );
      } catch (err) {
        return finalizedBy('finalizeDrink', err, async () => {
          const effect = storedEffect(await contract.potionInfo(roomId, potionId));
          return effect && { effect };
        });
      }
      return { effect: toEffect(mustEvent(receipt, 'PotionDrunk')), txHash: receipt.hash };
    },

    async askStone(roomId, potionId, stone, progress) {
      const receipt = await send('askStone', [roomId, potionId, stone], progress);
      const answered = event(receipt, 'StoneAnswered');
      if (answered) return { questionId: answered.questionId, opens: answered.opens, txHash: receipt.hash };
      const { questionId, answerHandle } = mustEvent(receipt, 'StoneAsked');
      return { questionId, handle: answerHandle, txHash: receipt.hash };
    },

    /** `progress({ step: 'checked', opens })`: the proven answer, accepted by the contract in simulation. */
    async finalizeStone(roomId, questionId, decrypted, progress = () => {}) {
      const opens = AbiCoder.defaultAbiCoder().decode(['bool'], decrypted.abiEncodedClearValues)[0];
      let receipt;
      try {
        receipt = await finalize('finalizeStone', [roomId, questionId], decrypted, (p) => progress(p.step === 'checked' ? { ...p, opens } : p));
      } catch (err) {
        return finalizedBy('finalizeStone', err, async () => {
          const opens = storedAnswer(await contract.questionInfo(roomId, questionId));
          return opens === null ? null : { opens };
        });
      }
      return { opens: mustEvent(receipt, 'StoneAnswered').opens, txHash: receipt.hash };
    },

    async revealGrimoire(roomId, progress) {
      const receipt = await send('revealGrimoire', [roomId], progress);
      return { handles: [...mustEvent(receipt, 'RevealRequested').handles], txHash: receipt.hash };
    },

    async finalizeReveal(roomId, decrypted, progress) {
      const receipt = await finalize('finalizeReveal', [roomId], decrypted, progress);
      const { table, locks } = mustEvent(receipt, 'GrimoireRevealed');
      return { table: [...table], locks: [...locks], txHash: receipt.hash };
    },

    async publicDecrypt(handles) {
      const started = Date.now();
      const decrypted = await zama.decryption.decryptPublicValues(handles);
      say(`publicDecrypt of ${handles.length} handle(s) in ${Date.now() - started} ms`);
      return decrypted;
    },
  };
}
