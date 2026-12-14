import { normalizeCode, isCode } from '../shared/party.js';

const isFalsyFlag = (v) => v === '0' || v === 'false';

/**
 * Resolve the startup mode from URL query parameters.
 *
 * Default (`/`) opens the Web3 / on-chain party lobby.
 * - `?room=<id>` joins that relay room directly (rejoin links, dev/QA tools).
 * - `?party=<code>` opens the party lobby and auto-joins that party.
 * - `?offline=1` (or `?offline` without `0`/`false`) or `?web3=0` (`?web3=false`) opens
 *   the local in-browser offline solo title screen.
 * - `?web3=1` and `?lobby=1` remain supported aliases for the default Web3 party lobby.
 *
 * @param {string | URLSearchParams} search
 * @returns {{ mode: 'room' | 'web3' | 'offline', room: string | null, partyCode: string }}
 */
export function parseLaunchMode(search = '') {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(search);
  const room = params.get('room') || null;
  const rawParty = normalizeCode(params.get('party') ?? '');
  const partyCode = isCode(rawParty) ? rawParty : '';

  if (room) return { mode: 'room', room, partyCode };
  if (partyCode) return { mode: 'web3', room: null, partyCode };

  const offlineParam = params.get('offline');
  const web3Param = params.get('web3');
  const wantOffline = (offlineParam !== null && !isFalsyFlag(offlineParam.toLowerCase())) || (web3Param !== null && isFalsyFlag(web3Param.toLowerCase()));

  if (wantOffline) return { mode: 'offline', room: null, partyCode: '' };
  return { mode: 'web3', room: null, partyCode: '' };
}
