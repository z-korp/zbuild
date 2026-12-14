import * as THREE from 'three/webgpu';
import { simulateStoneFlight, stonePosition } from '../shared/stoneFlight.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { color, float, fract, hash, instanceIndex, length, mix, positionLocal, sin, smoothstep, step, time, uniform, uv, vec2, vec3 } from 'three/tsl';
import { PORTAL, STONE_SPOTS, STONE_RANGE, QUEST_PIECES, nearPortal } from '../shared/level.js';
import { createPortalArchMaterial, createQuaterniusBarkMaterial, createQuaterniusRockMaterial, toPeakToon } from './materials.js';
import { buildAcidPool } from './acidPool.js';

// The portal quest, client side: the stone portal behind the cauldron, the three challenge
// spots (acid island, sheer ledge, narrow tunnel), and the three portal stones (the midnight
// spectre is src/spectre.js). Everything here is drawn from public state (shared/level.js and the server's 'lab'
// message); which potion opens which stone stays in the server's grimoire.
//
// Art: the Blender bot's models in public/models/portal-quest/ (see CREDITS.md and README.md
// there). The challenge pieces are kitbashed from the forest's own CC0 models (Quaternius mossy
// rocks, Kenney stumps and logs); their materials keep the forest names ('Rocks', 'woodBark', ...)
// and get the forest's materials here, so they shade like the boulders around them. QUEST_MODELS is the one
// place to swap one. Colliders never depend on meshes: they are written from the models' numbers in
// shared/level.js.

/**
 * Model of each piece, under /models/portal-quest/. `height` (metres) rescales a model to that
 * height, feet on the ground; `tint` darkens or colours it in the game's toon style.
 */
export const QUEST_MODELS = {
  portal: { file: 'portal.glb' }, // gate 5.3 m wide, holes 1-3 carved in the arch, hidden `portal_active`
  stones: ['stone_1.glb', 'stone_2.glb', 'stone_3.glb'], // stone N fits socket N
  ledge: { file: 'high_ledge.glb' },
  tunnel: { file: 'narrow_tunnel.glb' },
};

const loader = new GLTFLoader();
const loads = new Map();

/** Kenney accent colours of the forest (src/forest.js KENNEY_ACCENT_PALETTE). */
const KENNEY_WOOD = { woodBark: 0x89644b, woodBarkDark: 0x7e5b45, woodInner: 0xb28b67 };
const forestMats = new Map();
/** The forest's own material for a forest-kit material name, or null. */
function forestMaterial(source) {
  const name = (source?.name ?? '').replace(/\.\d+$/, '');
  if (forestMats.has(name)) return forestMats.get(name);
  let mat = null;
  if (source?.map) source.map.colorSpace = THREE.SRGBColorSpace;
  // Matte boulders: a low rim and no top sheen, or their big flat faces read as glossy up close
  if (name === 'Rocks') mat = createQuaterniusRockMaterial(source?.map ?? null, { colorHex: 0xc8d8ea, rimStrength: 0.07, sheen: 0 });
  else if (name === 'NormalTree_Bark')
    mat = createQuaterniusBarkMaterial(source?.map ?? null, { colorHex: 0xc8b8aa, liftHex: 0x2a211c, liftStrength: 0.24, rimStrength: 0.17 });
  else if (KENNEY_WOOD[name])
    mat = createQuaterniusBarkMaterial(null, { colorHex: KENNEY_WOOD[name], liftHex: 0x2b2019, liftStrength: 0.22, rimStrength: 0.16, aoMaxY: 0.9 });
  else if (name === 'stone') mat = createQuaterniusRockMaterial(null, { colorHex: 0xa8b6c6, rimStrength: 0.07, sheen: 0 });
  forestMats.set(name, mat);
  return mat;
}
/** Shared hand-painted triplanar materials for the ancient portal arch (`portal.glb`). */
const portalMats = new Map();
function portalArchMaterial(source) {
  const name = (source?.name ?? '').replace(/\.\d+$/, '');
  const kind =
    name === 'pq_stone' ? 'stone' :
    name === 'pq_stone_dark' ? 'stoneDark' :
    name === 'pq_rock' ? 'rock' :
    name === 'pq_moss' ? 'moss' :
    null;
  if (!kind) return null;
  if (!portalMats.has(kind)) portalMats.set(kind, createPortalArchMaterial(kind));
  return portalMats.get(kind);
}

