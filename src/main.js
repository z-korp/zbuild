import * as THREE from 'three/webgpu';
import { hue, texture } from 'three/tsl';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import Stats from 'three/addons/libs/stats.module.js';
import { Viewmodel, availableItems, showItem } from './viewmodel.js';
import { createProps, collideProps, Facility, colliders } from './props.js';
import { insideMaze } from '../shared/maze.js';
import { Scanner } from './scan.js';
import { Net } from './net.js';
import { extractHeldItems, createRemoteKit } from './heldItems.js';
import { LootView, LOOT_LABELS, ATTRIBUTE_LABELS, inShip } from './loot.js';
import { MonsterView } from './monster.js';
import { GameAudio } from './audio.js';

// --- Renderer / scene -------------------------------------------------------
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // retina at 2× costs more than it shows
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.autoClear = false; // world, then first-person arms on top
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xd8dce2);
scene.fog = new THREE.Fog(0xd8dce2, 40, 120);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 300);
camera.rotation.order = 'YXZ';

const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 50 });
const PLAYER_BODY_LAYER = 1;
sun.shadow.camera.layers.enable(PLAYER_BODY_LAYER);
scene.add(sun, sun.target);

// --- White grid floor -------------------------------------------------------
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(400, 400),
  new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.9 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const gridMinor = new THREE.GridHelper(400, 400, 0xc4c8cf, 0xc4c8cf);
const gridMajor = new THREE.GridHelper(400, 40, 0x9aa0aa, 0x9aa0aa);
gridMinor.position.y = 0.001;
gridMajor.position.y = 0.002;
scene.add(gridMinor, gridMajor);
createProps();
const facility = new Facility(scene);
facility.build(1); // offline layout until the server sends the round's seed
const scanner = new Scanner(camera);
scanner.occluders = colliders; // live list: rebuilt in place with each facility
const loot = new LootView(scene, scanner);
const monster = new MonsterView(scene);
const audio = new GameAudio(camera);
audio.attachGrowl(monster.root);
{
  const box = new THREE.Box3();
  scanner.addTarget(monster.root, 'Créature', 'monster:0', () =>
    monster.root.visible ? box.setFromCenterAndSize(monster.root.position.clone().setY(0.95), new THREE.Vector3(0.7, 1.9, 0.7)) : box.makeEmpty()
  );
}

// --- Character asset --------------------------------------------------------
// coolalien.glb: Mixamo-rigged CoolAlien (100Avatars, CC0) with in-place Mixamo clips.
// Source model height is ~9.93 units; root-motion speeds below were measured from the
// original FBX clips (units/s) before root motion was stripped.
const MODEL_HEIGHT = 9.93;
const PLAYER_HEIGHT = 1.6;
const MODEL_SCALE = PLAYER_HEIGHT / MODEL_HEIGHT;
const CLIP_SPEED = {
  walk: 7.49 * MODEL_SCALE,
  run: 19.64 * MODEL_SCALE,
  strafeLeftWalk: 7.77 * MODEL_SCALE,
  strafeRightWalk: 7.77 * MODEL_SCALE,
  strafeLeft: 20.28 * MODEL_SCALE,
  strafeRight: 19.32 * MODEL_SCALE,
};
const EYE_HEIGHT = 1.45;
const BODY_RADIUS = 0.3;
const STEP_HEIGHT = 0.35;
const BODY_OFFSET = 0.18; // body sits behind the eye so looking down shows feet, not the torso inside

/**
 * Skinned copy of an alien asset whose textured skin is hue-rotated (same palette, different
 * tint). Untextured meshes (held items) keep their materials.
 */
function createAlien(source, hueShift, scale = 1) {
  const model = cloneSkinned(source);
  model.scale.setScalar(scale);
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.frustumCulled = false;
    const source = o.material;
    if (!source.map) return;
    const material = new THREE.MeshStandardNodeMaterial({ roughness: source.roughness, metalness: source.metalness });
    material.colorNode = hueShift ? hue(texture(source.map), hueShift) : texture(source.map);
    o.material = material;
  });
  return model;
}

