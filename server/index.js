// zfusion multiplayer relay: rooms in memory, clients send their own state, the server
// broadcasts snapshots of everyone at a fixed rate. No persistence, no physics authority.
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT ?? 8790);
const HOST = process.env.HOST ?? '127.0.0.1';
const TICK_HZ = 20;
const MAX_PLAYERS_PER_ROOM = 16;
const MAX_MESSAGE_BYTES = 1024;
const MAX_MESSAGES_PER_SECOND = 60;
const ITEMS = new Set(['flashlight', 'scanner']);
const ANIMS = new Set(['idle', 'walk', 'run', 'strafeLeftWalk', 'strafeRightWalk', 'strafeLeft', 'strafeRight']);

/** @type {Map<string, Map<number, Player>>} */
const rooms = new Map();
let nextId = 1;

/**
 * @typedef {{ id: number, ws: import('ws').WebSocket, name: string, hue: number,
 *   p: number[], yaw: number, pitch: number, item: string, light: boolean, anim: string, back: boolean,
 *   budget: number }} Player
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
  for (const pl of room.values()) if (pl.id !== exceptId && pl.ws.readyState === pl.ws.OPEN) pl.ws.send(data);
}

const wss = new WebSocketServer({ host: HOST, port: PORT, maxPayload: MAX_MESSAGE_BYTES });

wss.on('connection', (ws, req) => {
  const name = roomName(req.url ?? '/');
  if (!rooms.has(name)) rooms.set(name, new Map());
  const room = rooms.get(name);
  if (room.size >= MAX_PLAYERS_PER_ROOM) {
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
    p: [0, 0, 0],
    yaw: 0,
    pitch: 0,
    item: 'flashlight',
    light: false,
    anim: 'idle',
    back: false,
    budget: MAX_MESSAGES_PER_SECOND,
  };
  room.set(pl.id, pl);
  send(ws, { t: 'welcome', id: pl.id, room: name, players: [...room.values()].filter((o) => o !== pl).map(publicState) });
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
      // Relay only well-formed target keys (prop:3, npc:7, player:12); the effect is purely visual
      if (typeof msg.target === 'string' && /^(prop|npc|player):\d{1,5}$/.test(msg.target)) {
        broadcast(room, { t: 'scan', from: pl.id, target: msg.target }, pl.id);
      }
    } else if (msg?.t === 'hello') {
      if (typeof msg.name === 'string') pl.name = msg.name.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 20) || pl.name;
      if (finite(msg.hue, 10)) pl.hue = msg.hue;
      broadcast(room, { t: 'join', player: publicState(pl) }, pl.id);
    }
  });

  ws.on('close', () => {
    room.delete(pl.id);
    broadcast(room, { t: 'leave', id: pl.id });
    if (room.size === 0) rooms.delete(name);
  });
});

setInterval(() => {
  for (const room of rooms.values()) {
    const players = [...room.values()].map(publicState);
    broadcast(room, { t: 'snap', players });
    for (const pl of room.values()) pl.budget = Math.min(pl.budget + MAX_MESSAGES_PER_SECOND / TICK_HZ, MAX_MESSAGES_PER_SECOND);
  }
}, 1000 / TICK_HZ);

console.log(`zfusion relay on ws://${HOST}:${PORT}`);
