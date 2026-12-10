// Check a player's session handshake (shared/session.js): the session key signed this room, and
// the wallet that vouches for it (if any) signed the grant. Returns the identity to show others,
// or null when anything is off (the player then plays as an anonymous guest).
import { verifyMessage, verifyTypedData, isAddress, isHex } from 'viem';
import { helloMessage, grantTypedData, SESSION_TTL_S } from '../shared/session.js';

const sig65 = (v) => isHex(v) && v.length === 132;

/**
 * @param {unknown} session the `session` field of a hello / party message
 * @param {string} room the room it must be signed for
 * @returns {Promise<{ address: string, owner: string | null } | null>}
 */
export async function verifySession(session, room, now = Math.floor(Date.now() / 1000)) {
  if (!session || typeof session !== 'object') return null;
  const { address, issued, sig, owner, expires, grant } = /** @type {any} */ (session);
  if (!isAddress(address) || !Number.isSafeInteger(issued) || !sig65(sig)) return null;
  if (issued > now + 60 || now - issued > SESSION_TTL_S) return null;
  try {
    if (!(await verifyMessage({ address, message: helloMessage({ room, address, issued }), signature: sig }))) return null;
    if (owner === undefined) return { address, owner: null };
    if (!isAddress(owner) || !Number.isSafeInteger(expires) || expires < now || !sig65(grant)) return null;
    const ok = await verifyTypedData({ address: owner, ...grantTypedData({ session: address, expires }), signature: grant });
    return ok ? { address, owner } : null;
  } catch {
    return null;
  }
}
