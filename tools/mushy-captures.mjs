// Mushy 14 game_* clips 3P + 1P POV live WebGPU benchmark & screenshot verification suite.
//   PORT=8797 node server/index.js & VITE_ROOM_URL=ws://127.0.0.1:8797 npx vite --port 5177 &
//   node tools/mushy-captures.mjs docs/captures-mushy-v2 http://localhost:5177
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-mushy-v2';
const GAME_URL = process.argv[3] ?? 'http://localhost:5177';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const headed = process.argv.includes('--headed');
const errors = [];
const browser = await chromium.launch({
  headless: !headed,
  args: headed
    ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
    : ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 1,
});
const page = await ctx.newPage();
page.on('pageerror', (e) => {
  const msg = `[pageerror] ${e.message}`;
  console.error(msg);
  errors.push(msg);
});
page.on('console', (m) => {
  if (m.type() === 'error') {
    const msg = `[console] ${m.text().slice(0, 300)}`;
    console.error(msg);
    errors.push(msg);
  }
});
page.on('response', (res) => {
  if (res.status() >= 400) {
    const msg = `[http ${res.status()}] ${res.url()}`;
    console.error(msg);
    errors.push(msg);
  }
});

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'MushyTester'));
const url = `${GAME_URL}/?room=mushy${Date.now() % 100000}&bots=1`;
await page.goto(url);
await page.waitForFunction(
  () =>
    window.__zf?.lab?.ingredients?.length === 8 &&
    !!window.__zf?.viewmodel?.() &&
    window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
    !!window.__zf?.scene?.getObjectByName('forest_cauldron') &&
    (window.__zf?.net?.()?.remotes?.size ?? 0) >= 1,
  null,
  { timeout: 60000 }
);
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(2500);

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured:', `${OUT}/${name}.png`);
};

// --- 1. Live WebGPU FPS benchmark ---
const bench = await page.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 5.2);
  z.look(0, 0);
  await new Promise((r) => setTimeout(r, 700));
  const samples = [];
  let prev = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    const step = (now) => {
      samples.push(now - prev);
      prev = now;
      if (++n >= 100) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const trimmed = samples.slice(5);
  const meanMs = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  return {
    backend: z.renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL',
    meanFps: +(1000 / meanMs).toFixed(1),
    meanMs: +meanMs.toFixed(2),
    remotes: z.net()?.remotes?.size ?? 0,
  };
});
console.log('BENCHMARK:', JSON.stringify(bench));

// --- 2. 3rd-person Mushy bot: idle & running ---
await page.evaluate(() => {
  const z = window.__zf;
  const remote = [...z.net().remotes.values()][0];
  if (!remote) return;
  remote.target.set(1.5, 0, 2.2);
  remote.root.position.set(1.5, 0, 2.2);
  remote.targetYaw = 0.35;
  remote.root.rotation.y = 0.35;
  remote.pitch = 0;
  remote.targetPitch = 0;
  remote.speed = 0;
  remote.anim = 'idle';
  remote.body.play('idle', 0);
  remote.body.setPose(null);
  remote.body.update('idle', 0, false, 1, 0.3);
  z.teleport(2.0, 0, 5.2);
  z.look(0.14, -0.08);
  remote.lastSnap.t = performance.now() + 30000;
  z.timeScale = 0;
});
await sleep(300);
await shot('01-3p-mushy-idle');

await page.evaluate(() => {
  const z = window.__zf;
  const remote = [...z.net().remotes.values()][0];
  if (!remote) return;
  remote.root.position.set(1.5, 0, 2.2);
  remote.root.rotation.y = -0.85;
  remote.pitch = 0;
  remote.targetPitch = 0;
  remote.anim = 'run';
  remote.speed = 3.2;
  remote.body.play('run', 0);
  remote.body.update('run', 3.2, false, 1, 0.14);
  z.teleport(2.0, 0, 5.2);
  z.look(0.16, -0.08);
});
await sleep(250);
await shot('02-3p-mushy-run');

// Resume live simulation for all POV shots
await page.evaluate(() => {
  const z = window.__zf;
  const remote = [...z.net().remotes.values()][0];
  if (remote) remote.lastSnap.t = performance.now();
  z.timeScale = 1;
});

// --- 3. POV Idle (horizontal 0 deg pitch facing campfire cauldron) ---
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 4.8);
  z.look(0, 0);
});
await sleep(700);
await shot('03-pov-idle');

