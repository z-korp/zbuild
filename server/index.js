// Game relay: rooms in memory, clients send their own movement (checked, server/movement.js), the server owns
// the game (server/lab.js) and the secret grimoire (server/grimoire.js), and broadcasts
// snapshots at a fixed rate. Clients never receive an ingredient's properties or a potion's
// contents: only potion objects, and an effect once a potion is drunk.
import { WebSocketServer } from 'ws';
import { getAddress, isAddress, zeroAddress } from 'viem';
import { Lab, NIGHT_MS, inventoryOf, stoneTakeFeedback } from './lab.js';
import { INGREDIENTS, EFFECT_MS } from './grimoire.js';
import { grimoireFactory } from './grimoireMode.js';
import { SPAWN, HOME, inAcid } from '../shared/level.js';
import { MovementGuard } from './movement.js';
import { punch } from '../shared/punch.js';
import { GAME_NAME } from '../shared/game.js';
import { Parties } from './party.js';
import { ChainBudget } from './chainBudget.js';
import { verifySession } from './session.js';
import { normalizeCode, isCode } from '../shared/party.js';
import { isSkin, freeSkin } from '../shared/skins.js';
import { normalize } from '../shared/fheTelemetry.js';
import { createSkinRewards, createMockSkinRewards, victorySkinReward } from './skinRewards.js';
import { createVisitLog } from './visitLog.js';

// server/.env (see .env.example) also when the relay runs as plain `node index.js` (the VPS's
// systemd unit); variables already set in the environment win
try {
  process.loadEnvFile(new URL('.env', import.meta.url));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const PORT = Number(process.env.PORT ?? 8790);
const HOST = process.env.HOST ?? '127.0.0.1';
const TICK_HZ = 20;
const MAX_PLAYERS_PER_ROOM = 8;
const MAX_MESSAGE_BYTES = 1024;
const MAX_MESSAGES_PER_SECOND = 60;
/** A player whose moves the relay refuses hears where it keeps them at most this often. */
const CORRECT_MS = 200;
/**
 * A player whose connection drops keeps their seat (character, held item, potions, stone,
 * notebook) this long, so a reload, a closed tab or a network blip lands back in the round. An
 * empty room waits as long before its round is dropped. SEAT_GRACE_MS overrides it (tests).
 */
const SEAT_GRACE_MS = Number(process.env.SEAT_GRACE_MS) > 0 ? Number(process.env.SEAT_GRACE_MS) : 120_000;
/** Length of the night until midnight (ms); NIGHT_MS=60000 for a one-minute test night. */
const NIGHT = Number(process.env.NIGHT_MS) > 0 ? Number(process.env.NIGHT_MS) : NIGHT_MS;
/**
 * Test automation only (tools/qa/portal-quest-captures.mjs): ZF_DEV=1 accepts 'dev' messages and lets
 * 'state' set a player anywhere (no movement check, server/movement.js). Never in production.
 */
const DEV = process.env.ZF_DEV === '1';
/** Movement check on (always, except ZF_DEV without MOVE_CHECK=1: QA of the check with the dev hooks). */
const MOVE_CHECK = !DEV || process.env.MOVE_CHECK === '1';
/** GRIMOIRE_MODE=fhevm: the grimoire is BlindBrewGrimoire.sol on Sepolia; default: local sealed grimoire. */
const makeGrimoire = await grimoireFactory(process.env);
/**
 * Mushy skin rewards (server/skinRewards.js): a MushySkins token per winner of a room won on chain,
 * when the contract is deployed; with ZF_DEV=1 and no chain, a simulated draw for test automation.
 */
const skinRewards = makeGrimoire.chain?.skins
  ? createSkinRewards({ chain: makeGrimoire.chain })
  : DEV && !makeGrimoire.onChain
    ? createMockSkinRewards()
    : null;

/** FHEVM mode: on-chain rooms at once, and on-chain rounds an hour (each spends the relay's wallet). */
const chainBudget = new ChainBudget({
  maxRooms: Number(process.env.MAX_CHAIN_ROOMS) > 0 ? Number(process.env.MAX_CHAIN_ROOMS) : 4,
  perHour: Number(process.env.CHAIN_ROUNDS_PER_HOUR) > 0 ? Number(process.env.CHAIN_ROUNDS_PER_HOUR) : 20,
  perLauncherPerHour: Number(process.env.CHAIN_ROUNDS_PER_LAUNCHER_PER_HOUR) > 0 ? Number(process.env.CHAIN_ROUNDS_PER_LAUNCHER_PER_HOUR) : 4,
});
/**
 * A client's network address, for the per-launcher chain budget. Behind a reverse proxy every
 * client has the proxy's address: TRUST_PROXY=1 takes the last X-Forwarded-For entry instead, the
 * one the proxy itself wrote (Caddy's reverse_proxy replaces the header with the client's address;
 * a proxy that appends would leave a client's own claims before it). Only behind such a proxy, or
 * any client could claim any address.
 */
const clientAddress = (req) =>
  (process.env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim()) || req.socket.remoteAddress || 'unknown';
/** Upper-body actions a player shows others (one-shots, numbered so a repeat replays). */
const ACTS = new Set(['grab', 'pickup', 'throw', 'drink', 'stir', 'punch', 'punchLeft', 'bookOpen', 'bookFlip', 'bookClose']);
const ANIMS = new Set(['idle', 'walk', 'run', 'strafeLeftWalk', 'strafeRightWalk', 'strafeLeft', 'strafeRight', 'jump']);

/**
 * players: the connected players (snapshots, victory); seats: every player of the round by seat
 * token, connected or away; drunk: each drunk potion's effect this round (a returning brewer's
 * notebook); ended: the round's end message while it shows.
 * @typedef {{ players: Map<number, Player>, seats: Map<string, Player>, drunk: Map<number, object>, lab: Lab,
 *   name: string, partyCode: string | null, roundVisit: ReturnType<ReturnType<typeof createVisitLog>['connect']>,
 *   ended: object | null, launched: boolean, launcher?: string, empty?: NodeJS.Timeout }} Room
 * @type {Map<string, Room>}
 */
const rooms = new Map();
const visits = createVisitLog({ playersOnline: () => wss.clients.size });
const socketVisits = new WeakMap();
let nextId = 1;

const roomMode = (room) => room.lab.grimoire.fheRoom().mode;
const roundLog = (room, event, fields = {}) => room.roundVisit.log(event, {
  room: room.name, partyCode: room.partyCode, mode: roomMode(room),
  stoneCount: room.lab.sockets.filter((stone) => stone !== null).length, ...fields,
});

/**
 * @typedef {import('./lab.js').LabPlayer & { ws: import('ws').WebSocket, hue: number, skin: string, yaw: number, pitch: number,
 *   anim: string, act: string | null, actSeq: number, book: boolean, back: boolean, budget: number,
 *   sessionChecked?: boolean, wallet?: string | null, session?: string | null, seat: string,
 *   brewed: { id: number, recipe: string[], note?: { handle: string, contract: string, chainId: number } }[],
 *   away?: NodeJS.Timeout, guard: MovementGuard, correctedAt: number }} Player
 */

const finite = (v, lim = 1e4) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;
const vec3 = (v) => (Array.isArray(v) && v.length === 3 && v.every((x) => finite(x)) ? v : null);

const publicState = (pl) => ({
  id: pl.id,
  name: pl.name,
  hue: pl.hue,
  skin: pl.skin,
  p: pl.p,
  yaw: pl.yaw,
  pitch: pl.pitch,
  anim: pl.anim,
  back: pl.back,
  act: pl.act,
  actSeq: pl.actSeq,
  book: pl.book,
  hand: pl.hand,
  pouch: pl.pouch ?? [],
  stone: pl.stone,
  through: pl.through,
  potions: pl.belt.length,
  fx: pl.fx ? { scale: pl.fx.scale, gravity: pl.fx.gravity, speed: pl.fx.speed } : null,
});

function roomName(url) {
  const m = /^\/room\/([A-Za-z0-9_-]{1,32})$/.exec(new URL(url, 'http://x').pathname);
  return m ? m[1] : 'lobby';
}

/** The seat token a client keeps for its room (`?seat=`), or null: it lets them rejoin it. */
function seatToken(url) {
  const seat = new URL(url, 'http://x').searchParams.get('seat');
  return seat && /^[A-Za-z0-9_-]{16,64}$/.test(seat) ? seat : null;
}

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, exceptId) {
  const data = JSON.stringify(msg);
  for (const pl of room.players.values()) if (pl.id !== exceptId && pl.ws.readyState === pl.ws.OPEN) pl.ws.send(data);
}

