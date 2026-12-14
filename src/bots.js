import * as THREE from 'three/webgpu';
import { CAULDRON, FORAGE_SPOTS, SPAWN } from '../shared/level.js';
import { applyKnockback, body, createKnockback, NEUTRAL, resolveLevelCollision, stepKnockback } from '../shared/physics.js';
import { SKINS } from '../shared/skins.js';

// Demo players (?bots=N): each bot is a real connection to the relay, driven from this page.
// Everyone in the room sees them as ordinary apprentices: they forage ingredients out in the
// Night Forest, carry them back to the central cauldron, brew potions, and drink them.

const NAMES = ['Lila', 'Basil', 'Ondine', 'Pippin', 'Mira', 'Gaspard', 'Iris'];
const FORAGE_SPEED = 3.8; // m/s while foraging briskly through the woods
const STROLL_SPEED = 2.0; // m/s while strolling in the clearing
const SEND_HZ = 10;
const RADIUS = 0.3;

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

class Bot {
  constructor(url, index, count, socketFactory = (u) => new WebSocket(u), collide = (p, r, h, s) => resolveLevelCollision(p, r, h, s).ground) {
    this.collide = collide;
    this.knockback = createKnockback();
    this.verticalSpeed = 0;
    this.fx = NEUTRAL;
    this.name = `Bot ${NAMES[index % NAMES.length]}`;
    this.hue = ((index + 0.5) / count) * Math.PI * 2;
    this.skin = SKINS[Math.floor(Math.random() * SKINS.length)].id;
    this.p = new THREE.Vector3(rand(SPAWN.minX, SPAWN.maxX), 0, rand(SPAWN.minZ, SPAWN.maxZ));
    this.yaw = 0;
    this.anim = 'idle';
    this.hand = null;
    this.belt = [];
    this.potions = [];
    this.picked = new Set();
    this.ingredients = 0;
    this.plan = [];
    this.target = null; // where it walks to
    this.wait = rand(0.5, 2); // seconds before the next step
    this.sendTimer = 0;
    this.stuckTime = 0;
    this.sidestepDir = 1;
    this.actName = null;
    this.actSeq = 0;
    this.url = url;
    this.socketFactory = socketFactory;
    this.connect();
  }

  connect() {
    this.ws = this.socketFactory(this.url);
    this.ws.onopen = () => this.send({ t: 'hello', hue: this.hue, name: this.name, skin: this.skin, bot: true });
    this.ws.onmessage = (e) => this.receive(JSON.parse(e.data));
    this.ws.onclose = () => (this.ws = null);
  }

  close() {
    this.ws?.close();
    this.ws = null;
  }

  send(msg) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  receive(msg) {
    if (msg.t === 'welcome') {
      this.id = msg.id;
      this.ingredients = msg.ingredients.length;
      this.p.fromArray(msg.spawn);
    } else if (msg.t === 'inventory') {
      this.hand = msg.hand;
      this.belt = msg.belt;
    } else if (msg.t === 'lab') {
      this.potions = msg.potions;
      this.picked = new Set(msg.picked ?? []);
    } else if (msg.t === 'knockback' && msg.to === this.id) {
      applyKnockback(this.knockback, msg);
      this.verticalSpeed = Math.max(this.verticalSpeed, msg.vy);
    } else if (msg.t === 'drank' && msg.target === this.id) {
      this.fx = msg.effect;
    } else if (msg.t === 'faded') {
      this.fx = NEUTRAL;
    } else if (msg.t === 'moved') {
      this.p.fromArray(msg.p);
      this.knockback = createKnockback();
      this.verticalSpeed = 0;
    } else if (msg.t === 'restart') {
      this.p.fromArray(msg.spawn);
      this.plan = [];
      this.target = null;
      this.knockback = createKnockback();
      this.verticalSpeed = 0;
      this.fx = NEUTRAL;
    }
  }