// --- 4. POV Sprint (Shift + W, horizontal 0 deg) ---
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(-2.5, 0, 7.0);
  z.look(0, 0);
  z.keys.add('KeyW');
  z.keys.add('ShiftLeft');
});
await sleep(420);
await shot('04-pov-sprint');
await page.evaluate(() => {
  window.__zf.keys.delete('KeyW');
  window.__zf.keys.delete('ShiftLeft');
});
await sleep(450);

// --- 4b. POV Jump (mid-air apex ~0.30s) ---
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 4.8);
  z.look(0, 0);
  z.keys.add('Space');
});
await sleep(300);
await shot('04b-pov-jump');
await page.evaluate(() => window.__zf.keys.delete('Space'));
await sleep(600);

// --- 5. POV Hold CC0 Ingredient (Amethyst Shard — stress test large crystal) ---
const spot0 = FORAGE_SPOTS.find((s) => s.id === 'amethyst') ?? FORAGE_SPOTS[0];
await page.evaluate((spot) => {
  const z = window.__zf;
  const [x, y, zc] = spot.pos;
  z.teleport(x, 0, zc + 1.25);
  z.look(0, Math.atan2(y + 0.16 - 1.5, 1.25));
}, spot0);
await sleep(450);
await page.evaluate(() => window.__zf.verbs.use());
await sleep(800);
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 4.4);
  z.look(0, 0);
});
await sleep(550);
await shot('05-pov-hold-ingredient');

// --- 6. Pour 2 ingredients & Stir at Cauldron ---
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 1.7);
  z.look(0, -0.35);
});
await sleep(300);
await page.evaluate(() => window.__zf.verbs.use()); // pour 1st
await sleep(900);

const spot1 = FORAGE_SPOTS.find((s) => s.id === 'bluecap') ?? FORAGE_SPOTS[1];
await page.evaluate((spot) => {
  const z = window.__zf;
  const [x, y, zc] = spot.pos;
  z.teleport(x, 0, zc + 1.25);
  z.look(0, Math.atan2(y + 0.16 - 1.5, 1.25));
}, spot1);
await sleep(400);
await page.evaluate(() => window.__zf.verbs.use()); // take 2nd
await sleep(800);
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 1.7);
  z.look(0, -0.35);
});
await sleep(350);
await page.evaluate(() => window.__zf.verbs.use()); // pour 2nd
await sleep(900);

// Brew -> triggers game_stir (1.50s, at 0.75s) with ladle on grip_R!
await page.evaluate(() => window.__zf.verbs.brew());
await sleep(760);
await shot('09-pov-stirring');
await sleep(1300); // finish stirring, potion spawns by cauldron

// Pick up brewed potion
await page.evaluate(() => {
  const z = window.__zf;
  const firstPotion = [...z.lab.potions.values()].find((p) => p.state.holder === null);
  if (firstPotion) {
    const p = firstPotion.root.position;
    z.teleport(p.x, 0, p.z + 1.0);
    z.look(0, -0.75);
  }
});
await sleep(400);
await page.evaluate(() => window.__zf.verbs.use());
await sleep(1100);
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 4.4);
  z.look(0, 0);
});
await sleep(550);
await shot('06-pov-hold-potion');

// --- 7. POV Drinking (right hand, mid-sip @ ~0.85s!) ---
await page.evaluate(() => window.__zf.verbs.drink());
await sleep(840);
await shot('07-pov-drinking');
await sleep(1100);

// --- 8. POV Punching Right & Left alternation (at ~0.22s apex!) ---
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 4.6);
  z.look(0, 0);
  z.viewmodel().punchLeft = false;
  z.verbs.punch(); // game_punch_R
});
await sleep(220);
await shot('08a-pov-punch-R');
await sleep(650);

await page.evaluate(() => window.__zf.verbs.punch()); // game_punch_L
await sleep(220);
await shot('08b-pov-punch-L');
await sleep(650);

// --- 10. POV Grimoire Open (N) with Mushy hands holding bottom corners via game_book_hold ---
await page.evaluate(() => window.__zf.verbs.book());
await sleep(1250);
const grimoireCheck = await page.evaluate(() => {
  const vm = window.__zf.viewmodel();
  return {
    bookOpen: vm.bookOpen,
    fov: +vm.camera.fov.toFixed(2),
    zoom: +vm.zoom.toFixed(3),
    bookVisible: vm.bookMeshes.every((m) => m.visible),
    armsVisible: vm.model.visible,
    armsClip: vm.current?.getClip()?.name ?? null,
  };
});
console.log('GRIMOIRE:', JSON.stringify(grimoireCheck));
await shot('10-pov-grimoire');

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
