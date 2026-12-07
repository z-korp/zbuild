import * as THREE from 'three/webgpu';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import Stats from 'three/addons/libs/stats.module.js';
import { Viewmodel } from './viewmodel.js';
import { buildWorld, collide } from './world.js';
import { BREW_SURFACE, BREW_RADIUS, furnishLevel } from './assets.js';
import { Net } from './net.js';
import { ApprenticeKit } from './apprentice.js';
import { DemoBots } from './bots.js';
import { LabView } from './lab.js';
import { Notebook, describeEffect, showReveal } from './notebook.js';
import { GrimoirePages } from './grimoirePages.js';
import { GameAudio } from './audio.js';
import { GAME_NAME } from '../shared/game.js';
import { body, NEUTRAL } from '../shared/physics.js';
import { inPit, PIT_RESPAWN, SPAWN, PEDESTALS, CAULDRON } from '../shared/level.js';

// The game: a co-op party game. A secret grimoire, drawn by the server, gives every
// ingredient hidden properties; potions brewed from them change your body when drunk. Find the
// recipes that get the whole team over the pit, up the ledge and through the tunnel.

document.title = GAME_NAME;
document.getElementById('game-name').textContent = GAME_NAME;

// --- Renderer / scene -------------------------------------------------------
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.autoClear = false; // world, then first-person arms on top
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2140);
scene.fog = new THREE.Fog(0x2a2140, 30, 80);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.03, 300);
camera.rotation.order = 'YXZ';