// --- Player (first person) --------------------------------------------------
const player = new THREE.Group(); // feet position; body yaw follows the camera
scene.add(player);
if (import.meta.env.DEV) window.__zf = { player, camera, facility, renderer, scene, sun, scanner: () => scanner, loot: () => loot, vm: () => viewmodel, npcs: () => npcs }; // test hook (dev server only)

const fps = new PointerLockControls(camera, renderer.domElement);
const overlay = document.getElementById('overlay');
overlay.addEventListener('click', () => {
  fps.lock();
  audio.unlock(); // browsers start audio only after a gesture
  // The name may have been typed after connecting: (re)announce it
  if (net) {
    net.name = playerName();
    net.send({ t: 'hello', hue: net.hue, name: net.name });
  }
});
fps.addEventListener('lock', () => overlay.classList.add('hidden'));
let chatting = false;
fps.addEventListener('unlock', () => {
  if (!chatting) overlay.classList.remove('hidden');
  keys.clear(); // keyups can be lost while the pointer is released
});

let mixer = null;
let net = null;
let lastItemScan = null; // item id this player last scanned (T shares that clue)
const localAnim = { name: 'idle', back: false };
let viewmodel = null;
const actions = {};
let current = null;

function play(name, fade = 0.2) {
  const next = actions[name];
  if (!next || next === current) return;
  next.reset().play();
  if (current) next.crossFadeFrom(current, fade, true);
  current = next;
}

// --- NPCs + first-person arms (pose authored in assets/blender/coolalien_fp.blend) -------------------------------------------------------------------
const npcs = []; // { root, mixer }
const NPC_COUNT = 4; // test dummies: each one is a skinned mesh in every shadow pass

let resolveHeldItems;
const heldItemsReady = new Promise((r) => (resolveHeldItems = r));

new GLTFLoader().load('/models/coolalien_fp.glb', (gltf) => {
  resolveHeldItems(extractHeldItems(gltf)); // before the viewmodel re-parents the scene
  // NPCs: same Blender pose, seen from outside, to judge the flashlight grip in third person.
  // Cloned before the viewmodel re-parents the original into camera space.
  const items = availableItems(gltf);
  for (let i = 0; i < NPC_COUNT; i++) {
    // A loose crowd on the landing field west of the ship, facing it
    const angle = (i / NPC_COUNT) * Math.PI * 2;
    const radius = 2 + (i % 3) * 1.5;
    const root = createAlien(gltf.scene, ((i + 1) / (NPC_COUNT + 1)) * Math.PI * 2);
    root.getObjectByName('FP_Camera')?.removeFromParent();
    const holdClip = showItem(root, gltf.animations, items[i % items.length]);
    root.position.set(-11 + Math.sin(angle) * radius, 0, 14 + Math.cos(angle) * radius);
    root.rotation.y = angle + Math.PI + (Math.random() - 0.5) * 0.8; // roughly facing the center
    scene.add(root);

    const npcMixer = new THREE.AnimationMixer(root);
    const hold = npcMixer.clipAction(holdClip);
    hold.time = Math.random() * holdClip.duration;
    hold.timeScale = 0.9 + Math.random() * 0.2;
    hold.play();
    npcs.push({ root, mixer: npcMixer });
    const npcBox = new THREE.Box3();
    scanner.addTarget(root, `Alien #${String(i + 1).padStart(2, '0')}`, `npc:${i}`, () =>
      npcBox.setFromCenterAndSize(root.position.clone().setY(0.85), new THREE.Vector3(0.6, 1.7, 0.6))
    );
  }

  viewmodel = new Viewmodel(gltf, scene);
  loot.carrySocket = viewmodel.carrySocket;
  scanner.display = viewmodel.scannerScreen;
  scanner.warmup(renderer, scene, [npcs[0].root, npcs[1].root]); // flashlight NPC, scanner NPC
});

