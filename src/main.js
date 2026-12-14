import * as THREE from 'three/webgpu';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import Stats from 'three/addons/libs/stats.module.js';
import { pass, mix, screenUV, uv, vec2, vec3, vec4, float, length, smoothstep, dot, sin, cos } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { Viewmodel } from './viewmodel.js';
import { buildWorld, collide } from './world.js';
import { BREW_SURFACE, BREW_RADIUS, furnishLevel, setAssetCompileHook } from './assets.js';
import { setupAtmosphere, dread } from './atmosphere.js';
import { fx, beautyApi } from './beauty.js';
import { updateMotes } from './motes.js';
import { Net } from './net.js';
import { LocalRoom } from './localRoom.js';
import { ApprenticeKit } from './apprentice.js';
import { MUSHY_GLB_URL, heldSkinTextures, idleSkinTextures } from './mushy.js';
import { DemoBots } from './bots.js';
import { LabView } from './lab.js';
import { VfxSystem, effectPalette } from './vfx.js';
import { BrewFx, brewView } from './brewFx.js';
import { BrewLoader } from './brewLoader.js';
import { Notebook, describeEffect, showReveal } from './notebook.js';
import { GrimoirePages } from './grimoirePages.js';
import { GameAudio } from './audio.js';
import { QuestView } from './portalQuest.js';
import { burrowHint, TINY_EXPIRED } from './stoneInteraction.js';
import { Spectre, SPECTRE_BEATS } from './spectre.js';
import { IntroFlythrough } from './introFlythrough.js';
import { groundElevation } from './forest.js';
import { GAME_NAME } from '../shared/game.js';
import { takeSeat, gameHref } from './seat.js';
import { parseLaunchMode } from './launchMode.js';
import { SessionWallet, injectedWallet, onWalletAvailable, watchWalletPrompts } from './web3/session.js';
import { FheHud } from './web3/fheHud.js';
import { MockChain } from './web3/mockChain.js';
import { PartyScene } from './lobby/partyScene.js';
import { PartyClient } from './lobby/partyClient.js';
import { normalizeCode, isCode } from '../shared/party.js';
import { SKINS, DEFAULT_SKIN, isSkin, skinOf, freeSkin, skinThumbUrl } from '../shared/skins.js';
import { SkinRewardCard, readOwnedSkins } from './web3/skins.js';
import { copyText } from './ui/clipboard.js';
import {
  initOverlayUI,
  fitBottomHud,
  renderSeal,
  renderClock,
  renderHeldItem,
  renderBeltSlots,
  renderPrivateClue,
  renderHint,
  renderBookHint,
  renderEffect,
  renderGameOver,
  celebrateVictory,
  createBannerController,
  pushChatLine,
} from './ui/hud.js';
import { createBoot } from './ui/boot.js';
import { initTutorial } from './ui/tutorial.js';
import { initObjectiveHint } from './ui/objectiveHint.js';
import './ui/objectiveHint.css';
import {
  BASE,
  applyKnockback,
  BURROW_EXIT_SCALE,
  body,
  createBurrowState,
  createJumpState,
  createKnockback,
  NEUTRAL,
  resetBurrowState,
  stepBurrowBody,
  stepHorizontalVelocity,
  stepJump,
  stepKnockback,
} from '../shared/physics.js';
import { PUNCH_COOLDOWN_MS } from '../shared/punch.js';
import { HOME, CAULDRON, STONE_SPOTS, PORTAL, inAcid, inBurrow } from '../shared/level.js';
import { INGREDIENTS } from '../shared/grimoire.js';
import { NIGHT_MS } from '../shared/lab.js';
import { stoneGauges, gaugeText, opensText } from '../shared/effectRead.js';

// The game: a co-op alchemy party game in a moonlit Night Forest. A secret grimoire, drawn by
// the server, gives every ingredient hidden properties; forage ingredients in the woods, bring
// them back to the central cauldron, brew secret potions, and watch what happens when drunk.

document.title = GAME_NAME;
document.getElementById('game-name').textContent = GAME_NAME;

// --- Renderer / scene -------------------------------------------------------
// ?gputime=1 turns on WebGPU timestamp queries (GPU frame time for profiling).
const renderer = new THREE.WebGPURenderer({ antialias: true, trackTimestamp: new URLSearchParams(location.search).has('gputime') });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.03, 300);
camera.rotation.order = 'YXZ';

const PLAYER_BODY_LAYER = 1;
const atmosphere = setupAtmosphere(renderer, scene, PLAYER_BODY_LAYER);

// World pass + quarter-res soft bloom on what glows (moon, campfire, embers, brew) + subtle
// cinematic color grading & light edge vignette; the first-person arms are composited cleanly
// on top (transparent clear) so hands & grimoire stay crisp and unaffected by bloom/vignette.
renderer.setClearColor(0x000000, 0);
const pipeline = new THREE.RenderPipeline(renderer);
const worldTexture = pass(scene, camera).getTextureNode('output');
// "Potion taking effect" (src/brewFx.js): a gentle swirl of the screen edges, beating with the
// build-up; the centre (crosshair) stays still. Zero when idle, so it costs one rotated lookup.
const brewC = uv().sub(0.5);
const brewEdge = smoothstep(0.12, 0.62, length(brewC.mul(vec2(1.12, 0.96))));
const brewAngle = brewView.amount.mul(brewEdge).mul(sin(brewView.phase.mul(0.5).add(length(brewC).mul(10)))).mul(0.03);
const brewUv = vec2(
  brewC.x.mul(cos(brewAngle)).sub(brewC.y.mul(sin(brewAngle))),
  brewC.x.mul(sin(brewAngle)).add(brewC.y.mul(cos(brewAngle)))
).add(0.5);
const worldColour = worldTexture.sample(brewUv);
const bloomPass = bloom(worldTexture, 0.28, 0.34, 1.04).setResolutionScale(0.25);
const worldLit = worldColour.add(bloomPass);
// Subtle filmic night balance: gentle vibrancy boost + soft edge vignette (center untouched)
const luma = dot(worldLit.rgb, vec3(0.299, 0.587, 0.114));
const legacyRgb = mix(vec3(luma, luma, luma), worldLit.rgb, float(1.07));
const vigDist = length(screenUV.sub(0.5).mul(vec2(1.12, 0.96)));
const legacyVignette = mix(float(0.84), float(1.0), smoothstep(0.76, 0.28, vigDist));
// Beauty `grade` (linear HDR, before tone mapping): split toning, cool blue shadows and warm highlights
// (the hearth pool is the only bright warm area, so warmth lands around the cauldron), a touch
// more saturation, a faint blue black floor and a softer vignette.
const shadowW = smoothstep(0.12, 0.0, luma);
const highW = smoothstep(0.18, 0.9, luma);
let beautyRgb = mix(vec3(luma, luma, luma), worldLit.rgb, float(1.14));
// Gentle contrast around mid grey: deeper shadows, same highlights
beautyRgb = beautyRgb.div(0.18).max(0).pow(1.1).mul(0.18);
beautyRgb = beautyRgb.mul(mix(vec3(1.0), vec3(0.84, 0.94, 1.14), shadowW.mul(0.55)));
beautyRgb = beautyRgb.mul(mix(vec3(1.0), vec3(1.08, 1.0, 0.88), highW.mul(0.4)));
beautyRgb = beautyRgb.add(vec3(0.0015, 0.0025, 0.0055));
const beautyVignette = mix(float(0.8), float(1.0), smoothstep(0.85, 0.25, vigDist));
const worldGraded = vec4(mix(legacyRgb.mul(legacyVignette), beautyRgb.mul(beautyVignette), fx.grade), float(1.0));
// Build-up tint: the screen edges breathe in the mystery colour with each heartbeat, and flash the
// effect's colour when it lands (over the arms too, so the frame reads as one).
const brewPulse = sin(brewView.phase).mul(0.5).add(0.5);
const brewTint = brewView.amount.mul(smoothstep(0.22, 0.8, vigDist)).mul(brewPulse.mul(0.6).add(0.4));
const brewPop = brewView.pop.mul(smoothstep(0.1, 0.8, vigDist)).mul(0.4);
const withBrew = (rgb) =>
  vec4(rgb.mul(brewTint.mul(0.45).oneMinus()).add(brewView.color.mul(brewTint.mul(0.75))).add(brewView.popColor.mul(brewPop)), float(1.0));
// Midnight dread (src/atmosphere.js): the frame drains to a cold, dark, desaturated violet and the
// edges close in. Zero the rest of the night.
const dreadLuma = dot(worldGraded.rgb, vec3(0.299, 0.587, 0.114));
const dreadRgb = mix(vec3(dreadLuma), worldGraded.rgb, float(0.35)).mul(vec3(0.62, 0.58, 0.78));
const dreadVignette = smoothstep(0.95, 0.2, vigDist);
const worldDread = mix(worldGraded.rgb, dreadRgb.mul(dreadVignette), dread);
pipeline.outputNode = withBrew(worldDread);
/** Composite the arms over the world once the viewmodel exists. */
function addViewmodelPass(vm) {
  const arms = pass(vm.scene, vm.camera).getTextureNode('output');
  pipeline.outputNode = withBrew(mix(worldDread, arms.rgb, arms.a));
  pipeline.needsUpdate = true;
}