scene.add(new THREE.HemisphereLight(0xd9c8ff, 0x3b2f52, 1.5));
const sun = new THREE.DirectionalLight(0xfff0dd, 2.0);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 50 });
const PLAYER_BODY_LAYER = 1;
sun.shadow.camera.layers.enable(PLAYER_BODY_LAYER);
scene.add(sun, sun.target);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardNodeMaterial({ color: 0x5b5068, roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(400, 400, 0x6d6280, 0x6d6280);
grid.position.y = 0.002;
scene.add(grid);
buildWorld(scene);
furnishLevel(scene, { primitives: [floor, grid] });

const lab = new LabView(scene);
const pages = new GrimoirePages(); // the notebook, handwritten in the POV grimoire
const notebook = new Notebook(pages);
let spread = 0; // open pages: (2 * spread, 2 * spread + 1)
const audio = new GameAudio(camera);

// --- Movement -----------------------------------------------------------------
/** Ground speed of each move (m/s); the level and the grimoire's solvability check rely on them. */
const MOVE_SPEED = {
  walk: 1.207,
  run: 3.165,
  strafeLeftWalk: 1.252,
  strafeRightWalk: 1.252,
  strafeLeft: 3.268,
  strafeRight: 3.113,
};
const BODY_OFFSET = 0.18; // shadow body sits behind the eye

// --- Player (first person) --------------------------------------------------
const player = new THREE.Group(); // feet position; body yaw follows the camera
scene.add(player);

const fps = new PointerLockControls(camera, renderer.domElement);
const overlay = document.getElementById('overlay');
const overlayPrompt = document.getElementById('overlay-prompt');
/** Lock the pointer and play (a click or a key press: browsers want a user gesture). */
function resume() {
  fps.lock();
  audio.unlock(); // browsers start audio only after a gesture
  if (net) {
    net.name = playerName();
    net.send({ t: 'hello', hue: net.hue, name: net.name });
  }
}
overlay.addEventListener('click', resume);
// Keys that resume from the pause screen. Escape cannot: Chrome takes it to leave pointer lock
// and does not count it as a gesture that may lock again, so it only ever pauses.
const RESUME_KEYS = /^(Enter|Space|Key[WASDENRXGQK]|Arrow\w+|Digit[1-3])$/;
window.addEventListener('keydown', (e) => {
  if (fps.isLocked || chatting || e.repeat || !RESUME_KEYS.test(e.code)) return;
  e.preventDefault();
  resume();
});
fps.addEventListener('lock', () => {
  overlay.classList.add('hidden');
  overlayPrompt.textContent = 'Click or press Enter to resume';
});
let chatting = false;
fps.addEventListener('unlock', () => {
  if (!chatting) overlay.classList.remove('hidden');
  keys.clear(); // keyups can be lost while the pointer is released
});
/** Dev automation (window.__zf) drives the game without pointer lock. */
let scripted = false;
const active = () => fps.isLocked || scripted;

let localBody = null; // full-body apprentice, seen only by the sun's shadow camera
let net = null;
let demoBots = null;
const localAnim = { name: 'idle', back: false };
/** Last upper-body action, numbered, so other players replay it (see Apprentice.action). */
const localAct = { name: null, seq: 0 };
let viewmodel = null;

/** Potion effect on the local player, as the server applied it. */
const effect = { fx: NEUTRAL, until: 0 };
let effectMs = 30_000;
let commitment = null;

new GLTFLoader().load('/models/apprenti_fp.glb', (gltf) => {
  viewmodel = new Viewmodel(gltf);
  viewmodel.addLadleTo(scene);
  viewmodel.onAct = (name) => {
    localAct.name = name;
    localAct.seq += 1;
  };
  lab.carrySocket = viewmodel.socket;
  refreshHeld();
  showSpread(spread);
});

new GLTFLoader().load('/models/apprenti.glb', (gltf) => {
  const kit = new ApprenticeKit(gltf);
  const room = new URLSearchParams(location.search).get('room') ?? 'lobby';
  const base = import.meta.env.VITE_ROOM_URL ?? `ws://${location.hostname || 'localhost'}:8790`;
  const status = document.getElementById('net-status');
  const bots = Math.min(Math.max(Number(new URLSearchParams(location.search).get('bots')) || 0, 0), 2);
  if (bots) demoBots = new DemoBots(`${base}/room/${room}`, bots); // ?bots=2: demo players (2 at most)
  net = new Net(`${base}/room/${room}`, scene, (hue) => kit.create(hue), (text) => (status.textContent = text), {
    name: playerName(),
    onState: (remote, state) => lab.setRemoteHand(remote.id, remote.body, state.hand, state.potions),
    onLeave: (remote) => lab.remoteHeld.delete(remote.id),
    onMessage: receive,
  });
  // Own body on its own layer: only the sun's shadow camera sees it
  localBody = kit.create(net.hue);
  localBody.model.position.z = -BODY_OFFSET;
  localBody.model.traverse((o) => {
    if (o.isMesh) o.layers.set(PLAYER_BODY_LAYER);
  });
  player.add(localBody.model);
});

/** Put pages (2s, 2s + 1) on the open grimoire. */
function setPage(mesh, i) {
  const m = viewmodel.pageMaterials[mesh];
  m.map = pages.texture(i);
  m.needsUpdate = true;
}
function showSpread(s) {
  setPage('Grimoire_PageL', 2 * s);
  setPage('Grimoire_PageR', 2 * s + 1);
}

/** Show the inventory in the first-person hand and pick the matching resting pose. */
function refreshHeld() {
  viewmodel?.setHeld(lab.showHeld());
}

/** Game messages from the server (net.js handles presence and snapshots). */
function receive(msg) {
  switch (msg.t) {
    case 'welcome':
      lab.myId = msg.id;
      effectMs = msg.effectMs;
      lab.setIngredients(msg.ingredients);
      pages.title = net?.name ? `${net.name}'s grimoire` : 'My grimoire';
      notebook.setIngredients(msg.ingredients);
      ingredientNames = new Map(msg.ingredients.map((i) => [i.id, i.name]));
      player.position.fromArray(msg.spawn);
      break;
    case 'lab':
      lab.sync(msg);
      if (msg.commitment !== commitment) {
        commitment = msg.commitment;
        hud.seal.textContent = `Grimoire sealed · ${commitment.slice(0, 16)}…`;
      }
      break;
    case 'inventory': {
      const poured = lab.hand && !msg.hand && lab.nearCauldron(player.position);
      const gained = (msg.hand && !lab.hand) || msg.belt.length > lab.belt.length;
      audio.blip(poured ? 'pour' : gained ? 'pickup' : 'drop');
      lab.setInventory(msg.hand, msg.belt);
      // An action in progress swaps the hand's content at its key moment (release, grab)
      if (!viewmodel?.oneShot?.at) refreshHeld();
      renderBelt();
      break;
    }
    case 'brewed':
      startStir(); // only the brewer gets this message
      notebook.brewed(msg.id, msg.recipe);
      renderBelt();
      break;
    case 'brewing':
      audio.blip('brew');
      lab.burst(new THREE.Vector3(0, 1.2, 5.5), 0xb388ff);
      break;
    case 'drank':
      onDrank(msg);
      break;
    case 'faded':
      setEffect(NEUTRAL, 0);
      audio.blip('fade');
      banner('<b>The effect wears off</b>', 2);
      break;
    case 'victory':
      audio.blip('win');
      showReveal(hud.reveal, msg, commitment, new Map(lab.ingredients.map((i) => [i.id, i])));
      fps.unlock();
      break;
    case 'restart':
      hud.reveal.classList.remove('visible');
      player.position.fromArray(msg.spawn);
      setEffect(NEUTRAL, 0);
      lab.setInventory(null, []);
      refreshHeld();
      notebook.clear();
      renderBelt();
      banner('<b>New game · new grimoire</b><br>The old recipes no longer work!', 5);
      break;
    case 'chat':
      pushChat(msg.name, msg.text);
      break;
  }
}
let ingredientNames = new Map();

function positionOf(id) {
  if (id === lab.myId) return player.position.clone().setY(player.position.y + body(effect.fx).eye * 0.8);
  const r = net?.remotes.get(id)?.root;
  return r ? r.position.clone().setY(r.position.y + 1.2 * r.scale.y) : null;
}

function onDrank(msg) {
  const from = positionOf(msg.by);
  const to = positionOf(msg.target);
  const boom = msg.effect.backfire;
  const tint = boom ? 0xff3d00 : 0xb388ff;
  if (msg.by !== msg.target && from && to) lab.throwFlask(from, to, tint);
  else if (to) lab.burst(to, tint, boom);
  if (boom && to) setTimeout(() => lab.burst(to, 0xff6e40, true), msg.by !== msg.target ? 450 : 0);

  const recipe = notebook.drank(msg.potion, msg.effect);
  const who = msg.target === lab.myId ? 'You' : net?.remotes.get(msg.target)?.name ?? '?';
  const what = describeEffect(msg.effect);
  const fromRecipe = recipe ? `<br><small>your recipe: ${recipe.map((id) => ingredientNames.get(id) ?? id).join(' + ')}</small>` : '';
  if (msg.target === lab.myId) {
    audio.blip(boom ? 'boom' : 'drink');
    if (boom) {
      // Blown back and up, no effect
      const back = new THREE.Vector3();
      camera.getWorldDirection(back).setY(0).normalize().multiplyScalar(-7);
      velocity.copy(back);
      verticalSpeed = 6;
      grounded = false;
      shake = 0.6;
      setEffect(NEUTRAL, 0);
    } else setEffect(msg.effect, effectMs);
  } else audio.blip(boom ? 'boom' : 'splash');
  banner(`<b>${who}: ${boom ? 'the potion EXPLODES!' : what}</b>${fromRecipe}`, 4);
}

function setEffect(fx, ms) {
  effect.fx = fx.backfire ? NEUTRAL : { scale: fx.scale, gravity: fx.gravity, speed: fx.speed };
  effect.until = ms ? performance.now() + ms : 0;
}

// --- Input ------------------------------------------------------------------
const keys = new Set();

/** One verb per key, also callable from the dev automation hook. */
const verbs = {
  /** E: context action (take an ingredient / pour it / pick up a potion / drop the ingredient). */
  use() {
    if (lab.hand) {
      viewmodel?.act('throw', { at: refreshHeld });
      net?.send({ t: lab.nearCauldron(player.position) ? 'pour' : 'discard' });
      return;
    }
    const potion = lab.aimedPotion(camera, player.position);
    if (potion !== null) {
      if (lab.belt.length < 3) viewmodel?.act('pickup', { target: lab.potions.get(potion)?.root.position, at: refreshHeld });
      return net?.send({ t: 'pick', id: potion });
    }
    const shelf = lab.nearestShelf(player.position);
    if (shelf >= 0) {
      const [x, , z] = PEDESTALS[shelf];
      viewmodel?.act('grab', { target: new THREE.Vector3(x, 1, z), at: refreshHeld });
      net?.send({ t: 'take', i: shelf });
    }
  },
  brew() {
    if (!lab.nearCauldron(player.position)) return banner('<b>Get closer to the cauldron to stir</b>', 2);
    net?.send({ t: 'brew' });
  },
  empty: () => net?.send({ t: 'empty' }),
  select(slot) {
    if (slot < lab.belt.length) lab.selected = slot;
    if (!viewmodel?.oneShot?.at) refreshHeld();
    renderBelt();
  },
  drink() {
    if (!lab.belt.length) return;
    viewmodel?.act('drink', { at: refreshHeld });
    net?.send({ t: 'drink', slot: lab.selected });
  },
  /** Q: put the selected potion down in front of you. */
  drop() {
    if (!lab.belt.length) return;
    const p = ahead(0.9);
    viewmodel?.act('pickup', { target: new THREE.Vector3(...p), at: refreshHeld });
    net?.send({ t: 'drop', p, slot: lab.selected });
  },
  /** G: throw the selected potion at the teammate under the crosshair, or lob it forward. */
  throw() {
    if (!lab.belt.length) return;
    viewmodel?.act('throw', { at: refreshHeld });
    const target = aimedTeammate();
    if (target !== null) net?.send({ t: 'drink', target, slot: lab.selected });
    else net?.send({ t: 'drop', p: ahead(6), slot: lab.selected });
  },
  /** N: take the grimoire out (open on the latest pages) or put it away. */
  book() {
    if (!viewmodel) return;
    if (viewmodel.bookOpen) return viewmodel.closeBook();
    spread = pages.spreads - 1;
    showSpread(spread);
    viewmodel.openBook();
  },
  /** Click with the grimoire open: turn the right page (back to the start after the last one). */
  flip() {
    if (!viewmodel?.bookOpen || viewmodel.oneShot?.name === 'bookFlip') return;
    const next = (spread + 1) % pages.spreads;
    // The turning page shows the current right page, its back the new left page; the new right
    // page is already underneath. The left page changes once the turning page has landed.
    setPage('Grimoire_PageFlip', 2 * spread + 1);
    setPage('Grimoire_PageFlipBack', 2 * next);
    setPage('Grimoire_PageR', 2 * next + 1);
    viewmodel.flipPage(() => {
      setPage('Grimoire_PageL', 2 * next);
      spread = next;
    });
  },
  /** Click with empty hands: a playful punch (no effect on the game). */
  punch: () => viewmodel?.act('punch'),
  home() {
    player.position.set((SPAWN.minX + SPAWN.maxX) / 2, 0, (SPAWN.minZ + SPAWN.maxZ) / 2);
    velocity.set(0, 0, 0);
  },
};

/**
 * Stirring: line the player up in front of the cauldron so the ladle's bowl, which sits at a
 * fixed point in camera space mid-stir, lands in the brew. Movement and look ease there and are
 * held for the length of fp_stir.
 */
let stirAlign = null; // { x, z, yaw, pitch }
const STIR_RADIUS = 0.08; // body radius against the cauldron while stirring
function startStir() {
  if (!viewmodel) return;
  const b = viewmodel.stirBowl; // camera space: x right, y up, -z ahead
  const eyeY = player.position.y + body(effect.fx).eye;
  const target = BREW_SURFACE - 0.06; // bowl centre just under the surface
  // Pitch that brings the bowl to the surface height
  let pitch = 0;
  let best = Infinity;
  for (let a = -1.3; a <= 0.4; a += 0.01) {
    const y = b.y * Math.cos(a) - b.z * Math.sin(a); // rotation about X by the pitch
    const err = Math.abs(eyeY + y - target);
    if (err < best) {
      best = err;
      pitch = a;
    }
  }
  const ahead = -(b.y * Math.sin(pitch) + b.z * Math.cos(pitch)); // horizontal reach in front of the eye
  const [cx, , cz] = CAULDRON;
  const yaw = Math.atan2(-(cx - player.position.x), -(cz - player.position.z)); // face the cauldron
  const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const r = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  // Aim the bowl at the middle, or as far in as standing outside the pot allows
  // The pot's mouth is narrower than its belly: while stirring the player may lean in against the
  // pot (a thinner body radius, see updatePlayer), and the bowl stays within the mouth
  const minStand = 0.88 + STIR_RADIUS + 0.02;
  const inset = Math.max(0, Math.min(BREW_RADIUS * 0.6, minStand - ahead));
  const x = cx - f.x * (ahead + inset) - r.x * b.x;
  const z = cz - f.z * (ahead + inset) - r.z * b.x;
  stirAlign = { x, z, yaw, pitch };
  viewmodel.act('stir');
}

function updateStir(dt) {
  if (stirAlign && viewmodel?.oneShot?.name !== 'stir') stirAlign = null;
  lab.stirPoint = stirAlign ? viewmodel.ladleBowl.getWorldPosition(new THREE.Vector3()) : null;
  if (!stirAlign) return false;
  const k = 1 - Math.exp(-10 * dt);
  player.position.x += (stirAlign.x - player.position.x) * k;
  player.position.z += (stirAlign.z - player.position.z) * k;
  velocity.set(0, 0, 0);
  let dy = stirAlign.yaw - camera.rotation.y;
  dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  camera.rotation.y += dy * k;
  camera.rotation.x += (stirAlign.pitch - camera.rotation.x) * k;
  return true;
}

/** Point on the floor `d` meters ahead (kept at the player's floor height). */
function ahead(d) {
  const f = new THREE.Vector3();
  camera.getWorldDirection(f).setY(0).normalize();
  const p = player.position.clone().addScaledVector(f, d);
  return [p.x, player.position.y, p.z].map((v) => Math.round(v * 100) / 100);
}

/** Remote player under the crosshair within throwing range, or null. */
function aimedTeammate() {
  const ray = new THREE.Ray();
  camera.getWorldPosition(ray.origin);
  camera.getWorldDirection(ray.direction);
  const box = new THREE.Box3();
  const hit = new THREE.Vector3();
  let best = null;
  let bestD = 13;
  for (const remote of net?.remotes.values() ?? []) {
    const s = remote.root.scale.y;
    box.setFromCenterAndSize(remote.root.position.clone().setY(remote.root.position.y + 0.85 * s), new THREE.Vector3(0.9 * s, 1.8 * s, 0.9 * s));
    if (ray.intersectBox(box, hit) && hit.distanceTo(ray.origin) < bestD) {
      bestD = hit.distanceTo(ray.origin);
      best = remote.id;
    }
  }
  return best;
}

window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.repeat || !active()) return;
  if (e.code === 'KeyN') verbs.book();
  if (viewmodel?.bookOpen) return; // hands busy with the grimoire
  if (e.code === 'KeyE') verbs.use();
  if (e.code === 'KeyR') verbs.brew();
  if (e.code === 'KeyX') verbs.empty();
  if (e.code === 'KeyG') verbs.throw();
  if (e.code === 'KeyQ') verbs.drop();
  if (/^Digit[1-3]$/.test(e.code)) verbs.select(Number(e.code.at(-1)) - 1);
  if (e.code === 'KeyK') verbs.home();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
renderer.domElement.addEventListener('mousedown', (e) => {
  if (!fps.isLocked || e.button !== 0) return;
  if (viewmodel?.bookOpen) return verbs.flip();
  if (clickTakes()) verbs.use();
  else if (lab.belt.length && !lab.hand) verbs.drink();
  else if (!lab.hand) verbs.punch();
});

/**
 * A click takes what E would take, with empty hands: the potion under the crosshair (room
 * left in the satchel), else the nearest ingredient when no potion is carried (a carried one
 * is drunk on click).
 */
function clickTakes() {
  if (lab.hand) return false;
  if (lab.aimedPotion(camera, player.position) !== null) return lab.belt.length < 3;
  return !lab.belt.length && lab.nearestShelf(player.position) >= 0;
}
window.addEventListener('blur', () => keys.clear());

const velocity = new THREE.Vector3();
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const wish = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
let verticalSpeed = 0;
let grounded = true;
let shake = 0;

function updatePlayer(dt) {
  if (effect.until && performance.now() > effect.until + 1500) setEffect(NEUTRAL, 0); // server's 'faded' was lost
  const b = body(effect.fx);
  camera.getWorldDirection(forward);
  forward.y = 0;
  forward.normalize();
  right.crossVectors(forward, UP);
  player.rotation.y = Math.atan2(forward.x, forward.z);

  let f = 0;
  let r = 0;
  const stirring = updateStir(dt);
  if (active() && !stirring) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) r += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) r -= 1;
  }
  const running = keys.has('ShiftLeft') || keys.has('ShiftRight');

  let clipName = 'idle';
  if (f !== 0 && Math.abs(f) >= Math.abs(r)) clipName = running ? 'run' : 'walk';
  else if (r > 0) clipName = running ? 'strafeRight' : 'strafeRightWalk';
  else if (r < 0) clipName = running ? 'strafeLeft' : 'strafeLeftWalk';
  const clipSpeed = MOVE_SPEED[clipName] ?? 0;

  // Steer on the ground, keep momentum in the air (so a running jump carries)
  wish.set(0, 0, 0).addScaledVector(forward, f).addScaledVector(right, r);
  if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(clipSpeed * b.moveFactor);
  if (grounded) velocity.lerp(wish, 1 - Math.exp(-10 * dt));
  player.position.addScaledVector(velocity, dt);

  if (grounded && active() && keys.has('Space')) {
    verticalSpeed = b.jumpSpeed;
    grounded = false;
  }
  verticalSpeed -= b.gravity * dt;
  player.position.y += verticalSpeed * dt;
  const ground = collide(player.position, stirring ? STIR_RADIUS : b.radius, b.height, b.step);
  if (player.position.y <= ground) {
    player.position.y = ground;
    verticalSpeed = 0;
    grounded = true;
  } else if (verticalSpeed <= 0 && player.position.y - ground > 0.05) {
    grounded = false; // walked off an edge
  }
  if (inPit(player.position.toArray())) {
    player.position.fromArray(PIT_RESPAWN);
    velocity.set(0, 0, 0);
    audio.blip('boom');
    banner('<b>Splash! The acid throws you back to the edge.</b>', 2);
  }

  const speed = Math.hypot(velocity.x, velocity.z);
  airTime = grounded ? 0 : airTime + dt;
  localAnim.name = airTime > 0.12 ? 'jump' : clipName; // ignore stepping off a stair
  localAnim.back = f < 0 && (clipName === 'walk' || clipName === 'run');
  localAnim.running = running;
  localBody?.update(localAnim.name, speed, localAnim.back, effect.fx.scale, dt);
  player.scale.setScalar(effect.fx.scale);

  // Eye height eases toward the new body size, so growing reads as growing
  eye = THREE.MathUtils.lerp(eye, b.eye, 1 - Math.exp(-5 * dt));
  shake = Math.max(0, shake - dt);
  const jitter = shake * 0.25;
  camera.position.set(
    player.position.x + (Math.random() - 0.5) * jitter,
    player.position.y + eye + (Math.random() - 0.5) * jitter,
    player.position.z + (Math.random() - 0.5) * jitter
  );
}
let eye = body().eye;
let airTime = 0;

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
  line.textContent = `${name}: ${text}`;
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

