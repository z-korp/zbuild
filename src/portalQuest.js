import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { color, float, mix, sin, time, uniform, uv, vec2, length, smoothstep } from 'three/tsl';
import { PORTAL, PORTAL_RANGE, ACID, STONE_SPOTS, STONE_RANGE, BLOCKS } from '../shared/level.js';
import { TOON_GRADIENT, rimLightNode, toPeakToon } from './materials.js';

// The portal quest, client side: the broken stone portal behind the cauldron, the three
// challenge spots (acid island, sheer ledge, burrow), the three portal stones, and the midnight
// monster. Everything here is drawn from public state (shared/level.js and the server's 'lab'
// message); which potion opens which stone stays in the server's grimoire.
//
// Art swap point: every piece is placeholder geometry in the game's round toon style until a
// final model exists. Drop a GLB in public/models/portal-quest/ (Blender bot exports, or CC0
// sources kept in assets/cc0/portal-quest/) and name it in QUEST_MODELS: it replaces the
// placeholder of that piece, which stays in place invisible (colliders never depend on meshes).

/**
 * Final model for each piece, under /models/portal-quest/ (null: keep the placeholder).
 * `height` (metres) rescales the model to that height, feet on the ground; `tint` darkens or
 * colours it in the game's toon style.
 */
export const QUEST_MODELS = {
  portal: null, // origin at the gate's foot, facing +Z, arch peak ~5.2 m
  stone: null, // ~0.4 m portal stone, origin at its centre
  island: null, // acid pool rim + island, origin at the pool centre
  ledge: null, // 1.6 m pillar, origin at its foot
  burrow: null, // mound with its tunnel along -Z, origin at the mound's centre on the ground
  // Skull Devourer, Quaternius "Ultimate Monsters" (CC0 1.0), from assets/cc0/portal-quest/monster/
  monster: { file: 'monster_skull_devourer.glb', height: 60, tint: 0x3a2f52 },
};

const loader = new GLTFLoader();
const hidden = new THREE.MeshBasicNodeMaterial({ visible: false });

/**
 * Put the final model of `name` in place of `placeholder`'s meshes, when QUEST_MODELS names one;
 * `onModel(gltf)` gets the loaded model (e.g. to play its animations).
 */
function swapIn(name, placeholder, onModel) {
  const def = QUEST_MODELS[name];
  if (!def) return placeholder;
  loader.loadAsync(`/models/portal-quest/${def.file}`).then(
    (gltf) => {
      const model = gltf.scene;
      model.traverse((o) => {
        if (!o.isMesh) return;
        o.material = toPeakToon(o.material, { rim: 0.2, tint: def.tint ?? null, warmStone: false });
        o.castShadow = o.receiveShadow = true;
        o.frustumCulled = false; // skinned: the bind-pose bounds do not follow the animation
      });
      if (def.height) {
        const box = new THREE.Box3().setFromObject(model);
        model.scale.multiplyScalar(def.height / (box.max.y - box.min.y));
        box.setFromObject(model);
        const c = box.getCenter(new THREE.Vector3());
        model.position.set(-c.x, -box.min.y, -c.z);
      }
      placeholder.traverse((o) => {
        if (o.isMesh) o.material = hidden;
      });
      placeholder.add(model);
      onModel?.(gltf);
    },
    (err) => console.warn(`portal-quest model ${name}:`, err)
  );
  return placeholder;
}

/** Stylized toon stone (Peak-like: soft bands, cool rim). */
function toon(hex, rim = 0.18) {
  const m = new THREE.MeshToonNodeMaterial({ color: hex, gradientMap: TOON_GRADIENT });
  m.emissiveNode = rimLightNode(rim, 3.0, 0xfff0cc, 0xb8d6ff);
  return m;
}
const STONE = toon(0x8f8aa0);
const STONE_DARK = toon(0x6a6680);
const MOSS = toon(0x4f8a4a, 0.12);
const EARTH = toon(0x6b5a4c, 0.1);
const SOCKET_HOLE = new THREE.MeshBasicNodeMaterial({ color: 0x0a0812 });