const labMessage = (room) => ({ t: 'lab', ...room.lab.public() });

/**
 * FHE telemetry for the HUD (shared/fheTelemetry.js). normalize() keeps only its public fields,
 * so nothing secret leaves the relay even if a grimoire put more in an event.
 */
function fheMessage(event) {
  const ev = normalize({ t: 'fhe', ...event });
  return ev && { t: 'fhe', ...ev };
}
const fheRoomMessage = (room) => fheMessage(room.lab.grimoire.fheRoom());

const spawnPoint = () => [
  +(SPAWN.minX + Math.random() * (SPAWN.maxX - SPAWN.minX)).toFixed(2),
  0,
  +(SPAWN.minZ + Math.random() * (SPAWN.maxZ - SPAWN.minZ)).toFixed(2),
];

/**
 * After a victory: once the chain recorded the win (RoomWon), offer every player a skin. The offer
 * outlives the restart: the room's win stays on chain, and a player may take time to connect a wallet.
 */
async function offerSkins(room, winnerIds) {
  const grimoire = room.lab.grimoire;
  if (!victorySkinReward(skinRewards, grimoire)) return;
  const team = new Set(winnerIds ?? [...room.players.values()].filter((pl) => !pl.bot).map((pl) => pl.id));
  const roomId = skinRewards.mode === 'mock' ? `mock-${Date.now()}` : await grimoire.wonRoom?.().catch(() => null);
  if (room.lab.grimoire !== grimoire) return;
  if (roomId == null) {
    const reward = { mode: skinRewards.mode, stage: 'unavailable' };
    if (room.ended) room.ended.skinReward = reward;
    for (const pl of room.players.values()) if (team.has(pl.id)) send(pl.ws, { t: 'skinUnavailable', ...reward });
    return;
  }
  room.reward = { roomId: String(roomId), team };
  for (const pl of room.players.values()) offerSkin(room, pl);
}