new GLTFLoader().load('/models/coolalien.glb', async (gltf) => {
  // Player body lives on its own layer: invisible to the camera, seen only by the sun's
  // shadow camera, so it casts a ground shadow but none from the flashlight in your head.
  const body = createAlien(gltf.scene, 0, MODEL_SCALE);
  body.position.z = -BODY_OFFSET;
  body.traverse((o) => {
    if (o.isMesh) o.layers.set(PLAYER_BODY_LAYER);
  });
  player.add(body);

  mixer = new THREE.AnimationMixer(body);
  for (const c of gltf.animations) actions[c.name] = mixer.clipAction(c);
  play('idle', 0);

  // Multiplayer: other players are hue-shifted aliens driven by the locomotion clips.
  const room = new URLSearchParams(location.search).get('room') ?? 'lobby';
  const base = import.meta.env.VITE_ROOM_URL ?? 'ws://localhost:8790';
  const status = document.getElementById('net-status');
  const remoteKit = createRemoteKit(await heldItemsReady, gltf.scene, MODEL_SCALE, gltf.animations);
  loot.remoteOf = (id) => net.remotes.get(id)?.root ?? null;
  net = new Net(
    `${base}/room/${room}`,
    scene,
    (hue) => {
      const root = createAlien(gltf.scene, hue, MODEL_SCALE);
      return { root, clips: remoteKit.clips, items: remoteKit.attach(root) };
    },
    (text) => (status.textContent = text),
    {
      onJoin: (remote) => {
        for (const entry of loot.items.values()) loot.place(entry); // they may already carry something
        const box = new THREE.Box3();
        scanner.addTarget(remote.root, remote.name, `player:${remote.id}`, () =>
          box.setFromCenterAndSize(remote.root.position.clone().setY(0.85), new THREE.Vector3(0.6, 1.7, 0.6))
        );
      },
      onLeave: (remote) => scanner.removeTarget(remote.root),
      onScan: (key) => scanner.scanRemote(key),
      onWelcome: (msg) => {
        loot.myId = msg.id;
        if (msg.spawn) player.position.fromArray(msg.spawn);
        hud.role.textContent = `SCANNER : ${ATTRIBUTE_LABELS[msg.role] ?? msg.role}`;
      },
      onLoot: (msg) => {
        const wasCarrying = loot.carried();
        facility.build(msg.seed);
        Object.assign(round, { number: msg.round, quota: msg.quota, bank: msg.bank ?? 0, endsAt: performance.now() + msg.endsIn, seconds: msg.roundMs / 1000 });
        loot.sync(msg.items);
        viewmodel?.setCarrying(loot.carried() !== null);
        if (loot.carried() !== wasCarrying) audio.blip(loot.carried() !== null ? 'pickup' : 'drop');
      },
      onScanResult: (msg) => {
        scanner.applyResult(msg.target, { attr: ATTRIBUTE_LABELS[msg.attr], lo: msg.lo, hi: msg.hi });
        audio.blip('result');
        lastItemScan = Number(msg.target.split(':')[1]);
      },
      onSold: (msg) => showSold(msg),
      onQuota: (msg) => showQuota(msg),
      name: playerName(),
      onChat: (msg) => pushChat(msg.name, msg.text),
      onMonster: (state) => {
        if (state && state.state !== monster.state && state.state === 'stunned') audio.blip('stun');
        monster.apply(state);
        audio.setGrowl(monster.state);
      },
      onCaught: (msg) => {
        if (msg.t === 'caught') {
          audio.blip('caught');
          player.position.fromArray(msg.spawn);
          banner('<b>La créature t’a attrapé !</b><br>Tu te réveilles dans le vaisseau. Ton objet est resté sur place.', 5);
        } else banner(`<b>${msg.name} s’est fait attraper</b>`, 4);
      },
    }
  );
});