/** Load a model once (toon materials, shadows); resolves to its gltf. */
function loadModel(file, { tint = null } = {}) {
  if (!loads.has(file))
    loads.set(
      file,
      loader.loadAsync(`/models/portal-quest/${file}`).then((gltf) => {
        gltf.scene.traverse((o) => {
          if (!o.isMesh) return;
          // No Kenney square logs, beams or boxy stumps (woodBark / woodInner) in the forest
          if (/^wood/.test(o.material?.name ?? '')) {
            o.visible = false;
            return;
          }
          o.material =
            (file === 'portal.glb' ? portalArchMaterial(o.material) : null) ??
            forestMaterial(o.material) ??
            toPeakToon(o.material, { rim: 0.2, tint, warmStone: false });
          o.castShadow = o.receiveShadow = true;
          if (o.isSkinnedMesh) o.frustumCulled = false; // bind-pose bounds do not follow the animation
        });
        return gltf;
      })
    );
  return loads.get(file);
}

/** Group placed like `piece` (shared/level.js) holding the model `def`; `onModel(gltf)` once loaded. */
function mount(def, piece = null, onModel = null) {
  const g = new THREE.Group();
  g.name = def.file;
  if (piece) {
    g.position.set(piece.x, 0, piece.z);
    g.rotation.y = piece.rotY;
  }
  loadModel(def.file, def).then(
    (gltf) => {
      const model = gltf.scene;
      if (def.height) {
        const box = new THREE.Box3().setFromObject(model);
        model.scale.multiplyScalar(def.height / (box.max.y - box.min.y));
        box.setFromObject(model);
        const c = box.getCenter(new THREE.Vector3());
        model.position.set(-c.x, -box.min.y, -c.z);
      }
      g.add(model);
      onModel?.(gltf);
    },
    (err) => console.warn(`portal-quest model ${def.file}:`, err)
  );
  return g;
}

/** A portal stone (centre at the origin), for the ground, a socket or a hand. */
export function stoneMesh(id) {
  const g = new THREE.Group();
  g.name = `portal-stone-${id}`;
  loadModel(QUEST_MODELS.stones[id]).then(
    (gltf) => g.add(gltf.scene.clone()),
    (err) => console.warn(`portal stone ${id}:`, err)
  );
  return g;
}

/** The open portal's veil: a slow moonlit swirl around the middle of the gate. */
function veilMaterial(open) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const c = positionLocal.xy.sub(vec2(0, 3.4));
  const swirl = sin(length(c).mul(3.2).sub(time.mul(3.2)).add(c.x.mul(1.1))).mul(0.5).add(0.5);
  m.colorNode = mix(color(0x4a2aa8), color(0x9ff3ff), swirl).mul(1.4);
  m.opacityNode = open.mul(float(0.6).add(swirl.mul(0.35))).mul(smoothstep(6.5, 2.0, length(c)));
  return m;
}

// --- The portal waking up -----------------------------------------------------------------
// Each set stone glows hard in its hole and wakes its third of the arch: five runes along the
// arch light in the stone's colour, motes rise from the gate, the veil starts to shimmer, and a
// low hum grows. With 0/3 the runes are faint grey marks, so the missing stones show too.

/** Colour of each stone (public/models/portal-quest/README.md): blue, green, pink. */
const STONE_COLORS = [0x58b4ff, 0x63ff9c, 0xff70d2];
/** Veil openness while the portal is still waking (per stone set); 1 once open. */
const WAKE_VEIL = 0.06;
const SNAP_S = 0.7;
const tmpColor = new THREE.Color();

let glowTex = null;
/** Soft round glow (white, additive), shared by the halos. */
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