/** The skin offer, to a winner of the room's last won round (again after a rejoin, with any claim state). */
function offerSkin(room, pl) {
  if (!skinRewards || !room.reward?.team.has(pl.id)) return;
  send(pl.ws, { t: 'skinOffer', mode: skinRewards.mode, chainId: skinRewards.chainId, contract: skinRewards.contract, roomId: room.reward.roomId });
  for (const stage of skinRewards.stateOf?.(room.reward.roomId, pl.id) ?? []) send(pl.ws, { t: 'skin', roomId: room.reward.roomId, ...stage });
}

/**
 * A player's private clue for this round (one property of one ingredient, different for each
 * player), sent to them alone. Local grimoire: the clue in clear. FHEVM: only where it is sealed
 * on chain for their session address, which their browser decrypts (Zama user decryption); the
 * relay never learns it. Asked again after a rejoin, it is the same clue. Bots get none.
 */
function giveClue(room, pl) {
  const grimoire = room.lab.grimoire;
  if (pl.bot || room.lab.over) return;
  Promise.resolve(grimoire.clue(pl.seat, pl.name, pl.session ?? null))
    .then((clue) => {
      // Still this round, and still this player's connection
      if (clue && room.lab.grimoire === grimoire && room.players.get(pl.id) === pl) send(pl.ws, { t: 'clue', clue });
    })
    .catch(() => {});
}

function restart(room, visit) {
  room.lab.reset();
  room.roundVisit = visit;
  for (const pl of room.players.values()) socketVisits.get(pl.ws)?.update({ mode: roomMode(room) });
  roundLog(room, 'round_start');
  room.ended = null;
  room.drunk.clear();
  // Away players too: they come back to the new round, not with last round's potions
  for (const pl of room.seats.values()) {
    pl.hand = null;
    pl.pouch = [];
    pl.belt = [];
    pl.stone = null;
    pl.through = false;
    pl.fx = null;
    pl.brewed = [];
    pl.punchAt = -Infinity;
    pl.hitUntil = 0;
    place(pl, spawnPoint(), true);
    if (room.players.has(pl.id)) send(pl.ws, { t: 'restart', spawn: pl.p, commitment: room.lab.grimoire.commitment });
  }
  broadcast(room, fheRoomMessage(room));
  broadcast(room, labMessage(room));
  for (const pl of room.players.values()) giveClue(room, pl);
}

/**
 * The relay puts `pl` at `p` (spawn, home): their next moves count from there. `settle` when the
 * client did not ask for it: the positions it sent before it hears of it are dropped quietly.
 */
function place(pl, p, settle = false) {
  pl.p = [...p];
  pl.guard.reset(pl.p, Date.now(), settle);
}

/**
 * The relay saw `pl` in the acid, or flying over it farther than their leap: back to the
 * clearing, and the stone they carried floats home, as when the client reports the fall itself.
 */
function dunk(room, pl) {
  const stone = room.lab.fall(pl);
  place(pl, HOME, true);
  send(pl.ws, { t: 'moved', p: pl.p, acid: true });
  send(pl.ws, { t: 'inventory', ...inventoryOf(pl) });
  if (stone) broadcast(room, labMessage(room));
}

const cleanName = (v) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 20) : '');

// --- Party lobby (/party): create, join by code, ready, host launch (server/party.js) ---------
const parties = new Parties();
/** @type {Map<number, import('ws').WebSocket>} */
const partySockets = new Map();

/** Each party member's network address (the host's is the launcher of the party's room). */
const partyAddresses = new Map();

/**
 * Whether the party's game will play on chain, or why not: fixed at launch, and told in the lobby
 * before it from the host's place in the budget now, so nobody launches an off-chain round unaware.
 */
function partyChain(party) {
  if (party.chain) return party.chain;
  const refused = makeGrimoire.onChain ? chainBudget.refusal(null, partyAddresses.get(party.host)) : 'the relay runs the local grimoire';
  return refused ? { mode: 'local', reason: refused } : { mode: 'fhevm' };
}

function sendParty(party) {
  if (!party) return;
  const chain = partyChain(party);
  for (const m of party.members) {
    const ws = partySockets.get(m.id);
    if (ws) send(ws, { ...Parties.view(party, m.id), chain });
  }
}

