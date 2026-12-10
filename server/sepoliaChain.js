// The Sepolia side of the FHEVM grimoire (server/fhevmGrimoire.js): BlindBrewGrimoire.sol through
// ethers, and @zama-fhe/sdk for the encrypted stone locks and the public decryptions with a KMS
// proof. Only loaded with GRIMOIRE_MODE=fhevm. The server wallet is every room's host: it pays the
// gas, and its key stays in server/.env.

import { Contract, JsonRpcProvider, NonceManager, Wallet } from 'ethers';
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
 * Retry policy for server/fhevmGrimoire.js's retry(). A revert, an empty wallet or a bad config
 * stops at once; a rate limit waits as long as the server asked (Retry-After). Everything else
 * is retried with backoff, including relayer errors the SDK marks terminal: right after a drink
 * the relayer may refuse a handle the contract just made public, until it has seen that block.
 */
export function retryPolicy(err) {
  if (TERMINAL_ETHERS.has(err?.code) || TERMINAL_ZAMA.has(err?.code)) return { retry: false };
  const seconds = isRetryable(err) ? retryAfterSeconds(err) : undefined;
  return { retry: true, delayMs: seconds === undefined ? undefined : seconds * 1000 };
}

/**
 * Retry policy for sending one transaction: only a failed gas estimation is tried again. A
 * load-balanced RPC can estimate from a node a block behind, which reverts on stale state (seen
 * live on Sepolia: drink() reverting WrongPotionState(None) right after its brew). An estimation
 * never reaches the chain, so trying again cannot send the transaction twice.
 */
export const estimateGasPolicy = (err) => ({ retry: err?.action === 'estimateGas' });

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
 * `confirmations`: blocks to wait per transaction, 2 so the next call's estimate sees its state.
 * `relayerApiKey`: the Zama relayer API key, sent as its x-api-key header (server side only).
 * @returns {Promise<import('./fhevmGrimoire.js').GrimoireChain>}
 */
export async function connectSepolia({ rpcUrl, privateKey, address, relayerApiKey, confirmations = 2 }) {
  const provider = new JsonRpcProvider(rpcUrl);
  const wallet = new Wallet(privateKey, provider);
  // One wallet serves every room: the nonce manager keeps their concurrent transactions in order
  const contract = new Contract(address, GRIMOIRE_ABI, new NonceManager(wallet));
  const { chainId } = await provider.getNetwork();
  if (Number(chainId) !== sepolia.id) throw new Error(`SEPOLIA_RPC_URL is chain ${chainId}, not Sepolia (${sepolia.id})`);
  const fheChain = { ...sepolia, network: rpcUrl, ...(relayerApiKey && { auth: { __type: 'ApiKeyHeader', value: relayerApiKey } }) };
  const zama = new ZamaSDK(createConfig({ chains: [fheChain], provider, signer: wallet, relayers: { [sepolia.id]: node() } }));


  async function send(method, ...args) {
    // Estimated apart, before the nonce manager hands out a nonce: a failed estimation inside
    // sendTransaction would leave a nonce gap that stalls every later transaction of the wallet
    const gasLimit = await retry(() => contract[method].estimateGas(...args), { tries: 5, delayMs: 3000, policy: estimateGasPolicy });
    const tx = await contract[method](...args, { gasLimit });
    const receipt = await tx.wait(confirmations);
    if (receipt?.status !== 1) throw new Error(`${method} reverted (${tx.hash})`);
    return receipt;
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

  const finalize = (method, ...args) => (d) => send(method, ...args, d.abiEncodedClearValues, d.decryptionProof);

  return {
    chainId: Number(chainId),
    address,
    retryPolicy,
    describeError: (err) => describeError(err, contract.interface),

    async createRoom() {
      // The stone locks are encrypted here, bound to the contract and the host wallet
      const { encryptedValues, inputProof } = await zama.encrypt({
        values: lockValues(STONE_LOCKS).map((v) => ({ type: 'euint8', value: BigInt(v) })),
        contractAddress: address,
        userAddress: wallet.address,
      });
      const receipt = await send('createRoom', encryptedValues, inputProof);
      const { roomId, tableHandles } = mustEvent(receipt, 'RoomCreated');
      return { roomId, handle: tableHandles[0], txHash: receipt.hash };
    },

    async brew(roomId, ingredientIds) {
      const receipt = await send('brew', roomId, ingredientIds);
      const { potionId, sumsHandle } = mustEvent(receipt, 'PotionBrewed');
      return { potionId, handle: sumsHandle, txHash: receipt.hash };
    },

    async discard(roomId, potionId) {
      return { txHash: (await send('discard', roomId, potionId)).hash };
    },

    async drink(roomId, potionId) {
      const receipt = await send('drink', roomId, potionId);
      return { handle: mustEvent(receipt, 'DrinkRequested').effectHandle, txHash: receipt.hash };
    },

    async finalizeDrink(roomId, potionId, decrypted) {
      const receipt = await finalize('finalizeDrink', roomId, potionId)(decrypted);
      const { size, gravity, speed, backfire } = mustEvent(receipt, 'PotionDrunk');
      return { effect: { size: Number(size), gravity: Number(gravity), speed: Number(speed), backfire }, txHash: receipt.hash };
    },

    async askStone(roomId, potionId, stone) {
      const receipt = await send('askStone', roomId, potionId, stone);
      const answered = event(receipt, 'StoneAnswered');
      if (answered) return { questionId: answered.questionId, opens: answered.opens, txHash: receipt.hash };
      const { questionId, answerHandle } = mustEvent(receipt, 'StoneAsked');
      return { questionId, handle: answerHandle, txHash: receipt.hash };
    },

    async finalizeStone(roomId, questionId, decrypted) {
      const receipt = await finalize('finalizeStone', roomId, questionId)(decrypted);
      return { opens: mustEvent(receipt, 'StoneAnswered').opens, txHash: receipt.hash };
    },

    async revealGrimoire(roomId) {
      const receipt = await send('revealGrimoire', roomId);
      return { handles: [...mustEvent(receipt, 'RevealRequested').handles], txHash: receipt.hash };
    },

    async finalizeReveal(roomId, decrypted) {
      const receipt = await finalize('finalizeReveal', roomId)(decrypted);
      const { table, locks } = mustEvent(receipt, 'GrimoireRevealed');
      return { table: [...table], locks: [...locks], txHash: receipt.hash };
    },

    publicDecrypt: (handles) => zama.decryption.decryptPublicValues(handles),
  };
}