/** Rune glyphs (strokes in a 64 px box), echoing the stones' own runes. */
const GLYPHS = [
  [[[32, 8], [56, 54], [8, 54], [32, 8]]], // triangle
  [[[32, 56], [32, 8]], [[14, 26], [32, 8], [50, 26]]], // arrow
  [[[8, 20], [24, 44], [40, 20], [56, 44]]], // zigzag
  [[[32, 6], [32, 58]], [[14, 18], [50, 46]], [[50, 18], [14, 46]]], // star
  [[[16, 8], [16, 56], [48, 40], [16, 24]]], // flag
];
const runeTex = [];
function runeTexture(i) {
  if (runeTex[i]) return runeTex[i];
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.strokeStyle = '#fff';
  g.lineWidth = 6;
  g.lineCap = g.lineJoin = 'round';
  g.shadowColor = '#fff';
  g.shadowBlur = 6;
  for (const line of GLYPHS[i]) {
    g.beginPath();
    line.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  }
  runeTex[i] = new THREE.CanvasTexture(c);
  runeTex[i].colorSpace = THREE.SRGBColorSpace;
  return runeTex[i];
}

/** Additive camera-facing sprite. */
function glowSprite(map, size) {
  const m = new THREE.SpriteNodeMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(size);
  s.renderOrder = 5;
  s.raycast = () => {};
  return s;
}

/**
 * Where rune `i` of 15 sits on the arch (portal frame), just proud of the stone, in path order:
 * up the left pillar, round the ring of the arch (an oval over the capitals, through the keystone socket), one on the
 * crown over the keystone, down the right pillar. Runes 0-4 belong to socket 1, 5-9 to the
 * keystone socket 2, 10-14 to socket 3.
 */
const RUNE_ANGLES = [170, 154, 138, 122, 106, null, 74, 58, 42, 26, 10]; // null: the crown
function runeSpot(i) {
  if (i < 2) return [-3.0, 2.4 + i * 0.9, 0.72];
  if (i > 12) return [3.0, 2.4 + (14 - i) * 0.9, 0.72];
  const deg = RUNE_ANGLES[i - 2];
  if (deg === null) return [0, 8.25, 0.62];
  const a = (deg * Math.PI) / 180;
  return [Math.cos(a) * 2.95, 4.55 + Math.sin(a) * 2.3, 0.72];
}

/** Motes rising through the gate: instance i shows once `wake` (0..1) passes i / count. */
function gateMotes(wake, count = 90) {
  const m = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const i = float(instanceIndex);
  const h = (k) => hash(i.add(k * 17.31));
  const rise = fract(time.mul(h(1).mul(0.12).add(0.07)).add(h(2)));
  const y = rise.mul(6.8).add(0.2);
  const sway = sin(time.mul(h(3).mul(1.4).add(0.6)).add(h(4).mul(6.28))).mul(0.25);
  m.positionNode = vec3(h(5).sub(0.5).mul(4.6).add(sway), y, h(6).sub(0.5).mul(1.2).add(0.2));
  m.scaleNode = vec2(h(7).mul(0.05).add(0.04));
  const shown = step(i.div(count), wake);
  const fade = smoothstep(0.0, 0.12, rise).mul(smoothstep(1.0, 0.7, rise));
  const disc = smoothstep(1.0, 0.0, length(uv().sub(0.5)).mul(2.0));
  m.colorNode = mix(color(0x7a5cff), color(0x9ff3ff), h(8)).mul(2.2).mul(disc.mul(disc));
  m.opacityNode = disc.mul(fade).mul(shown);
  const s = new THREE.Sprite(m);
  s.count = count;
  s.frustumCulled = false;
  s.renderOrder = 4;
  s.raycast = () => {};
  return s;
}

// --- Quest view -----------------------------------------------------------------------

export class QuestView {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.openness = uniform(0);
    this.active = null; // the portal model's `portal_active` node, shown once open
    this.portal = mount(QUEST_MODELS.portal, QUEST_PIECES.portal, ({ scene: model }) => {
      this.active = model.getObjectByName('portal_active');
      if (this.active) {
        this.active.traverse((o) => {
          if (o.isMesh) o.material = veilMaterial(this.openness);
        });
        this.active.visible = this.open;
      }
    });
    this.light = new THREE.PointLight(0x9ff3ff, 0, 16, 1.6);
    this.light.position.set(0, 3.4, 1.4);
    this.portal.add(this.light);