function partyConnection(ws, req, visit) {
  const address = clientAddress(req);
  const id = nextId++;
  partySockets.set(id, ws);
  partyAddresses.set(id, address);
  let budget = 20;
  const refill = setInterval(() => (budget = 20), 1000);
  const partyFields = (party) => ({
    partyCode: party.code, room: party.room, mode: partyChain(party).mode,
    playerName: party.members.find((member) => member.id === id)?.name,
  });
  /** The profile a member shows; the wallet only once its session signature checks out. */
  const profile = async (msg, fallback) => {
    const out = {};
    const name = cleanName(msg.name);
    if (name || fallback) out.name = name || `Alchemist-${String(id).padStart(3, '0')}`;
    if (finite(msg.hue, 10)) out.hue = msg.hue;
    else if (fallback) out.hue = Math.random() * Math.PI * 2;
    if (msg.session !== undefined) {
      const s = await verifySession(msg.session, 'party');
      out.wallet = s ? s.owner ?? s.address : null;
    } else if (fallback) out.wallet = null;
    // Any valid painted skin (shared/skins.js) is unlocked for every player; invalid/unknown ids
    // are ignored so new members keep the party's freeSkin and profile updates keep their current pick.
    if (isSkin(msg.skin)) out.skin = msg.skin;
    return out;
  };

  ws.on('message', async (raw) => {
    if (--budget < 0) return;
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg?.t !== 'party') return;
    try {
      switch (msg.op) {
        case 'create': {
          const prof = await profile(msg, true);
          if (!partySockets.has(id)) return; // disconnected while profile was checked
          const before = parties.of(id);
          const previous = before && partyFields(before);
          const party = parties.create({ id, ...prof });
          if (previous) visit.log('party_leave', previous);
          visit.update(partyFields(party));
          visit.log('party_create');
          if (before && before !== party) sendParty(before);
          sendParty(party);
          break;
        }
        case 'join': {
          const code = normalizeCode(msg.code);
          const prof = isCode(code) ? await profile(msg, true) : null;
          if (!partySockets.has(id)) return;
          const before = parties.of(id);
          const previous = before && partyFields(before);
          const party = prof ? parties.join(code, { id, ...prof }) : 'unknown';
          if (typeof party === 'string') send(ws, { t: 'partyError', reason: party });
          else {
            if (before !== party) {
              if (previous) visit.log('party_leave', previous);
              visit.update(partyFields(party));
              visit.log('party_join');
            }
            if (before && before !== party) sendParty(before);
            sendParty(party);
          }
          break;
        }
        case 'ready':
          sendParty(parties.setReady(id, msg.ready === true));
          break;
        case 'profile': {
          const prof = await profile(msg, false);
          if (!partySockets.has(id)) return;
          const party = parties.update(id, prof);
          if (party) visit.update(partyFields(party));
          sendParty(party);
          break;
        }
        case 'start': {
          const party = parties.start(id);
          if (typeof party === 'string') send(ws, { t: 'partyError', reason: party });
          else if (party) {
            if (!party.chain) {
              party.launcher = address;
              party.chain = partyChain(party);
            }
            sendParty(party);
          }
          break;
        }
      }
    } catch (err) {
      console.error(`[party] message error: ${err?.message ?? err}`);
    }
  });
  ws.on('close', () => {
    clearInterval(refill);
    partySockets.delete(id);
    partyAddresses.delete(id);
    const party = parties.of(id);
    if (party) {
      visit.update(partyFields(party));
      visit.log('party_leave');
    }
    sendParty(parties.leave(id));
  });
}

const wss = new WebSocketServer({ host: HOST, port: PORT, maxPayload: MAX_MESSAGE_BYTES });