/** Each stone glows with its own colour (island, ledge, burrow). */
export const STONE_COLORS = ['#ffb347', '#5ce1ff', '#c77dff'];

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** A portal stone: a chunky rounded rune stone with a glowing band. */
export function stoneMesh(id) {
  const g = new THREE.Group();
  const glow = color(STONE_COLORS[id] ?? '#ffffff');
  const mat = new THREE.MeshToonNodeMaterial({ color: 0x9b94b0, gradientMap: TOON_GRADIENT });
  mat.emissiveNode = glow.mul(sin(time.mul(2.4).add(id)).mul(0.06).add(0.14)).add(rimLightNode(0.3, 2.4, 0xffffff, 0xb8d6ff));
  const body = mesh(new THREE.IcosahedronGeometry(0.2, 1), mat, 0, 0.2, 0);
  body.scale.set(1, 1.2, 0.85);
  const rune = new THREE.MeshBasicNodeMaterial();
  rune.colorNode = glow.mul(sin(time.mul(3).add(id)).mul(0.15).add(0.75));
  const band = mesh(new THREE.TorusGeometry(0.19, 0.025, 6, 20), rune, 0, 0.2, 0);
  band.rotation.x = Math.PI / 2;
  band.castShadow = false;
  g.add(body, band);
  g.name = `portal-stone-${id}`;
  return swapIn('stone', g);
}

// --- Portal ------------------------------------------------------------------------