// --- Input ------------------------------------------------------------------
const keys = new Set();
window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.repeat || !fps.isLocked) return;
  if (e.code === 'KeyE') {
    if (loot.carried() !== null) {
      // Put it down in front of the player
      const f = new THREE.Vector3();
      camera.getWorldDirection(f).setY(0).normalize();
      const p = player.position.clone().addScaledVector(f, 0.9);
      net?.send({ t: 'drop', p: [p.x, player.position.y, p.z].map((v) => Math.round(v * 100) / 100) });
    } else {
      const id = loot.aimed(camera);
      if (id !== null) net?.send({ t: 'grab', id });
    }
  }
  if (e.code === 'KeyB' && inShip(player.position)) net?.send({ t: 'sell' });
  if (e.code === 'KeyQ' && inShip(player.position)) net?.send({ t: 'quota' });
  if (e.code === 'KeyT' && lastItemScan) {
    net?.send({ t: 'tag', id: lastItemScan });
    audio.blip('tag');
    banner('<b>Indice partagé avec l’équipe</b>', 2);
  }
  if (e.code === 'Digit1') viewmodel?.equip('flashlight');
  if (e.code === 'Digit2') viewmodel?.equip('scanner');
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

// Left click uses the held item (flashlight: on/off). The click that locks the pointer is ignored.
renderer.domElement.addEventListener('mousedown', (e) => {
  if (!fps.isLocked || e.button !== 0 || !viewmodel || loot.carried() !== null) return;
  if (viewmodel.item === 'scanner') {
    const key = scanner.scan();
    audio.blip('scan');
    if (key) net?.sendScan(key);
  }
  else viewmodel.useItem();
});

// Mouse wheel cycles held items; throttled because trackpads emit bursts of wheel events.
let lastWheel = 0;
window.addEventListener('wheel', (e) => {
  const now = performance.now();
  if (!fps.isLocked || e.deltaY === 0 || now - lastWheel < 200) return;
  lastWheel = now;
  viewmodel?.cycle(Math.sign(e.deltaY));
});
window.addEventListener('blur', () => keys.clear());

const JUMP_SPEED = 4.5;
const GRAVITY = 14;
const velocity = new THREE.Vector3();
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const wish = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
let verticalSpeed = 0;
let grounded = true;

function updatePlayer(dt) {
  // Camera yaw drives the body; movement is relative to where you look
  camera.getWorldDirection(forward);
  forward.y = 0;
  forward.normalize();
  right.crossVectors(forward, UP);
  player.rotation.y = Math.atan2(forward.x, forward.z);

  let f = 0;
  let r = 0;
  if (fps.isLocked) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) r += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) r -= 1;
  }
  const running = keys.has('ShiftLeft') || keys.has('ShiftRight');

  // Pick the clip from the dominant local direction; its root-motion speed sets the move speed
  let clipName = 'idle';
  if (f !== 0 && Math.abs(f) >= Math.abs(r)) clipName = running ? 'run' : 'walk';
  else if (r > 0) clipName = running ? 'strafeRight' : 'strafeRightWalk';
  else if (r < 0) clipName = running ? 'strafeLeft' : 'strafeLeftWalk';
  const targetSpeed = CLIP_SPEED[clipName] ?? 0;

  wish.set(0, 0, 0).addScaledVector(forward, f).addScaledVector(right, r);
  if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(targetSpeed);
  velocity.lerp(wish, 1 - Math.exp(-10 * dt));
  player.position.addScaledVector(velocity, dt);

  if (grounded && fps.isLocked && keys.has('Space')) {
    verticalSpeed = JUMP_SPEED;
    grounded = false;
  }
  verticalSpeed -= GRAVITY * dt;
  player.position.y += verticalSpeed * dt;
  const ground = collideProps(player.position, BODY_RADIUS, PLAYER_HEIGHT, STEP_HEIGHT);
  if (player.position.y <= ground) {
    player.position.y = ground;
    verticalSpeed = 0;
    grounded = true;
  } else if (verticalSpeed <= 0 && player.position.y - ground > 0.05) {
    grounded = false; // walked off an edge
  }

  // Keep out of NPCs
  for (const { root } of npcs) {
    const dx = player.position.x - root.position.x;
    const dz = player.position.z - root.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0 && dist < BODY_RADIUS * 2) {
      const push = (BODY_RADIUS * 2 - dist) / dist;
      player.position.x += dx * push;
      player.position.z += dz * push;
    }
  }

  if (mixer) {
    play(clipName);
    const speed = velocity.length();
    const backward = f < 0 && (clipName === 'walk' || clipName === 'run');
    localAnim.name = clipName;
    localAnim.back = backward;
    current.timeScale = targetSpeed ? Math.max(speed / targetSpeed, 0.3) * (backward ? -1 : 1) : 1;
    mixer.update(dt);
  }

  camera.position.set(player.position.x, player.position.y + EYE_HEIGHT, player.position.z);
}