wss.on('connection', (ws, req) => {
  const isParty = new URL(req.url ?? '/', 'http://x').pathname === '/party';
  const name = roomName(req.url ?? '/');
  const visit = visits.connect(req, { room: isParty ? null : name });
  socketVisits.set(ws, visit);
  const trackDisconnect = () => ws.once('close', (code) => visit.disconnect(code));
  if (isParty) {
    partyConnection(ws, req, visit);
    trackDisconnect();
    return;
  }
  const newRound = !rooms.has(name);
  if (newRound) {
    // Only a room a party launched may spend the wallet; a direct link plays the local grimoire
    const launch = parties.launchOf(name);
    /** @type {Room} */
    const created = { name, partyCode: launch?.code ?? null, roundVisit: visit, players: new Map(), seats: new Map(), drunk: new Map(), ended: null, launched: !!launch, launcher: launch?.launcher };
    /** Whether this round plays on chain: the room's place under the cap and the hourly budget. */
    const onChain = () => {
      if (!makeGrimoire.onChain) return false;
      if (created.launched && chainBudget.take(name, created.launcher)) return true;
      const why = created.launched ? chainBudget.refusal(name, created.launcher) ?? 'chain budget spent' : 'not launched by a party';
      console.log(`[grimoire] room ${name} plays the local grimoire: ${why}`);
      return false;
    };
    // On-chain progress (room created, potion sealed, decrypting...) reaches every client
    created.lab = new Lab(
      () =>
        makeGrimoire({
          local: !onChain(),
          onChange: () => broadcast(created, labMessage(created)),
          onTelemetry: (event) => {
            const msg = fheMessage(event);
            if (msg) broadcast(created, msg);
          },
          // A mined finalize contradicted an early answer: take the effect or the stone back
          onRevoked: (ev) => {
            const players = [...created.players.values()];
            for (const pl of created.lab.revoke(ev, players)) {
              if (ev.kind === 'drink') send(pl.ws, { t: 'faded' });
              send(pl.ws, { t: 'inventory', ...inventoryOf(pl) });
            }
            broadcast(created, labMessage(created));
          },
        }),
      { nightMs: NIGHT },
    );
    rooms.set(name, created);
  }
  const room = rooms.get(name);
  visit.update({ partyCode: room.partyCode, mode: roomMode(room) });
  clearTimeout(room.empty);
  const seat = seatToken(req.url ?? '/');
  /** A seat of this round: the player rejoins it (a reload, a closed tab, a dropped network). */
  let pl = seat ? room.seats.get(seat) : undefined;
  const resumed = !!pl;
  if (!room.players.has(pl?.id) && room.players.size >= MAX_PLAYERS_PER_ROOM) {
    send(ws, { t: 'full' });
    ws.close(1013, 'room full');
    trackDisconnect();
    return;
  }

  if (pl) {
    clearTimeout(pl.away);
    pl.away = undefined;
    // Same seat from a new connection: the old one (a dead network, a duplicated tab) gives way
    if (pl.ws !== ws && pl.ws.readyState <= pl.ws.OPEN) pl.ws.close(4000, 'seat taken over');
    pl.ws = ws;
    pl.budget = MAX_MESSAGES_PER_SECOND;
    if (pl.fx && pl.fx.until <= Date.now()) pl.fx = null;
    place(pl, pl.p); // the new connection starts where the seat stood (its welcome spawn)
  } else {
    const spawn = spawnPoint();
    /** @type {Player} */
    const fresh = {
      id: nextId++,
      ws,
      seat: seat ?? `anon-${nextId}`,
      name: `Alchemist-${String(nextId).padStart(3, '0')}`,
      hue: Math.random() * Math.PI * 2,
      skin: freeSkin([...room.players.values()].map((p) => p.skin)), // until the hello names the lobby's pick
      p: spawn,
      yaw: 0,
      pitch: 0,
      anim: 'idle',
      back: false,
      act: null,
      actSeq: 0,
      book: false,
      hand: null,
      pouch: [],
      belt: [],
      stone: null,
      through: false,
      fx: null,
      brewed: [],
      budget: MAX_MESSAGES_PER_SECOND,
      guard: new MovementGuard(spawn, Date.now()),
      correctedAt: 0,
    };
    pl = fresh;
    room.seats.set(pl.seat, pl);
  }
  const me = pl;
  room.players.set(me.id, me);
  visit.update({ playerName: me.name });
  // The browser's hello supplies its chosen name. Peers that never say hello still get a join.
  let joined = false;
  const logJoin = () => {
    if (joined) return;
    joined = true;
    clearTimeout(joinTimer);
    visit.log('room_join');
  };
  const joinTimer = setTimeout(logJoin, 1000);
  if (newRound) roundLog(room, 'round_start');
  const now = Date.now();
  send(ws, {
    t: 'welcome',
    id: me.id,
    room: name,
    spawn: me.p,
    ingredients: INGREDIENTS,
    effectMs: EFFECT_MS,
    players: [...room.players.values()].filter((o) => o !== me).map(publicState),
    // Back in their seat: where they stood, what they carried, what their notebook held
    ...(resumed && {
      resumed: true,
      you: {
        yaw: me.yaw,
        pitch: me.pitch,
        ...inventoryOf(me),
        through: me.through,
        fx: me.fx && { scale: me.fx.scale, gravity: me.fx.gravity, speed: me.fx.speed, ms: me.fx.until - now },
        brewed: me.brewed,
        drunk: me.brewed.filter((b) => room.drunk.has(b.id)).map((b) => ({ potion: b.id, effect: room.drunk.get(b.id) })),
      },
    }),
  });
  send(ws, fheRoomMessage(room));
  send(ws, labMessage(room));
  // Back during the end of a round: the end screen it missed (the next round follows as usual)
  if (room.ended) send(ws, { ...room.ended, skinReward: room.endedWinners?.has(me.id) ? room.ended.skinReward : null });
  if (resumed) offerSkin(room, me); // a winner who reloads keeps their skin offer
  broadcast(room, { t: 'join', player: publicState(me) }, me.id);

  const changed = () => broadcast(room, labMessage(room));
  const inventory = () => send(me.ws, { t: 'inventory', ...inventoryOf(me) });
  const slot = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

  ws.on('message', (raw) => {
    if (me.ws !== ws) return; // a connection that gave its seat away
    const pl = me;
    if (--pl.budget < 0) return; // flood: drop until the budget refills
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const lab = room.lab;
    switch (msg?.t) {
      case 'state': {
        const p = vec3(msg.p);
        // Test automation (ZF_DEV) puts players anywhere at once; nobody else does (issue #80)
        if (p && !MOVE_CHECK) place(pl, p);
        else if (p) {
          // Where the client says it is, checked against what its body could do
          const now = Date.now();
          const moved = pl.guard.move(p, pl.fx, now);
          // 'settling': a position sent before the client heard the relay moved it
          if (moved.verdict === 'acid') {
            dunk(room, pl);
            break;
          }
          pl.p = moved.p;
          if (moved.verdict !== 'ok' && moved.verdict !== 'settling' && now - pl.correctedAt >= CORRECT_MS) {
            pl.correctedAt = now;
            send(ws, { t: 'moved', p: pl.p });
            console.log('[play]', JSON.stringify({ event: 'moved', room: name, player: pl.id, reason: moved.verdict, p: pl.p }));
          }
        }
        if (finite(msg.yaw, 100)) pl.yaw = msg.yaw;
        if (finite(msg.pitch, 10)) pl.pitch = msg.pitch;
        if (ANIMS.has(msg.anim)) pl.anim = msg.anim;
        if (typeof msg.back === 'boolean') pl.back = msg.back;
        if (ACTS.has(msg.act) && Number.isInteger(msg.actSeq) && msg.actSeq >= 0) {
          pl.act = msg.act;
          pl.actSeq = msg.actSeq;
        }
        if (typeof msg.book === 'boolean') pl.book = msg.book;
        break;
      }
      case 'punch': {
        if (room.ended) break;
        const now = Date.now();
        const hit = punch(pl, [...room.players.values()].filter((p) => p.ws?.readyState === 1), msg.dir, now);
        if (hit) {
          room.players.get(hit.to).guard.grantKnockback(hit, now);
          broadcast(room, hit);
        }
        break;
      }
      case 'take':
        if (Number.isInteger(msg.i) && lab.take(pl, msg.i)) {
          inventory();
          changed();
        }
        break;
      case 'pour': {
        const poured = lab.pour(pl);
        // A brew in progress locks the cauldron: the pourer keeps the ingredient and is told why
        if (poured === 'busy') send(ws, { t: 'busy' });
        else if (poured) {
          inventory();
          changed();
        }
        break;
      }
      case 'empty':
        if (lab.empty(pl)) changed();
        break;
      case 'brew': {
        const brewed = lab.brew(pl);
        if (brewed) {
          // Only the brewer learns which potion came from which recipe: their private notebook
          send(ws, { t: 'brewed', ...brewed });
          pl.brewed.push(brewed);
          // FHEVM: once sealed, where the brewer's private tasting note is. The relay only knows its
          // handle: the brewer's browser decrypts it with its session key (Zama user decryption).
          const grimoire = lab.grimoire;
          Promise.resolve(grimoire.tastingNote?.(lab.potions.get(brewed.id)?.handle))
            .then((note) => {
              if (!note || room.lab.grimoire !== grimoire || room.players.get(pl.id) !== pl) return;
              brewed.note = note;
              send(pl.ws, { t: 'note', potion: brewed.id, note });
            })
            .catch(() => {});
          broadcast(room, { t: 'brewing', by: pl.name });
          changed();
        }
        break;
      }
      case 'pick':
        if (Number.isInteger(msg.id) && lab.pick(pl, msg.id)) {
          inventory();
          changed();
        }
        break;
      case 'discard':
        // The ingredient stays on the ground where it was put down, for anyone to pick up
        if (lab.discard(pl, vec3(msg.p) ?? pl.p)) {
          inventory();
          changed();
        }
        break;
      case 'gather':
        if (Number.isInteger(msg.id) && lab.gather(pl, msg.id)) {
          inventory();
          changed();
        }
        break;
      case 'drop':
        if (lab.drop(pl, vec3(msg.p) ?? pl.p, slot(msg.slot))) {
          inventory();
          changed();
        }
        break;
      case 'drink': {
        // Drink it yourself, or throw it at a teammate (target id) who drinks it on impact
        // The potion leaves the satchel at once; its effect comes when the grimoire decrypts it
        const target = msg.target === undefined ? pl : room.players.get(msg.target);
        if (!target) break;
        const grimoire = lab.grimoire;
        const before = pl.belt.length;
        const drinking = lab.drink(pl, target, slot(msg.slot));
        if (pl.belt.length === before) break;
        inventory();
        // 'drinking' starts the "taking effect" build-up on every client at once (the FHEVM
        // grimoire answers after the drink tx and the KMS); 'drank' lands it, 'fizzled' fades it
        broadcast(room, { t: 'drinking', by: pl.id, target: target.id });
        changed();
        drinking.then((result) => {
          if (room.lab.grimoire !== grimoire) return; // the room restarted meanwhile
          if (result) room.drunk.set(result.id, result.effect);
          if (result) broadcast(room, { t: 'drank', by: pl.id, target: target.id, potion: result.id, effect: result.effect });
          if (result) console.log('[play]', JSON.stringify({ event: 'drank', room: name, player: target.id, scale: target.fx?.scale, gravity: target.fx?.gravity, speed: target.fx?.speed, until: target.fx?.until }));
          else broadcast(room, { t: 'fizzled', by: pl.id, target: target.id }); // the chain could not decrypt it
          changed();
        });
        break;
      }
      case 'takeStone': {
        // The public stone rule on the taker's proven effect; in FHEVM mode the relay then records
        // the stone on chain (openStone), where the contract checks the rule again
        if (!Number.isInteger(msg.id)) break;
        const grimoire = lab.grimoire;
        const attempt = { p: pl.p, scale: pl.fx?.scale ?? 1, until: pl.fx?.until ?? null, ingredients: Number(!!pl.hand) + (pl.pouch?.length ?? 0), sockets: lab.sockets.filter((s) => s !== null).length };
        lab.takeStone(pl, msg.id).then((took) => {
          if (room.lab.grimoire !== grimoire) return; // the room restarted meanwhile
          const feedback = stoneTakeFeedback(pl, lab.stones[msg.id], took);
          console.log('[play]', JSON.stringify({ event: 'takeStone', room: name, player: pl.id, stone: msg.id, result: took === true ? 'taken' : feedback.reason, ...attempt }));
          if (feedback) send(pl.ws, feedback);
          else {
            inventory();
            changed();
          }
        });
        break;
      }
      case 'placeStone':
        if (lab.placeStone(pl)) {
          inventory();
          changed();
          broadcast(room, { t: 'socketed', by: pl.name, count: lab.sockets.filter((s) => s !== null).length, open: lab.portalOpen });
        }
        break;
      case 'dropStone':
        if (lab.dropStone(pl, vec3(msg.p))) {
          inventory();
          changed();
        }
        break;
      case 'throwStone':
        // Stone flight is independent of the thrower's validated movement.
        if (lab.throwStone(pl, vec3(msg.aim))) {
          inventory();
          changed();
        }
        break;
      case 'fell':
        // The client saw its player land in the acid and sent them back to the clearing
        place(pl, HOME);
        if (lab.fall(pl)) {
          inventory();
          changed();
        }
        break;
      case 'home':
        // Back to the clearing on the player's own: a carried stone stays where they stood
        if (lab.goHome(pl)) {
          inventory();
          changed();
        }
        place(pl, HOME);
        break;
      case 'dev': {
        if (!DEV) break;
        const fx = msg.fx;
        if (fx && finite(fx.scale, 3) && finite(fx.gravity, 3) && finite(fx.speed, 3)) {
          const effect = { scale: fx.scale, gravity: fx.gravity, speed: fx.speed, backfire: false };
          if (finite(msg.delayMs, 60_000)) {
            // Rehearse a slow (FHEVM-like) drink: everyone sees the build-up, then the effect lands
            broadcast(room, { t: 'drinking', by: pl.id, target: pl.id });
            setTimeout(() => {
              pl.fx = { ...effect, until: Date.now() + EFFECT_MS };
              broadcast(room, { t: 'drank', by: pl.id, target: pl.id, potion: -1, effect });
            }, Math.max(0, msg.delayMs));
          } else {
            pl.fx = { ...effect, until: Date.now() + EFFECT_MS };
            send(ws, { t: 'drank', by: pl.id, target: pl.id, potion: -1, effect });
          }
        }
        if (finite(msg.sealMs, 60_000)) {
          // Rehearse a slow (FHEVM-like) seal: new brews stay not ready for sealMs (brew loader)
          const g = lab.grimoire;
          const mix = g.mix.bind(g);
          const readyAt = new Map();
          g.mix = (...args) => {
            const handle = mix(...args);
            readyAt.set(handle, Date.now() + msg.sealMs);
            setTimeout(() => changed(), msg.sealMs + 10);
            return handle;
          };
          g.ready = (handle) => Date.now() >= (readyAt.get(handle) ?? 0);
        }
        if (msg.openPortal === true) {
          // Skip the stone quest (tools/qa/skin-nft-captures.mjs): every socket holds its stone
          lab.sockets = lab.sockets.map((_, i) => i);
          changed();
        }
        if (finite(msg.nightMs, 1e8) && msg.nightMs >= 5000) {
          lab.setNightLength(msg.nightMs);
          changed();
        }
        if (finite(msg.nightLeft, 1e8)) {
          lab.midnightAt = Date.now() + msg.nightLeft;
          changed();
        }
        break;
      }
      case 'hello':
        if (typeof msg.name === 'string') pl.name = cleanName(msg.name) || pl.name;
        visit.update({ playerName: pl.name });
        logJoin();
        // Session wallet (shared/session.js): checked here; the FHEVM relayer (issue #4) acts for it
        if (msg.bot === true) pl.bot = true; // demo bot (?bots=N): never needed for the victory
        if (msg.session !== undefined && !pl.sessionChecked) {
          pl.sessionChecked = true;
          pl.walletChecked = verifySession(msg.session, name).then((s) => {
            pl.wallet = s ? s.owner ?? s.address : null;
            // The session key itself: the only address granted this player's tasting notes and clue
            pl.session = s?.address ?? null;
            giveClue(room, pl);
          });
        } else giveClue(room, pl);
        if (finite(msg.hue, 10)) pl.hue = msg.hue;
        // Every valid painted skin is unlocked for all players; unknown ids keep the room's freeSkin.
        if (isSkin(msg.skin)) pl.skin = msg.skin;
        broadcast(room, { t: 'join', player: publicState(pl) }, pl.id);
        break;
      case 'claimSkin': {
        // A winner names the wallet that receives their skin: either the session's signed owner
        // (EIP-712 SessionGrant) or, when playing in a browser with no wallet extension, a pasted
        // non-zero EVM address (`to`) backed by their verified room session. The ephemeral burner
        // session key itself is always refused. One claim per winning player (pl.id).
        const reward = room.reward;
        if (!skinRewards || !reward?.team.has(pl.id)) break;
        verifySession(msg.session, name).then((s) => {
          if (!s) return send(pl.ws, { t: 'skin', stage: 'failed', reason: 'Session could not be verified. Reload and try again.' });
          let recipient = s.owner ? getAddress(s.owner) : null;
          if (!recipient && typeof msg.to === 'string') {
            const raw = msg.to.trim();
            if (!isAddress(raw)) return send(pl.ws, { t: 'skin', stage: 'failed', reason: 'Enter a valid 0x Ethereum address.' });
            const parsed = getAddress(raw);
            if (parsed === zeroAddress || parsed.toLowerCase() === s.address.toLowerCase())
              return send(pl.ws, { t: 'skin', stage: 'failed', reason: 'Enter a personal wallet address (not the burner or zero address).' });
            recipient = parsed;
          }
          if (!recipient) return send(pl.ws, { t: 'skin', stage: 'failed', reason: 'Connect a wallet or enter a 0x address to receive your skin.' });
          skinRewards
            .claim(reward.roomId, pl.id, recipient, (stage) => {
              send(pl.ws, { t: 'skin', roomId: reward.roomId, ...stage });
            })
            .catch((err) => {
              console.error(`[skins] claim of ${recipient} for room ${reward.roomId} failed: ${err?.shortMessage ?? err?.message ?? err}`);
              send(pl.ws, { t: 'skin', roomId: reward.roomId, stage: 'failed', reason: 'The NFT reward could not be completed. Retry to resume; an existing mint is kept.' });
            });
        });
        break;
      }
      case 'chat': {
        const text = typeof msg.text === 'string' ? msg.text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 140) : '';
        if (text) broadcast(room, { t: 'chat', name: pl.name, text });
        break;
      }
      case 'again':
        // Play again: the next night (and, on chain, its createRoom) only when a player asks for
        // it, once the grimoire is revealed; an idle end screen stays and spends nothing
        if (room.ended && !room.ended.revealing) restart(room, visit);
        break;
    }
  });

  ws.on('close', () => {
    logJoin();
    visit.log('room_leave');
    if (me.ws !== ws) return; // its seat moved to a newer connection
    room.players.delete(me.id);
    broadcast(room, { t: 'leave', id: me.id });
    // The seat waits for its player: what they carry stays theirs, unless they never come back
    const vacate = () => {
      room.seats.delete(me.seat);
      room.lab.release(me);
      changed();
    };
    if (me.seat.startsWith('anon-')) vacate();
    else me.away = setTimeout(vacate, SEAT_GRACE_MS);
    if (room.players.size === 0) room.empty = setTimeout(() => dropRoom(name, room), SEAT_GRACE_MS);
  });
  trackDisconnect();
});

