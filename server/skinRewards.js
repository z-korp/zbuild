// Mushy skin rewards (issue #44): each player of a room won on chain may claim one MushySkins token
// (contracts/contracts/MushySkins.sol), sent to the wallet they connect at the end. The relay's
// wallet hosts the room, so it mints and pays the gas; the skin is drawn by the FHEVM inside
// mintSkin, then publicly decrypted with a KMS proof that revealSkin checks on chain.
import { retry } from './retry.js';
import { SKINS } from '../shared/skins.js';

/**
 * @typedef {{ stage: 'minting' | 'drawn' | 'revealing' | 'revealed', tokenId?: string, skin?: string,
 *   tx?: string | null, handle?: string }} SkinStage
 * @typedef {{ owner: string, tokenId: string, skin: string, mintTx: string | null, revealTx: string | null }} SkinReward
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
  /**
   * One claim per winning player of a room, keyed `${roomId}:${player}` (never by wallet, or one
   * player could claim for several wallets and fill the room's MAX_WINNERS_PER_ROOM before their
   * teammates). The entry keeps its mint, so a retry only reveals, to the wallet it was minted to.
   */
  const claims = new Map();
  const retrying = {
    policy: chain.retryPolicy,
    onRetry: (err, attempt, ms) => log.info?.(`[skins] retry ${attempt} in ${ms} ms: ${skins.describeError(err)}`),
    ...retryOptions,
  };

  /**
   * Mint player `player`'s token for won room `roomId` to wallet `owner`, then reveal its skin.
   * `onStage(stage)` hears each step. A second claim by the same player shares the first one while
   * it runs; after a failure it starts again from where it stopped (a mined mint is never sent
   * twice, and once minted the token stays with its first wallet whatever `owner` says).
   * @returns {Promise<SkinReward>}
   */
  function claim(roomId, player, owner, onStage = () => {}) {
    const key = `${roomId}:${player}`;
    const entry = claims.get(key) ?? { minted: null, sentTo: null, running: null };
    claims.set(key, entry);
    entry.running ??= run(BigInt(roomId), owner, entry, onStage).finally(() => (entry.running = null));
    return entry.running;
  }

  async function run(roomId, wallet, entry, onStage) {
    // A mint once sent (even unconfirmed) binds the player's wallet: a retry never mints elsewhere
    const owner = entry.minted?.owner ?? entry.sentTo ?? wallet;
    const stage = (s) => onStage({ owner, ...s });
    const link = (name) => (p) => p?.tx && stage({ stage: name, tx: p.tx, ...(entry.minted && { tokenId: String(entry.minted.tokenId) }) });
    if (!entry.minted) {
      stage({ stage: 'minting' });
      // Never retried: a mint already sent would be minted twice (or revert AlreadyRewarded)
      const sent = link('minting');
      const minted = await skins.mintSkin(roomId, owner, (p) => (p?.tx && (entry.sentTo = owner), sent(p)));
      entry.minted = { owner, ...minted };
      log.info?.(`[skins] room ${roomId}: token ${entry.minted.tokenId} minted to ${owner}`);
    }
    const { tokenId, handle, txHash: mintTx } = entry.minted;
    stage({ stage: 'drawn', tokenId: String(tokenId), handle, tx: mintTx });
    const decrypted = await retry(() => chain.publicDecrypt([handle]), retrying);
    stage({ stage: 'revealing', tokenId: String(tokenId) });
    const revealed = await skins.revealSkin(tokenId, decrypted, link('revealing'));
    const skin = SKINS[revealed.skin]?.id ?? SKINS[0].id;
    stage({ stage: 'revealed', tokenId: String(tokenId), skin, tx: revealed.txHash });
    return { owner, tokenId: String(tokenId), skin, mintTx, revealTx: revealed.txHash };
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
    claim(roomId, player, owner, onStage = () => {}) {
      const key = `${roomId}:${player}`;
      if (!claims.has(key))
        claims.set(
          key,
          (async () => {
            const tokenId = String(++tokens);
            const stage = (s) => onStage({ owner, ...s });
            stage({ stage: 'minting' });
            await sleep(delayMs);
            stage({ stage: 'drawn', tokenId, tx: null });
            await sleep(delayMs);
            stage({ stage: 'revealing', tokenId });
            await sleep(delayMs);
            const skin = SKINS[Math.floor(random() * SKINS.length)].id;
            stage({ stage: 'revealed', tokenId, skin, tx: null });
            return { owner, tokenId, skin, mintTx: null, revealTx: null };
          })(),
        );
      return claims.get(key);
    },
  };
}