// --- Loop -------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const stats = new Stats(); // FPS counter, top-left
document.body.appendChild(stats.dom);

// Day / night: night falls over the second half of each round (N forces it, for testing the
// flashlight). The white sandbox saturates the flashlight in daylight.
const LIGHTING = {
  day: { sky: new THREE.Color(0xd8dce2), hemi: 1.6, sun: 2.2 },
  night: { sky: new THREE.Color(0x0b0e14), hemi: 0.08, sun: 0 },
};
let forceNight = false;
let nightAmount = -1;
function applyLighting(amount) {
  if (Math.abs(amount - nightAmount) < 0.002) return;
  nightAmount = amount;
  const { day, night } = LIGHTING;
  scene.background.copy(day.sky).lerp(night.sky, amount);
  scene.fog.color.copy(scene.background);
  hemi.intensity = THREE.MathUtils.lerp(day.hemi, night.hemi, amount);
  sun.intensity = THREE.MathUtils.lerp(day.sun, night.sun, amount);
  viewmodel?.setDaylight(1 - amount);
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyN' && !e.repeat) forceNight = !forceNight;
});

// --- Round clock ---------------------------------------------------------------
const round = { number: 0, quota: 0, bank: 0, endsAt: 0, seconds: 360 };
let indoor = 0;
function updateRound() {
  const left = Math.max(0, (round.endsAt - performance.now()) / 1000);
  const elapsed = round.endsAt ? 1 - left / round.seconds : 0;
  // Inside the facility it's dark whatever the time: the roof blocks the sun
  indoor = THREE.MathUtils.lerp(indoor, insideMaze(player.position.toArray()) && player.position.y < 3 ? 1 : 0, 0.06);
  const night = forceNight ? 1 : THREE.MathUtils.smoothstep(elapsed, 0.45, 0.85);
  applyLighting(Math.max(night, indoor * 0.85));
  if (!round.endsAt) return;
  const text = `MANCHE ${round.number} · ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')} · QUOTA ${round.quota} ¢ · BANQUE ${round.bank} ¢`;
  if (hud.round.textContent !== text) hud.round.textContent = text;
  hud.round.classList.toggle('urgent', left < 45);
}

// --- Name & chat ---------------------------------------------------------------
const nameInput = document.getElementById('name-input');
try {
  nameInput.value = localStorage.getItem('zfusion-name') ?? '';
} catch {}
function playerName() {
  const name = nameInput.value.trim().slice(0, 20);
  try {
    localStorage.setItem('zfusion-name', name);
  } catch {}
  return name;
}
nameInput.addEventListener('click', (e) => e.stopPropagation()); // typing a name doesn't start the game
nameInput.addEventListener('keydown', (e) => e.stopPropagation());

const chatLog = document.getElementById('chat-log');
const chatInput = document.getElementById('chat-input');
function pushChat(name, text) {
  const line = document.createElement('div');
  line.textContent = `${name} : ${text}`;
  chatLog.append(line);
  while (chatLog.children.length > 7) chatLog.firstChild.remove();
  setTimeout(() => line.classList.add('old'), 12000);
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Enter' || !fps.isLocked) return;
  e.preventDefault();
  keys.clear();
  chatInput.classList.add('open');
  chatting = true;
  fps.unlock(); // free the keyboard while typing
  chatInput.focus();
});
chatInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.code === 'Enter' || e.code === 'Escape') {
    const text = chatInput.value.trim();
    if (e.code === 'Enter' && text) net?.send({ t: 'chat', text });
    chatInput.value = '';
    chatInput.classList.remove('open');
    chatInput.blur();
    chatting = false;
    fps.lock();
  }
});

