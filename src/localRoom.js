// In-browser offline game room: runs the exact same Lab + secret Grimoire protocol as
// server/index.js with zero WebSocket relay and zero wallet required. Both the local player (Net)
// and optional demo bots (?bots=N) connect via lightweight in-memory LocalSocket endpoints.

import { Lab, NIGHT_MS, inventoryOf, stoneTakeFeedback } from '../shared/lab.js';
import { INGREDIENTS, EFFECT_MS } from '../shared/grimoire.js';
import { SPAWN, inAcid } from '../shared/level.js';
import { isSkin, freeSkin } from '../shared/skins.js';
import { punch } from '../shared/punch.js';

const TICK_HZ = 20;
const ACTS = new Set(['grab', 'pickup', 'throw', 'drink', 'stir', 'punch', 'punchLeft', 'bookOpen', 'bookFlip', 'bookClose']);
const ANIMS = new Set(['idle', 'walk', 'run', 'strafeLeftWalk', 'strafeRightWalk', 'strafeLeft', 'strafeRight', 'jump']);

const WS_CONNECTING = 0;
const WS_OPEN = 1;
const WS_CLOSED = 3;

const finite = (v, lim = 1e4) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;
const vec3 = (v) => (Array.isArray(v) && v.length === 3 && v.every((x) => finite(x)) ? v : null);
const cleanName = (v) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 20) : '');

const spawnPoint = () => [
  +(SPAWN.minX + Math.random() * (SPAWN.maxX - SPAWN.minX)).toFixed(2),
  0,
  +(SPAWN.minZ + Math.random() * (SPAWN.maxZ - SPAWN.minZ)).toFixed(2),
];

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

/** Minimal WebSocket-compatible in-memory endpoint used by Net and DemoBots in local mode. */
class LocalSocket {
  constructor(onClientMessage, onClientClose) {
    this.readyState = WS_CONNECTING;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this._listeners = new Map();
    this._onClientMessage = onClientMessage;
    this._onClientClose = onClientClose;
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  _emit(type, event) {
    const prop = this[`on${type}`];
    if (typeof prop === 'function') prop(event);
    for (const fn of this._listeners.get(type) ?? []) fn(event);
  }

  _open() {
    if (this.readyState !== WS_CONNECTING) return;
    this.readyState = WS_OPEN;
    this._emit('open', {});
  }

  _deliver(msg) {
    if (this.readyState !== WS_OPEN) return;
    const data = JSON.stringify(msg);
    this._emit('message', { data });
  }

  send(raw) {
    if (this.readyState !== WS_OPEN) return;
    this._onClientMessage(raw);
  }

  close() {
    if (this.readyState === WS_CLOSED) return;
    this.readyState = WS_CLOSED;
    this._onClientClose();
    this._emit('close', {});
  }
}

export class LocalRoom {
  /**
   * @param {{ nightMs?: number, dev?: boolean, makeGrimoire?: Function }} [options]
   */
  constructor({ nightMs = NIGHT_MS, dev = false, makeGrimoire } = {}) {
    this.lab = new Lab(makeGrimoire, { nightMs });
    /** The round ended: its end screen stays until a player asks to play again. */
    this.ended = false;
    this.dev = dev;
    this.players = new Map();
    this.nextId = 1;
    this.closed = false;
    this._tickTimer = setInterval(() => this.tick(), 1000 / TICK_HZ);
  }

  /** Create a new client connection to this local room (behaves like a WebSocket). */
  connect() {
    const id = this.nextId++;
    const pl = {
      id,
      socket: null,
      name: `Apprentice`,
      hue: Math.random() * Math.PI * 2,
      skin: freeSkin([...this.players.values()].map((p) => p.skin)), // until the hello names the player's pick
      p: spawnPoint(),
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
      bot: false,
    };

    const socket = new LocalSocket(
      (raw) => this._handleMessage(pl, raw),
      () => this._handleClose(pl),
    );
    pl.socket = socket;
    this.players.set(id, pl);

    // Deliver open + welcome on a microtask so callers finish wiring ws.onopen/ws.onmessage first
    queueMicrotask(() => {
      if (this.closed || socket.readyState !== WS_CONNECTING) return;
      socket._open();
      this._send(pl, {
        t: 'welcome',
        id: pl.id,
        room: 'local',
        spawn: pl.p,
        ingredients: INGREDIENTS,
        effectMs: EFFECT_MS,
        players: [...this.players.values()].filter((o) => o !== pl).map(publicState),
      });
      this._send(pl, this._labMessage());
      this._broadcast({ t: 'join', player: publicState(pl) }, pl.id);
    });

    return socket;
  }

