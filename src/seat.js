// A player's seat in a relay room: a random token the relay keys their character on
// (server/index.js), so a reload, a closed tab or a dropped network puts them back in the round
// with what they carried.
//
// The tab keeps its token in sessionStorage (a reload) and in localStorage (a closed tab, reopened
// from the same link). A tab still in the room refreshes `aliveAt` in localStorage, so a second tab
// of the same browser opening the room takes a seat of its own instead of the first tab's.

const PREFIX = 'blindbrew-seat:';
const ALIVE_MS = 2000;
/** A localStorage seat whose tab refreshed it this recently is still in use. */
const IN_USE_MS = 3 * ALIVE_MS;
/** Seats older than this are forgotten (the relay forgets them much sooner). */
const FORGET_MS = 24 * 60 * 60_000;

const storage = (kind) => {
  try {
    return kind === 'session' ? sessionStorage : localStorage;
  } catch {
    return null;
  }
};

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
}

function readSaved(room, now) {
  try {
    const saved = JSON.parse(storage('local')?.getItem(PREFIX + room) ?? 'null');
    if (saved && typeof saved.token === 'string' && now - saved.aliveAt > IN_USE_MS) return saved.token;
  } catch {}
  return null;
}

function forgetOld(now) {
  const local = storage('local');
  if (!local) return;
  for (let i = local.length - 1; i >= 0; i--) {
    const key = local.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      if (now - JSON.parse(local.getItem(key)).aliveAt > FORGET_MS) local.removeItem(key);
    } catch {
      local.removeItem(key);
    }
  }
}

/**
 * This tab's seat token for `room`, kept alive until `release()`.
 * @returns {{ token: string, release: () => void }}
 */
export function takeSeat(room, now = Date.now()) {
  forgetOld(now);
  const token = storage('session')?.getItem(PREFIX + room) || readSaved(room, now) || newToken();
  const touch = (aliveAt = Date.now()) => {
    try {
      storage('session')?.setItem(PREFIX + room, token);
      storage('local')?.setItem(PREFIX + room, JSON.stringify({ token, aliveAt }));
    } catch {}
  };
  touch();
  const timer = setInterval(touch, ALIVE_MS);
  // Closing or reloading the tab frees the seat at once for this browser's next visit
  const free = () => touch(Date.now() - IN_USE_MS - 1);
  addEventListener('pagehide', free);
  return {
    token,
    release: () => {
      clearInterval(timer);
      removeEventListener('pagehide', free);
      free();
    },
  };
}

/**
 * The address a game tab shows, so a reload or a reopened tab finds its round: the game room
 * always (it outlives the lobby and a relay restart, where the party code is gone), and the party
 * code when there is one (for the player's eyes). Lobby/mode switches (?web3, ?lobby, ?offline) go:
 * the room leads straight back into the game. Other parameters (?bots, ?clock) stay.
 * @param {string} href current location
 * @param {string} room game room
 * @param {string | null} [code] party code, if the round came from a party
 */
export function gameHref(href, room, code = null) {
  const url = new URL(href);
  for (const k of ['web3', 'lobby', 'offline', 'party', 'room']) url.searchParams.delete(k);
  if (code) url.searchParams.set('party', code);
  url.searchParams.set('room', room);
  return url.href;
}