const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardNodeMaterial({ color: 0x5b5068, roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(400, 400, 0x6d6280, 0x6d6280);
grid.position.y = 0.002;
scene.add(grid);
/**
 * Build the shaders of the whole scene. compileAsync only warms what the camera frustum holds:
 * everything else (stones, quest rocks, far props, pond life) used to build its shaders the first
 * time the player turned towards it, a 3 to 8 ms hitch each. compileAsync collects its render list
 * synchronously once the renderer is initialised, so culling comes back right after the call.
 */
function warmScene() {
  if (!renderer.hasInitialized()) return Promise.resolve();
  const culled = [];
  scene.traverse((o) => {
    if (o.frustumCulled) {
      o.frustumCulled = false;
      culled.push(o);
    }
  });
  // The midnight spectre is hidden all night: show it for the render list, so its skinned toon
  // shaders are built at load and midnight does not hitch
  const spectreShown = spectre.root.visible;
  spectre.root.visible = true;
  const done = renderer.compileAsync(scene, camera);
  spectre.root.visible = spectreShown;
  for (const o of culled) o.frustumCulled = true;
  return done;
}
let compileTimer = null;
function scheduleCompile() {
  clearTimeout(compileTimer);
  compileTimer = setTimeout(() => warmScene().catch(() => {}), 200);
}
// The boot screen (index.html) stays up until assets, shader warm-up and first frames are done
const boot = createBoot({ renderer, warm: warmScene });
setAssetCompileHook(scheduleCompile);
// Grass field quality: ?grass=off|low|high (default high); J cycles it in game.
const grassLabel = Object.assign(document.createElement('div'), { id: 'grass-quality' });
grassLabel.style.cssText = 'position:fixed;bottom:4px;left:4px;font:11px monospace;color:#cfe;opacity:.75;pointer-events:none';
document.body.appendChild(grassLabel);
const { grass, ready: worldReady } = buildWorld(scene, {
  grassQuality: new URLSearchParams(location.search).get('grass') ?? 'high',
  onGrassQuality: (level) => (grassLabel.textContent = `grass: ${level} (J)`),
});
furnishLevel(scene, { grid, floor });
boot.require(worldReady);

const vfx = new VfxSystem(scene, renderer);
const brewFx = new BrewFx(scene, vfx, { onBeat: (level) => audio.blip('bubble', level) });
const brewLoader = new BrewLoader(scene, vfx);
const lab = new LabView(scene, vfx);
const pages = new GrimoirePages(); // the illustrated POV grimoire
const notebook = new Notebook(pages);
let spread = 0; // open pages: (2 * spread, 2 * spread + 1)
let jumpToNotes = false; // jumps to freshly inked notes next time the grimoire opens
const audio = new GameAudio(camera);
const quest = new QuestView(scene); // the broken portal, the 3 stone challenges, the stones
quest.holderPosition = (id) => positionOf(id);
const spectre = new Spectre(scene); // midnight: grabs and eats each player, in their own POV
boot.require(spectre.ready);
spectre.ready.then(scheduleCompile);

// --- Night clock ------------------------------------------------------------------
/** The night runs from 22:00 to midnight over the server's night length. */
const night = { ms: 11 * 60_000, deadline: performance.now() + 11 * 60_000, warned: false, nextBeat: 0, beats: 0, ended: false };
function setNight(leftMs, totalMs = night.ms) {
  if (!Number.isFinite(leftMs)) return;
  night.ms = totalMs;
  night.deadline = performance.now() + leftMs;
}
/** Midnight game over sequence in progress: { msg, beat, shown }. */
let midnight = null;
/** ?midnight=1 (review): every night strikes midnight a couple of seconds after it starts. */
const DEBUG_MIDNIGHT = new URLSearchParams(location.search).get('midnight') === '1';
/** ?clock=20x (review): the night runs that many times faster, to watch the spectre come in a minute. */
const CLOCK_SCALE = Math.min(Math.max(parseFloat(new URLSearchParams(location.search).get('clock') ?? '') || 1, 1), 1000);

// --- Movement -----------------------------------------------------------------
/** Ground speed of each move (m/s), derived directly from shared/physics.js BASE speeds. */
const MOVE_SPEED = {
  walk: BASE.walkSpeed,
  run: BASE.runSpeed,
  strafeLeftWalk: BASE.walkSpeed * 0.96,
  strafeRightWalk: BASE.walkSpeed * 0.96,
  strafeLeft: BASE.runSpeed * 0.95,
  strafeRight: BASE.runSpeed * 0.95,
};
/** An ingredient aimed at within this many metres (but beyond reach) gets a "walk closer" prompt. */
const SIGHT_RANGE = 9;
const BODY_OFFSET = 0.18; // shadow body sits behind the eye

// --- Player (first person) --------------------------------------------------
const player = new THREE.Group(); // feet position; body yaw follows the camera
scene.add(player);

const fps = new PointerLockControls(camera, renderer.domElement);
const overlay = document.getElementById('overlay');
const params = new URLSearchParams(location.search);
/**
 * Default landing (`/`): 3D Web3 / on-chain party lobby (`?web3=1` and `?lobby=1` remain aliases).
 * Explicit `?room=<name>` joins a relay room directly; `?party=<code>` auto-joins that party.
 * Opt-out offline solo mode: `?offline=1` or `?web3=0` (in-browser local room, no relay or chain).
 */
const LAUNCH = parseLaunchMode(params);
const DIRECT_ROOM = LAUNCH.room;
const PARTY_CODE = LAUNCH.partyCode;
const WANT_WEB3 = LAUNCH.mode === 'web3';
const RELAY = import.meta.env.VITE_ROOM_URL ?? `ws://${location.hostname || 'localhost'}:8790`;
let web3Mode = LAUNCH.mode !== 'offline';
let localRoom = null;
let introPending = false;
const intro = new IntroFlythrough({
  camera,
  player,
  spectre,
  quest,
  lab,
  groundElevation,
  onStart: () => {
    keys.clear();
    velocity.set(0, 0, 0);
    Object.assign(knockback, createKnockback());
    verticalSpeed = 0;
    overlayUI.markEntered();
    overlay.classList.add('hidden');
  },
  onComplete: ({ lockPointer }) => {
    keys.clear();
    velocity.set(0, 0, 0);
    camFov = 75;
    eye = body(bodyFx).eye;
    overlayUI.markEntered();
    overlay.classList.add('hidden');
    banners.flush();
    armDebugMidnight();
    if (lockPointer && !scripted && !navigator.webdriver && document.hasFocus()) {
      fps.lock();
    }
  },
});

function tryStartIntro() {
  if (!lobby.entered || midnight || intro.active || !intro.shouldAutoPlay()) {
    introPending = false;
    return false;
  }
  if (tutorial.isOpen() || window.bootScreen?.active || document.body.classList.contains('booting') || lab.ingredients.length === 0) {
    introPending = true;
    return true;
  }
  introPending = false;
  if (net) {
    net.name = playerName();
    net.hello();
  }
  return intro.start();
}

const enterGame = () => {
  if (!lobby.entered) return; // the lobby's buttons start the game
  audio.unlock(); // browsers start audio only after a gesture
  if (net) {
    net.name = playerName();
    net.hello();
  }
  if (!tutorial.isOpen() && intro.shouldAutoPlay() && tryStartIntro()) return;
  fps.lock();
};
const tutorial = initTutorial({
  onClose: () => {
    if (lobby.entered && !fps.isLocked && !midnight && intro.shouldAutoPlay()) tryStartIntro();
  },
});
const overlayUI = initOverlayUI({
  overlay,
  onTutorial: () => tutorial.open(),
  onEnter: enterGame,
  onReturnClearing: () => verbs.home(),
  onOpenWeb3Lobby: () => openWeb3Lobby(),
  onJoinCode: (code) => openWeb3Lobby(code),
});
fps.addEventListener('lock', () => {
  overlayUI.markEntered();
  overlay.classList.add('hidden');
  banners.flush();
  armDebugMidnight();
});
/** ?midnight=1: strike midnight 2.5 s into each night, once the player is in (review shortcut). */
let debugMidnightArmed = false;
function armDebugMidnight() {
  if (!DEBUG_MIDNIGHT || debugMidnightArmed || night.ended) return;
  debugMidnightArmed = true;
  setTimeout(() => {
    // A local night is in this tab; a relay accepts it only with ZF_DEV=1 (never in production)
    if (localRoom) localRoom.lab.midnightAt = Date.now();
    else net?.send({ t: 'dev', nightLeft: 0 });
  }, 2500);
}
let chatting = false;
fps.addEventListener('unlock', () => {
  if (!chatting && !midnight) {
    overlayUI.onUnlock();
    overlay.classList.remove('hidden');
  }
  keys.clear(); // keyups can be lost while the pointer is released
});
/** Dev automation (window.__zf) drives the game without pointer lock. */
let scripted = false;
const active = () => (fps.isLocked || scripted) && !midnight && !intro.active;

let localBody = null; // full-body apprentice, seen only by the sun's shadow camera
let net = null;
/** This tab's seat in the relay room (src/seat.js), so a reload or a closed tab rejoins the round. */
let seat = null;
let demoBots = null;
const localAnim = { name: 'idle', back: false };
/** Last upper-body action, numbered, so other players replay it (see Apprentice.action). */
const localAct = { name: null, seq: 0 };
let viewmodel = null;

/** Potion effect on the local player, as the server applied it. */
const effect = { fx: NEUTRAL, until: 0, ms: 0 };
/** Deferred full-size restore when Tiny expires while still inside the Narrow Burrow. */
const burrowState = createBurrowState();
let bodyFx = NEUTRAL;
let bodyScale = 1;
let effectMs = 30_000;
let commitment = null;
/** What this browser saw of the round, for the end-of-round check on Sepolia (src/web3/verifyReveal.js). */
let roundSeen = { drinks: [] };

const charLoader = new GLTFLoader();
const mushyPromise = charLoader.loadAsync(MUSHY_GLB_URL);
const bookPromise = charLoader.loadAsync('/models/apprenti_fp.glb?v=grimoire2');
boot.require(mushyPromise);
boot.require(bookPromise);

const localNetState = () => ({
  p: [player.position.x, player.position.y, player.position.z].map((v) => Math.round(v * 100) / 100),
  yaw: player.rotation.y,
  pitch: camera.rotation.x,
  anim: localAnim.name,
  back: localAnim.back,
  act: localAct.name,
  actSeq: localAct.seq,
  book: !!viewmodel?.bookOpen,
});

Promise.all([mushyPromise, bookPromise]).then(([mushyGltf, bookGltf]) => {
  viewmodel = new Viewmodel(mushyGltf, bookGltf);
  if (localBody) viewmodel.setSkin(localBody.skin);
  viewmodel.addLadleTo(scene);
  addViewmodelPass(viewmodel);
  viewmodel.onAct = (name) => {
    localAct.name = name;
    localAct.seq += 1;
    localBody?.action(name);
    // Flush state immediately so remote clients receive act/actSeq/book BEFORE inventory changes!
    net?.send({ t: 'state', ...localNetState() });
  };
  lab.carrySocket = viewmodel.socket;
  lab.leftCarrySocket = viewmodel.leftSocket;
  refreshHeld();
  showSpread(spread);
});

const kitPromise = mushyPromise.then((gltf) => new ApprenticeKit(gltf));
kitPromise.then((kit) => {
  partyScene.setKit(kit);
  scheduleCompile();
  if (DIRECT_ROOM) startGame(DIRECT_ROOM);
  else if (!web3Mode) startLocalGame();
});

function teardownGameSession() {
  objectiveHint.reset();
  introPending = false;
  intro.cancel();
  clearTimeout(offchainNoticeTimer);
  offchainNoticeTimer = null;
  demoBots?.close();
  demoBots = null;
  net?.close();
  net = null;
  seat?.release();
  seat = null;
  localRoom?.close();
  localRoom = null;
  if (localBody) {
    localBody.dispose();
    localBody = null;
  }
  lab.remoteHeld.clear();
  brewFx.clear();
  flying.clear();
  brewLoader.clear();
  commitment = null;
  roundSeen = { drinks: [] };
  setClue(null);
  banners.clear();
  endMidnight();
  hud.reveal.classList.remove('visible');
}

function attachLocalBody(kit, hue, skin) {
  // Own body on its own layer: only the sun's shadow camera sees it
  localBody = kit.create(hue, skin);
  localBody.model.position.z = -BODY_OFFSET;
  localBody.model.traverse((o) => {
    o.layers.set(PLAYER_BODY_LAYER);
  });
  player.add(localBody.model);
  viewmodel?.setSkin(skin);
}

/**
 * Offline solo path (?offline=1 or ?web3=0, or "Play offline" in the lobby): start in an
 * in-browser local room with no wallet and no WebSocket relay required. Supports ?bots=N locally.
 */
async function startLocalGame() {
  if (localRoom && !web3Mode) return;
  teardownGameSession();
  web3Mode = false;
  lobby.party?.close();
  lobby.party = null;
  lobby.view = null;
  partyScene.clear();
  lobby.entered = true;
  document.body.classList.add('web2-local');
  document.body.classList.remove('in-lobby');
  if (!fps.isLocked) {
    overlayUI.setMode('title');
    overlay.classList.remove('hidden');
    camera.rotation.set(0, 0, 0); // facing the cauldron from the spawn
  }

  const kit = await kitPromise;
  if (web3Mode) return; // user opted into the web3 lobby while assets loaded
  localRoom = new LocalRoom({ dev: import.meta.env.DEV, nightMs: NIGHT_MS / CLOCK_SCALE });
  const socketFactory = () => localRoom.connect();
  const bots = Math.min(Math.max(Number(params.get('bots')) || 0, 0), 2);
  if (bots) demoBots = new DemoBots('local://solo', bots, socketFactory, collide);
  net = new Net('local://solo', scene, (hue) => kit.create(hue), (text) => overlayUI.setPartyStatus(text), {
    name: playerName() || 'Apprentice',
    localMode: true,
    socketFactory,
    onState: (remote, state) => lab.setRemoteHand(remote.id, remote.body, state.hand, state.potions, state.stone, state.pouch),
    onSnap: (msg) => setNight(msg.night),
    onLeave: (remote) => {
      lab.remoteHeld.delete(remote.id);
      vfx.removePlayerEffect(remote.id);
    },
    onMessage: receive,
  });
  net.hue = lobby.hue;
  net.skin = lobby.skin ?? DEFAULT_SKIN;
  attachLocalBody(kit, net.hue, net.skin);
  scheduleCompile();
}

/**
 * Opt-in online/web3 path: leave the lobby for a relay game room (launched party, or ?room=).
 * The session key signs the room silently, and from here on no wallet is ever asked anything.
 */
async function startGame(room) {
  if (lobby.entered && web3Mode && net) return;
  partyScene.setMouseLookEnabled(false);
  teardownGameSession();
  web3Mode = true;
  lobby.entered = true;
  document.body.classList.remove('web2-local', 'in-lobby');
  const kit = await kitPromise;
  const wallet = ensureWeb3Wallet();
  lobby.handshake = await wallet.handshake(room);
  lobby.party?.close();
  lobby.party = null;
  partyScene.clear();
  overlay.classList.remove('hidden'); // "Click to play": pointer lock needs the player's click
  camera.rotation.set(0, 0, 0); // facing the cauldron from the spawn
  fheHud.setSession(lobby.handshake);
  lobby.gameRoom = room;
  overlayUI.setRoom(room);
  // Any prompt from here on is a bug, but for the wallet a winner connects to receive their skin
  watchWalletPrompts(() => skinReward.expectingPrompt || fheHud.walletPrompt());

  const bots = Math.min(Math.max(Number(params.get('bots')) || 0, 0), 2);
  if (bots) demoBots = new DemoBots(`${RELAY}/room/${room}`, bots, undefined, collide); // ?bots=2: demo players (2 at most)
  seat = takeSeat(room);
  // The address bar leads back here, even once the relay forgot the party (?room= wins at startup)
  history.replaceState(null, '', gameHref(location.href, room, lobby.view?.code ?? (PARTY_CODE || null)));
  net = new Net(`${RELAY}/room/${room}`, scene, (hue) => kit.create(hue), (text) => {
    overlayUI.setPartyStatus(text);
    skinReward.connectionStatus(text);
  }, {
    name: playerName(),
    seat: seat.token,
    onState: (remote, state) => lab.setRemoteHand(remote.id, remote.body, state.hand, state.potions, state.stone, state.pouch),
    onSnap: (msg) => setNight(msg.night),
    onLeave: (remote) => {
      lab.remoteHeld.delete(remote.id);
      vfx.removePlayerEffect(remote.id);
    },
    onMessage: receive,
  });
  net.hue = lobby.hue;
  net.skin = lobby.skin ?? DEFAULT_SKIN;
  net.session = lobby.handshake;
  attachLocalBody(kit, net.hue, net.skin);
  scheduleCompile();
}

/** Put pages (2s, 2s + 1) on the open grimoire (color + emissive arcane glow maps). */
function setPage(mesh, i) {
  viewmodel?.setPageTexture(mesh, pages.texture(i), pages.glowTexture(i));
}
function showSpread(s) {
  setPage('Grimoire_PageL', 2 * s);
  setPage('Grimoire_PageR', 2 * s + 1);
}

/** Show the inventory in the first-person hand and pick the matching resting pose. */
function refreshHeld() {
  const kind = lab.showHeld();
  viewmodel?.setHeld(kind, lab.stone === null ? lab.carried : 1);
  localBody?.setPose(viewmodel?.bookOpen ? 'book' : kind);
}

/** Game messages from the server (net.js handles presence and snapshots). */
function receive(msg) {
  objectiveHint.receive(msg);
  if (web3Mode) mockChain.observe(msg);
  switch (msg.t) {
    case 'knockback': {
      const local = msg.to === lab.myId;
      const target = local ? localBody : net?.remotes.get(msg.to)?.body;
      target?.hit(msg.vx, msg.vz, msg.power);
      const at = new THREE.Vector3(...msg.p);
      const distance = player.position.distanceTo(at);
      vfx.punchImpact(at, msg.power);
      if (local) {
        applyKnockback(knockback, msg);
        verticalSpeed = Math.max(verticalSpeed, msg.vy);
        grounded = false;
        jumpState.bufferTimer = jumpState.coyoteTimer = 0;
        stirAlign = null; // a hit frees a player who was leaning over the cauldron
        vfx.addTrauma(0.48 * Math.sqrt(msg.power), '#ffe0ae', 0.22);
      }
      if (local || distance < 20) audio.blip('punch', local ? 1 : Math.max(0, 1 - distance / 20));
      break;
    }
    case 'fhe':
      if (web3Mode) fheHud.receive(msg);
      // Optional: the relay's drink progress makes the build-up stronger near the end
      if (msg.kind === 'op' && msg.op === 'drink' && msg.step) brewFx.setStep(msg.by, msg.step);
      break;
    case 'welcome':
      // ?clock=Nx in a relay room: a relay started with ZF_DEV=1 shortens its night (others ignore it)
      if (CLOCK_SCALE > 1 && !localRoom) net?.send({ t: 'dev', nightMs: NIGHT_MS / CLOCK_SCALE });
      lab.myId = msg.id;
      effectMs = msg.effectMs;
      lab.setIngredients(msg.ingredients);
      pages.title = net?.name ? `${net.name}'s Grimoire` : "Mushy's Grimoire";
      notebook.setIngredients(msg.ingredients);
      ingredientNames = new Map(msg.ingredients.map((i) => [i.id, i.name]));
      if (privateClue) renderPrivateClue(hud.clue, privateClue, ingredientNames);
      placeAt(msg.spawn);
      if (msg.resumed) {
        introPending = false;
        intro.markPlayed();
        resumeSeat(msg.you);
      }
      // Reconnected, but the relay no longer knows this round (it restarted): a new round begins
      else if (msg.reconnect) newRound(msg.spawn, '<b>The relay restarted</b><br>A new game begins, with a new grimoire.');
      else if (intro.shouldAutoPlay()) tryStartIntro();
      break;
    case 'lab':
      lab.sync(msg);
      brewLoader.sync(lab.potions);
      onQuestChange(quest.sync(msg));
      pages.setQuestState({ stones: msg.stones, sockets: msg.sockets, portalOpen: msg.portalOpen });
      setNight(msg.nightLeft, msg.nightMs);
      // The seal is accepted once a round ('pending' until the chain has it): a relay cannot swap
      // it mid-round for the one of another room; 'restart' clears it for the next round
      if (msg.commitment !== commitment && (commitment === null || commitment === 'pending')) {
        commitment = msg.commitment;
        // Seen from the start: the seal arrived in the round's first minute
        if (commitment !== 'pending') roundSeen = { ...roundSeen, sealAt: Date.now(), fromStart: msg.nightLeft > msg.nightMs - 60_000 };
        pages.setCommitment(commitment);
        renderSeal(hud.seal, commitment);
        fheHud.setSeal(commitment);
      }
      break;
    case 'inventory': {
      if (msg.stone != null && lab.stone === null && (lab.hand || lab.pouch.length)) banner('<b>Stone taken.</b><br>Your ingredients are on the ground nearby.', 4);
      const pouch = msg.pouch ?? [];
      const carried = (msg.hand ? 1 : 0) + pouch.length;
      const poured = carried < lab.carried && lab.nearCauldron(player.position);
      const stone = msg.stone ?? null;
      const gained = carried > lab.carried || msg.belt.length > lab.belt.length || (stone !== null && lab.stone === null);
      if (!(lab.stone !== null && stone === null && quest.canSet(player.position, lab.stone))) audio.blip(poured ? 'pour' : gained ? 'pickup' : 'drop');
      lab.setInventory(msg.hand, msg.belt, stone, pouch);
      // An action in progress swaps the hand's content at its key moment (release, grab)
      if (!viewmodel?.oneShot?.at) refreshHeld();
      renderBelt();
      break;
    }
    case 'stoneLanded': {
      const at = new THREE.Vector3(...msg.p);
      const level = Math.max(0, 1 - player.position.distanceTo(at) / 28);
      if (msg.reason) {
        if (msg.by === lab.myId) banner(msg.reason === 'acid'
          ? '<b>The stone sank in the acid and returned to its pedestal.</b>'
          : '<b>The stone returned safely to its pedestal.</b>', 3);
      } else if (level > 0) {
        vfx.landingDust(at, 0.8, 0.8);
        audio.blip('stoneLand', level);
      }
      break;
    }
    case 'brewed':
      startStir(); // only the brewer gets this message
      audio.blip('stir');
      notebook.brewed(msg.id, msg.recipe);
      jumpToNotes = true;
      renderBelt();
      break;
    case 'note':
      // FHEVM: the potion's private tasting note is sealed for this player's session key
      readNote(msg.potion, msg.note);
      break;
    case 'clue':
      // This player's private clue for the round: one fact about the grimoire, theirs alone
      readClue(msg.clue);
      break;
    case 'busy':
      // The relay refused a pour: a brew in progress locks the cauldron
      cauldronBusy();
      break;
    case 'brewing':
      audio.blip('brew');
      vfx.cauldronBrewComplete(lab.brew.colour.value.getHex());
      break;
    case 'drinking':
      onDrinking(msg);
      break;
    case 'drank': {
      // Lands when the build-up has had its minimum time (at once if none is running)
      const thrown = flying.delete(msg.target);
      // FHEVM relay: the chain potion id lets the reveal check this drink (src/web3/verifyReveal.js)
      if (msg.effect?.chain?.potion != null) roundSeen.drinks.push({ potionId: msg.effect.chain.potion, effect: msg.effect });
      brewFx.resolve(msg.target, msg.effect, () => onDrank(msg, thrown));
      break;
    }
    case 'fizzled':
      // The chain could not decrypt the drink (FHEVM relay, broadcast with `target`)
      if (msg.target !== undefined) brewFx.cancel(msg.target);
      else brewFx.cancelBy(lab.myId);
      break;
    case 'moved':
      // The relay did not accept where we said we were (server/movement.js): its position wins.
      // `acid`: it saw us in the acid (or flying over it farther than our leap) and sent us home.
      if (msg.acid) {
        if (player.position.distanceTo(new THREE.Vector3(...HOME)) > 0.5) burnInAcid();
      } else placeAt(msg.p);
      break;
    case 'faded': {
      const prevFx = { ...effect.fx };
      setEffect(NEUTRAL, 0);
      const inLowBurrow = burrowState.inside || inBurrow([player.position.x, player.position.y, player.position.z]);
      vfx.effectFade(player.position.clone().setY(player.position.y + eye * 0.7), prevFx);
      audio.blip('fade');
      banner(
        inLowBurrow ? `<b>${lab.stone !== null ? 'Tiny wore off — carry the stone out to grow back.' : TINY_EXPIRED}</b>` : '<b>The effect wears off</b>',
        inLowBurrow ? 3.5 : 2
      );
      break;
    }
    case 'locked': {
      audio.blip('locked');
      const nearestSpot = STONE_SPOTS[msg.id]?.id;
      if (nearestSpot) pages.noteLockedAttempt(nearestSpot);
      if (msg.reason === 'tiny-expired') { banner(`<b>${TINY_EXPIRED}</b>`, 5); break; }
      // Say what this stone asks and how far the taker is from it (the public stone rule)
      const gauge = stoneGauges(effect.until ? effect.fx : null).find((g) => g.spot === nearestSpot);
      banner(`<b>The stone will not budge.</b><br>${gauge ? `Your ${gaugeText(gauge)}.` : 'This spot calls for a different potion.'}`, 4);
      break;
    }
    case 'stoneRejected':
      banner(msg.reason === 'out-of-reach' ? '<b>Step closer to the stone, then press E again.</b>' : '<b>This stone is no longer available here.</b>', 3);
      break;
    case 'socketed':
      audio.blip(msg.open ? 'portal' : 'socket');
      banner(msg.open ? '<b>The portal awakens!</b><br>Walk through it, all of you, before midnight.' : `<b>${esc(msg.by)} set a portal stone</b><br>${msg.count}/3`, 4);
      break;
    case 'through':
      if (msg.id === lab.myId) banner('<b>You went through the portal!</b><br>Waiting for the others…', 5);
      else banner(`<b>${esc(msg.name)} went through the portal</b>`, 3);
      break;
    case 'midnight':
      if (ended?.t === msg.t) break; // back in the room during an end already shown
      ended = msg;
      startMidnight(msg);
      break;
    case 'victory':
      if (ended?.t === msg.t) {
        if (msg.skinReward?.stage === 'unavailable') skinReward.unavailable();
        break;
      }
      ended = msg;
      night.ended = true; // the spectre stops where it is, the heartbeat too
      if (web3Mode) skinReward.begin(msg.skinReward);
      audio.setMood('end');
      audio.blip('win');
      vfx.victoryBurst(PORTAL_CENTER);
      celebrateVictory(); // in front of the reveal panel, which covers the 3D burst
      showReveal(hud.reveal, msg, commitment, new Map(lab.ingredients.map((i) => [i.id, i])), roundSeen);
      fps.unlock();
      break;
    case 'revealed':
      // FHEVM mode: the grimoire, decrypted on chain after the end was shown
      if (!ended) break;
      Object.assign(ended, { reveal: msg.reveal, revealing: false });
      if (ended.t === 'victory') showReveal(hud.reveal, ended, commitment, new Map(lab.ingredients.map((i) => [i.id, i])), roundSeen);
      else if (midnight?.shown) renderGameOver(hud.gameover, { msg: ended });
      break;
    case 'restart':
      newRound(msg.spawn, '<b>New game · new grimoire</b><br>The old recipes no longer work!');
      break;
    case 'chat':
      pushChat(msg.name, msg.text);
      break;
    case 'skinOffer':
      if (web3Mode) skinReward.offer(msg);
      break;
    case 'skinUnavailable':
      if (web3Mode) skinReward.unavailable();
      break;
    case 'skin':
      skinReward.update(msg);
      if (msg.stage === 'revealed' && isSkin(msg.skin)) {
        lobby.owned.add(msg.skin);
        renderSkins();
      }
      break;
  }
}

/** The relay put this player back in their seat: where they looked, what they carried, their notebook. */
function resumeSeat(you) {
  camera.rotation.set(you.pitch, you.yaw + Math.PI, 0); // the body faces away from the camera's -Z
  // The notebook first: the satchel names the potions this player brewed from it
  notebook.clear();
  for (const b of you.brewed) notebook.brewed(b.id, b.recipe);
  for (const b of you.brewed) if (b.note) readNote(b.id, b.note);
  for (const d of you.drunk) notebook.drank(d.potion, d.effect);
  lab.setInventory(you.hand, you.belt, you.stone, you.pouch);
  refreshHeld();
  renderBelt();
  if (you.fx?.ms > 0) setEffect(you.fx, you.fx.ms);
  else setEffect(NEUTRAL, 0);
  resetBurrowState(burrowState, player.position);
  bodyFx = stepBurrowBody(burrowState, player.position, effect.fx).fx;
  bodyScale = bodyFx.scale;
  eye = body(bodyFx).eye;
  banner(you.through ? '<b>Welcome back</b><br>You already went through the portal.' : '<b>Welcome back</b><br>You are where you left off.', 4);
}

/** A new round in the same room: everything of the last one goes. */
function newRound(spawn, text) {
  ended = null;
  audio.setMood('play');
  commitment = null;
  roundSeen = { drinks: [] };
  hud.reveal.classList.remove('visible');
  if (midnight) {
    camera.rotation.set(0, 0, 0); // the spectre left the head tilted at its mouth
    if (!fps.isLocked) overlay.classList.remove('hidden'); // "Click to play" again
  }
  endMidnight();
  debugMidnightArmed = false;
  if (fps.isLocked) armDebugMidnight();
  placeAt(spawn);
  nextPunchAt = 0;
  setEffect(NEUTRAL, 0);
  resetBurrowState(burrowState, spawn);
  bodyFx = NEUTRAL;
  bodyScale = 1;
  brewFx.clear();
  flying.clear();
  brewLoader.clear();
  lab.setInventory(null, [], null);
  refreshHeld();
  notebook.clear();
  setClue(null);
  pages.setQuestState({ resetLocks: true });
  spread = 0;
  jumpToNotes = false;
  renderBelt();
  skinReward.newRound();
  banner(text, 5);
}
let ingredientNames = new Map(INGREDIENTS.map((i) => [i.id, i.name]));
/** The round's end message (victory or midnight), completed by 'revealed' in FHEVM mode. */
let ended = null;
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Midnight with the portal still broken: game over, in first person. Input locks, the HUD goes,
 * the night drains dark and the fog closes in; a giant spectre rises in front of the camera,
 * grabs it, brings it to its mouth and bites (src/spectre.js). Every client plays this for its
 * own camera when the room's 'midnight' arrives; the other players simply vanish.
 */
function startMidnight(msg) {
  introPending = false;
  intro.cancel();
  night.ended = true;
  keys.clear();
  velocity.set(0, 0, 0);
  Object.assign(knockback, createKnockback());
  fps.enabled = false; // the mouse no longer turns the head: the spectre has it
  midnight = { msg, beat: 'rise', shown: false, blackAt: Infinity };
  document.body.classList.add('midnight-seq');
  hud.midnight.className = 'dread';
  for (const r of net?.remotes.values() ?? []) r.root.visible = false;
  if (localBody) localBody.model.visible = false; // its shadow would trail the flying camera
  audio.setMood('end');
  audio.blip('sting');
  audio.blip('rumble');
  vfx.midnightShroud(player.position);
  // The model loads with the boot screen; if it somehow is not there, go straight to the end
  if (!spectre.start(camera)) midnight.blackAt = performance.now();
}

function showMidnightEnd() {
  if (!midnight || midnight.shown) return;
  midnight.shown = true;
  audio.blip('lose');
  renderGameOver(hud.gameover, { msg: midnight.msg });
  fps.enabled = true; // PointerLockControls ignores unlock() while disabled
  fps.unlock(); // free the cursor for the buttons
}

function endMidnight() {
  midnight = null;
  night.ended = false;
  night.warned = false;
  spectre.reset();
  dread.value = 0;
  fps.enabled = true;
  document.body.classList.remove('midnight-seq');
  hud.midnight.className = '';
  hud.gameover.classList.remove('visible');
  if (localBody) localBody.model.visible = true;
  for (const r of net?.remotes.values() ?? []) r.root.visible = true;
}

/** Camera shake offset of this frame (updatePlayer), re-applied when the spectre moves the camera. */
const camShake = new THREE.Vector3();

/** Each frame: the last minute's rumbles, then the midnight sequence. */
function updateNight(dt) {
  const now = performance.now();
  const left = night.deadline - now;
  // The spectre's place follows the night clock alone (the relay's), so a room sees it as one
  const progress = night.ended ? 1 : Math.min(1, Math.max(0, 1 - left / night.ms));
  if (!intro.posingSpectre) spectre.approach(progress, dt, lobby.entered && !!net);
  // The music's tension layer rises over the last 30% of the night
  audio.setTension(night.ended ? 0 : THREE.MathUtils.smoothstep(progress, 0.7, 1));
  audio.update();
  // Dread builds over the last quarter of the night: a heartbeat speeding up, the dark and the
  // fog creeping in; the last ~minute adds the ground trembling under its steps
  const lastQuarter = night.ms * 0.25;
  const lastMinute = Math.min(60_000, night.ms * 0.09);
  if (!night.ended && left > 0 && left < lastQuarter) {
    const k = 1 - left / lastQuarter;
    dread.value = 0.35 * k * k;
    // One low pulse: the heartbeat, and in the last minute every other beat is the spectre's
    // step instead, so the two never pile up off-beat
    if (now > night.nextBeat) {
      const stomping = left < lastMinute;
      if (stomping && night.beats % 2 === 0) {
        const s = 1 - left / lastMinute;
        audio.blip('stomp', 0.25 + 0.75 * s);
        vfx.addTrauma(0.08 + 0.25 * s);
      } else audio.blip('heartbeat', 0.35 + 0.65 * k);
      night.beats++;
      night.nextBeat = now + THREE.MathUtils.lerp(1500, 520, k);
    }
  }
  if (!night.ended && left < lastMinute && left > 0 && !night.warned) {
    night.warned = true;
    banner('<b>The ground trembles…</b><br>The spectre is almost here. Rebuild the portal!', 5);
  }
  if (!midnight) return;
  dread.value = Math.min(1, dread.value + dt / 1.6);
  velocity.set(0, 0, 0);
  const t = spectre.update(dt, camera);
  const B = SPECTRE_BEATS;
  if (t >= B.grab) camera.position.add(camShake);
  if (midnight.beat === 'rise' && t >= B.grab) {
    midnight.beat = 'grab';
    audio.blip('grab');
    vfx.addTrauma(0.95, '#2a0710', 0.35);
  } else if (midnight.beat === 'grab' && t >= B.lift) {
    midnight.beat = 'lift';
    audio.blip('roar', 0.8);
  } else if (midnight.beat === 'lift' && t >= B.bite) {
    midnight.beat = 'bite';
    audio.blip('bite');
    vfx.addTrauma(1);
    midnight.blackAt = performance.now();
  }
  // Rising: a low steady tremor; held: the hand's grip jolts the view
  if (t >= 0 && t < B.grab) vfx.addTrauma(dt * 0.18);
  else if (t >= B.grab && t < B.bite) vfx.addTrauma(dt * 0.45);
  // Bite: snap to black (CSS), hold, then the game over screen
  if (performance.now() >= midnight.blackAt) {
    hud.midnight.className = 'black';
    if (performance.now() >= midnight.blackAt + 1300) showMidnightEnd();
  }
}

function positionOf(id) {
  if (id === lab.myId) return player.position.clone().setY(player.position.y + body(bodyFx).eye * 0.8);
  const r = net?.remotes.get(id)?.root;
  return r ? r.position.clone().setY(r.position.y + 1.2 * r.scale.y) : null;
}

/** Targets a flask is flying at (thrown on 'drinking', so 'drank' does not throw again). */
const flying = new Set();
/** Flight time of a thrown flask (src/lab.js throwFlask). */
const FLASK_FLIGHT = 0.45;

/** Someone drank, or threw a flask at a teammate: the "taking effect" build-up starts. */
/** Middle of the portal's gate, where its opening and the victory burst. */
const PORTAL_CENTER = new THREE.Vector3(PORTAL.x, 3.2, PORTAL.z + 0.3);

/** Stones just set in the arch and the portal waking up, from the quest state's changes. */
function onQuestChange({ placed, opened }) {
  for (const id of placed) {
    const at = new THREE.Vector3(...PORTAL.sockets[id]);
    vfx.stoneSocketed(at, { near: player.position.distanceTo(at) < 8 });
  }
  if (opened) vfx.portalOpening(PORTAL_CENTER, { distance: camera.getWorldPosition(new THREE.Vector3()).distanceTo(PORTAL_CENTER) });
}

function onDrinking(msg) {
  const name = msg.by === lab.myId ? net?.name : net?.remotes.get(msg.by)?.name;
  if (msg.by !== msg.target) {
    const from = positionOf(msg.by);
    const to = positionOf(msg.target);
    if (from && to) {
      // The flask flies now with a plain splash; its effect lands with the pop
      lab.throwFlask(from, to, effectPalette(null).primary, null, { splash: false });
      flying.add(msg.target);
      audio.blip('throw');
    }
    brewFx.start(msg.target, { by: msg.by, name, delay: FLASK_FLIGHT });
  } else brewFx.start(msg.target, { by: msg.by, name });
  if (msg.target === lab.myId && msg.by === lab.myId) audio.blip('gulp');
}

function onDrank(msg, thrown = false) {
  const from = positionOf(msg.by);
  const to = positionOf(msg.target);
  const boom = msg.effect.backfire;
  const pal = effectPalette(msg.effect);
  const isLocal = msg.target === lab.myId;
  const distance = to ? player.position.distanceTo(to) : 0;
  if (msg.by !== msg.target && from && to && !thrown) {
    lab.throwFlask(from, to, pal.primary, msg.effect, { isLocal, distance });
  } else if (to) {
    // Drinking locally: offset burst slightly ahead of camera so it frames POV cleanly
    const burstAt = isLocal ? to.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 0.75) : to;
    if (boom) vfx.explosion(burstAt, { isLocal, distance });
    else vfx.potionReaction(burstAt, msg.effect, { isLocal });
  }

  const who = isLocal ? 'You' : net?.remotes.get(msg.target)?.name ?? '?';
  const recipe = notebook.drank(msg.potion, msg.effect, who);
  if (recipe) jumpToNotes = true;
  const what = describeEffect(msg.effect);
  const fromRecipe = recipe ? `<br><small>your recipe: ${recipe.map((id) => ingredientNames.get(id) ?? id).join(' + ')}</small>` : '';
  if (isLocal) {
    audio.blip(boom ? 'boom' : thrown || msg.by !== msg.target ? 'drink' : 'pop');
    if (boom) {
      // Blown back and up, no effect
      const back = new THREE.Vector3();
      camera.getWorldDirection(back).setY(0).normalize().multiplyScalar(-7);
      velocity.copy(back);
      verticalSpeed = 6;
      grounded = false;
      setEffect(NEUTRAL, 0);
    } else {
      setEffect(msg.effect, effectMs);
      setTimeout(() => audio.effect(msg.effect), 280); // after the pop: what the potion does
    }
  } else audio.blip(boom ? 'boom' : 'splash');
  // The drinker learns at once which stone this effect opens and how far it is from the others:
  // no walk to a stone just to test a potion
  const reads = isLocal && !boom ? `<br>${esc(opensText(msg.effect))}<br><small>${stoneGauges(msg.effect).map((g) => `${g.opens ? '✓ ' : ''}${esc(gaugeText(g))}`).join(' · ')}</small>` : '';
  banner(`<b>${who}: ${boom ? 'the potion EXPLODES!' : what}</b>${reads}${fromRecipe}`, isLocal && !boom ? 7 : 4);
}

function setEffect(fx, ms) {
  effect.fx = fx.backfire ? NEUTRAL : { scale: fx.scale, gravity: fx.gravity, speed: fx.speed };
  effect.until = ms ? performance.now() + ms : 0;
  effect.ms = ms || 0;
}

// --- Input ------------------------------------------------------------------
const keys = new Set();

/** One verb per key, also callable from the dev automation hook. */
const verbs = {
  /** E: context action (take an ingredient / pour it / pick up a potion / drop the ingredient). */
  use() {
    if (lab.stone !== null) {
      // Carrying a portal stone: by the portal it snaps into its hole (no aiming), else put it down
      if (quest.canSet(player.position, lab.stone)) {
        viewmodel?.act('throw', { at: refreshHeld });
        net?.send({ t: 'placeStone' });
      } else {
        const p = ahead(0.8);
        viewmodel?.act('pickup', { target: new THREE.Vector3(...p), at: refreshHeld });
        net?.send({ t: 'dropStone', p });
      }
      return;
    }
    const stoneId = quest.aimedStone(camera, player.position);
    if (stoneId !== null) {
      viewmodel?.act('grab', { target: quest.stones[stoneId].root.position.clone(), at: refreshHeld });
      // Flush the current feet before the action; the relay still runs MovementGuard on them.
      net?.send({ t: 'state', p: player.position.toArray() });
      return net?.send({ t: 'takeStone', id: stoneId });
    }
    if (lab.hand && !lab.canCarry && !lab.nearCauldron(player.position) &&
        (lab.aimedPickup(camera, player.position)?.ground || lab.aimedForage(camera, player.position))) {
      return banner('<b>Hands full</b><br><small>Bring your ingredients to the cauldron</small>', 2);
    }
    // With room left to carry, an ingredient under the crosshair is taken before the one in
    // hand is put down (never by the cauldron: there E pours)
    const more = lab.hand && lab.canCarry && !lab.nearCauldron(player.position) ? lab.aimedPickup(camera, player.position)?.ground ?? lab.aimedForage(camera, player.position) : null;
    if (lab.hand && !more) {
      const heldId = lab.hand;
      const pouring = lab.nearCauldron(player.position);
      if (pouring && lab.brewing) return cauldronBusy();
      if (!pouring) {
        // Put it down in front of you: it stays there for anyone to pick up again
        const p = ahead(0.8);
        viewmodel?.act('pickup', { target: new THREE.Vector3(...p), at: refreshHeld });
        return net?.send({ t: 'discard', p });
      }
      viewmodel?.act('throw', {
        at: () => {
          if (pouring) {
            const handPos = camera.position.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 0.62);
            handPos.addScaledVector(right, 0.16);
            handPos.y -= 0.12;
            lab.pourIngredient(handPos, heldId);
          }
          refreshHeld();
        },
      });
      net?.send({ t: 'pour' });
      return;
    }
    // The potion or dropped ingredient under the crosshair, whichever it hits first
    const pickup = lab.aimedPickup(camera, player.position);
    const potion = pickup?.potion ?? null;
    if (potion !== null) {
      if (lab.belt.length < 3) {
        lab.deferPickup({ potion });
        viewmodel?.act('pickup', {
          target: lab.potions.get(potion)?.root.position,
          at: () => {
            lab.commitPickup();
            refreshHeld();
          },
        });
      }
      return net?.send({ t: 'pick', id: potion });
    }
    const dropped = pickup?.ground;
    if (dropped) {
      lab.deferPickup({ ground: dropped.id });
      viewmodel?.act('pickup', {
        target: new THREE.Vector3(...dropped.p),
        at: () => {
          lab.commitPickup();
          refreshHeld();
        },
      });
      return net?.send({ t: 'gather', id: dropped.id });
    }
    const aimed = lab.aimedForage(camera, player.position);
    if (aimed) {
      const [x, y, z] = aimed.spot.pos;
      const action = y < 0.32 ? 'pickup' : 'grab';
      lab.deferPickup({ forage: aimed.index });
      viewmodel?.act(action, {
        target: new THREE.Vector3(x, y + 0.16, z),
        at: () => {
          lab.commitPickup();
          refreshHeld();
        },
      });
      return net?.send({ t: 'take', i: aimed.index });
    }
    // E with nothing in reach: say why, instead of doing nothing
    const burrowNotice = burrowHint(player.position.toArray(), effect.until > performance.now() ? effect.fx : null, burrowState.deferred);
    if (burrowNotice) return banner(`<b>${burrowNotice}</b>`, 4);
    const far = lab.aimedForage(camera, player.position, SIGHT_RANGE);
    if (far) banner(`<b>Too far to reach the ${esc(far.ing.name)}</b><br><small>Walk up to it, then press E</small>`, 2);
    else banner('<b>Nothing to take here</b><br><small>Aim at an ingredient, a potion or a stone up close, then press E</small>', 2);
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
  /** Q: put the held stone or selected potion down in front of you. */
  drop() {
    if (lab.stone !== null) {
      const p = ahead(0.9);
      viewmodel?.act('pickup', { target: new THREE.Vector3(...p), at: refreshHeld });
      net?.send({ t: 'dropStone', p });
      return;
    }
    if (!lab.belt.length) return;
    const p = ahead(0.9);
    viewmodel?.act('pickup', { target: new THREE.Vector3(...p), at: refreshHeld });
    net?.send({ t: 'drop', p, slot: lab.selected });
  },
  /** Click/G with a stone: hurl along aim. G otherwise throws the selected potion. */
  throw() {
    if (lab.stone !== null) {
      if (viewmodel?.oneShot) return; // one release per gesture, even before inventory replies
      const aim = camera.getWorldDirection(new THREE.Vector3()).toArray();
      const release = () => {
        net?.send({ t: 'throwStone', aim });
        audio.blip('throw');
        refreshHeld();
      };
      if (viewmodel) viewmodel.act('throw', { at: release });
      else release();
      return;
    }
    if (!lab.belt.length) return;
    const target = aimedTeammate();
    const lobTo = target === null ? ahead(6) : null;
    viewmodel?.act('throw', {
      at: () => {
        if (lobTo) {
          const handPos = camera.position.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 0.5);
          handPos.y -= 0.12;
          lab.lobFlask(handPos, lobTo);
        }
        refreshHeld();
      },
    });
    if (target !== null) net?.send({ t: 'drink', target, slot: lab.selected });
    else net?.send({ t: 'drop', p: lobTo, slot: lab.selected });
  },
  /** N: take the grimoire out (opening on Quest or freshly inked Notes) or put it away. */
  book() {
    if (!viewmodel) return;
    if (viewmodel.bookOpen) {
      audio.blip('bookClose');
      return viewmodel.closeBook();
    }
    if (jumpToNotes && pages.entries.length > 0) {
      spread = pages.spreadForSection('notes');
      jumpToNotes = false;
    } else {
      spread = Math.min(spread, pages.spreads - 1);
    }
    showSpread(spread);
    audio.blip('bookOpen');
    viewmodel.openBook();
  },
  /** Turn the page forward (+1) or backward (-1), wrapping cleanly around all spreads. */
  flip(dir = 1) {
    if (!viewmodel?.bookOpen || viewmodel.oneShot?.name === 'bookFlip') return;
    const total = pages.spreads;
    const next = (spread + (dir < 0 ? -1 : 1) + total) % total;
    verbs.flipTo(next, dir < 0);
  },
  /** Smoothly animate a page turn to a target spread (forward or backward). */
  flipTo(target, reverse = target < spread) {
    if (!viewmodel?.bookOpen || viewmodel.oneShot?.name === 'bookFlip') return;
    const next = Math.max(0, Math.min(target, pages.spreads - 1));
    if (next === spread) return;
    audio.blip('pageFlip');
    if (reverse) {
      // Page lifts from the left (current left page) and lands on the right (new right page)
      setPage('Grimoire_PageFlipBack', 2 * spread);
      setPage('Grimoire_PageFlip', 2 * next + 1);
      setPage('Grimoire_PageL', 2 * next);
      viewmodel.flipPage(
        () => {
          setPage('Grimoire_PageR', 2 * next + 1);
          spread = next;
        },
        { reverse: true }
      );
    } else {
      // Page lifts from the right (current right page) and lands on the left (new left page)
      setPage('Grimoire_PageFlip', 2 * spread + 1);
      setPage('Grimoire_PageFlipBack', 2 * next);
      setPage('Grimoire_PageR', 2 * next + 1);
      viewmodel.flipPage(
        () => {
          setPage('Grimoire_PageL', 2 * next);
          spread = next;
        },
        { reverse: false }
      );
    }
  },
  /** Existing empty-hand click: the room decides what the fist hits at contact time. */
  punch() {
    if (!active() || !viewmodel || lab.hand != null || lab.stone != null || lab.belt.length || viewmodel.bookOpen || performance.now() < nextPunchAt) return;
    nextPunchAt = performance.now() + PUNCH_COOLDOWN_MS;
    const connection = net;
    viewmodel.act('punch', { at: () => {
      if (net !== connection || midnight || lab.hand != null || lab.stone != null || lab.belt.length || viewmodel.bookOpen) return;
      const dir = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
      net?.send({ t: 'state', ...localNetState() });
      net?.send({ t: 'punch', dir: [dir.x, dir.z] });
    } });
  },
  /** Back to the clearing: the relay moves us there too, and keeps a carried stone where we stood. */
  home() {
    net?.send({ t: 'home' });
    placeAt(HOME);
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
  if (e.code === 'KeyI' && web3Mode) fheHud.toggle();
  if (e.code === 'KeyN') verbs.book();
  if (viewmodel?.bookOpen) {
    // Simple grimoire navigation while open: arrows/wheel/click turn pages, 1-3 jump chapters
    if (e.code === 'ArrowRight') verbs.flip(1);
    else if (e.code === 'ArrowLeft') verbs.flip(-1);
    else if (e.code === 'Digit1') verbs.flipTo(pages.spreadForSection('quest'));
    else if (e.code === 'Digit2') verbs.flipTo(pages.spreadForSection('herbarium'));
    else if (e.code === 'Digit3') verbs.flipTo(pages.spreadForSection('notes'));
    return; // hands busy with the grimoire
  }
  if (e.code === 'KeyE') verbs.use();
  if (e.code === 'KeyR') verbs.brew();
  if (e.code === 'KeyX') verbs.empty();
  if (e.code === 'KeyG') verbs.throw();
  if (e.code === 'KeyQ') verbs.drop();
  if (/^Digit[1-3]$/.test(e.code)) verbs.select(Number(e.code.at(-1)) - 1);
  if (e.code === 'KeyK') verbs.home();
  if (e.code === 'KeyJ') grass.cycle();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

// --- Sound settings ---------------------------------------------------------------
// Any gesture may start the audio (the title screen has its night ambience too); M mutes
// everything, wherever focus is, except while typing.
window.addEventListener('pointerdown', () => audio.unlock());
window.addEventListener('keydown', (e) => {
  audio.unlock();
  if (e.code !== 'KeyM' || e.repeat || e.target instanceof HTMLInputElement) return;
  const muted = audio.toggleMute();
  syncSoundSettings();
  banner(muted ? '<b>Sound off</b> · M to unmute' : '<b>Sound on</b>', 1.5);
});
document.addEventListener('click', (e) => {
  if (e.target instanceof Element && e.target.closest('button')) audio.blip('click');
}, true); // capture: the menus stop their clicks from bubbling
const soundInputs = [...document.querySelectorAll('.sound-settings input')];
function syncSoundSettings() {
  for (const input of soundInputs) {
    if (input.name === 'muted') input.checked = audio.settings.muted;
    else input.value = String(Math.round(audio.settings[input.name] * 100));
  }
}
for (const input of soundInputs) {
  input.addEventListener('input', () => {
    if (input.name === 'muted') {
      if (input.checked !== audio.settings.muted) audio.toggleMute();
    } else audio.setVolume(input.name, Number(input.value) / 100);
    syncSoundSettings(); // the title and pause menus show the same settings
  });
  input.addEventListener('keydown', (e) => e.stopPropagation()); // arrows move the slider, not the grimoire
}
syncSoundSettings();
renderer.domElement.addEventListener('mousedown', (e) => {
  if (intro.active || midnight || chatting) return;
  if (!fps.isLocked) {
    if (e.button === 0 && lobby.entered && !scripted && overlay.classList.contains('hidden') && !tutorial.isOpen() && !hud.reveal.classList.contains('visible')) {
      audio.unlock();
      fps.lock();
    }
    return;
  }
  if (viewmodel?.bookOpen) {
    if (e.button === 0) verbs.flip(1);
    else if (e.button === 2) verbs.flip(-1);
    return;
  }
  if (e.button !== 0) return;
  if (lab.stone !== null) verbs.throw();
  else if (lab.belt.length && !lab.hand) verbs.drink();
  else if (!lab.hand) verbs.punch();
});
renderer.domElement.addEventListener('contextmenu', (e) => {
  if (fps.isLocked || viewmodel?.bookOpen) e.preventDefault();
});
window.addEventListener(
  'wheel',
  (e) => {
    if (!active() || !viewmodel?.bookOpen) return;
    if (Math.abs(e.deltaY) > 10) verbs.flip(e.deltaY > 0 ? 1 : -1);
  },
  { passive: true }
);
window.addEventListener('blur', () => keys.clear());

const velocity = new THREE.Vector3();
const knockback = createKnockback();
let nextPunchAt = 0;
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const wish = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
let verticalSpeed = 0;
let grounded = true;
let wasGrounded = true;
const jumpState = createJumpState();
let camFov = 75;
let camLandDip = 0;
let camLandVel = 0;
let shakeRoll = 0;

function updatePlayer(dt) {
  if (intro.active) {
    keys.clear();
    velocity.set(0, 0, 0);
    verticalSpeed = 0;
    localBody?.update('idle', 0, false, bodyScale, dt);
    return;
  }
  if (effect.until && performance.now() > effect.until + 1500) setEffect(NEUTRAL, 0); // server's 'faded' was lost
  const burrow = stepBurrowBody(burrowState, player.position, effect.fx);
  bodyFx = burrow.fx;
  if (burrow.justRestored) {
    vfx.effectFade(player.position.clone().setY(player.position.y + eye * 0.7), { scale: BURROW_EXIT_SCALE, gravity: 1, speed: 1 });
    audio.blip('pop');
  }
  const b = body(bodyFx);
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

  // Crisp grounded steering + responsive arcade mid-air control (~73% ground responsiveness);
  // releasing keys in mid-air preserves natural jump momentum cleanly.
  wish.set(0, 0, 0).addScaledVector(forward, f).addScaledVector(right, r);
  if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(clipSpeed * b.moveFactor);
  // Strictly edge-triggered jump (~100 ms fresh-press buffer + ~100 ms coyote time; never auto-jumps!)
  const jumpHeld = active() && !stirring && keys.has('Space');
  if (dt > 0 && stepJump(jumpState, jumpHeld, grounded, dt)) {
    verticalSpeed = b.jumpSpeed;
    grounded = false;
    vfx.jumpBoost(player.position, bodyFx);
  }
  // Substeps keep a Giant's shove from tunnelling through thin walls at a low frame rate.
  const steps = knockback.remaining > 0 ? Math.max(1, Math.ceil(dt * 120)) : 1;
  for (let i = 0; i < steps; i++) {
    const step = dt / steps;
    stepHorizontalVelocity(velocity, wish, grounded, step);
    player.position.addScaledVector(velocity, step);
    const shove = stepKnockback(knockback, step);
    player.position.x += shove.x;
    player.position.z += shove.z;
    const preImpactVy = verticalSpeed;
    verticalSpeed -= b.gravity * step;
    player.position.y += verticalSpeed * step;
    const preCollideY = player.position.y;
    const ground = collide(player.position, stirring ? STIR_RADIUS : b.radius, b.height, b.step);
    if (player.position.y < preCollideY && verticalSpeed > 0) verticalSpeed = 0; // head bonked an overhead ceiling
    if (player.position.y <= ground) {
      if (!wasGrounded && preImpactVy < -2.2) {
        const impact = THREE.MathUtils.clamp(-preImpactVy / 8, 0.25, 1.35);
        vfx.landingDust(player.position, bodyFx.scale, impact);
        camLandVel -= 0.7 * impact * Math.min(bodyFx.scale, 1.6);
        if (bodyFx.scale > 1.35) vfx.addTrauma(0.18 * impact);
      }
      player.position.y = ground;
      verticalSpeed = 0;
      grounded = true;
    } else if (verticalSpeed <= 0 && player.position.y - ground > 0.05) {
      grounded = false; // walked off an edge
    }
    wasGrounded = grounded;
  }
  if (!midnight && inAcid([player.position.x, player.position.y, player.position.z])) fallInAcid();

  const speed = Math.hypot(velocity.x, velocity.z);
  airTime = grounded ? 0 : airTime + dt;
  localAnim.name = airTime > 0.12 ? 'jump' : clipName; // ignore stepping off a stair
  localAnim.back = f < 0 && (clipName === 'walk' || clipName === 'run');
  localAnim.running = running;
  bodyScale = THREE.MathUtils.lerp(bodyScale, bodyFx.scale, 1 - Math.exp(-8 * dt));
  localBody?.setPose(viewmodel?.bookOpen ? 'book' : viewmodel?.held ?? null);
  localBody?.update(localAnim.name, speed, localAnim.back, bodyScale, dt);
  player.scale.setScalar(bodyScale);

  // Smooth dynamic FOV & eye height for giant, tiny, low-gravity, speed, and sprinting feel
  eye = THREE.MathUtils.lerp(eye, b.eye, 1 - Math.exp(-5.5 * dt));
  let targetFov = 75;
  if (bodyFx.scale > 1.05) targetFov += Math.min(6, (bodyFx.scale - 1) * 5);
  else if (bodyFx.scale < 0.95) targetFov -= Math.min(4, (1 - bodyFx.scale) * 7);
  if (effect.fx.gravity < 0.95 && !grounded) targetFov += 4.5;
  if (running && speed > 2.6) targetFov += 4.5;
  if (effect.fx.speed > 1.05 && speed > 0.6) targetFov += Math.min(8, (effect.fx.speed - 1) * 7);
  camFov = THREE.MathUtils.lerp(camFov, targetFov, 1 - Math.exp(-7.5 * dt));
  if (Math.abs(camera.fov - camFov) > 0.02) {
    camera.fov = camFov;
    camera.updateProjectionMatrix();
  }

  // Spring-damped camera landing dip + smooth trauma shake
  camLandVel += (-140 * camLandDip - 16 * camLandVel) * dt;
  camLandDip = THREE.MathUtils.clamp(camLandDip + camLandVel * dt, -0.14, 0.06);
  const sh = vfx.sampleShake(dt);
  shakeRoll = sh.roll;
  camShake.set(sh.x, sh.y, sh.z);
  camera.position.set(
    player.position.x + sh.x,
    player.position.y + eye + camLandDip + sh.y,
    player.position.z + sh.z
  );
}
let eye = body().eye;
let airTime = 0;

/** Put the local player at `p`, standing still. */
function placeAt(p) {
  player.position.fromArray(p);
  velocity.set(0, 0, 0);
  Object.assign(knockback, createKnockback());
  verticalSpeed = 0;
  resetBurrowState(burrowState, p);
}

/** Touching the acid: a hiss, back to the clearing, and the stone carried floats home. */
function fallInAcid() {
  net?.send({ t: 'fell' });
  burnInAcid();
}
function burnInAcid() {
  audio.blip('acid');
  vfx.addTrauma(0.35, '#9dff5a', 0.6);
  placeAt(HOME);
  banner('<b>The acid burns!</b><br>Back to the clearing.', 3);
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

// --- Lobby: session wallet, then the forest without a single wallet pop-up ----------------------
const fheHud = new FheHud(
  { pill: document.getElementById('fhe-pill'), drawer: document.getElementById('fhe-drawer'), status: document.getElementById('fhe-status') },
);
const mockChain = new MockChain(
  (msg) => fheHud.receive(msg),
  (id) => (id === lab.myId ? net?.name || 'You' : net?.remotes.get(id)?.name),
);
const partyScene = new PartyScene(scene, { vfx, audio });
const lobby = {
  /** Lazily created only when the player opts into online/web3 mode. */
  wallet: null,
  hue: Math.random() * Math.PI * 2,
  /** Skin the player picked (kept in localStorage), else a random one until the party gives them a free one. */
  skin: storedSkin() ?? freeSkin([]),
  /** Skins the connected wallet holds as MushySkins NFTs (src/web3/skins.js). */
  owned: new Set(),
  /** The game room the session signed, for a skin claim at the end. */
  gameRoom: null,
  /** Whether `skin` is the player's own pick: only then is it sent, else the party hands out a free one. */
  skinPicked: storedSkin() !== null,
  /** Signed `session` for the relay (shared/session.js). */
  handshake: null,
  entered: !web3Mode,
  /** @type {PartyClient | null} */
  party: null,
  view: null,
  el: Object.fromEntries(
    ['create', 'join', 'code', 'start', 'room', 'codeBig', 'copyCode', 'invite', 'shareText', 'localHint', 'members', 'ready', 'launch', 'wait', 'chain', 'error', 'session', 'connect', 'local'].map((k) => [
      k,
      document.getElementById(`party-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`),
    ]),
  ),
};
function storedSkin() {
  try {
    const id = localStorage.getItem('zfusion-skin');
    return isSkin(id) ? id : null;
  } catch {
    return null;
  }
}
/** A skin's little render (the lobby's picker and member list). */
const skinSwatch = (id, cls = 'skin-dot') =>
  `<img class="${cls}" src="${skinThumbUrl(id)}" alt="" title="${esc(skinOf(id).name)}" loading="lazy" decoding="async" draggable="false">`;
const skinRow = document.getElementById('party-skins');
const skinCount = document.getElementById('party-skin-count');
const skinName = document.getElementById('party-skin-name');
const titleSkinToggle = document.getElementById('title-skin-toggle');
const titleSkinThumb = document.getElementById('title-skin-thumb');
const titleSkinName = document.getElementById('title-skin-name');
const titleSkinCount = document.getElementById('title-skin-count');
const titleSkinRow = document.getElementById('title-skins');
const skinButtonsHtml = SKINS.map(
  (s) => `<button type="button" class="skin" role="radio" data-skin="${s.id}" aria-label="${esc(s.name)}">${skinSwatch(s.id, 'skin-cap')}</button>`,
).join('');
skinRow.innerHTML = skinButtonsHtml;
if (titleSkinRow) titleSkinRow.innerHTML = skinButtonsHtml;
if (skinCount) skinCount.textContent = `(${SKINS.length})`;

const skinLabel = (id) => `${skinOf(id).name}${lobby.owned.has(id) ? ' · NFT owned' : ''}`;

function renderSkins() {
  const current = lobby.skin ?? DEFAULT_SKIN;
  for (const container of [skinRow, titleSkinRow]) {
    if (!container) continue;
    for (const b of container.children) {
      const id = b.dataset.skin;
      const owned = lobby.owned.has(id);
      b.setAttribute('aria-checked', String(id === current));
      b.classList.toggle('owned', owned);
      b.title = `${skinOf(id).name}${owned ? ' · you own this skin (NFT)' : ''}`;
    }
  }
  const label = skinLabel(current);
  skinName.textContent = label;
  if (titleSkinThumb) titleSkinThumb.src = skinThumbUrl(current);
  if (titleSkinName) titleSkinName.textContent = label;
  if (titleSkinCount) {
    const open = titleSkinToggle?.getAttribute('aria-expanded') === 'true';
    titleSkinCount.textContent = `All ${SKINS.length} ${open ? '▴' : '▾'}`;
  }
}

function selectSkin(id) {
  if (!isSkin(id)) return;
  lobby.skin = id;
  lobby.skinPicked = true;
  try {
    localStorage.setItem('zfusion-skin', id);
  } catch {}
  renderSkins();
  if (lobby.view) lobby.party.send('profile', { skin: id });
  else if (!lobby.entered) renderSolo();
  else {
    if (net) net.skin = id;
    localBody?.setSkin(id);
    viewmodel?.setSkin(id);
  }
}

/** Mark the skins `owner` holds as NFTs; with no owner, the wallet the browser already shares (no prompt). */
async function refreshOwnedSkins(owner) {
  try {
    owner ??= (await injectedWallet()?.request({ method: 'eth_accounts' }))?.[0];
  } catch {}
  if (!owner) return;
  lobby.owned = await readOwnedSkins(owner);
  renderSkins();
}

for (const [container, nameEl] of [
  [skinRow, skinName],
  [titleSkinRow, titleSkinName],
]) {
  if (!container) continue;
  container.addEventListener('click', (e) => {
    const id = e.target.closest('[data-skin]')?.dataset.skin;
    if (!isSkin(id)) return;
    e.stopPropagation();
    selectSkin(id);
  });
  container.addEventListener('pointerover', (e) => {
    const id = e.target.closest('[data-skin]')?.dataset.skin;
    if (isSkin(id) && nameEl) nameEl.textContent = skinLabel(id);
  });
  container.addEventListener('pointerleave', () => {
    if (nameEl) nameEl.textContent = skinLabel(lobby.skin ?? DEFAULT_SKIN);
  });
}
titleSkinToggle?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!titleSkinRow) return;
  const open = titleSkinRow.hidden;
  titleSkinRow.hidden = !open;
  titleSkinToggle.setAttribute('aria-expanded', String(open));
  renderSkins();
  if (open) titleSkinRow.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
});
renderSkins();
const shortAddr = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
/** End of a round won on chain: the winner's Mushy skin NFT (src/web3/skins.js). */
const skinReward = new SkinRewardCard(document.getElementById('skin-reward'), {
  wallet: () => ensureWeb3Wallet(),
  handshake: () => ensureWeb3Wallet().handshake(lobby.gameRoom),
  send: (msg) => net?.send(msg) ?? false,
});
const PARTY_ERRORS = {
  unknown: 'No party with that code: it may have ended, or the relay restarted. Check it with your friend, or create a new party.',
  full: 'That party is full (8 players).',
  'not-host': 'Only the host can launch the game.',
  'not-ready': 'Everyone has to be ready first.',
};