  _send(pl, msg) {
    pl.socket?._deliver(msg);
  }

  _broadcast(msg, exceptId = null) {
    for (const pl of this.players.values()) {
      if (pl.id !== exceptId) this._send(pl, msg);
    }
  }

  _labMessage(now = Date.now()) {
    return { t: 'lab', ...this.lab.public(now) };
  }

  _inventory(pl) {
    this._send(pl, { t: 'inventory', ...inventoryOf(pl) });
  }

  _changed() {
    this._broadcast(this._labMessage());
  }

  _handleMessage(pl, raw) {
    if (this.closed) return;
    let msg;
    try {
      msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return;
    }
    const lab = this.lab;
    const slot = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

    switch (msg?.t) {
      case 'state': {
        const p = vec3(msg.p);
        if (p) pl.p = p;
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
        if (this.ended) break;
        const hit = punch(pl, this.players.values(), msg.dir);
        if (hit) this._broadcast(hit);
        break;
      }
      case 'take':
        if (Number.isInteger(msg.i) && lab.take(pl, msg.i)) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'pour': {
        const poured = lab.pour(pl);
        // A brew in progress locks the cauldron: the pourer keeps the ingredient and is told why
        if (poured === 'busy') this._send(pl, { t: 'busy' });
        else if (poured) {
          this._inventory(pl);
          this._changed();
        }
        break;
      }
      case 'empty':
        if (lab.empty(pl)) this._changed();
        break;
      case 'brew': {
        const brewed = lab.brew(pl);
        if (brewed) {
          this._send(pl, { t: 'brewed', ...brewed });
          this._broadcast({ t: 'brewing', by: pl.name });
          this._changed();
        }
        break;
      }
      case 'pick':
        if (Number.isInteger(msg.id) && lab.pick(pl, msg.id)) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'discard':
        // The ingredient stays on the ground where it was put down, for anyone to pick up
        if (lab.discard(pl, vec3(msg.p) ?? pl.p)) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'gather':
        if (Number.isInteger(msg.id) && lab.gather(pl, msg.id)) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'drop':
        if (lab.drop(pl, vec3(msg.p) ?? pl.p, slot(msg.slot))) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'drink': {
        const target = msg.target === undefined ? pl : this.players.get(msg.target);
        if (!target) break;
        const grimoire = lab.grimoire;
        // shared/lab.js drink() is async (the FHEVM relay awaits the chain); the local grimoire answers at once
        lab.drink(pl, target, slot(msg.slot)).then((result) => {
          if (!result || this.lab.grimoire !== grimoire) return;
          this._inventory(pl);
          this._broadcast({ t: 'drinking', by: pl.id, target: target.id });
          this._broadcast({ t: 'drank', by: pl.id, target: target.id, potion: result.id, effect: result.effect });
          this._changed();
        });
        break;
      }
      case 'takeStone': {
        if (!Number.isInteger(msg.id)) break;
        const grimoire = lab.grimoire;
        lab.takeStone(pl, msg.id).then((took) => {
          if (this.lab.grimoire !== grimoire) return;
          const feedback = stoneTakeFeedback(pl, lab.stones[msg.id], took);
          if (feedback) this._send(pl, feedback);
          else {
            this._inventory(pl);
            this._changed();
          }
        });
        break;
      }
      case 'placeStone':
        if (lab.placeStone(pl)) {
          this._inventory(pl);
          this._changed();
          this._broadcast({ t: 'socketed', by: pl.name, count: lab.sockets.filter((s) => s !== null).length, open: lab.portalOpen });
        }
        break;
      case 'dropStone':
        if (lab.dropStone(pl, vec3(msg.p))) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'throwStone':
        // Stone flight is independent of the thrower's validated movement.
        if (lab.throwStone(pl, vec3(msg.aim))) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'fell':
        if (lab.fall(pl)) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'home':
        if (lab.goHome(pl)) {
          this._inventory(pl);
          this._changed();
        }
        break;
      case 'dev': {
        if (!this.dev) break;
        const fx = msg.fx;
        if (fx && finite(fx.scale, 3) && finite(fx.gravity, 3) && finite(fx.speed, 3)) {
          const effect = { scale: fx.scale, gravity: fx.gravity, speed: fx.speed, backfire: false };
          if (finite(msg.delayMs, 60_000)) {
            // Rehearse a slow (FHEVM-like) drink: everyone sees the build-up, then the effect lands
            this._broadcast({ t: 'drinking', by: pl.id, target: pl.id });
            setTimeout(() => {
              pl.fx = { ...effect, until: Date.now() + EFFECT_MS };
              this._broadcast({ t: 'drank', by: pl.id, target: pl.id, potion: -1, effect });
            }, Math.max(0, msg.delayMs));
          } else {
            pl.fx = { ...effect, until: Date.now() + EFFECT_MS };
            this._send(pl, { t: 'drank', by: pl.id, target: pl.id, potion: -1, effect });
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
            setTimeout(() => this._changed(), msg.sealMs + 10);
            return handle;
          };
          g.ready = (handle) => Date.now() >= (readyAt.get(handle) ?? 0);
        }
        if (finite(msg.nightMs, 1e8) && msg.nightMs >= 5000) {
          lab.setNightLength(msg.nightMs);
          this._changed();
        }
        if (finite(msg.nightLeft, 1e8)) {
          lab.midnightAt = Date.now() + msg.nightLeft;
          this._changed();
        }
        break;
      }
      case 'hello':
        if (typeof msg.name === 'string') pl.name = cleanName(msg.name) || pl.name;
        if (finite(msg.hue, 10)) pl.hue = msg.hue;
        if (isSkin(msg.skin)) pl.skin = msg.skin;
        if (msg.bot === true) pl.bot = true;
        this._giveClue(pl);
        this._broadcast({ t: 'join', player: publicState(pl) }, pl.id);
        break;
      case 'chat': {
        const text = typeof msg.text === 'string' ? msg.text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 140) : '';
        if (text) this._broadcast({ t: 'chat', name: pl.name, text });
        break;
      }
      case 'again':
        if (this.ended) this.restart();
        break;
    }
  }

