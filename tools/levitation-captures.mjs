// Live WebGPU verification captures for 1st-person & 3rd-person magical levitation above Mushy's open palm.
//   node tools/levitation-captures.mjs docs/captures-levitation http://localhost:5177
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-levitation';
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

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'LevitationInspector'));
const url = `${GAME_URL}/?room=lev${Date.now() % 100000}&bots=1`;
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
await sleep(2000);

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured:', `${OUT}/${name}.png`);
};

// Live WebGPU FPS benchmark while holding levitating pumpkin
const bench = await page.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 3.6);
  z.look(0, -0.06);
  z.lab.hand = 'pumpkin';
  z.lab.belt = [];
  z.viewmodel().setHeld(z.lab.showHeld());
  await new Promise((r) => setTimeout(r, 900));
  const samples = [];
  let prev = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    const step = (now) => {
      samples.push(now - prev);
      prev = now;
      if (++n >= 75) resolve();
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

await page.waitForFunction(() => (window.__zf?.net?.()?.remotes?.size ?? 0) >= 1, null, { timeout: 15000 });

// Freeze live WS snapshots and move bot aside for clean 1P captures
await page.evaluate(() => {
  const z = window.__zf;
  if (z.net()?.ws) z.net().ws.onmessage = null;
  const r = [...z.net().remotes.values()][0];
  if (r) {
    r.lastSnap.t = performance.now() + 60000;
    r.root.position.set(12, 0, -12);
    r.target.set(12, 0, -12);
  }
  z.timeScale = 0;
  z.teleport(0.0, 0, 3.4);
  z.look(0.0, -0.06);
});

// 1. 01-1p-levitate-pumpkin.png: Bulky pumpkin levitating cleanly above open palm-up right hand
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.lab.hand = 'pumpkin';
  z.lab.belt = [];
  vm.setHeld(z.lab.showHeld());
  vm.oneShot = null;
  for (let i = 0; i < 95; i++) vm.update(z.camera, 1 / 60, 0, true, false);
});
await sleep(350); // allow GLB swap if still loading
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  vm.update(z.camera, 1 / 60, 0, true, false);
});
await sleep(120);
await shot('01-1p-levitate-pumpkin');

// 2. 02-1p-levitate-bluecap.png: Glowing Bluecap mushroom levitating above open palm
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.lab.hand = 'bluecap';
  z.lab.belt = [];
  vm.setHeld(z.lab.showHeld());
  for (let i = 0; i < 65; i++) vm.update(z.camera, 1 / 60, 0, true, false);
});
await sleep(350);
await page.evaluate(() => {
  const z = window.__zf;
  z.viewmodel().update(z.camera, 1 / 60, 0, true, false);
});
await sleep(120);
await shot('02-1p-levitate-bluecap');

// 3. 03-1p-levitate-potion.png: Glowing mystery potion flask lightly levitating at rest
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.lab.hand = null;
  z.lab.belt = ['p_demo'];
  z.lab.selected = 0;
  vm.setHeld(z.lab.showHeld());
  for (let i = 0; i < 75; i++) vm.update(z.camera, 1 / 60, 0, true, false);
});
await sleep(350);
await page.evaluate(() => {
  const z = window.__zf;
  z.viewmodel().update(z.camera, 1 / 60, 0, true, false);
});
await sleep(120);
await shot('03-1p-levitate-potion');

// 4. 04-1p-drink-transition.png: Mid-drink proving smooth catch into side-grip, ~95° mouth tilt, zero glow
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  vm.act('drink');
  for (let i = 0; i < 27; i++) vm.update(z.camera, 1 / 60, 0, true, false); // t = 0.45s peak pour
});
await sleep(150);
await shot('04-1p-drink-transition');

// 5. 05-3p-bot-levitate-pumpkin.png: 3P Bot Lila close-up holding levitating pumpkin above her open right hand
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  // Empty local 1P hands so the 3P close-up is clean and unobstructed
  z.lab.hand = null;
  z.lab.belt = [];
  vm.oneShot = null;
  vm.setHeld(z.lab.showHeld());
  for (let i = 0; i < 65; i++) vm.update(z.camera, 1 / 60, 0, true, false);

  const r = [...z.net().remotes.values()][0];
  r.root.position.set(0.0, 0, 2.0);
  r.target.set(0.0, 0, 2.0);
  r.root.rotation.y = 0.55; // 3/4 front-right profile so open right palm + gap + pumpkin read clearly!
  r.targetYaw = 0.55;
  r.pitch = r.targetPitch = 0;
  z.lab.setRemoteHand(r.id, r.body, 'pumpkin', 0);
  r.body.setPose('ingredient');
  for (let i = 0; i < 75; i++) r.body.update('idle', 0, false, 1, 1 / 60);
  z.teleport(0.0, 0, 3.85);
  z.look(0.0, -0.09);
  vm.update(z.camera, 1 / 60, 0, true, false);
});
await sleep(350);
await page.evaluate(() => {
  const z = window.__zf;
  const r = [...z.net().remotes.values()][0];
  r.body.update('idle', 0, false, 1, 1 / 60);
});
await sleep(120);
await shot('05-3p-bot-levitate-pumpkin');

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
