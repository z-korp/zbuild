// zfusion multiplayer relay: rooms in memory, clients send their own state, the server
// broadcasts snapshots of everyone at a fixed rate. No persistence, no physics authority.
import { WebSocketServer } from 'ws';
import { Loot, ATTRIBUTES, SHIP, ROUND_MS } from './loot.js';
import { Monster } from './monster.js';

const PORT = Number(process.env.PORT ?? 8790);
const HOST = process.env.HOST ?? '127.0.0.1';
const TICK_HZ = 20;
const MAX_PLAYERS_PER_ROOM = 16;
const MAX_MESSAGE_BYTES = 1024;
const MAX_MESSAGES_PER_SECOND = 60;
const ITEMS = new Set(['flashlight', 'scanner']);
const ANIMS = new Set(['idle', 'walk', 'run', 'strafeLeftWalk', 'strafeRightWalk', 'strafeLeft', 'strafeRight']);

/** @type {Map<string, { players: Map<number, Player>, loot: Loot, monster: Monster }>} */
const rooms = new Map();
let nextId = 1;

/**
 * @typedef {{ id: number, ws: import('ws').WebSocket, name: string, hue: number,
 *   p: number[], yaw: number, pitch: number, item: string, light: boolean, anim: string, back: boolean,
 *   role: string, budget: number }} Player
 */

const finite = (v, lim = 1e4) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;
const publicState = (pl) => ({
  id: pl.id,
  name: pl.name,
  hue: pl.hue,
  p: pl.p,
  yaw: pl.yaw,
  pitch: pl.pitch,
  item: pl.item,
  light: pl.light,
  anim: pl.anim,
  back: pl.back,
  role: pl.role,
});

function roomName(url) {
  const m = /^\/room\/([A-Za-z0-9_-]{1,32})$/.exec(new URL(url, 'http://x').pathname);
  return m ? m[1] : 'lobby';
}

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, exceptId) {
  const data = JSON.stringify(msg);
  for (const pl of room.players.values()) if (pl.id !== exceptId && pl.ws.readyState === pl.ws.OPEN) pl.ws.send(data);
}

const lootMessage = (room) => ({
  t: 'loot',
  round: room.loot.round,
  seed: room.loot.seed, // facility layout (shared/maze.js)
  quota: room.loot.quota,
  bank: room.loot.bank,
  endsIn: room.loot.endsAt - Date.now(), // relative: client clocks aren't synced
  roundMs: ROUND_MS,
  items: room.loot.public(),
});

/** Somewhere inside the ship, so everyone starts (and respawns) at the cargo zone. */
const shipSpawn = () => [
  +(SHIP.minX + 1 + Math.random() * (SHIP.maxX - SHIP.minX - 2)).toFixed(2),
  0.25, // hold floor
  +(SHIP.minZ + 1 + Math.random() * (SHIP.maxZ - SHIP.minZ - 2)).toFixed(2),
];

function endRound(room, by) {
  broadcast(room, { t: 'sold', by, ...room.loot.sell() });
  room.monster.setMaze(room.loot.maze);
  for (const pl of room.players.values()) pl.scanned?.clear(); // item ids are reused next round
  broadcast(room, lootMessage(room));
}

/** Give a new player the scanner attribute the fewest teammates already read. */
function pickRole(room) {
  const counts = Object.fromEntries(ATTRIBUTES.map((a) => [a, 0]));
  for (const pl of room.players.values()) counts[pl.role] += 1;
  return ATTRIBUTES.reduce((best, a) => (counts[a] < counts[best] ? a : best), ATTRIBUTES[0]);
}

const inShip = ([x, , z]) => x > SHIP.minX && x < SHIP.maxX && z > SHIP.minZ && z < SHIP.maxZ;

const wss = new WebSocketServer({ host: HOST, port: PORT, maxPayload: MAX_MESSAGE_BYTES });