  /** Next errand: forage ingredients from the 4 forest zones to brew, or drink a ready potion. */
  newPlan() {
    const pickSpot = () => {
      const avail = FORAGE_SPOTS.filter((s) => !this.picked.has(s.index));
      const pool = avail.length ? avail : FORAGE_SPOTS;
      return pick(pool).index;
    };
    const free = this.potions.filter((p) => p.holder === null && p.p[1] < 0.5);
    if (this.belt.length) this.plan = [{ do: 'drink' }, { do: 'stroll' }];
    else if (free.length && Math.random() < 0.6) this.plan = [{ do: 'pick', id: pick(free).id }, { do: 'stroll' }];
    else {
      const recipe = [pickSpot(), pickSpot()];
      this.plan = [...recipe.flatMap((i) => [{ do: 'take', i }, { do: 'pour' }]), { do: 'brew' }, { do: 'stroll' }];
    }
  }

  /** Spot in front of the cauldron on this bot's side. */
  cauldronSpot() {
    const a = Math.atan2(this.p.z - CAULDRON[2], this.p.x - CAULDRON[0]) + rand(-0.3, 0.3);
    return new THREE.Vector3(CAULDRON[0] + Math.cos(a) * 1.5, 0, CAULDRON[2] + Math.sin(a) * 1.5);
  }