    // Waking up: one glow, light and five runes per hole, motes in the gate
    this.wake = uniform(0); // eased placed / 3
    this.holes = PORTAL.sockets.map((a, id) => {
      const local = [a[0] - PORTAL.x, a[1], a[2] - PORTAL.z];
      const halo = glowSprite(glowTexture(), 1.9);
      halo.position.set(local[0], local[1], local[2] + 0.25);
      const light = new THREE.PointLight(STONE_COLORS[id], 0, 7, 1.8);
      light.position.set(local[0], local[1], local[2] + 0.8);
      const runes = [0, 1, 2, 3, 4].map((k) => {
        const r = glowSprite(runeTexture((id + k) % GLYPHS.length), 0.42);
        r.position.fromArray(runeSpot(id * 5 + k));
        this.portal.add(r);
        return r;
      });
      this.portal.add(halo, light);
      return { id, halo, light, runes, lit: 0, flash: 0, color: new THREE.Color(STONE_COLORS[id]) };
    });
    this.motes = gateMotes(this.wake);
    this.portal.add(this.motes);
    this.target = null; // hole a carried stone would snap into, pulsing while in the zone
    /** World position of player `id`'s hands (main.js), where a set stone flies from. */
    this.holderPosition = null;
    // Acid pool: built in code (src/acidPool.js), its rocks and island tree from the forest kit
    scene.add(buildAcidPool(), this.portal, mount(QUEST_MODELS.ledge, QUEST_PIECES.ledge), mount(QUEST_MODELS.tunnel, QUEST_PIECES.tunnel));