function ensureWeb3Wallet() {
  if (!lobby.wallet) {
    lobby.wallet = new SessionWallet();
    if (!injectedWallet()) {
      lobby.el.connect.disabled = true;
      lobby.el.connect.title = 'No browser wallet found: you play with your session key';
    }
  }
  return lobby.wallet;
}

onWalletAvailable(() => {
  lobby.el.connect.disabled = false;
  lobby.el.connect.title = '';
  if (!lobby.entered && web3Mode) refreshOwnedSkins(lobby.wallet?.owner);
  if (skinReward.state?.stage === 'offer' && !skinReward.state.busy) skinReward.render();
});

function renderSession() {
  const w = ensureWeb3Wallet();
  lobby.el.session.innerHTML = w.owner
    ? `Wallet <code>${esc(shortAddr(w.owner))}</code> vouches for session <code>${esc(shortAddr(w.address))}</code>`
    : `Session key <code>${esc(shortAddr(w.address))}</code> · made for you, gas paid by the room`;
  lobby.el.connect.hidden = !!w.owner;
}

/** Party view from the relay: panel + the lineup. */
function renderParty(view) {
  lobby.view = view;
  if (view.room) {
    startGame(view.room);
    // The relay's wallet budget refused this party: say so, not only in the HUD's mode pill
    if (view.chain?.mode === 'local' && view.chain.reason && lobby.chainNotice !== view.room) {
      lobby.chainNotice = view.room;
      const reason = esc(view.chain.reason);
      clearTimeout(offchainNoticeTimer);
      offchainNoticeTimer = setTimeout(() => {
        offchainNoticeTimer = null;
        banner(`<b>This round plays off chain</b><br>${reason}: the grimoire is sealed in the relay.`, 8, {
          key: 'offchain',
          defer: true,
          queue: true,
          priority: -1,
        });
      }, 1500);
    }
    return;
  }
  const me = view.members.find((m) => m.id === view.you);
  const host = view.host === view.you;
  if (me?.skin) lobby.skin = me.skin; // the relay's word: a free skin it gave, or our pick
  renderSkins();
  lobby.el.start.hidden = true;
  lobby.el.room.hidden = false;
  lobby.el.codeBig.textContent = view.code;
  lobby.el.members.innerHTML = view.members
    .map(
      (m) => `<li class="${m.ready || m.id === view.host ? 'ready' : ''}" style="--c: hsl(${Math.round((m.hue / (Math.PI * 2)) * 360)}, 86%, 72%)">
        ${skinSwatch(m.skin)}<b>${esc(m.name)}</b>${m.id === view.you ? ' <i>(you)</i>' : ''}
        ${m.wallet ? `<code>${esc(shortAddr(m.wallet))}</code>` : ''}
        <span class="state">${m.id === view.host ? 'host' : m.ready ? 'ready' : 'not ready'}</span></li>`,
    )
    .join('');
  lobby.el.ready.hidden = host;
  lobby.el.ready.textContent = me?.ready ? 'Not ready' : 'Ready!';
  lobby.el.ready.classList.toggle('primary', !me?.ready);
  const waiting = view.members.filter((m) => m.id !== view.host && !m.ready).length;
  lobby.el.launch.hidden = !host;
  lobby.el.launch.disabled = waiting > 0;
  lobby.el.wait.textContent = host
    ? waiting
      ? `Waiting for ${waiting} player${waiting > 1 ? 's' : ''} to be ready…`
      : view.members.length > 1
        ? 'Everyone is ready!'
        : 'Share the code, or launch alone.'
    : 'The host launches the game when everyone is ready.';
  // Before launch: whether this game plays on chain, or why not (the relay's wallet budget)
  const off = view.chain?.mode === 'local';
  lobby.el.chain.classList.toggle('off', off);
  lobby.el.chain.innerHTML = !view.chain
    ? ''
    : off
      ? `<b>Plays off chain</b>: ${esc(view.chain.reason ?? 'the relay refused an on-chain room')}. The grimoire stays sealed in the relay.`
      : '<b>Plays on chain</b>: the grimoire is sealed on Sepolia (Zama FHEVM).';
  partyScene.sync(view.members, view.host, view.you);
}