/** Nobody came back to an empty room: its round ends here. */
function dropRoom(name, room) {
  if (rooms.get(name) !== room || room.players.size) return;
  if (!room.ended) roundLog(room, 'round_end', { outcome: 'abandoned' });
  for (const pl of room.seats.values()) clearTimeout(pl.away);
  // An abandoned round is revealed all the same: dropping a room never hides its grimoire
  // (the contract's reveal timeout is the backstop if this relay dies first)
  Promise.resolve(room.lab.grimoire.reveal()).catch(() => {});
  rooms.delete(name);
  chainBudget.release(name);
}

setInterval(() => {
  const now = Date.now();
  for (const [name, room] of rooms) {
    const players = [...room.players.values()];
    const landed = room.lab.stepStones(now);
    if (landed.length) {
      broadcast(room, labMessage(room));
      for (const event of landed) broadcast(room, { t: 'stoneLanded', ...event });
    }
    const unlocked = room.lab.brewSettled(now); // the cauldron takes ingredients again
    if (room.lab.regrow(now) || unlocked) broadcast(room, labMessage(room));
    for (const pl of room.lab.expire(players, now)) {
      send(pl.ws, { t: 'faded' });
      console.log('[play]', JSON.stringify({ event: 'faded', room: name, player: pl.id, p: pl.p }));
    }
    for (const pl of players) {
      // Missed 'fell': a stone never crosses the acid in a player's hands (the movement check
      // catches the cheats; this keeps the rule however the player got there)
      if (pl.stone != null && inAcid(pl.p)) dunk(room, pl);
    }
    const team = players.filter((pl) => !pl.bot);
    const wasThrough = new Set(team.filter((pl) => pl.through).map((pl) => pl.id));
    const victory = room.lab.checkVictory(team, now);
    for (const pl of team) if (pl.through && !wasThrough.has(pl.id)) broadcast(room, { t: 'through', id: pl.id, name: pl.name });
    const midnight = victory ? null : room.lab.checkMidnight(now);
    const end = victory ? { t: 'victory', ...victory } : midnight ? { t: 'midnight', ...midnight, grabbed: players.map((pl) => pl.id) } : null;
    if (end) {
      roundLog(room, 'round_end', { outcome: victory ? 'win' : 'midnight' });
      // Announce the reward immediately, then confirm RoomWon independently of the grimoire reveal.
      const ended = { ...end, team: team.map((pl) => pl.name), skinReward: victory ? victorySkinReward(skinRewards, room.lab.grimoire) : null };
      const winnerIds = victory ? team.map((pl) => pl.id) : null;
      room.endedWinners = new Set(winnerIds ?? []);
      if (typeof end.reveal?.then === 'function') {
        // FHEVM mode: the end shows at once; the reveal follows once its public decryption is
        // proven on chain (null if the chain failed)
        const grimoire = room.lab.grimoire;
        room.ended = { ...ended, reveal: null, revealing: true };
        broadcast(room, room.ended);
        end.reveal.then(
          (reveal) => reveal,
          () => null,
        ).then((reveal) => {
          if (room.lab.grimoire !== grimoire) return;
          if (room.ended?.revealing) room.ended = { ...room.ended, reveal, revealing: false };
          broadcast(room, { t: 'revealed', reveal });
        });
      } else {
        room.ended = ended;
        broadcast(room, room.ended);
      }
      if (victory) offerSkins(room, winnerIds);
    }
    broadcast(room, { t: 'snap', night: room.lab.nightLeft(now), players: players.map(publicState) });
    for (const pl of players) pl.budget = Math.min(pl.budget + MAX_MESSAGES_PER_SECOND / TICK_HZ, MAX_MESSAGES_PER_SECOND);
  }
}, 1000 / TICK_HZ);

console.log(`${GAME_NAME} relay on ws://${HOST}:${PORT}${DEV ? ' (ZF_DEV test hooks on)' : ''}`);
// Startup summary for the deploy check (journalctl): the grimoire mode and whether skins are minted
console.log(`[grimoire] mode ${makeGrimoire.onChain ? `fhevm, contract ${makeGrimoire.chain.address}` : 'local'}`);
console.log(`[skins] rewards ${skinRewards ? (skinRewards.mode === 'mock' ? 'mock (ZF_DEV)' : `on, MushySkins ${makeGrimoire.chain.skins.address}`) : 'off'}`);