wss.on('connection', (ws, req) => {
  const name = roomName(req.url ?? '/');
  if (!rooms.has(name)) {
    const loot = new Loot();
    rooms.set(name, { players: new Map(), loot, monster: new Monster(SHIP, loot.maze) });
  }
  const room = rooms.get(name);
  if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
    send(ws, { t: 'full' });
    ws.close(1013, 'room full');
    return;
  }

  /** @type {Player} */
  const pl = {
    id: nextId++,
    ws,
    name: `Alien-${String(nextId).padStart(3, '0')}`,
    hue: Math.random() * Math.PI * 2,
    p: shipSpawn(),
    yaw: 0,
    pitch: 0,
    item: 'flashlight',
    light: false,
    anim: 'idle',
    back: false,
    role: pickRole(room),
    budget: MAX_MESSAGES_PER_SECOND,
  };
  room.players.set(pl.id, pl);
  send(ws, {
    t: 'welcome',
    id: pl.id,
    room: name,
    role: pl.role,
    spawn: pl.p,
    players: [...room.players.values()].filter((o) => o !== pl).map(publicState),
  });
  send(ws, lootMessage(room));
  broadcast(room, { t: 'join', player: publicState(pl) }, pl.id);

  ws.on('message', (raw) => {
    if (--pl.budget < 0) return; // flood: drop until the budget refills
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg?.t === 'state') {
      if (Array.isArray(msg.p) && msg.p.length === 3 && msg.p.every((v) => finite(v))) pl.p = msg.p;
      if (finite(msg.yaw, 100)) pl.yaw = msg.yaw;
      if (finite(msg.pitch, 10)) pl.pitch = msg.pitch;
      if (ITEMS.has(msg.item)) pl.item = msg.item;
      if (typeof msg.light === 'boolean') pl.light = msg.light;
      if (ANIMS.has(msg.anim)) pl.anim = msg.anim;
      if (typeof msg.back === 'boolean') pl.back = msg.back;
    } else if (msg?.t === 'scan') {
      // Everyone sees the effect; only the scanning player learns the range (its own attribute)
      if (typeof msg.target === 'string' && /^(prop|npc|player|item|monster):\d{1,5}$/.test(msg.target)) {
        broadcast(room, { t: 'scan', from: pl.id, target: msg.target }, pl.id);
        const [kind, id] = msg.target.split(':');
        const result = kind === 'item' ? room.loot.scan(Number(id), pl.role) : null;
        if (result) {
          (pl.scanned ??= new Set()).add(Number(id));
          send(ws, { t: 'scanResult', target: msg.target, ...result });
        }
      }
    } else if (msg?.t === 'tag') {
      // Only items this player has actually scanned can be tagged
      if (Number.isInteger(msg.id) && pl.scanned?.has(msg.id) && room.loot.tag(pl, msg.id)) broadcast(room, lootMessage(room));
    } else if (msg?.t === 'grab') {
      if (Number.isInteger(msg.id) && room.loot.grab(pl, msg.id)) broadcast(room, lootMessage(room));
    } else if (msg?.t === 'drop') {
      const p = Array.isArray(msg.p) && msg.p.length === 3 && msg.p.every((v) => finite(v)) ? msg.p : pl.p;
      if (room.loot.drop(pl, p)) broadcast(room, lootMessage(room));
    } else if (msg?.t === 'sell') {
      if (inShip(pl.p)) endRound(room, pl.name);
    } else if (msg?.t === 'quota') {
      // The ship terminal: a yes/no on "cargo >= quota" without revealing the cargo's value
      if (inShip(pl.p)) broadcast(room, { t: 'quota', by: pl.name, met: room.loot.quotaMet(), quota: room.loot.quota });
    } else if (msg?.t === 'hello') {
      if (typeof msg.name === 'string') pl.name = msg.name.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 20) || pl.name;
      if (finite(msg.hue, 10)) pl.hue = msg.hue;
      broadcast(room, { t: 'join', player: publicState(pl) }, pl.id);
      send(ws, { t: 'you', name: pl.name });
    } else if (msg?.t === 'chat') {
      const text = typeof msg.text === 'string' ? msg.text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 140) : '';
      if (text) broadcast(room, { t: 'chat', name: pl.name, text });
    }
  });

  ws.on('close', () => {
    room.players.delete(pl.id);
    room.loot.release(pl);
    broadcast(room, { t: 'leave', id: pl.id });
    broadcast(room, lootMessage(room));
    if (room.players.size === 0) rooms.delete(name);
  });
});

setInterval(() => {
  for (const room of rooms.values()) {
    if (Date.now() >= room.loot.endsAt) endRound(room, 'la nuit');
    const progress = 1 - (room.loot.endsAt - Date.now()) / ROUND_MS;
    const now = Date.now();
    const prey = [...room.players.values()].filter((pl) => !(pl.safeUntil > now)); // just respawned: grace period
    const caught = room.monster.update(1 / TICK_HZ, progress, prey);
    if (caught) {
      caught.safeUntil = now + 4000;
      // Drop what they carried where they stood, send them back to the ship
      room.loot.release(caught);
      caught.p = shipSpawn();
      send(caught.ws, { t: 'caught', spawn: caught.p });
      broadcast(room, { t: 'caughtNews', name: caught.name }, caught.id);
      broadcast(room, lootMessage(room));
    }
    const players = [...room.players.values()].map(publicState);
    broadcast(room, { t: 'snap', players, monster: room.monster.public() });
    for (const pl of room.players.values()) pl.budget = Math.min(pl.budget + MAX_MESSAGES_PER_SECOND / TICK_HZ, MAX_MESSAGES_PER_SECOND);
  }
}, 1000 / TICK_HZ);

console.log(`zfusion relay on ws://${HOST}:${PORT}`);