/** Before any party: the player stands alone in the clearing. */
function renderSolo() {
  renderSkins();
  partyScene.sync([{ id: 0, name: playerName() || 'You', hue: lobby.hue, skin: lobby.skin ?? DEFAULT_SKIN, ready: false }], null, 0);
}

function connectParty() {
  lobby.party = new PartyClient(`${RELAY}/party`, {
    onParty: renderParty,
    onError: (reason) => {
      lobby.el.error.textContent = PARTY_ERRORS[reason] ?? reason;
      if (reason === 'unknown' && !lobby.view) {
        // A dead code (party over, relay restarted): drop it, stay in a lobby that can create or join
        const url = new URL(location.href);
        url.searchParams.delete('party');
        url.searchParams.delete('offline');
        const web3Param = url.searchParams.get('web3')?.toLowerCase();
        if (web3Param === '0' || web3Param === 'false') url.searchParams.delete('web3');
        history.replaceState(null, '', url);
        lobby.el.code.value = '';
      }
    },
    onStatus: (online) => {
      lobby.el.error.textContent = online ? '' : 'Reaching the relay…';
      // The relay forgets a closed connection: rejoin the party we were in
      if (online && lobby.view) joinParty(lobby.view.code);
    },
  });
}

async function profile() {
  return { name: playerName(), hue: lobby.hue, ...(lobby.skinPicked ? { skin: lobby.skin } : {}), session: await ensureWeb3Wallet().handshake('party') };
}
async function joinParty(code) {
  lobby.el.error.textContent = '';
  lobby.party.send('join', { code, ...(await profile()) });
}