  /** The player's private clue for this round, as the relay sends it (server/index.js giveClue). */
  _giveClue(pl) {
    const clue = pl.bot ? null : this.lab.grimoire.clue(pl.id, pl.name);
    if (clue) this._send(pl, { t: 'clue', clue });
  }

  _handleClose(pl) {
    if (!this.players.delete(pl.id)) return;
    this.lab.release(pl);
    this._broadcast({ t: 'leave', id: pl.id });
    this._changed();
  }

  restart(now = Date.now()) {
    this.ended = false;
    this.lab.reset(now);
    for (const pl of this.players.values()) {
      pl.hand = null;
      pl.pouch = [];
      pl.belt = [];
      pl.stone = null;
      pl.through = false;
      pl.fx = null;
      pl.p = spawnPoint();
      pl.punchAt = -Infinity;
      pl.hitUntil = 0;
      this._send(pl, { t: 'restart', spawn: pl.p, commitment: this.lab.grimoire.commitment });
    }
    this._broadcast(this._labMessage(now));
    for (const pl of this.players.values()) this._giveClue(pl);
  }

  tick(now = Date.now()) {
    if (this.closed) return;
    const players = [...this.players.values()];
    if (!players.length) return;
    const landed = this.lab.stepStones(now);
    if (landed.length) {
      this._broadcast(this._labMessage(now));
      for (const event of landed) this._broadcast({ t: 'stoneLanded', ...event });
    }
    const unlocked = this.lab.brewSettled(now); // the cauldron takes ingredients again
    if (this.lab.regrow(now) || unlocked) this._broadcast(this._labMessage(now));
    for (const pl of this.lab.expire(players, now)) this._send(pl, { t: 'faded' });
    for (const pl of players) {
      if (pl.stone != null && inAcid(pl.p) && this.lab.fall(pl)) {
        this._inventory(pl);
        this._broadcast(this._labMessage(now));
      }
    }
    const team = players.filter((pl) => !pl.bot);
    const wasThrough = new Set(team.filter((pl) => pl.through).map((pl) => pl.id));
    const victory = this.lab.checkVictory(team, now);
    for (const pl of team) if (pl.through && !wasThrough.has(pl.id)) this._broadcast({ t: 'through', id: pl.id, name: pl.name });
    const midnight = victory ? null : this.lab.checkMidnight(now);
    const end = victory ? { t: 'victory', ...victory } : midnight ? { t: 'midnight', ...midnight, grabbed: players.map((pl) => pl.id) } : null;
    if (end) {
      this.ended = true;
      this._broadcast({ ...end, team: team.map((pl) => pl.name) });
    }
    this._broadcast({ t: 'snap', night: this.lab.nightLeft(now), players: players.map(publicState) });
  }

  close() {
    this.closed = true;
    clearInterval(this._tickTimer);
    for (const pl of [...this.players.values()]) pl.socket?.close();
    this.players.clear();
  }
}
