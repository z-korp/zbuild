// Mushy skin rewards (issue #44): each player of a room won on chain may claim one MushySkins token
// (contracts/contracts/MushySkins.sol), sent to the wallet they connect at the end. The relay's
// wallet hosts the room, so it mints and pays the gas; the skin is drawn by the FHEVM inside
// mintSkin, then publicly decrypted with a KMS proof that revealSkin checks on chain.
import { retry } from './retry.js';
import { SKINS } from '../shared/skins.js';

/** Only an eligible on-chain victory (or explicit QA simulation) should promise a reward. */
export function victorySkinReward(rewards, grimoire) {
  if (!rewards || (rewards.mode !== 'mock' && typeof grimoire.wonRoom !== 'function')) return null;
  return { mode: rewards.mode, stage: 'confirming' };
}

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
   * it runs (still hearing live stages); once revealed it returns the cached reward without hitting
   * the chain again; after a failure it starts again from where it stopped (a mined mint is never
   * sent twice, and once minted the token stays with its first wallet whatever `owner` says).
   * @returns {Promise<SkinReward>}
   */
  function claim(roomId, player, owner, onStage = () => {}) {
    const key = `${roomId}:${player}`;
    const entry = claims.get(key) ?? { minted: null, sentTo: null, revealed: null, lastStage: null, listeners: new Set(), running: null };
    claims.set(key, entry);
    if (entry.revealed) {
      const r = entry.revealed;
      onStage({ owner: r.owner, stage: 'drawn', tokenId: r.tokenId, tx: r.mintTx });
      onStage({ owner: r.owner, stage: 'revealed', tokenId: r.tokenId, skin: r.skin, tx: r.revealTx });
      return Promise.resolve(r);
    }
    entry.listeners.add(onStage);
    if (entry.running) {
      if (entry.lastStage) onStage(entry.lastStage);
      return entry.running;
    }
    entry.running = run(BigInt(roomId), owner, entry).finally(() => {
      entry.running = null;
      entry.listeners.clear();
    });
    return entry.running;
  }

  /** Replay stages for a player who rejoined after starting or finishing a claim. */
  function stateOf(roomId, player) {
    const entry = claims.get(`${roomId}:${player}`);
    if (!entry) return null;
    if (entry.revealed) {
      const r = entry.revealed;
      return [
        { owner: r.owner, stage: 'drawn', tokenId: r.tokenId, tx: r.mintTx },
        { owner: r.owner, stage: 'revealed', tokenId: r.tokenId, skin: r.skin, tx: r.revealTx },
      ];
    }
    if (entry.running && entry.lastStage) return [entry.lastStage];
    return null;
  }

  async function run(roomId, wallet, entry) {
    // A mint once sent (even unconfirmed) binds the player's wallet: a retry never mints elsewhere
    const owner = entry.minted?.owner ?? entry.sentTo ?? wallet;
    const stage = (s) => {
      const ev = { owner, ...s };
      entry.lastStage = ev;
      for (const fn of entry.listeners) fn(ev);
    };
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
    const result = { owner, tokenId: String(tokenId), skin, mintTx, revealTx: revealed.txHash };
    entry.revealed = result;
    stage({ stage: 'revealed', tokenId: String(tokenId), skin, tx: revealed.txHash });
    return result;
  }

  return { mode: 'fhevm', chainId: chain.chainId, contract: skins.address, claim, stateOf };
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
      let entry = claims.get(key);
      if (entry?.revealed) {
        const r = entry.revealed;
        onStage({ owner: r.owner, stage: 'drawn', tokenId: r.tokenId, tx: null });
        onStage({ owner: r.owner, stage: 'revealed', tokenId: r.tokenId, skin: r.skin, tx: null });
        return Promise.resolve(r);
      }
      if (!entry) {
        entry = { revealed: null, lastStage: null, listeners: new Set(), running: null };
        claims.set(key, entry);
      }
      entry.listeners.add(onStage);
      if (entry.running) {
        if (entry.lastStage) onStage(entry.lastStage);
        return entry.running;
      }
      entry.running = (async () => {
        const tokenId = String(++tokens);
        const stage = (s) => {
          const ev = { owner, ...s };
          entry.lastStage = ev;
          for (const fn of entry.listeners) fn(ev);
        };
        stage({ stage: 'minting' });
        await sleep(delayMs);
        stage({ stage: 'drawn', tokenId, tx: null });
        await sleep(delayMs);
        stage({ stage: 'revealing', tokenId });
        await sleep(delayMs);
        const skin = SKINS[Math.floor(random() * SKINS.length)].id;
        const result = { owner, tokenId, skin, mintTx: null, revealTx: null };
        entry.revealed = result;
        stage({ stage: 'revealed', tokenId, skin, tx: null });
        return result;
      })().finally(() => {
        entry.running = null;
        entry.listeners.clear();
      });
      return entry.running;
    },
    stateOf(roomId, player) {
      const entry = claims.get(`${roomId}:${player}`);
      if (!entry) return null;
      if (entry.revealed) {
        const r = entry.revealed;
        return [
          { owner: r.owner, stage: 'drawn', tokenId: r.tokenId, tx: null },
          { owner: r.owner, stage: 'revealed', tokenId: r.tokenId, skin: r.skin, tx: null },
        ];
      }
      if (entry.running && entry.lastStage) return [entry.lastStage];
      return null;
    },
  };
}