  /** Walk target for a step, or null when it acts on the spot. */
  goal(step) {
    switch (step.do) {
      case 'take': {
        const spot = FORAGE_SPOTS[step.i];
        if (!spot) return null;
        const [x, , z] = spot.pos;
        const len = Math.hypot(x - CAULDRON[0], z - CAULDRON[2]) || 1;
        const inset = 1.1;
        return new THREE.Vector3(
          x - ((x - CAULDRON[0]) / len) * inset,
          0,
          z - ((z - CAULDRON[2]) / len) * inset
        );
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
      case 'stroll': {
        const a = rand(0, Math.PI * 2);
        const r = rand(3.2, 6.2);
        return new THREE.Vector3(CAULDRON[0] + Math.cos(a) * r, 0, CAULDRON[2] + Math.sin(a) * r);
      }
      default:
        return null;
    }
  }

  /** Face the world point [tx, tz] before playing an interaction animation. */
  facePoint(tx, tz) {
    const dx = tx - this.p.x;
    const dz = tz - this.p.z;
    if (dx * dx + dz * dz > 1e-4) this.yaw = Math.atan2(dx, dz);
  }

  act(step) {
    const shown = { take: 'grab', pour: 'throw', brew: 'stir', pick: 'pickup', drink: 'drink' }[step.do];
    if (shown) {
      this.actName = shown;
      this.actSeq += 1;
    }
    switch (step.do) {
      case 'take': {
        const spot = FORAGE_SPOTS[step.i];
        if (spot) this.facePoint(spot.pos[0], spot.pos[2]);
        this.flushState();
        if (this.hand) this.send({ t: 'discard' });
        this.send({ t: 'take', i: step.i });
        break;
      }
      case 'pour':
        this.facePoint(CAULDRON[0], CAULDRON[2]);
        this.flushState();
        this.send({ t: 'pour' });
        break;
      case 'brew':
        this.facePoint(CAULDRON[0], CAULDRON[2]);
        this.flushState();
        this.send({ t: 'brew' });
        break;
      case 'pick': {
        const potion = this.potions.find((p) => p.id === step.id);
        if (potion) this.facePoint(potion.p[0], potion.p[2]);
        this.flushState();
        this.send({ t: 'pick', id: step.id });
        break;
      }
      case 'drink':
        this.flushState();
        this.send({ t: 'drink', slot: 0 });
        break;
    }
  }

  /** Flush current facing + act/actSeq immediately so remote clients receive actions before inventory changes. */
  flushState() {
    const r = (v) => Math.round(v * 100) / 100;
    this.send({
      t: 'state',
      p: [r(this.p.x), r(this.p.y), r(this.p.z)],
      yaw: this.yaw,
      pitch: -0.06,
      anim: 'idle',
      act: this.actName,
      actSeq: this.actSeq,
    });
    this.sendTimer = 1 / SEND_HZ;
  }

  /** Wait long enough after an action so other players clearly see the full 3P arm animation. */
  actionWait(kind) {
    switch (kind) {
      case 'brew':
        return rand(2.3, 2.9);
      case 'drink':
        return rand(2.0, 2.6);
      case 'pour':
        return rand(1.2, 1.7);
      case 'take':
      case 'pick':
        return rand(1.0, 1.5);
      default:
        return rand(0.8, 1.8);
    }
  }

  update(dt) {
    if (!this.ws) return;
    let moving = false;
    let speed = STROLL_SPEED;
    const recoiling = this.knockback.remaining > 0 || this.verticalSpeed !== 0;
    if (recoiling) {
      const b = body(this.fx);
      const steps = Math.max(1, Math.ceil(dt * 120));
      for (let i = 0; i < steps; i++) {
        const step = dt / steps;
        const shove = stepKnockback(this.knockback, step);
        this.p.x += shove.x;
        this.p.z += shove.z;
        this.verticalSpeed -= b.gravity * step;
        this.p.y += this.verticalSpeed * step;
        const beforeY = this.p.y;
        const ground = this.collide(this.p, b.radius, b.height, b.step);
        if (this.p.y < beforeY && this.verticalSpeed > 0) this.verticalSpeed = 0;
        if (this.p.y <= ground) {
          this.p.y = ground;
          this.verticalSpeed = 0;
        }
      }
    } else if (this.target) {
      const step = this.plan[0];
      speed = step?.do === 'stroll' ? STROLL_SPEED : FORAGE_SPEED;
      const d = new THREE.Vector3(this.target.x - this.p.x, 0, this.target.z - this.p.z);
      const dist = d.length();
      if (dist < 0.25) {
        this.target = null;
        this.stuckTime = 0;
        const doneStep = this.plan.shift();
        this.act(doneStep);
        this.wait = this.actionWait(doneStep?.do);
      } else {
        const dir = d.clone().divideScalar(dist);
        if (this.stuckTime > 0.35) {
          // Gently steer around a tree trunk or boulder
          dir.set(dir.x - dir.z * 0.85 * this.sidestepDir, 0, dir.z + dir.x * 0.85 * this.sidestepDir).normalize();
        }
        const prevX = this.p.x;
        const prevZ = this.p.z;
        const move = Math.min(speed * dt, dist);
        this.p.x += dir.x * move;
        this.p.z += dir.z * move;
        this.collide(this.p, RADIUS, 1.6, 0.35);
        const moved = Math.hypot(this.p.x - prevX, this.p.z - prevZ);
        if (moved < move * 0.35) {
          this.stuckTime += dt;
          if (this.stuckTime > 2.2) {
            this.sidestepDir *= -1;
            this.stuckTime = 0.4;
          }
        } else {
          this.stuckTime = Math.max(0, this.stuckTime - dt * 1.5);
        }
        this.yaw = Math.atan2(dir.x, dir.z);
        moving = true;
      }
    } else if ((this.wait -= dt) <= 0) {
      if (!this.plan.length) this.newPlan();
      const step = this.plan[0];
      const goal = this.goal(step);
      if (goal) this.target = goal;
      else {
        const doneStep = this.plan.shift();
        this.act(doneStep);
        this.wait = this.actionWait(doneStep?.do);
      }
    }
    this.anim = recoiling && this.verticalSpeed !== 0 ? 'jump' : moving ? (speed > 2.4 ? 'run' : 'walk') : 'idle';

    this.sendTimer -= dt;
    if (this.sendTimer > 0) return;
    this.sendTimer = 1 / SEND_HZ;
    const r = (v) => Math.round(v * 100) / 100;
    this.send({
      t: 'state',
      p: [r(this.p.x), r(this.p.y), r(this.p.z)],
      yaw: this.yaw,
      pitch: -0.1,
      anim: this.anim,
      back: false,
      act: this.actName,
      actSeq: this.actSeq,
    });
  }
}

export class DemoBots {
  /** @param {string} url relay room URL @param {number} count @param {(url: string) => WebSocket} [socketFactory] */
  constructor(url, count, socketFactory, collide) {
    this.bots = Array.from({ length: count }, (_, i) => new Bot(url, i, count, socketFactory, collide));
  }

  update(dt) {
    for (const bot of this.bots) bot.update(dt);
  }

  close() {
    for (const bot of this.bots) bot.close();
    this.bots = [];
  }
}
