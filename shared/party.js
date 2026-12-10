// Party lobby protocol, over the relay's `/party` WebSocket (server/index.js, server/party.js).
//
// client -> relay   { t: 'party', op: 'create', name, hue, session }
//                   { t: 'party', op: 'join', code, name, hue, session }
//                   { t: 'party', op: 'ready', ready }        member toggles ready
//                   { t: 'party', op: 'start' }               host launches the game
//                   { t: 'party', op: 'profile', name?, hue?, session? }   rename / wallet connected
// relay -> client   { t: 'party', code, you, host, members: [{ id, name, hue, ready, wallet }], room }
//                   room is null in the lobby, the game room once the host launched: every
//                   member then connects to /room/<room> (and so does anyone joining later).
//                   { t: 'partyError', reason: 'unknown' | 'full' | 'not-host' | 'not-ready' }
//
// wallet is the address a verified session shows (its owner's wallet, else the session key).

/** Invite codes: 5 characters, no 0/O/1/I/L to misread. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
export const MAX_PARTY = 8;

export const normalizeCode = (code) => (typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
export const isCode = (code) => code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c));
