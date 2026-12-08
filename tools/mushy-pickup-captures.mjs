// WebGPU multi-frame pickup/grab + held-item + 3P bot pickup verification captures.
// Uses the already-running Vite/WS dev server (default http://localhost:5177).
//   node tools/mushy-pickup-captures.mjs docs/captures-mushy-pickup http://localhost:5177
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-mushy-pickup';
const GAME_URL = process.argv[3] ?? 'http://localhost:5177';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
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

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'PickupTester'));
const url = `${GAME_URL}/?room=pickup${Date.now() % 100000}&bots=1`;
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
await sleep(2200);

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured:', `${OUT}/${name}.png`);
};

// 1. Live WebGPU FPS benchmark
const bench = await page.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 5.0);
  z.look(0, 0);
  await new Promise((r) => setTimeout(r, 500));
  const samples = [];
  let prev = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    const step = (now) => {
      samples.push(now - prev);
      prev = now;
      if (++n >= 90) resolve();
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
  };
});
console.log('BENCHMARK:', JSON.stringify(bench));

// Helper: wait until oneShot clip reaches `targetClipTime` (or finishes), then freeze 1 frame for crisp capture
async function waitClipTime(targetClipTime) {
  return page.evaluate(
    (tGoal) =>
      new Promise((resolve) => {
        const z = window.__zf;
        const vm = z.viewmodel();
        z.timeScale = 1;
        const check = () => {
          const s = vm.oneShot;
          if (!s || s.action.time >= tGoal) {
            z.timeScale = 0;
            resolve({
              oneShot: s?.name ?? null,
              time: s ? +s.action.time.toFixed(3) : null,
              held: vm.held,
              cameraPitch: +vm.cameraPitch.toFixed(3),
              pivotY: +vm.armsPivot.position.y.toFixed(3),
              pivotZ: +vm.armsPivot.position.z.toFixed(3),
              pivotRotX: +vm.armsPivot.rotation.x.toFixed(3),
            });
            return;
          }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }),
    targetClipTime
  );
}

// 2. 4-frame GROUND PICKUP sequence (y = 0 -> 'pickup' = pick fruit (2) [66..96]) on Amethyst Shard (ground patch index 20)
const groundSpot = FORAGE_SPOTS.find((s) => s.id === 'amethyst' && s.pos[1] === 0) ?? FORAGE_SPOTS[1];
await page.evaluate((spot) => {
  const z = window.__zf;
  const [x, y, zc] = spot.pos;
  z.teleport(x, 0, zc + 1.2);
  z.look(0, Math.atan2(y + 0.16 - 1.5, 1.2));
}, groundSpot);
await sleep(450);

// Trigger pickup and capture 4 key moments: start -> ground contact -> lift -> hold
await page.evaluate(() => window.__zf.verbs.use());
const f1 = await waitClipTime(0.2);
console.log('FRAME 1 (start):', JSON.stringify(f1));
await shot('01-pickup-start');

const f2 = await waitClipTime(0.54);
console.log('FRAME 2 (contact):', JSON.stringify(f2));
await shot('02-pickup-contact');

const f3 = await waitClipTime(0.78);
console.log('FRAME 3 (lift):', JSON.stringify(f3));
await shot('03-pickup-lift');

await page.evaluate(() => {
  window.__zf.timeScale = 1;
});
await sleep(750);
const f4 = await page.evaluate(() => {
  const vm = window.__zf.viewmodel();
  return {
    oneShot: vm.oneShot?.name ?? null,
    held: vm.held,
    pivotY: +vm.armsPivot.position.y.toFixed(3),
    pivotZ: +vm.armsPivot.position.z.toFixed(3),
    pivotRotX: +vm.armsPivot.rotation.x.toFixed(3),
    cameraPitch: +vm.cameraPitch.toFixed(3),
  };
});
console.log('FRAME 4 (hold):', JSON.stringify(f4));
await shot('04-pickup-hold');

// Also look straight at the clearing while holding Amethyst Shard to verify zero hand clipping
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 4.4);
  z.look(0, 0);
});
await sleep(450);
await shot('05-pov-hold-amethyst');

// Pour Amethyst into cauldron so hand is free for elevated GRAB + Potion check
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 1.7);
  z.look(0, -0.35);
});
await sleep(250);
await page.evaluate(() => window.__zf.verbs.use()); // pour 1st
await sleep(900);

// 3. Elevated GRAB (y = 0.52 stump -> 'grab' = Pick Fruit [66..96]) on Bluecap (index 0)
const stumpSpot = FORAGE_SPOTS.find((s) => s.id === 'bluecap' && s.pos[1] >= 0.4) ?? FORAGE_SPOTS[0];
await page.evaluate((spot) => {
  const z = window.__zf;
  const [x, y, zc] = spot.pos;
  z.teleport(x, 0, zc + 1.2);
  z.look(0, Math.atan2(y + 0.16 - 1.5, 1.2));
}, stumpSpot);
await sleep(450);
await page.evaluate(() => window.__zf.verbs.use());
const fg = await waitClipTime(0.54);
console.log('GRAB (contact):', JSON.stringify(fg));
await shot('06-grab-contact');
await page.evaluate(() => {
  window.__zf.timeScale = 1;
});
await sleep(750);

// Pour 2nd ingredient, brew, and pick up potion to check POV potion grip
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 1.7);
  z.look(0, -0.35);
});
await sleep(250);
await page.evaluate(() => window.__zf.verbs.use()); // pour 2nd
await sleep(900);
await page.evaluate(() => window.__zf.verbs.brew());
await sleep(2600);
await page.evaluate(() => {
  const z = window.__zf;
  const firstPotion = [...z.lab.potions.values()].find((p) => p.state.holder === null);
  if (firstPotion) {
    const p = firstPotion.root.position;
    z.teleport(p.x, 0, p.z + 1.0);
    z.look(0, -0.75);
  }
});
await sleep(350);
await page.evaluate(() => window.__zf.verbs.use());
await sleep(1100);
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 4.4);
  z.look(0, 0);
});
await sleep(450);
await shot('07-pov-hold-potion');

// 4. 3rd-person Mushy bot mid-pickup (Lifting [22..78], side 3/4 view to see full body stoop!)
await page.evaluate(() => {
  const z = window.__zf;
  const remote = [...z.net().remotes.values()][0];
  if (!remote) return;
  remote.target.set(1.2, 0, 2.4);
  remote.root.position.set(1.2, 0, 2.4);
  remote.targetYaw = -1.35;
  remote.root.rotation.y = -1.35;
  remote.pitch = 0;
  remote.targetPitch = 0;
  remote.speed = 0;
  remote.anim = 'idle';
  remote.body.play('idle', 0);
  remote.body.action('pickup');
  remote.body.upperWeight = 1;
  remote.body.update('idle', 0, false, 1, 0.5); // mid-stoop ground contact
  z.teleport(1.8, 0, 5.2);
  z.look(0.18, -0.1);
  remote.lastSnap.t = performance.now() + 30000;
  z.timeScale = 0;
});
await sleep(250);
await shot('08-3p-bot-pickup');

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