/** Open the 3D online party / Web3 + FHEVM lobby (default on /, or via button / ?web3=1 / ?lobby=1 / ?party=). */
function openWeb3Lobby(joinCode = '') {
  if (fps.isLocked) fps.unlock();
  teardownGameSession();
  web3Mode = true;
  lobby.entered = false;
  lobby.view = null;
  lobby.el.start.hidden = false;
  lobby.el.room.hidden = true;
  lobby.el.error.textContent = '';
  const url = new URL(location.href);
  let urlChanged = false;
  if (url.searchParams.has('offline')) {
    url.searchParams.delete('offline');
    urlChanged = true;
  }
  const web3Param = url.searchParams.get('web3')?.toLowerCase();
  if (web3Param === '0' || web3Param === 'false') {
    url.searchParams.delete('web3');
    urlChanged = true;
  }
  if (urlChanged) history.replaceState(null, '', url);
  document.body.classList.remove('web2-local');
  document.body.classList.add('in-lobby');
  partyScene.setMouseLookEnabled(true);
  overlay.classList.add('hidden');
  renderSession();
  renderSolo();
  skinRow.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
  refreshOwnedSkins(lobby.wallet?.owner);
  if (!lobby.party) connectParty();
  if (isCode(joinCode)) {
    lobby.el.code.value = joinCode;
    joinParty(joinCode);
  }
}