// --- HUD ----------------------------------------------------------------------
const hud = {
  hint: document.getElementById('hud-hint'),
  banner: document.getElementById('hud-banner'),
  effect: document.getElementById('hud-effect'),
  seal: document.getElementById('hud-seal'),
  reveal: document.getElementById('reveal'),
  belt: document.getElementById('belt'),
};
let bannerTimer = null;
function banner(html, seconds = 5) {
  hud.banner.innerHTML = html;
  hud.banner.classList.add('visible');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => hud.banner.classList.remove('visible'), seconds * 1000);
}

function updateHud() {
  const hand = lab.hand;
  const parts = [];
  if (viewmodel?.bookOpen) parts.push('[click] turn the page · [N] close the grimoire');
  else {
    if (hand) {
      parts.push(lab.nearCauldron(player.position) ? `[E] pour ${ingredientNames.get(hand)} into the cauldron` : `[E] drop ${ingredientNames.get(hand)}`);
    } else {
      const take = clickTakes() ? '[E / click]' : '[E]';
      if (lab.aimedPotion(camera, player.position) !== null) parts.push(lab.belt.length < 3 ? `${take} pick up the potion` : 'satchel full');
      else {
        const shelf = lab.nearestShelf(player.position);
        if (shelf >= 0) parts.push(`${take} take ${lab.ingredients[shelf].name}`);
      }
      const drink = clickTakes() ? '' : '[click] drink · ';
      if (lab.belt.length) parts.push(aimedTeammate() !== null ? `${drink}[G] throw at this teammate` : `${drink}[G] throw · [Q] put down`);
    }
    if (lab.nearCauldron(player.position) && lab.cauldron?.length) {
      const inside = lab.cauldron.map((id) => ingredientNames.get(id) ?? id).join(' + ');
      parts.push(`Cauldron: ${inside}${lab.cauldron.length >= 2 ? ' · [R] brew' : ''} · [X] empty`);
    }
  }
  const text = parts.join('   ');
  if (hud.hint.textContent !== text) hud.hint.textContent = text;
  hud.hint.classList.toggle('low', !!viewmodel?.bookOpen); // under the open grimoire

  const left = effect.until ? Math.max(0, Math.ceil((effect.until - performance.now()) / 1000)) : 0;
  const fxText = left ? `EFFECT · ${describeEffect({ ...effect.fx, backfire: false })} · ${left} s` : '';
  if (hud.effect.textContent !== fxText) hud.effect.textContent = fxText;
}

