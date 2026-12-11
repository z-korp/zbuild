import * as THREE from 'three/webgpu';
import { CAULDRON } from '../shared/level.js';
import { BREW_SURFACE } from './assets.js';
import { potionMesh } from './lab.js';

// Brew loader: a fresh potion materializes above the cauldron, bottom to top, then floats there
// (bob, spin, glow) until someone takes it. The vial is the loader: no progress bar.
//
// Driven by the lab state only (main.js calls update() each frame with LabView's potions):
//   potion.fresh   never taken since brewed: it floats over the cauldron
//   potion.ready   sealed by the grimoire. Always true at once in a local room; with the FHEVM
//                  grimoire it turns true when the brew transaction is mined (~12 s)
// A fresh potion first seen while this client was already in the room materializes: at least
// MIN_FILL seconds, and while it is not ready the fill creeps from 60 % towards 92 %, then
// completes with a pop. Potions already floating when this client joins just float.
//
// Cost: the clipped flask and the halo are drawn once at load (pipelines compiled up front);
// the clip height and glow are uniforms. A handful of pooled vfx particles per second.

/** Shortest materialization, seconds (a local room seals at once). */
export const MIN_FILL = 1.6;
const FINISH = 0.35; // seconds from "ready" to full once the creep is done
const HOVER = 1.5; // vial base height above the ground
const SCALE = 1.45;
const FLASK_TOP = 0.4; // potionMesh height, model units (cork top)
const GLOW = 0xb388ff;
const POOL = 3;
const _v = new THREE.Vector3();

function haloTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class BrewLoader {
  /** @param {THREE.Scene} scene  @param {import('./vfx.js').VfxSystem} vfx */
  constructor(scene, vfx) {
    this.scene = scene;
    this.vfx = vfx;
    this.clock = 0;
    this.known = null; // potion ids seen so far (null until the first lab state)
    this.loaders = new Map(); // potion id -> materializing / floating state

    // Pooled rigs: a clipping group (the fill line) and a halo sprite each
    const haloMap = haloTexture();
    this.pool = [];
    for (let i = 0; i < POOL; i++) {
      // World-space plane, its positive side is kept: y <= constant
      const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
      const clip = new THREE.ClippingGroup();
      clip.clippingPlanes = [plane];
      const halo = new THREE.Sprite(
        new THREE.SpriteNodeMaterial({ map: haloMap, color: GLOW, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      halo.raycast = () => {};
      // A ring of light on the fill line
      const line = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.08, 6, 28).rotateX(Math.PI / 2),
        new THREE.MeshBasicNodeMaterial({ color: 0xe9d8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      line.raycast = () => {};
      scene.add(clip, halo, line);
      this.pool.push({ clip, plane, halo, line, user: null });
    }
    this._warm();
  }

  /** Draw every rig once (with a throwaway flask in the clip group) so the pipelines compile at load. */
  _warm() {
    const flasks = this.pool.map((r) => {
      const f = potionMesh();
      r.clip.add(f);
      r.clip.position.set(CAULDRON[0], -3, CAULDRON[2]);
      r.plane.constant = -2.9; // keeps the warm-up flask (at y = -3)
      r.halo.position.set(CAULDRON[0], -3, CAULDRON[2]);
      r.line.position.set(CAULDRON[0], -3, CAULDRON[2]);
      r.clip.traverse((o) => (o.frustumCulled = false));
      r.halo.frustumCulled = r.line.frustumCulled = false;
      return f;
    });
    let frames = 3;
    this.vfx.particles.push({
      update: () => {
        if (--frames > 0) return true;
        this.pool.forEach((r, i) => {
          flasks[i].removeFromParent();
          r.halo.visible = r.line.visible = false;
          r.halo.frustumCulled = r.line.frustumCulled = true;
        });
        return false;
      },
    });
  }

  /** After LabView.sync: the first lab state of a game only marks what already exists. */
  sync(potions) {
    this.known ??= new Set(potions.keys());
  }

  clear() {
    for (const l of this.loaders.values()) this._release(l);
    this.loaders.clear();
    this.known = null;
  }

  /**
   * @param {number} dt
   * @param {Map<number, { state: { id: number, holder: number | null, fresh?: boolean, ready?: boolean }, root: THREE.Object3D, home?: THREE.Object3D, loading?: boolean }>} potions
   *   LabView.potions (entry.home and entry.loading are set here)
   */
  update(dt, potions) {
    this.clock += dt;
    const primed = this.known !== null;

    const floating = [];
    for (const entry of potions.values()) {
      const { id, holder, fresh } = entry.state;
      const isNew = primed && !this.known.has(id);
      if (primed) this.known.add(id);
      if (!fresh || holder !== null) continue;
      floating.push(entry);
      if (!this.loaders.has(id)) {
        // Materialize only what was brewed while we watched
        const l = { id, entry, fill: isNew ? 0 : 1, t: 0, done: !isNew, popT: isNew ? -1 : 9, rig: null, spawn: 0 };
        this.loaders.set(id, l);
      }
    }
    // Gone, taken or dropped: back to LabView's normal handling
    for (const [id, l] of this.loaders) {
      const e = potions.get(id);
      if (e === l.entry && e.state.fresh && e.state.holder === null) continue;
      this._release(l);
      this.loaders.delete(id);
    }

    const n = floating.length;
    floating.forEach((entry, i) => {
      const l = this.loaders.get(entry.state.id);
      // Several fresh brews share the space over the cauldron on a small circle
      const a = (i / Math.max(n, 1)) * Math.PI * 2 + this.clock * 0.35;
      const r = n > 1 ? 0.38 : 0;
      const base = _v.set(CAULDRON[0] + Math.cos(a) * r, HOVER, CAULDRON[2] + Math.sin(a) * r);
      this._step(l, dt, base, entry.state.ready !== false);
    });
  }

  _step(l, dt, base, ready) {
    const { entry } = l;
    const root = entry.root;
    l.t += dt;
    const bob = Math.sin(this.clock * 1.7 + l.id) * 0.07;
    const y = base.y + bob;

    if (!l.done) {
      if (!l.rig) this._acquire(l);
      // Fill: eases to 60 % over MIN_FILL, creeps towards 92 % while the seal waits (~12 s on
      // Sepolia), and finishes quickly once ready
      const eased = 0.6 * (1 - Math.pow(1 - Math.min(l.t / MIN_FILL, 1), 2));
      const creep = l.t > MIN_FILL ? 0.6 + 0.32 * (1 - Math.exp(-(l.t - MIN_FILL) / 5)) : eased;
      if (ready && l.t >= MIN_FILL * 0.85) l.fill = Math.min(1, Math.max(l.fill, creep) + dt / FINISH);
      else l.fill = Math.max(l.fill, creep);
      if (l.fill >= 1) {
        l.done = true;
        l.popT = 0;
        this._pop(base.clone().setY(y + 0.2 * SCALE));
      }
    }

    // Transform: the clip group carries the vial while it materializes
    const holder = l.rig && !l.done ? l.rig.clip : null;
    entry.home = holder ?? undefined;
    entry.loading = !l.done;
    if (holder) {
      if (root.parent !== holder) holder.add(root);
      holder.position.set(base.x, y, base.z);
      root.position.set(0, 0, 0);
      const h = l.fill * FLASK_TOP * SCALE;
      l.rig.plane.constant = y + h; // keep y <= fill height
    } else {
      if (root.parent !== this.scene) this.scene.add(root);
      root.position.set(base.x, y, base.z);
    }
    root.scale.setScalar(SCALE * (l.popT >= 0 && l.popT < 0.4 ? 1 + Math.sin((l.popT / 0.4) * Math.PI) * 0.18 : 1));
    root.rotation.y += dt * (l.done ? 1.1 : 2.6);
    if (l.popT >= 0) l.popT += dt;

    // Halo and fill line
    if (l.done && !l.rig) this._acquire(l);
    if (l.rig) {
      const pulse = 0.5 + 0.5 * Math.sin(this.clock * 3.2 + l.id);
      const halo = l.rig.halo;
      halo.visible = true;
      halo.position.set(base.x, y + 0.2 * SCALE, base.z);
      const hs = (l.done ? 0.6 + 0.08 * pulse : 0.3 + 0.3 * l.fill) * SCALE;
      halo.scale.set(hs, hs, 1);
      const flash = l.popT >= 0 && l.popT < 0.5 ? 1 - l.popT / 0.5 : 0;
      halo.material.opacity = (l.done ? 0.09 + 0.05 * pulse : 0.06 + 0.08 * l.fill) + flash * 0.3;
      const line = l.rig.line;
      line.visible = !l.done;
      if (!l.done) {
        // Ring radius follows the flask profile at the fill height (body sphere, then neck)
        const hl = l.fill * FLASK_TOP;
        const rr = hl < 0.25 ? Math.sqrt(Math.max(0.0004, 0.13 * 0.13 - (hl - 0.13) ** 2)) : 0.05;
        line.position.set(base.x, y + hl * SCALE, base.z);
        line.scale.set(rr * SCALE * 1.08, SCALE, rr * SCALE * 1.08);
        line.material.opacity = 0.35 + 0.25 * pulse;
      }
    }

    // Sparkles at the fill line and steam rising from the brew into the vial
    l.spawn -= dt;
    if (l.spawn <= 0) {
      l.spawn = l.done ? 0.5 : 0.09;
      const a = Math.random() * Math.PI * 2;
      if (!l.done) {
        const hl = l.fill * FLASK_TOP * SCALE;
        const p = new THREE.Vector3(base.x + Math.cos(a) * 0.2, y + hl, base.z + Math.sin(a) * 0.2);
        this.vfx._spawnStar(p, new THREE.Vector3(Math.cos(a) * 0.25, 0.35, Math.sin(a) * 0.25), Math.random() < 0.5 ? GLOW : 0xffffff, 0.09, 0.5);
        if (Math.random() < 0.45) {
          const s = new THREE.Vector3(CAULDRON[0] + Math.cos(a) * 0.15, BREW_SURFACE + 0.05, CAULDRON[2] + Math.sin(a) * 0.15);
          this.vfx._spawnPuff(s, new THREE.Vector3(0, 0.55, 0), 0xd9c8ff, 0.05, 0.11, 0.9, 0.28);
        }
      } else {
        const p = new THREE.Vector3(base.x + Math.cos(a) * 0.22, y + 0.1, base.z + Math.sin(a) * 0.22);
        this.vfx._spawnStar(p, new THREE.Vector3(0, 0.3, 0), GLOW, 0.07, 0.7);
      }
    }
  }

  _pop(at) {
    this.vfx._spawnRing(at, GLOW, 0.1, 0.9, 0.45, 0.75, true);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 1.0, 0.4 + Math.random() * 0.8, Math.sin(a) * 1.0);
      this.vfx._spawnStar(at.clone(), vel, i % 2 ? GLOW : 0xffffff, 0.14, 0.55);
    }
    this.vfx._spawnLightFlash(at, GLOW, 10, 5, 0.5);
  }

  _acquire(l) {
    const rig = this.pool.find((r) => r.user === null);
    if (!rig) return; // more than POOL fresh brews at once: the extras just float
    rig.user = l.id;
    l.rig = rig;
  }

  _release(l) {
    const { entry, rig } = l;
    entry.home = undefined;
    entry.loading = false;
    entry.root.scale.setScalar(1);
    entry.root.rotation.set(0, 0, 0);
    if (rig) {
      if (entry.root.parent === rig.clip) {
        // Keep it where it was (a pickup may still show it until the hand reaches it)
        entry.root.position.copy(rig.clip.position);
        this.scene.add(entry.root);
      }
      rig.halo.visible = rig.line.visible = false;
      rig.user = null;
    }
    l.rig = null;
  }
}