function buildPortal() {
  const g = new THREE.Group();
  g.name = 'portal';
  g.position.set(PORTAL.x, 0, PORTAL.z);
  const side = PORTAL.gateWidth / 2 + PORTAL.pillarRadius;
  const { springY, archRadius: R } = PORTAL;

  // Round flagstone dais
  const dais = mesh(new THREE.CylinderGeometry(3.0, 3.2, 0.1, 28), STONE_DARK, 0, 0.05, 0);
  dais.scale.z = 0.55;
  g.add(dais);

  // Two pillars of stacked, slightly offset round drums
  for (const sx of [-1, 1]) {
    const drums = 4;
    for (let i = 0; i < drums; i++) {
      const h = springY / drums;
      const r = PORTAL.pillarRadius * (1.08 - i * 0.05);
      const d = mesh(new THREE.CylinderGeometry(r * 0.94, r, h * 0.92, 14), i % 2 ? STONE : STONE_DARK, sx * side + Math.sin(i * 2.1) * 0.04, h * (i + 0.5), Math.cos(i * 1.7) * 0.04);
      d.rotation.y = i * 0.7;
      const cap = mesh(new THREE.SphereGeometry(r * 0.96, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), i % 2 ? STONE : STONE_DARK, 0, h * 0.42, 0);
      cap.scale.y = 0.18;
      d.add(cap);
      g.add(d);
    }
    // Moss tufts on the pillar's shoulder
    for (let k = 0; k < 3; k++) {
      const m = mesh(new THREE.SphereGeometry(0.22 - k * 0.04, 10, 8), MOSS, sx * side + (k - 1) * 0.22, springY * (0.35 + k * 0.18), 0.5 - k * 0.05);
      m.scale.set(1.2, 0.55, 0.7);
      g.add(m);
    }
  }

  // The arch: 7 rounded voussoirs on a semicircle over the gate; sockets on 3 of them
  const socketAngles = [Math.PI * (5 / 6), Math.PI / 2, Math.PI / 6];
  const blocks = 7;
  for (let i = 0; i < blocks; i++) {
    const a = Math.PI - (i + 0.5) * (Math.PI / blocks);
    const b = mesh(new RoundedBoxGeometry(0.98, 0.78, 0.9, 3, 0.18), i === 3 ? STONE : i % 2 ? STONE_DARK : STONE, Math.cos(a) * R, springY + Math.sin(a) * R, 0);
    b.rotation.z = a - Math.PI / 2;
    g.add(b);
  }
  const sockets = socketAngles.map((a) => {
    const s = new THREE.Group();
    s.position.set(Math.cos(a) * R, springY + Math.sin(a) * R, 0.46);
    const hole = mesh(new THREE.CircleGeometry(0.26, 20), SOCKET_HOLE);
    hole.castShadow = false;
    const rim = mesh(new THREE.TorusGeometry(0.28, 0.06, 8, 24), STONE_DARK);
    s.add(hole, rim);
    g.add(s);
    return s;
  });

  // The gate's veil: hidden while broken, a swirling moonlit glow once the 3 stones are in
  const shape = new THREE.Shape();
  const hw = PORTAL.gateWidth / 2;
  shape.moveTo(-hw, 0.1);
  shape.lineTo(hw, 0.1);
  shape.lineTo(hw, springY);
  shape.absarc(0, springY, hw, 0, Math.PI, false);
  shape.lineTo(-hw, 0.1);
  const open = uniform(0);
  const veilMat = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const c = uv().sub(vec2(0.5, 0.45));
  const swirl = sin(length(c).mul(18).sub(time.mul(3.2)).add(c.x.mul(6))).mul(0.5).add(0.5);
  veilMat.colorNode = mix(color(0x4a2aa8), color(0x9ff3ff), swirl).mul(1.4);
  veilMat.opacityNode = open.mul(float(0.55).add(swirl.mul(0.35))).mul(smoothstep(0.75, 0.2, length(c)));
  const veilGeo = new THREE.ShapeGeometry(shape, 24);
  veilGeo.computeBoundingBox();
  // Shape UVs are in metres: map them to 0..1 over the gate
  const bb = veilGeo.boundingBox;
  const uvs = veilGeo.attributes.uv;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, (uvs.getX(i) - bb.min.x) / (bb.max.x - bb.min.x), (uvs.getY(i) - bb.min.y) / (bb.max.y - bb.min.y));
  const veil = new THREE.Mesh(veilGeo, veilMat);
  veil.visible = false;
  g.add(veil);
  const light = new THREE.PointLight(0x9ff3ff, 0, 14, 1.6);
  light.position.set(0, springY * 0.7, 1.2);
  g.add(light);

  swapIn('portal', g);
  return { group: g, sockets, veil, light, open };
}

// --- Challenge spots -----------------------------------------------------------------

function buildIsland() {
  const g = new THREE.Group();
  g.name = 'acid-island';
  g.position.set(ACID.x, 0, ACID.z);
  const acid = new THREE.MeshBasicNodeMaterial();
  const p = uv().sub(0.5).mul(2);
  const bubbles = sin(p.x.mul(23).add(time.mul(1.7))).mul(sin(p.y.mul(19).sub(time.mul(1.3)))).mul(0.5).add(0.5);
  acid.colorNode = mix(color(0x1d5c1a), color(0x8fdc3a), bubbles.pow(3)).mul(0.75);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(ACID.radius, 48), acid);
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = 0.03;
  pool.receiveShadow = true;
  // Rough stone rim around the pool
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const r = mesh(new THREE.DodecahedronGeometry(0.42 + (i % 3) * 0.08, 0), i % 2 ? STONE : STONE_DARK, Math.cos(a) * (ACID.radius + 0.35), 0.1, Math.sin(a) * (ACID.radius + 0.35));
    r.scale.set(1.2, 0.45, 0.9);
    r.rotation.y = a * 3;
    g.add(r);
  }
  const island = STONE_SPOTS[0];
  const rock = mesh(new THREE.CylinderGeometry(island.radius, island.radius * 1.12, island.height + 0.2, 18), STONE_DARK, 0, (island.height - 0.2) / 2, 0);
  const moss = mesh(new THREE.CylinderGeometry(island.radius * 0.94, island.radius, 0.06, 18), MOSS, 0, island.height + 0.01, 0);
  const glow = new THREE.PointLight(0x9dff5a, 1.5, 12, 1.8);
  glow.position.y = 0.8;
  g.add(pool, rock, moss, glow);
  return swapIn('island', g);
}