// --- Loot HUD ----------------------------------------------------------------
const hud = {
  role: document.getElementById('hud-role'),
  hint: document.getElementById('hud-hint'),
  sold: document.getElementById('hud-sold'),
  round: document.getElementById('hud-round'),
};
let soldTimer = null;
function banner(html, seconds = 7) {
  hud.sold.innerHTML = html;
  hud.sold.classList.add('visible');
  clearTimeout(soldTimer);
  soldTimer = setTimeout(() => hud.sold.classList.remove('visible'), seconds * 1000);
}
function showSold(msg) {
  const lines = msg.items.map((i) => `${LOOT_LABELS[i.type] ?? i.type} · ${i.price} ¢`);
  const verdict = msg.met ? `Quota ${msg.quota} ¢ atteint` : `Quota ${msg.quota} ¢ raté`;
  const outcome = msg.gameOver
    ? `<br><b>PARTIE PERDUE — équipe renvoyée après ${msg.round} manche(s), ${msg.bank} ¢ gagnés. Nouvelle partie.</b>`
    : `<br>Total de la partie : ${msg.bank} ¢ · manche ${msg.round + 1} suivante`;
  audio.blip(msg.met ? 'yes' : 'no');
  banner(
    `<b>Manche ${msg.round} vendue par ${msg.by} : ${msg.total} ¢ — ${verdict}</b>` +
      (lines.length ? '<br>' + lines.join('<br>') : '<br>Cargaison vide') +
      outcome,
    msg.gameOver ? 12 : 7
  );
  lastItemScan = null; // item ids are reused next round
  // Everyone heads back to the ship for the next round
  player.position.set((Math.random() - 0.5) * 2, 0.25, 13 + Math.random() * 2);
}
function showQuota(msg) {
  audio.blip(msg.met ? 'yes' : 'no');
  banner(`<b>Terminal (${msg.by}) : quota ${msg.quota} ¢ ${msg.met ? 'ATTEINT ✓' : 'PAS ENCORE ✗'}</b><br>valeur de la cargaison non révélée`, 5);
}
function updateHint() {
  let text = '';
  const carried = loot.carried();
  if (carried !== null) text = inShip(player.position) ? '[E] déposer dans le vaisseau' : '[E] poser';
  else {
    const id = loot.aimed(camera);
    if (id !== null) text = `[E] ramasser · ${LOOT_LABELS[loot.items.get(id).state.type]}`;
  }
  if (lastItemScan !== null && loot.items.has(lastItemScan) && carried === null) text += `${text ? '   ' : ''}[T] partager l’indice`;
  if (inShip(player.position)) text += `${text ? '   ' : ''}VAISSEAU · ${loot.shipCount()} objet(s) · [Q] quota ? · [B] partir et vendre`;
  if (hud.hint.textContent !== text) hud.hint.textContent = text;
}

const timer = new THREE.Timer();
renderer.setAnimationLoop((t) => {
  timer.update(t);
  const dt = Math.min(timer.getDelta(), 0.05);
  updatePlayer(dt);
  for (const npc of npcs) npc.mixer.update(dt);
  scanner.update(dt);
  monster.update(dt);
  updateHint();
  updateRound();
  net?.update(dt, () => ({
    p: [player.position.x, player.position.y, player.position.z].map((v) => Math.round(v * 100) / 100),
    yaw: player.rotation.y,
    pitch: camera.rotation.x,
    item: viewmodel?.item ?? 'flashlight',
    light: !!viewmodel?.light.visible,
    anim: localAnim.name,
    back: localAnim.back,
  }));
  sun.position.set(player.position.x + 6, 14, player.position.z + 4);
  sun.target.position.copy(player.position);
  viewmodel?.update(camera, dt, Math.hypot(velocity.x, velocity.z), grounded);

  renderer.clear();
  renderer.render(scene, camera);
  if (viewmodel) {
    renderer.clearDepth();
    renderer.render(viewmodel.scene, viewmodel.camera);
  }
  stats.update();
});
