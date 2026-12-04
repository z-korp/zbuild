import * as THREE from 'three/webgpu';
import { CAULDRON, PEDESTALS } from '../shared/level.js';
import { collide } from './world.js';

// Demo players (?bots=N): each bot is a real connection to the relay, driven from this page.
// Everyone in the room sees them as ordinary apprentices: they wander the lab, take
// ingredients, pour and brew, pick up potions and drink them. The relay flags them as bots,
// so the team never needs them at the exit to win.

const NAMES = ['Lila', 'Basil', 'Ondine', 'Pippin', 'Mira', 'Gaspard', 'Iris'];
const WALK = 1.2; // m/s, the player's walk speed
const SEND_HZ = 10;
const RADIUS = 0.3;

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

class Bot {
  constructor(url, index, count) {
    this.name = `Bot ${NAMES[index % NAMES.length]}`;
    this.hue = ((index + 0.5) / count) * Math.PI * 2;
    this.p = new THREE.Vector3(rand(-2, 2), 0, rand(9, 11));
    this.yaw = 0;
    this.anim = 'idle';
    this.hand = null;
    this.belt = [];
    this.potions = [];
    this.ingredients = 0;
    this.plan = [];
    this.target = null; // where it walks to
    this.wait = rand(0.5, 2); // seconds before the next step
    this.sendTimer = 0;
    this.actName = null;
    this.actSeq = 0;
    this.url = url;
    this.connect();
  }

  connect() {
    this.ws = new WebSocket(this.url);
    this.ws.onopen = () => this.send({ t: 'hello', hue: this.hue, name: this.name, bot: true });
    this.ws.onmessage = (e) => this.receive(JSON.parse(e.data));
    this.ws.onclose = () => (this.ws = null);
  }

  send(msg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  receive(msg) {
    if (msg.t === 'welcome') {
      this.ingredients = msg.ingredients.length;
      this.p.fromArray(msg.spawn);
    } else if (msg.t === 'inventory') {
      this.hand = msg.hand;
      this.belt = msg.belt;
    } else if (msg.t === 'lab') {
      this.potions = msg.potions;
    } else if (msg.t === 'restart') {
      this.p.fromArray(msg.spawn);
      this.plan = [];
    }
  }

  /** Next errand: brew something, or fetch a potion and drink it, then stroll a little. */
  newPlan() {
    const shelf = () => Math.floor(Math.random() * Math.max(this.ingredients, 1));
    const free = this.potions.filter((p) => p.holder === null && p.p[1] < 0.5);
    if (this.belt.length) this.plan = [{ do: 'drink' }, { do: 'stroll' }];
    else if (free.length && Math.random() < 0.6) this.plan = [{ do: 'pick', id: pick(free).id }, { do: 'stroll' }];
    else {
      const recipe = [shelf(), shelf()];
      this.plan = [...recipe.flatMap((i) => [{ do: 'take', i }, { do: 'pour' }]), { do: 'brew' }, { do: 'stroll' }];
    }
  }

  /** Spot in front of the cauldron on this bot's side. */
  cauldronSpot() {
    const a = Math.atan2(this.p.z - CAULDRON[2], this.p.x - CAULDRON[0]) + rand(-0.3, 0.3);
    return new THREE.Vector3(CAULDRON[0] + Math.cos(a) * 1.45, 0, CAULDRON[2] + Math.sin(a) * 1.45);
  }

  /** Walk target for a step, or null when it acts on the spot. */
  goal(step) {
    switch (step.do) {
      case 'take': {
        const [x, , z] = PEDESTALS[step.i];
        return new THREE.Vector3(x * 0.78, 0, z + rand(-0.3, 0.3));
      }
      case 'pour':
      case 'brew':
        return this.cauldronSpot();
      case 'pick': {
        const potion = this.potions.find((p) => p.id === step.id);
        if (!potion) return null;
        const away = new THREE.Vector3(potion.p[0] - CAULDRON[0], 0, potion.p[2] - CAULDRON[2]).setLength(0.7);
        return new THREE.Vector3(potion.p[0], 0, potion.p[2]).add(away);
      }
      case 'stroll':
        return new THREE.Vector3(rand(-3.2, 3.2), 0, rand(7.5, 11.2));
      default:
        return null;
    }
  }

  act(step) {
    // Shown on the bot's body like a player's action (see Apprentice.action)
    const shown = { take: 'grab', pour: 'throw', brew: 'stir', pick: 'pickup', drink: 'drink' }[step.do];
    if (shown) {
      this.actName = shown;
      this.actSeq += 1;
    }
    switch (step.do) {
      case 'take':
        if (this.hand) this.send({ t: 'discard' });
        this.send({ t: 'take', i: step.i });
        break;
      case 'pour':
        this.send({ t: 'pour' });
        break;
      case 'brew':
        this.send({ t: 'brew' });
        break;
      case 'pick':
        this.send({ t: 'pick', id: step.id });
        break;
      case 'drink':
        this.send({ t: 'drink', slot: 0 });
        break;
    }
  }

  update(dt) {
    if (!this.ws) return;
    let moving = false;
    if (this.target) {
      const d = new THREE.Vector3(this.target.x - this.p.x, 0, this.target.z - this.p.z);
      const dist = d.length();
      if (dist < 0.15) {
        this.target = null;
        this.act(this.plan.shift());
        this.wait = rand(0.6, 1.8);
      } else {
        d.multiplyScalar(Math.min(WALK * dt, dist) / dist);
        this.p.add(d);
        collide(this.p, RADIUS, 1.6, 0.35); // slides around the cauldron and pedestals
        this.yaw = Math.atan2(d.x, d.z);
        moving = true;
      }
    } else if ((this.wait -= dt) <= 0) {
      if (!this.plan.length) this.newPlan();
      const step = this.plan[0];
      const goal = this.goal(step);
      if (goal) this.target = goal;
      else {
        this.act(this.plan.shift());
        this.wait = rand(1, 2.5);
      }
    }
    this.anim = moving ? 'walk' : 'idle';

    this.sendTimer -= dt;
    if (this.sendTimer > 0) return;
    this.sendTimer = 1 / SEND_HZ;
    const r = (v) => Math.round(v * 100) / 100;
    this.send({ t: 'state', p: [r(this.p.x), r(this.p.y), r(this.p.z)], yaw: this.yaw, pitch: -0.2, anim: this.anim, back: false, act: this.actName, actSeq: this.actSeq });
  }
}

export class DemoBots {
  /** @param {string} url relay room URL @param {number} count */
  constructor(url, count) {
    this.bots = Array.from({ length: count }, (_, i) => new Bot(url, i, count));
  }

  update(dt) {
    for (const bot of this.bots) bot.update(dt);
  }
}