lobby.el.local?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  const url = new URL(location.href);
  for (const k of ['web3', 'lobby', 'party', 'room']) url.searchParams.delete(k);
  url.searchParams.set('offline', '1');
  history.replaceState(null, '', url);
  startLocalGame();
});
lobby.el.create.addEventListener('click', async () => {
  lobby.el.error.textContent = '';
  lobby.party.send('create', await profile());
});
lobby.el.join.addEventListener('click', () => {
  const code = normalizeCode(lobby.el.code.value);
  if (!isCode(code)) {
    lobby.el.error.textContent = 'A party code has 5 letters or digits.';
    return;
  }
  joinParty(code);
});
lobby.el.code.addEventListener('keydown', (e) => {
  if (e.code === 'Enter') lobby.el.join.click();
});
lobby.el.ready.addEventListener('click', () => {
  const me = lobby.view?.members.find((m) => m.id === lobby.view.you);
  lobby.party.send('ready', { ready: !me?.ready });
});
lobby.el.launch.addEventListener('click', () => lobby.party.send('start'));
/** Copy `text`, say "Copied!" on the button; if the browser refuses, show it selected to copy by hand. */
async function shareFrom(button, text) {
  const label = button.dataset.label ?? (button.dataset.label = button.textContent);
  clearTimeout(button.copiedTimer);
  const copied = await copyText(text);
  lobby.el.shareText.hidden = copied;
  if (copied) {
    button.textContent = 'Copied!';
    button.classList.add('copied');
    button.copiedTimer = setTimeout(() => {
      button.textContent = label;
      button.classList.remove('copied');
    }, 1800);
  } else {
    lobby.el.shareText.value = text;
    lobby.el.shareText.focus();
    lobby.el.shareText.select();
  }
}
lobby.el.copyCode.addEventListener('click', () => shareFrom(lobby.el.copyCode, lobby.view?.code ?? ''));
lobby.el.invite.addEventListener('click', () => shareFrom(lobby.el.invite, `${location.origin}${location.pathname}?party=${lobby.view?.code ?? ''}`));
// On this machine the party lives on a local relay: say so, friends elsewhere can't reach it
lobby.el.localHint.hidden = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
lobby.el.connect.addEventListener('click', async () => {
  lobby.el.error.textContent = '';
  lobby.el.connect.disabled = true;
  lobby.el.connect.textContent = 'Check your wallet…';
  try {
    const wallet = ensureWeb3Wallet();
    await wallet.connect(); // the only wallet prompts of the game, here in the lobby
    renderSession();
    refreshOwnedSkins(wallet.owner);
    if (lobby.view) lobby.party.send('profile', { session: await wallet.handshake('party') });
  } catch (err) {
    lobby.el.error.textContent = err?.code === 4001 ? 'Signature declined. You can still play with your session key.' : `Wallet: ${err?.message ?? err}`;
  }
  lobby.el.connect.disabled = false;
  lobby.el.connect.textContent = 'Connect wallet';
});
nameInput.addEventListener('change', () => {
  if (lobby.view) lobby.party.send('profile', { name: playerName() });
  else if (!lobby.entered) renderSolo();
});