function buildLedge() {
  const s = STONE_SPOTS[1];
  const g = new THREE.Group();
  g.name = 'ledge';
  g.position.set(s.x, 0, s.z);
  const drums = 3;
  for (let i = 0; i < drums; i++) {
    const h = s.height / drums;
    const d = mesh(new THREE.CylinderGeometry(s.radius * (0.98 - i * 0.02), s.radius * (1.02 - i * 0.02), h, 16), i % 2 ? STONE : STONE_DARK, 0, h * (i + 0.5), 0);
    d.rotation.y = i * 0.9;
    g.add(d);
  }
  g.add(mesh(new THREE.CylinderGeometry(s.radius * 0.9, s.radius * 0.96, 0.06, 16), MOSS, 0, s.height + 0.02, 0));
  return swapIn('ledge', g);
}

function buildBurrow() {
  const s = STONE_SPOTS[2];
  const g = new THREE.Group();
  g.name = 'burrow';
  // Each collider box drawn as a rounded earthy block, so the tunnel looks exactly as tight as it is
  for (const [i, b] of BLOCKS.entries()) {
    const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
    const block = mesh(new RoundedBoxGeometry(...size, 2, Math.min(0.2, ...size.map((v) => v / 2 - 0.01))), i === 2 ? STONE_DARK : EARTH, (b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    g.add(block);
  }
  // Grassy top and a stone lintel over the mouth
  const top = mesh(new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), MOSS, s.x, s.mound.height - 0.05, (s.mound.minZ + s.mound.maxZ) / 2);
  top.scale.set(s.mound.halfWidth * 0.95, 0.5, (s.mound.maxZ - s.mound.minZ) / 2);
  const lintel = mesh(new RoundedBoxGeometry(1.6, 0.34, 0.4, 2, 0.1), STONE, s.x, s.tunnel.ceiling + 0.17, s.mound.minZ - 0.12);
  g.add(top, lintel);
  for (const sx of [-1, 1]) g.add(mesh(new RoundedBoxGeometry(0.34, s.tunnel.ceiling, 0.4, 2, 0.1), STONE, s.x + sx * 0.72, s.tunnel.ceiling / 2, s.mound.minZ - 0.12));
  return swapIn('burrow', g);
}

// --- Quest view -----------------------------------------------------------------------

export class QuestView {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.portal = buildPortal();
    scene.add(this.portal.group, buildIsland(), buildLedge(), buildBurrow());
    this.stones = STONE_SPOTS.map((spot, id) => {
      const root = stoneMesh(id);
      root.position.fromArray(spot.stone);
      scene.add(root);
      return { id, root, state: { id, at: 'home', p: spot.stone, holder: null } };
    });
    this.sockets = PORTAL.sockets.map(() => null);
    this.open = false;
    this.myId = null;
  }

  /** Public quest state from the server's 'lab' message. */
  sync(msg) {
    if (!msg.stones) return;
    for (const s of msg.stones) {
      const entry = this.stones[s.id];
      if (!entry) continue;
      entry.state = s;
      entry.root.visible = s.at !== 'held';
      if (s.at === 'socket') {
        const socket = this.portal.sockets[msg.sockets.indexOf(s.id)];
        if (socket && entry.root.parent !== socket) {
          socket.add(entry.root);
          entry.root.position.set(0, -0.2, 0.05);
          entry.root.rotation.set(0, 0, 0);
        }
      } else {
        if (entry.root.parent !== this.scene) this.scene.add(entry.root);
        entry.root.position.fromArray(s.p);
      }
    }
    this.sockets = msg.sockets;
    this.open = !!msg.portalOpen;
    this.portal.veil.visible = this.open;
  }

  get placed() {
    return this.sockets.filter((s) => s !== null).length;
  }

  nearPortal(p) {
    return Math.hypot(p.x - PORTAL.x, p.z - PORTAL.z) <= PORTAL_RANGE - 0.2;
  }

  /** Free stone within reach and roughly under the crosshair, or null. */
  aimedStone(camera, feet) {
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const dir = camera.getWorldDirection(new THREE.Vector3());
    let best = null;
    let bestDot = 0.8;
    for (const { id, root, state } of this.stones) {
      if (state.at === 'held' || state.at === 'socket') continue;
      const p = root.position;
      if (Math.hypot(p.x - feet.x, p.z - feet.z) > STONE_RANGE || Math.abs(p.y - feet.y) > 1.2) continue;
      const to = p.clone().setY(p.y + 0.2).sub(eye).normalize();
      const d = to.dot(dir);
      if (d > bestDot) {
        bestDot = d;
        best = id;
      }
    }
    return best;
  }

  update(dt) {
    const t = performance.now() / 1000;
    for (const { id, root, state } of this.stones) {
      if (state.at === 'socket') {
        root.rotation.y += dt * 0.6;
        continue;
      }
      root.rotation.y += dt * 0.8;
      root.position.y = state.p[1] + 0.12 + Math.sin(t * 2 + id) * 0.06; // hovers: easy to spot
    }
    const target = this.open ? 1 : 0;
    const u = this.portal.open;
    u.value += (target - u.value) * (1 - Math.exp(-1.5 * dt));
    this.portal.light.intensity = 9 * u.value;
  }
}

