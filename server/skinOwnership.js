// Mushy skin access & on-chain NFT ownership (shared/skins.js): every valid painted skin is
// unlocked and free to wear for every player (guest or wallet-connected). `owns(wallet, id)` still
// tracks which skins a wallet holds as revealed MushySkins NFTs on Sepolia (cached per wallet).
import { Contract, JsonRpcProvider } from 'ethers';
import SKINS_ABI from '../contracts/abi/MushySkins.json' with { type: 'json' };
import { SKINS, isSkin } from '../shared/skins.js';

/**
 * @param {{ read: ((wallet: string) => Promise<bigint>) | null, ttlMs?: number, now?: () => number, log?: Pick<Console, 'warn'> }} opts
 * `read`: the wallet's ownedSkins mask; null when no MushySkins contract is deployed.
 */
export function createSkinOwnership({ read, ttlMs = 60_000, now = Date.now, log = console }) {
  /** @type {Map<string, { at: number, owned: Promise<Set<string>> }>} */
  const cache = new Map();
  /** Skins won during this relay's life, before the chain read sees them (or with no chain: dev). */
  const granted = new Map();

  /** The skin ids `wallet` holds, from the cache when fresh. A failed read owns nothing, not cached. */
  function owned(wallet) {
    const key = wallet.toLowerCase();
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.owned;
    const entry = {
      at: now(),
      owned: (read ? read(wallet) : Promise.resolve(0n)).then(
        (mask) => new Set(SKINS.filter((_, i) => (BigInt(mask) >> BigInt(i)) & 1n).map((s) => s.id)),
        (err) => {
          cache.delete(key);
          log.warn?.(`[skins] ownedSkins(${wallet}) failed: ${err?.shortMessage ?? err?.message ?? err}`);
          return new Set();
        },
      ),
    };
    cache.set(key, entry);
    return entry.owned;
  }

  return {
    /** Whether `wallet` (null: none connected) may wear skin `id`: every valid skin is unlocked. */
    async mayWear(_wallet, id) {
      return isSkin(id);
    },
    /** Whether `wallet` holds skin `id` as a revealed MushySkins NFT (or won it on this relay). */
    async owns(wallet, id) {
      if (!isSkin(id) || !wallet) return false;
      if (granted.get(wallet.toLowerCase())?.has(id)) return true;
      return (await owned(wallet)).has(id);
    },
    /** A skin this relay just saw `wallet` win (revealed): counted as owned at once. */
    grant(wallet, id) {
      const key = wallet.toLowerCase();
      if (!granted.has(key)) granted.set(key, new Set());
      granted.get(key).add(id);
    },
  };
}

/**
 * One player's skin requests, latest wins: `want(skin, wallet)` resolves to `skin` once accepted,
 * or null when invalid or overtaken by a later pick.
 */
export function skinRequests(ownership) {
  let latest = 0;
  return async (skin, wallet) => {
    const n = ++latest;
    const ok = isSkin(skin) && (await ownership.mayWear((await wallet) ?? null, skin));
    return ok && n === latest ? skin : null;
  };
}

/** The chain read for the deployed MushySkins (shared/skinsContract.js), over a read-only provider. */
export function mushySkinsReader({ address, rpcUrl }) {
  if (!address) return null;
  const skins = new Contract(address, SKINS_ABI, new JsonRpcProvider(rpcUrl, undefined, { staticNetwork: true }));
  return (wallet) => skins.ownedSkins(wallet);
}
