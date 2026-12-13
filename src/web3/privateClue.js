// This player's private clue (issue #86): at the start of an on-chain round the contract grants
// each player one field of the encrypted grimoire, one property of one ingredient, to their
// session address alone (FHE.allow), and a different one to each player. The relay only says in
// which room; this browser reads clueOf(roomId, me) from Sepolia itself, so the relay cannot pass
// off one clue as another, then decrypts the value with Zama user decryption, signed by the
// session key (no wallet prompt). Nobody else can read it: the team learns it only if this player
// tells them.
//
// Loaded on demand, like the tasting note, so the SDK stays out of the main bundle.

import { createPublicClient, http, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';
import { GRIMOIRE_CONTRACT } from '../../shared/contract.js';
import { decodeClue } from '../../contracts/src/blindBrewGrimoire.ts';
import { RPC_URL } from './verifyReveal.js';
import { sdkFor } from './tastingNote.js';

const CLUE_ABI = parseAbi(['function clueOf(uint256 roomId, address player) view returns (bool isSealed, uint8 ingredient, uint8 property, bytes32 clueHandle)']);

/**
 * Read and decrypt the clue granted to `account` (a viem local account: the session key).
 * Retries a few times on transient Sepolia RPC or Zama relayer lag right after `sealClue` mines.
 * @param {import('viem').LocalAccount} account
 * @param {{ roomId: string, contract: string, chainId: number }} where what the relay forwarded
 * @param {{ tries?: number, delayMs?: number, client?: object, sdk?: object }} [opts]
 * @returns {Promise<{ ingredient: string, property: string, value: number }>}
 */
export async function readPrivateClue(account, where, { tries = 4, delayMs = 2500, client, sdk } = {}) {
  // Only the contract this build ships: another contract could grant any value
  if (where.chainId !== sepolia.id || where.contract?.toLowerCase() !== GRIMOIRE_CONTRACT.address.toLowerCase()) throw new Error('private clue from an unknown contract');
  const pub = client ?? createPublicClient({ chain: sepolia, transport: http(RPC_URL) });
  let lastErr;
  for (let i = 0; i < Math.max(1, tries); i++) {
    if (i) await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      const [isSealed, ingredient, property, handle] = await pub.readContract({
        address: GRIMOIRE_CONTRACT.address,
        abi: CLUE_ABI,
        functionName: 'clueOf',
        args: [BigInt(where.roomId), account.address],
      });
      if (!isSealed) throw new Error('no clue sealed for this session key');
      const values = await (sdk ?? sdkFor(account)).decryption.decryptValues([{ encryptedValue: handle, contractAddress: GRIMOIRE_CONTRACT.address }]);
      return decodeClue(ingredient, property, values[handle] ?? Object.values(values)[0]);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