/** Satchel slots: the potion's recipe when this player brewed it, otherwise a mystery. */
function renderBelt() {
  hud.belt.innerHTML = lab.belt
    .map((id, i) => {
      const key = notebook.mine.get(id);
      const label = key ? key.split('+').map((k) => ingredientNames.get(k) ?? k).join(' + ') : 'unknown potion';
      return `<div class="slot${i === lab.selected ? ' sel' : ''}"><b>${i + 1}</b> ${label}</div>`;
    })
    .join('');
}

// --- Loop -------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const stats = new Stats(); // FPS counter, top-left
document.body.appendChild(stats.dom);

const timer = new THREE.Timer();
renderer.setAnimationLoop((t) => {
  timer.update(t);
  const dt = Math.min(timer.getDelta(), 0.05);
  updatePlayer(dt);
  lab.update(dt);
  demoBots?.update(dt);
  updateHud();
  net?.update(dt, () => ({
    p: [player.position.x, player.position.y, player.position.z].map((v) => Math.round(v * 100) / 100),
    yaw: player.rotation.y,
    pitch: camera.rotation.x,
    anim: localAnim.name,
    back: localAnim.back,
    act: localAct.name,
    actSeq: localAct.seq,
    book: !!viewmodel?.bookOpen,
  }));
  sun.position.set(player.position.x + 6, 14, player.position.z + 4);
  sun.target.position.copy(player.position);
  // Ground pick-up tilts the view down for the length of the reach (not kept by the mouse look)
  const tilt = viewmodel?.cameraPitch ?? 0;
  camera.rotation.x -= tilt;
  viewmodel?.update(camera, dt, Math.hypot(velocity.x, velocity.z), grounded, localAnim.running);

  renderer.clear();
  renderer.render(scene, camera);
  if (viewmodel) {
    renderer.clearDepth();
    renderer.render(viewmodel.scene, viewmodel.camera);
  }
  camera.rotation.x += tilt;
  stats.update();
});

// Test hook (dev server only): lets a script play without pointer lock
if (import.meta.env.DEV) {
  window.__zf = {
    player,
    camera,
    keys,
    verbs,
    lab,
    notebook,
    effect,
    net: () => net,
    viewmodel: () => viewmodel,
    set scripted(v) {
      scripted = v;
    },
    teleport(x, y, z) {
      player.position.set(x, y, z);
      velocity.set(0, 0, 0);
      verticalSpeed = 0;
    },
    look(yaw, pitch = 0) {
      camera.rotation.set(pitch, yaw, 0);
    },
  };
}