// Startup mode runs below once `hud` is initialized.

const chatLog = document.getElementById('chat-log');
const chatInput = document.getElementById('chat-input');
function pushChat(name, text) {
  pushChatLine(chatLog, name, text);
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Enter' || !fps.isLocked || midnight) return;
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
fitBottomHud(document.getElementById('hud-bottom'));
const hud = {
  hint: document.getElementById('hud-hint'),
  banner: document.getElementById('hud-banner'),
  effect: document.getElementById('hud-effect'),
  seal: document.getElementById('hud-seal'),
  reveal: document.getElementById('reveal'),
  held: document.getElementById('held-item'),
  belt: document.getElementById('belt'),
  clue: document.getElementById('private-clue'),
  crosshair: document.getElementById('crosshair'),
  vignette: document.getElementById('fx-vignette'),
  clock: document.getElementById('hud-clock'),
  bookHint: document.getElementById('book-hint'),
  midnight: document.getElementById('fx-midnight'),
  gameover: document.getElementById('gameover'),
};

/** This player's private clue for the round (renderPrivateClue), null before it arrives. */
let privateClue = null;
let offchainNoticeTimer = null;

/** True when `#hud-banner` is actually visible to the player (not behind `#boot`, menus or modal). */
const canSeeHud = () =>
  !window.bootScreen?.active &&
  !document.body.classList.contains('booting') &&
  lobby.entered &&
  !document.body.classList.contains('in-lobby') &&
  !document.body.classList.contains('tutorial-open') &&
  !intro.active &&
  overlay.classList.contains('hidden') &&
  !hud.reveal.classList.contains('visible') &&
  !midnight;

const banners = createBannerController(hud.banner, { canShow: canSeeHud });
const objectiveHint = initObjectiveHint({ lab, quest, canShow: canSeeHud, isBookOpen: () => !!viewmodel?.bookOpen });
window.addEventListener('bootdone', () => {
  banners.flush();
  if (introPending || (lobby.entered && !fps.isLocked && !midnight && intro.shouldAutoPlay())) tryStartIntro();
});

// End screens (game over, revealed grimoire): they stay until a player asks to play again; the
// room (local or relay) then starts the next night for everyone in it, a new on-chain room included.
function playAgain() {
  net?.send({ t: 'again' });
  if (!scripted) fps.lock(); // straight back into the forest
}
hud.gameover.addEventListener('click', (e) => {
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'grimoire' && ended)
    showReveal(hud.reveal, ended, commitment, new Map(lab.ingredients.map((i) => [i.id, i])), roundSeen);
  else if (action === 'again') playAgain();
});
hud.reveal.addEventListener('click', (e) => {
  if (e.target.closest('[data-action="again"]')) return playAgain();
  // The grimoire opened from the game over closes with a click beside the sheet
  if (e.target === hud.reveal && hud.gameover.classList.contains('visible')) hud.reveal.classList.remove('visible');
});

if (DIRECT_ROOM) {
  document.body.classList.remove('web2-local', 'in-lobby');
  renderSession();
} else if (WANT_WEB3) {
  openWeb3Lobby(PARTY_CODE);
} else {
  // Explicit offline solo (?offline=1 or ?web3=0): stay out of the party lobby and start local mode once assets load.
  document.body.classList.add('web2-local');
  document.body.classList.remove('in-lobby');
  overlay.classList.remove('hidden');
}
/** Feedback for a pour the cauldron refuses while it brews (the relay enforces it too). */
function cauldronBusy() {
  audio.blip('locked');
  banner('<b>The cauldron is brewing</b><br><small>Wait for the potion before adding ingredients</small>', 2.5);
}

function banner(html, seconds = 5, opts) {
  banners.show(html, seconds, opts);
}

