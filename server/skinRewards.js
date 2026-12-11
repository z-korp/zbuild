// Mushy skin rewards (issue #44): each player of a room won on chain may claim one MushySkins token
// (contracts/contracts/MushySkins.sol), sent to the wallet they connect at the end. The relay's
// wallet hosts the room, so it mints and pays the gas; the skin is drawn by the FHEVM inside
// mintSkin, then publicly decrypted with a KMS proof that revealSkin checks on chain.
import { retry } from './retry.js';
import { SKINS } from '../shared/skins.js';

/**
 * @typedef {{ stage: 'minting' | 'drawn' | 'revealing' | 'revealed', tokenId?: string, skin?: string,
 *   tx?: string | null, handle?: string }} SkinStage
 * @typedef {{ tokenId: string, skin: string, mintTx: string | null, revealTx: string | null }} SkinReward
 */

/**
 * @param {{ chain: { chainId: number, retryPolicy: (err: unknown) => { retry: boolean, delayMs?: number },
 *   publicDecrypt: (handles: string[]) => Promise<{ abiEncodedClearValues: string, decryptionProof: string }>,
 *   skins: { address: string, describeError: (err: unknown) => string,
 *     mintSkin(roomId: bigint, to: string, progress?: (p: { tx?: string }) => void): Promise<{ tokenId: bigint, handle: string, txHash: string }>,
 *     revealSkin(tokenId: bigint, decrypted: object, progress?: (p: { tx?: string }) => void): Promise<{ skin: number, txHash: string | null }> } },
 *   retryOptions?: object, log?: Pick<Console, 'error' | 'info'> }} options
 */
export function createSkinRewards({ chain, retryOptions, log = console }) {
  const skins = chain.skins;
  /** One claim per winner of a room: `${roomId}:${owner}` -> its mint, kept so a retry only reveals. */
  const claims = new Map();
  const retrying = {
    policy: chain.retryPolicy,
    onRetry: (err, attempt, ms) => log.info?.(`[skins] retry ${attempt} in ${ms} ms: ${skins.describeError(err)}`),
    ...retryOptions,
  };

  /**
   * Mint `owner`'s token for won room `roomId`, then reveal its skin. `onStage(stage)` hears each
   * step. A second claim for the same winner shares the first one while it runs; after a failure
   * it starts again from where it stopped (a mined mint is never sent twice).
   * @returns {Promise<SkinReward>}
   */
  function claim(roomId, owner, onStage = () => {}) {
    const key = `${roomId}:${owner.toLowerCase()}`;
    const entry = claims.get(key) ?? { minted: null, running: null };
    claims.set(key, entry);
    entry.running ??= run(BigInt(roomId), owner, entry, onStage).finally(() => (entry.running = null));
    return entry.running;
  }

  async function run(roomId, owner, entry, onStage) {
    const link = (stage) => (p) => p?.tx && onStage({ stage, tx: p.tx, ...(entry.minted && { tokenId: String(entry.minted.tokenId) }) });
    if (!entry.minted) {
      onStage({ stage: 'minting' });
      // Never retried: a mint already sent would be minted twice (or revert AlreadyRewarded)
      entry.minted = await skins.mintSkin(roomId, owner, link('minting'));
      log.info?.(`[skins] room ${roomId}: token ${entry.minted.tokenId} minted to ${owner}`);
    }
    const { tokenId, handle, txHash: mintTx } = entry.minted;
    onStage({ stage: 'drawn', tokenId: String(tokenId), handle, tx: mintTx });
    const decrypted = await retry(() => chain.publicDecrypt([handle]), retrying);
    onStage({ stage: 'revealing', tokenId: String(tokenId) });
    const revealed = await skins.revealSkin(tokenId, decrypted, link('revealing'));
    const skin = SKINS[revealed.skin]?.id ?? SKINS[0].id;
    onStage({ stage: 'revealed', tokenId: String(tokenId), skin, tx: revealed.txHash });
    return { tokenId: String(tokenId), skin, mintTx, revealTx: revealed.txHash };
  }

  return { mode: 'fhevm', chainId: chain.chainId, contract: skins.address, claim };
}

/**
 * Test automation only (ZF_DEV=1 with the local grimoire): the same stages with chain-like delays,
 * a skin drawn here and no transaction, marked 'mock' so the end screen says "simulated".
 */
export function createMockSkinRewards({ delayMs = 1500, random = Math.random } = {}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const claims = new Map();
  let tokens = 0;
  return {
    mode: 'mock',
    chainId: null,
    contract: null,
    claim(roomId, owner, onStage = () => {}) {
      const key = `${roomId}:${owner.toLowerCase()}`;
      if (!claims.has(key))
        claims.set(
          key,
          (async () => {
            const tokenId = String(++tokens);
            onStage({ stage: 'minting' });
            await sleep(delayMs);
            onStage({ stage: 'drawn', tokenId, tx: null });
            await sleep(delayMs);
            onStage({ stage: 'revealing', tokenId });
            await sleep(delayMs);
            const skin = SKINS[Math.floor(random() * SKINS.length)].id;
            onStage({ stage: 'revealed', tokenId, skin, tx: null });
            return { tokenId, skin, mintTx: null, revealTx: null };
          })(),
        );
      return claims.get(key);
    },
  };
}
