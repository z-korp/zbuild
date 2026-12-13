// The brewer's private tasting note (issue #71): when this player brews in FHEVM mode, the
// contract derives from the encrypted grimoire whether the potion is unstable, and grants that
// ebool to this tab's session address alone (FHE.allow). The relay only forwards the handle.
// Here the browser decrypts it with Zama user decryption: the session key signs the EIP-712
// request locally (no wallet prompt), the relayer and the KMS check the ACL and re-encrypt the
// value for this browser's transport key. Nobody else can read it: not the other players, not
// the relay that paid for the brew.
//
// Loaded on demand, so the SDK stays out of the main bundle until a note arrives.

import { createPublicClient, createWalletClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { ZamaSDK } from '@zama-fhe/sdk';
import { sepolia as sepoliaFhe } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/viem';
import { web } from '@zama-fhe/sdk/web';
import { GRIMOIRE_CONTRACT } from '../../shared/contract.js';
import { RPC_URL } from './verifyReveal.js';

/** One SDK per session account: its transport key pair and permit are reused for every note and clue. */
const sdks = new WeakMap();

export function sdkFor(account) {
  if (!sdks.has(account)) {
    const transport = http(RPC_URL);
    const chain = { ...sepoliaFhe, network: RPC_URL };
    const config = createConfig({
      chains: [chain],
      publicClient: createPublicClient({ chain: sepolia, transport }),
      walletClient: createWalletClient({ account, chain: sepolia, transport }),
      relayers: { [sepolia.id]: web() },
      // The session key lives as long as the tab: so does its permit
      permitTTL: 1,
    });
    sdks.set(account, new ZamaSDK(config));
  }
  return sdks.get(account);
}

/**
 * Decrypt a tasting note granted to `account` (a viem local account: the session key).
 * Retries a few times on transient Zama relayer indexing lag right after `brew` mines.
 * @param {import('viem').LocalAccount} account
 * @param {{ handle: string, contract: string, chainId: number }} note what the relay forwarded
 * @param {{ tries?: number, delayMs?: number, sdk?: object }} [opts]
 * @returns {Promise<boolean>} true when the potion is unstable (it will explode)
 */
export async function readTastingNote(account, note, { tries = 4, delayMs = 2500, sdk } = {}) {
  // Only a note of the contract this build ships: another contract could grant any value
  if (note.chainId !== sepolia.id || note.contract?.toLowerCase() !== GRIMOIRE_CONTRACT.address.toLowerCase()) throw new Error('tasting note from an unknown contract');
  let lastErr;
  for (let i = 0; i < Math.max(1, tries); i++) {
    if (i) await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      const values = await (sdk ?? sdkFor(account)).decryption.decryptValues([{ encryptedValue: note.handle, contractAddress: note.contract }]);
      const value = values[note.handle] ?? Object.values(values)[0];
      if (typeof value !== 'boolean') throw new Error('tasting note is not an ebool');
      return value;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