function updateHud() {
  objectiveHint.update();
  banners.flush();
  const paused = !overlay.classList.contains('hidden');
  const hand = lab.hand;
  const parts = [];
  if (!paused) {
    if (viewmodel?.bookOpen) {
      // No prompt over the book: its controls take the grimoire key's place, top right
    } else if (lab.stone !== null) {
      parts.push('[click / G] throw stone far');
      if (quest.canSet(player.position, lab.stone)) parts.push(`[E] set the stone in the portal (${quest.placed + 1} of 3)`);
      else parts.push(`Carry it to the portal (${quest.placed} of 3 set) · [E] put it down`);
    } else {
      const stoneId = quest.aimedStone(camera, player.position);
      if (stoneId !== null) parts.push(hand || lab.pouch.length ? '[E] set down ingredients and take the portal stone' : '[E] take the portal stone');
      else if (hand) {
        const dropped = !lab.nearCauldron(player.position) ? lab.aimedPickup(camera, player.position)?.ground : null;
        const aimed = !lab.nearCauldron(player.position) && !dropped ? lab.aimedForage(camera, player.position) : null;
        if (!lab.canCarry && (dropped || aimed)) parts.push(`Hands full · Bring your ${lab.carried} ingredients to the cauldron`);
        else if (dropped) parts.push(`[E] pick up ${ingredientNames.get(dropped.ingredient) ?? dropped.ingredient}`);
        else if (aimed) parts.push(`[E] take ${aimed.ing.name}`);
        else if (!lab.nearCauldron(player.position)) parts.push(`[E] drop ${ingredientNames.get(hand)}`);
        else parts.push(lab.brewing ? 'The cauldron is brewing: wait for the potion' : `Holding ${lab.carried} ingredient${lab.carried === 1 ? '' : 's'} · [E] drop ${ingredientNames.get(hand)} in cauldron`);
      } else {
        const pickup = lab.aimedPickup(camera, player.position);
        if (pickup?.potion != null) parts.push(lab.belt.length < 3 ? '[E] pick up the potion' : 'satchel full');
        else {
          const dropped = pickup?.ground;
          const aimed = dropped ? null : lab.aimedForage(camera, player.position);
          const far = dropped || aimed ? null : lab.aimedForage(camera, player.position, SIGHT_RANGE);
          if (dropped) parts.push(`[E] pick up ${ingredientNames.get(dropped.ingredient) ?? dropped.ingredient}`);
          else if (aimed) parts.push(`[E] take ${aimed.ing.name}`);
          else if (far) parts.push(`${far.ing.name}: walk closer to take it`);
        }
        if (lab.belt.length) parts.push(aimedTeammate() !== null ? '[click] drink · [G] throw at this teammate' : '[click] drink · [G] throw · [Q] put down');
      }
      if (lab.nearCauldron(player.position) && lab.brewing && !hand) parts.push('The cauldron is brewing: no ingredients until the potion is ready');
      else if (lab.nearCauldron(player.position) && lab.cauldron?.length) {
        const inside = lab.cauldron.map((id) => ingredientNames.get(id) ?? id).join(' + ');
        parts.push(`Cauldron: ${inside}${lab.cauldron.length >= 2 ? ' · [R] brew' : ''} · [X] empty`);
      }
    }
  }
  if (!paused) {
    const notice = burrowHint(player.position.toArray(), effect.until > performance.now() ? effect.fx : null, burrowState.deferred, lab.stone !== null);
    if (notice) parts.unshift(notice);
  }
  if (!paused && !intro.active && !fps.isLocked && !scripted && lobby.entered) {
    parts.unshift('Click anywhere to look & move');
  }
  renderHint(hud.hint, parts);
  renderBookHint(hud.bookHint, !paused && !!viewmodel?.bookOpen);
  renderHeldItem(hud.held, { hand: lab.hand, pouch: lab.pouch, stone: lab.stone, ingredients: notebook.ingredients });

  // Night clock: 22:00 to midnight
  const nightLeft = night.ended ? 0 : Math.max(0, night.deadline - performance.now());
  const progress = Math.max(0, Math.min(1, 1 - nightLeft / night.ms));
  const minutes = Math.round(120 * progress);
  const clock = `${String(22 + Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`.replace('24:00', '00:00');
  const s = Math.ceil(nightLeft / 1000);
  const countdown = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  renderClock(hud.clock, {
    clock,
    countdown,
    progress,
    placed: quest.placed,
    open: quest.open,
    late: nightLeft < 60_000,
  });

  const left = effect.until ? Math.max(0, Math.ceil((effect.until - performance.now()) / 1000)) : 0;
  renderEffect(hud.effect, {
    description: left ? `${describeEffect({ ...effect.fx, backfire: false })} · ${opensText(effect.fx)}` : '',
    seconds: left,
    total: effect.ms / 1000,
  });
}

/**
 * Decrypt this player's private tasting note on a potion they brewed (issue #71): Zama user
 * decryption signed by the session key, so no wallet prompt, and nobody else can read it.
 */
async function readNote(potion, note) {
  const account = lobby.wallet?.account;
  if (!account || notebook.notes.has(potion)) return;
  notebook.note(potion, 'reading');
  renderBelt();
  let state;
  try {
    const { readTastingNote } = await import('./web3/tastingNote.js');
    state = (await readTastingNote(account, note)) ? 'unstable' : 'stable';
  } catch (err) {
    console.warn('[note] user decryption failed:', err?.message ?? err);
    state = 'unreadable';
  }
  // Still this round's potion (a restart clears the notebook while the decryption runs)
  if (notebook.notes.get(potion) !== 'reading') return;
  notebook.note(potion, state);
  renderBelt();
}

const CLUE_BANNER = '<b>You hold a private clue</b><br>Each player has a different one: tell your team!';

function announceClue() {
  banner(CLUE_BANNER, 6, { key: 'clue', defer: true, priority: 1 });
}

function setClue(clue) {
  privateClue = clue;
  if (!clue) banners.drop('clue');
  renderPrivateClue(hud.clue, clue, ingredientNames);
}

/**
 * The round's private clue (issue #86). Local grimoire: the relay sent it in clear, to this player
 * alone. FHEVM: the relay only says in which room; this browser reads the clue the contract
 * granted to its session key and decrypts it (Zama user decryption, no wallet prompt).
 */
async function readClue(clue) {
  if (!clue?.contract) {
    if (privateClue?.state !== 'ready') announceClue();
    return setClue({ state: 'ready', sealed: false, ingredient: clue.ingredient, property: clue.property, value: clue.value });
  }
  const account = lobby.wallet?.account;
  if (!account || privateClue) return; // already read, or being read (a rejoin asks again)
  const reading = { state: 'reading' };
  setClue(reading);
  let read;
  try {
    const { readPrivateClue } = await import('./web3/privateClue.js');
    read = { state: 'ready', sealed: true, ...(await readPrivateClue(account, clue)) };
  } catch (err) {
    console.warn('[clue] user decryption failed:', err?.message ?? err);
    read = { state: 'unreadable' };
  }
  if (privateClue !== reading) return; // a new round began while the decryption ran
  setClue(read);
  if (read.state === 'ready') announceClue();
}

/** Satchel slots: the potion's recipe and private note when this player brewed it, otherwise a mystery. */
function renderBelt() {
  renderBeltSlots(hud.belt, {
    belt: lab.belt,
    selected: lab.selected,
    mine: notebook.mine,
    notes: notebook.notes,
    ingredientNames,
  });
}

// --- Loop -------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Dev-only by default; ?fps=1 opts in for production QA and ?fps=0 hides it in dev.
const showStats = params.get('fps') === '1' || (import.meta.env.DEV && params.get('fps') !== '0');
const stats = showStats ? new Stats() : null;
if (stats) {
  stats.dom.classList.add('fps-stats');
  stats.dom.id = 'stats';
  document.body.appendChild(stats.dom);
}

const grassBenders = [{ id: 'local', position: player.position }];
const timer = new THREE.Timer();
let sealPulse = 0; // next "sealing" glow pulse over the cauldron while a brew waits for its block
let devTimeScale = 1; // test hook: 0 freezes the game (not the rendering) for captures
// A window without focus (a second game window side by side, a game left open behind the editor)
// draws at most BACKGROUND_FPS: windows on one Mac share the GPU, and a background window rendering
// at full rate halves the frame budget of the one being played. ?bgfps=N overrides (0 = no cap).
const BACKGROUND_FPS = params.has('bgfps') ? Number(params.get('bgfps')) : 20;
let lastFrameAt = -Infinity;
renderer.setAnimationLoop((t) => {
  if (BACKGROUND_FPS > 0 && !scripted && !document.hasFocus() && t - lastFrameAt < 1000 / BACKGROUND_FPS - 2) return;
  lastFrameAt = t;
  timer.update(t);
  const dt = Math.min(timer.getDelta(), 0.05) * devTimeScale;
  const speed = Math.hypot(velocity.x, velocity.z);
  updatePlayer(dt);
  lab.update(dt);
  quest.target = quest.canSet(player.position, lab.stone) ? lab.stone : null;
  quest.update(dt);
  audio.portalHum(quest.hum(player.position));
  updateNight(dt);
  intro.update(dt);
  demoBots?.update(dt);
  // 3D VFX: local + remote player effect auras, target highlight, and subtle vignette feedback
  vfx.updatePlayerEffect('local', player.position, effect.fx, speed, grounded, true, dt);
  for (const r of net?.remotes.values() ?? []) {
    vfx.updatePlayerEffect(r.id, r.root.position, r.fx, r.speed, r.anim !== 'jump', false, dt);
  }
  const aimedId = !viewmodel?.bookOpen && lab.belt.length && !lab.hand ? aimedTeammate() : null;
  const target = viewmodel?.bookOpen ? null : lab.focusedTarget(camera, player.position, aimedId !== null ? net?.remotes.get(aimedId)?.root : null);
  const aimedForage = !viewmodel?.bookOpen && lab.canCarry && !target ? lab.aimedForage(camera, player.position) : null;
  vfx.setHighlight(target, dt);
  brewFx.update(dt, {
    localId: lab.myId,
    camera,
    viewmodel,
    remote: (id) => net?.remotes.get(id),
  });
  brewLoader.update(dt, lab.potions);
  vfx.update(dt);

  // Crosshair & subtle effect/flash vignette feedback (hide crosshair dot while reading Grimoire)
  hud.crosshair.style.opacity = viewmodel?.bookOpen ? '0' : '';
  hud.crosshair.classList.toggle('active', !!target || !!aimedForage);
  if (target) hud.crosshair.style.setProperty('--aim-color', new THREE.Color(target.color).getStyle());
  else if (aimedForage) hud.crosshair.style.setProperty('--aim-color', aimedForage.ing.color ?? '#ffffff');
  const pal = effectPalette(effect.fx);
  if (vfx.flash.alpha > 0.01) {
    hud.vignette.style.setProperty('--fx-color', vfx.flash.color);
    hud.vignette.style.opacity = String(Math.min(0.45, vfx.flash.alpha));
  } else if (pal.active) {
    hud.vignette.style.setProperty('--fx-color', `#${new THREE.Color(pal.primary).getHexString()}36`);
    hud.vignette.style.opacity = '0.85';
  } else {
    hud.vignette.style.opacity = '0';
  }

  updateHud();
  if (!lobby.entered) partyScene.update(dt, camera);
  if (viewmodel) viewmodel.scene.visible = lobby.entered && !midnight && !intro.hideViewmodel;
  fheHud.update();
  if (fheHud.brewing && (sealPulse -= dt) <= 0) {
    sealPulse = 1.1;
    vfx.cauldronSealing(lab.brew.colour.value.getHex());
  }
  net?.update(dt, localNetState);
  atmosphere.update(timer.getElapsed(), intro.active ? camera.position : player.position, lab);
  updateMotes(renderer, scene, dt);
  // Ground pick-up tilts the view down for the length of the reach (not kept by the mouse look)
  const tilt = intro.active ? 0 : viewmodel?.cameraPitch ?? 0;
  const roll = intro.active ? 0 : shakeRoll;
  camera.rotation.x -= tilt;
  camera.rotation.z += roll;
  viewmodel?.update(camera, dt, Math.hypot(velocity.x, velocity.z), grounded, localAnim.running);

  grassBenders.length = 1;
  for (const r of net?.remotes.values() ?? []) grassBenders.push({ id: r.id, position: r.root.position });
  grass.update(camera, grassBenders);
  pipeline.render();
  boot.frame();
  camera.rotation.x += tilt;
  camera.rotation.z -= roll;
  stats?.update();
});

boot.start();

// Test hook (dev server only): lets a script play without pointer lock
if (import.meta.env.DEV) {
  window.__zf = {
    renderer,
    scene,
    player,
    camera,
    keys,
    verbs,
    lab,
    quest,
    spectre,
    intro,
    midnight: () => midnight,
    nightProgress: () => (night.ended ? 1 : Math.min(1, Math.max(0, 1 - (night.deadline - performance.now()) / night.ms))),
    armDebugMidnight,
    vfx,
    audio,
    brewFx,
    brewLoader,
    grass,
    notebook,
    pages,
    setSpread(s) {
      spread = Math.max(0, Math.min(s, pages.spreads - 1));
      showSpread(spread);
    },
    effect,
    net: () => net,
    localBody: () => localBody,
    partyScene,
    localRoom: () => localRoom,
    demoBots: () => demoBots,
    movement: () => ({ velocity: velocity.toArray(), knockback: { ...knockback }, verticalSpeed, grounded }),
    mode: () => (web3Mode ? 'web3' : 'local'),
    openWeb3Lobby,
    startLocalGame,
    fheHud,
    lobby,
    renderSkins,
    skinReward,
    viewmodel: () => viewmodel,
    heldSkinTextures,
    idleSkinTextures,
    beauty: beautyApi,
    pipeline,
    set timeScale(v) {
      devTimeScale = v;
    },
    set scripted(v) {
      scripted = v;
    },
    teleport(x, y, z) {
      placeAt([x, y, z]);
      jumpState.bufferTimer = 0;
      jumpState.coyoteTimer = 0;
    },
    look(yaw, pitch = 0) {
      camera.rotation.set(pitch, yaw, 0);
    },
    onEnterGame() {
      overlayUI.markEntered();
      banners.flush();
    },
    showPause() {
      overlayUI.markEntered();
      overlayUI.onUnlock();
      overlay.classList.remove('hidden');
    },
  };
}
