// Who may wear which Mushy skin (issue #64 follow-up): the starter skins are free; every other skin
// is worn only by a player whose connected wallet holds it as a revealed MushySkins token. The
// relay asks the chain (ownedSkins, a bit mask: bit i is skin i of shared/skins.js) once per wallet
// and keeps the answer a minute, so a lobby full of skin changes costs one read per wallet.
import { Contract, JsonRpcProvider } from 'ethers';
import SKINS_ABI from '../contracts/abi/MushySkins.json' with { type: 'json' };
import { SKINS, isSkin, skinOf } from '../shared/skins.js';

/**
 * @param {{ read: ((wallet: string) => Promise<bigint>) | null, ttlMs?: number, now?: () => number, log?: Pick<Console, 'warn'> }} opts
 * `read`: the wallet's ownedSkins mask; null when no MushySkins contract is deployed (then only
 * the starters and the skins granted here are worn).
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
    /** Whether `wallet` (null: none connected) may wear skin `id`. */
    async mayWear(wallet, id) {
      if (!isSkin(id)) return false;
      if (skinOf(id).starter) return true;
      if (!wallet) return false;
      if (granted.get(wallet.toLowerCase())?.has(id)) return true;
      return (await owned(wallet)).has(id);
    },
    /** A skin this relay just saw `wallet` win (revealed): wearable at once. */
    grant(wallet, id) {
      const key = wallet.toLowerCase();
      if (!granted.has(key)) granted.set(key, new Set());
      granted.get(key).add(id);
    },
  };
}

/**
 * One player's skin requests, latest wins: `want(skin, wallet)` resolves to `skin` once the player
 * may wear it, or null when refused or when a later request came in meanwhile (a pick made while the
 * chain read of an earlier one was still out never loses to it). `wallet` may be a promise (a
 * session still being checked); a starter does not wait for it.
 */
export function skinRequests(ownership) {
  let latest = 0;
  return async (skin, wallet) => {
    const n = ++latest;
    const ok = isSkin(skin) && (skinOf(skin).starter || (await ownership.mayWear((await wallet) ?? null, skin)));
    return ok && n === latest ? skin : null;
  };
}

/** The chain read for the deployed MushySkins (shared/skinsContract.js), over a read-only provider. */
export function mushySkinsReader({ address, rpcUrl }) {
  if (!address) return null;
  const skins = new Contract(address, SKINS_ABI, new JsonRpcProvider(rpcUrl, undefined, { staticNetwork: true }));
  return (wallet) => skins.ownedSkins(wallet);
}