    this.stones = STONE_SPOTS.map((spot, id) => {
      const root = stoneMesh(id);
      root.position.fromArray(spot.stone);
      scene.add(root);
      return { id, root, state: { id, at: 'home', p: spot.stone, holder: null } };
    });
    this.sockets = PORTAL.sockets.map(() => null);
    this.open = false;
    this.synced = false; // first 'lab' message seen: later changes are live
  }

  /**
   * Public quest state from the server's 'lab' message. Returns what changed since the last one
   * (`placed`: sockets just filled, `opened`: the portal just woke up), nothing on the first.
   */
  sync(msg) {
    const none = { placed: [], opened: false };
    if (!msg.stones) return none;
    const before = this.synced ? this.sockets : null;
    const wasOpen = this.open;
    for (const s of msg.stones) {
      const entry = this.stones[s.id];
      if (!entry) continue;
      const prev = entry.state;
      entry.state = s;
      if (s.flight) {
        // Recompute only on launch/rejoin. Later lab snapshots carry the room's elapsed time.
        if (!entry.flight || JSON.stringify(s.flight.start) !== JSON.stringify(prev.flight?.start) || JSON.stringify(s.flight.velocity) !== JSON.stringify(prev.flight?.velocity)) {
          entry.flight = simulateStoneFlight(s.flight);
        }
        entry.flightAge = s.flight.elapsed;
        entry.flightReceived = performance.now();
      } else entry.flight = null;
      entry.root.visible = s.at !== 'held';
      // Only a stone set while we watch flies in; on joining or reloading, set stones are already seated
      if (this.synced && s.at === 'socket' && prev.at !== 'socket') {
        // Snap: the stone flies from its carrier's hands into its hole
        const from = (prev.at === 'held' && this.holderPosition?.(prev.holder)) || entry.root.position.clone();
        if (prev.at !== 'held' && !entry.root.visible) from.set(s.p[0], s.p[1] + 2, s.p[2] + 3);
        entry.snap = { from, t: 0 };
      }
      if (!entry.snap) entry.root.position.fromArray(s.p);
    }
    this.sockets = msg.sockets;
    this.open = !!msg.portalOpen;
    this.synced = true;
    if (!before) return none;
    const placed = this.sockets.flatMap((s, i) => (s !== null && before[i] === null ? [i] : []));
    return { placed, opened: this.open && !wasOpen };
  }

  get placed() {
    return this.sockets.filter((s) => s !== null).length;
  }

  /** Feet `p` stand in the portal's snap zone with stone `id`, whose hole is free: E sets it. */
  canSet(p, id) {
    return id !== null && !!PORTAL.sockets[id] && this.sockets[id] === null && nearPortal([p.x, p.y, p.z]);
  }

  /** How loud the portal's hum is for a listener at `p` (0..1): grows with each stone, fades with distance. */
  hum(p) {
    const d = Math.hypot(p.x - PORTAL.x, p.z - PORTAL.z);
    return this.wake.value * Math.max(0, 1 - d / 28) ** 1.5;
  }

  /** Free stone within reach and roughly under the crosshair, or null. */
  aimedStone(camera, feet) {
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const dir = camera.getWorldDirection(new THREE.Vector3());
    let best = null;
    let bestDot = 0.8;
    for (const { id, root, state } of this.stones) {
      if (state.at !== 'home' && state.at !== 'ground') continue;
      const p = root.position;
      if (Math.hypot(p.x - feet.x, p.z - feet.z) > STONE_RANGE || Math.abs(state.p[1] - feet.y) > 1.2) continue;
      const d = p.clone().sub(eye).normalize().dot(dir);
      if (d > bestDot) {
        bestDot = d;
        best = id;
      }
    }
    return best;
  }

  update(dt) {
    const t = performance.now() / 1000;
    for (const entry of this.stones) {
      const { id, root, state, snap } = entry;
      if (state.at === 'flying' && entry.flight) {
        const age = Math.min(entry.flight.duration, entry.flightAge + (performance.now() - entry.flightReceived) / 1000);
        root.position.fromArray(stonePosition(entry.flight, age));
        root.rotation.set(age * 7, age * 4, age * 3);
        continue;
      }
      root.rotation.x = root.rotation.z = 0;
      if (snap) {
        snap.t = Math.min(1, snap.t + dt / SNAP_S);
        const k = 1 - (1 - snap.t) ** 3;
        root.position.lerpVectors(snap.from, new THREE.Vector3(...state.p), k);
        root.position.y += Math.sin(Math.PI * snap.t) * 1.1;
        root.rotation.y = (1 - k) * 9;
        if (snap.t >= 1) {
          entry.snap = null;
          this.holes[id].flash = 1; // set: a burst of light, then it keeps glowing
        }
        continue;
      }
      if (state.at === 'socket') {
        root.rotation.y = 0; // sits in its stone-shaped hole, facing out like the hole
        continue;
      }
      root.rotation.y += dt * 0.8;
      // Hovers above its spot (a dropped stone a little above the ground): easy to spot
      root.position.y = state.p[1] + (state.at === 'ground' ? 0.35 : 0.08) + Math.sin(t * 2 + id) * 0.06;
    }
    const ease = 1 - Math.exp(-1.5 * dt);
    const set = this.holes.filter((h) => this.sockets[h.id] !== null && !this.stones[h.id].snap).length;
    this.wake.value += (set / 3 - this.wake.value) * ease;
    const u = this.openness;
    u.value += ((this.open ? 1 : set * WAKE_VEIL) - u.value) * ease;
    if (this.active) this.active.visible = u.value > 0.01;
    this.light.intensity = 9 * u.value + 4 * this.wake.value;
    for (const h of this.holes) {
      const on = this.sockets[h.id] !== null && !this.stones[h.id].snap;
      h.lit += ((on ? 1 : 0) - h.lit) * (1 - Math.exp(-2.5 * dt));
      h.flash = Math.max(0, h.flash - dt * 0.8);
      const pulse = 0.85 + 0.15 * Math.sin(t * 3 + h.id * 2);
      const aim = this.target === h.id ? 0.5 + 0.5 * Math.sin(t * 6) : 0;
      const glow = h.lit * pulse * 2.2 + h.flash * 4 + aim * 0.9;
      h.halo.material.color.copy(h.color).multiplyScalar(glow);
      h.halo.scale.setScalar(1.5 + h.flash * 2.5 + aim * 0.5);
      h.halo.visible = glow > 0.01;
      h.light.intensity = h.lit * 6 * pulse + h.flash * 30 + aim * 2;
      h.runes.forEach((r, k) => {
        // Faint marks while asleep; lit one after the other as the stone goes in
        const on = Math.min(1, Math.max(0, h.lit * 6 - k));
        const shimmer = 0.8 + 0.2 * Math.sin(t * 2.4 + k * 1.3 + h.id);
        r.material.color.setRGB(0.16, 0.17, 0.2).lerp(tmpColor.copy(h.color).multiplyScalar(2.4 * shimmer), on);
      });
    }
  }
}
