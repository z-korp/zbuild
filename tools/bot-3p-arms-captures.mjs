// Live WebGPU close-up 3rd-person captures of Bot Lila's arm animations & props.
//   node tools/bot-3p-arms-captures.mjs docs/captures-3p-arms http://localhost:5177
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-3p-arms';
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

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Bot3PInspector'));
const url = `${GAME_URL}/?room=bot3p${Date.now() % 100000}&bots=1`;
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

// Live WebGPU FPS benchmark
const bench = await page.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 4.2);
  z.look(0, 0);
  await new Promise((r) => setTimeout(r, 400));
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
// 1. 01-3p-run-arms.png: Side 3/4 view of Bot Lila running after chaining grab->hold->throw (proves full-swing arms!)
await page.evaluate(() => {
  const z = window.__zf;
  // Pause live WS snapshots during close-up pose captures so bot snaps don't overwrite inspected poses
  if (z.net()?.ws) z.net().ws.onmessage = null;
  const r = [...z.net().remotes.values()][0];
  z.timeScale = 0;
  r.lastSnap.t = performance.now() + 60000;
  r.root.position.set(0.0, 0, 2.1);
  r.target.set(0.0, 0, 2.1);
  r.root.rotation.y = 1.15; // 3/4 profile facing right so both pumping arms silhouette cleanly!
  r.targetYaw = 1.15;
  r.pitch = r.targetPitch = 0;
  // Chain grab -> hold -> throw -> empty run to prove zero stale upper action weight stacking
  r.body.action('grab');
  r.body.setPose('ingredient');
  for (let i = 0; i < 40; i++) r.body.update('idle', 0, false, 1, 1 / 60);
  r.body.action('throw');
  r.body.setPose(null);
  for (let i = 0; i < 90; i++) r.body.update('idle', 0, false, 1, 1 / 60);
  z.lab.setRemoteHand(r.id, r.body, null, 0);
  // Now run to peak arm pump frame
  for (let i = 0; i < 38; i++) r.body.update('run', 3.15, false, 1, 1 / 60);
  z.teleport(0.0, 0, 4.35);
  z.look(0.0, -0.1);
});
await sleep(180);
await shot('01-3p-run-arms');

// 2. 02-3p-hold-ingredient.png: Close-up 3/4 front view of Bot Lila carrying glowing Amethyst Shard clearly forward
await page.evaluate(() => {
  const z = window.__zf;
  const r = [...z.net().remotes.values()][0];
  r.root.position.set(0.0, 0, 2.1);
  r.target.set(0.0, 0, 2.1);
  r.root.rotation.y = 0.45; // 3/4 front view
  r.targetYaw = 0.45;
  z.lab.setRemoteHand(r.id, r.body, 'amethyst', 0);
  r.body.setPose('ingredient');
  for (let i = 0; i < 55; i++) r.body.update('walk', 1.4, false, 1, 1 / 60);
  z.teleport(0.0, 0, 4.15);
  z.look(0.0, -0.08);
});
await sleep(300); // let async amethyst GLB mount cleanly if not yet cached
await shot('02-3p-hold-ingredient');

// 3. 03-3p-stir-ladle.png: Bot Lila standing right at the cauldron stirring with visible wooden ladle plunging into brew
await page.evaluate(() => {
  const z = window.__zf;
  const r = [...z.net().remotes.values()][0];
  z.lab.setRemoteHand(r.id, r.body, null, 0);
  r.body.setPose(null);
  r.root.position.set(-1.18, 0, 0.2);
  r.target.set(-1.18, 0, 0.2);
  r.root.rotation.y = Math.atan2(0 - -1.18, 0 - 0.2); // facing straight at cauldron (0, 0)
  r.targetYaw = r.root.rotation.y;
  r.body.action('stir');
  for (let i = 0; i < 28; i++) r.body.update('idle', 0, false, 1, 1 / 60);
  z.teleport(-0.4, 0, 2.55);
  z.look(0.14, -0.08);
});
await sleep(180);
await shot('03-3p-stir-ladle');

// 4. 04-3p-drink-potion.png: Bot Lila lifting glowing purple potion flask straight to her mouth (with deferred belt clear!)
await page.evaluate(() => {
  const z = window.__zf;
  const r = [...z.net().remotes.values()][0];
  r.root.position.set(0.0, 0, 2.1);
  r.target.set(0.0, 0, 2.1);
  r.root.rotation.y = -0.45; // 3/4 front-left so left hand + potion flask silhouette clearly!
  r.targetYaw = -0.45;
  z.lab.setRemoteHand(r.id, r.body, null, 1);
  r.body.setPose('potion');
  for (let i = 0; i < 20; i++) r.body.update('idle', 0, false, 1, 1 / 60);
  r.body.action('drink');
  r.body.setPose(null);
  z.lab.setRemoteHand(r.id, r.body, null, 0); // simulates server clearing belt immediately on drink!
  for (let i = 0; i < 48; i++) r.body.update('idle', 0, false, 1, 1 / 60);
  z.teleport(0.0, 0, 4.05);
  z.look(0.0, -0.05);
});
await sleep(180);
await shot('04-3p-drink-potion');

// 5. 05-3p-book.png: Bot Lila holding the open Grimoire clearly in front of her chest between her two raised hands
await page.evaluate(() => {
  const z = window.__zf;
  const r = [...z.net().remotes.values()][0];
  r.root.position.set(0.0, 0, 2.1);
  r.target.set(0.0, 0, 2.1);
  r.root.rotation.y = 0.35; // 3/4 front view
  r.targetYaw = 0.35;
  // Let drink finish naturally so deferred flask clears cleanly!
  for (let i = 0; i < 120; i++) r.body.update('idle', 0, false, 1, 1 / 60);
  r.body.setPose('book');
  for (let i = 0; i < 55; i++) r.body.update('idle', 0, false, 1, 1 / 60);
  z.teleport(0.0, 0, 3.85);
  z.look(0.0, -0.08);
});
await sleep(250);
await shot('05-3p-book');

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