// --- Midnight monster (placeholder) ---------------------------------------------------------

const MONSTER_HEIGHT = 62;

/** A huge dark silhouette with glowing eyes; arrives from the north, grabs each player. */
export class Monster {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    const g = new THREE.Group();
    g.name = 'monster';
    const skin = new THREE.MeshToonNodeMaterial({ color: 0x120d1c, gradientMap: TOON_GRADIENT });
    skin.emissiveNode = rimLightNode(0.25, 2.5, 0x6d4bff, 0x2a1050);
    const H = MONSTER_HEIGHT;
    const torso = mesh(new THREE.CapsuleGeometry(H * 0.16, H * 0.32, 6, 16), skin, 0, H * 0.58, 0);
    const head = mesh(new THREE.SphereGeometry(H * 0.12, 18, 14), skin, 0, H * 0.9, H * 0.03);
    const eyeMat = new THREE.MeshBasicNodeMaterial();
    eyeMat.colorNode = color(0xffd23f).mul(sin(time.mul(6)).mul(0.3).add(1.6));
    for (const sx of [-1, 1]) {
      head.add(mesh(new THREE.SphereGeometry(H * 0.018, 10, 8), eyeMat, sx * H * 0.045, H * 0.01, H * 0.105));
      const leg = mesh(new THREE.CapsuleGeometry(H * 0.06, H * 0.32, 4, 10), skin, sx * H * 0.08, H * 0.2, 0);
      g.add(leg);
    }
    // One long arm: a stretched limb from the shoulder to a giant hand that does the grabbing
    this.shoulder = new THREE.Vector3(H * 0.17, H * 0.74, 0);
    this.arm = mesh(new THREE.CylinderGeometry(H * 0.035, H * 0.05, 1, 10), skin);
    this.hand = new THREE.Group();
    const palm = mesh(new THREE.SphereGeometry(H * 0.05, 14, 10), skin);
    palm.scale.set(1.2, 0.6, 1);
    this.hand.add(palm);
    for (let i = 0; i < 4; i++) {
      const f = mesh(new THREE.CapsuleGeometry(H * 0.009, H * 0.04, 4, 6), skin, (i - 1.5) * H * 0.022, -H * 0.03, H * 0.03);
      f.rotation.x = 0.6;
      this.hand.add(f);
    }
    g.add(torso, head);
    scene.add(this.arm, this.hand);
    this.arm.visible = this.hand.visible = false;
    g.visible = false;
    this.mixer = null;
    this.clips = new Map();
    this.group = swapIn('monster', g, (gltf) => {
      this.mixer = new THREE.AnimationMixer(gltf.scene);
      for (const clip of gltf.animations) this.clips.set(clip.name.split('|').pop(), this.mixer.clipAction(clip));
      this.play('Flying_Idle');
    });
    scene.add(this.group);
    this.state = null;
  }

  /** Loop the model's clip `name` (when the final model has one), cross-fading from the last. */
  play(name, once = false) {
    const next = this.clips.get(name);
    if (!next || next === this.current) return;
    next.reset().setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity).fadeIn(0.3).play();
    next.clampWhenFinished = once;
    this.current?.fadeOut(0.3);
    this.current = next;
  }

  /** Far in the north, slowly walking in during the last minute of the night. */
  approach(fraction) {
    const g = this.group;
    g.visible = true;
    g.position.set(0, 0, -150 + 60 * fraction);
    g.rotation.set(0, 0, 0);
  }

  /** Midnight: stride into the clearing, then grab each `target` (THREE.Object3D or getter) in turn. */
  attack(targets, onGrab) {
    this.state = { t: 0, targets, onGrab, next: 0 };
    this.group.visible = true;
  }

  /** Returns camera shake strength (0..1) for this frame. */
  update(dt) {
    if (this.group.visible) this.mixer?.update(dt);
    const s = this.state;
    if (!s) return 0;
    s.t += dt;
    this.play(s.t < 4.5 ? 'Fast_Flying' : 'Punch');
    const WALK = 4.5;
    const g = this.group;
    const walk = Math.min(s.t / WALK, 1);
    g.position.z = THREE.MathUtils.lerp(-90, -32, walk);
    g.position.y = Math.abs(Math.sin(s.t * 3)) * 1.5 * (1 - walk);
    let shake = walk < 1 ? 0.5 + 0.5 * Math.abs(Math.sin(s.t * 3)) : 0.25;
    const shoulder = g.localToWorld(this.shoulder.clone());
    const rest = shoulder.clone().add(new THREE.Vector3(6, -20, 8));
    let handAt = rest;
    // After the walk: one grab every 1.6 s, the hand swoops down on the target and lifts it away
    if (walk >= 1) {
      const k = (s.t - WALK) / 1.6;
      const i = Math.floor(k);
      const phase = k - i;
      const target = s.targets[i];
      if (target) {
        const pos = typeof target === 'function' ? target() : target;
        const down = Math.min(phase / 0.5, 1);
        const up = Math.max((phase - 0.6) / 0.4, 0);
        handAt = rest.clone().lerp(pos.clone().setY(pos.y + 1.2), Math.sin(down * Math.PI * 0.5)).lerp(rest, up);
        if (phase >= 0.5 && s.next === i) {
          s.next += 1;
          s.onGrab?.(i);
          shake = 1;
        }
      }
    }
    this.hand.visible = this.arm.visible = true;
    this.hand.position.copy(handAt);
    this.hand.lookAt(shoulder);
    this.arm.position.copy(shoulder).add(handAt).multiplyScalar(0.5);
    this.arm.scale.set(1, shoulder.distanceTo(handAt), 1);
    this.arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), shoulder.clone().sub(handAt).normalize());
    return shake;
  }

  /** Where the hand is (a grabbed player rides in it). */
  get handPosition() {
    return this.hand.position;
  }

  reset() {
    this.state = null;
    this.group.visible = this.arm.visible = this.hand.visible = false;
  }
}
