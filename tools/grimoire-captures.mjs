// In-game captures of the POV grimoire (apprenti_fp.glb): open, idle, flip and close, frozen on chosen
// clip times so each shot is repeatable.
//   PORT=8899 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8899 npx vite --port 5299 &
//   node tools/grimoire-captures.mjs docs/grimoire-renders/game http://localhost:5299 [--headed]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/grimoire-renders/game';
const GAME_URL = process.argv[3] ?? 'http://localhost:5299';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const browser = await chromium.launch({
  headless: !process.argv.includes('--headed'), // headless WebGPU loses its device on some Windows GPUs
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
page.on('response', (r) => r.status() >= 400 && errors.push(`[http ${r.status()}] ${r.url()}`));

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Grimoire'));
await page.goto(`${GAME_URL}/?room=grim${Date.now() % 100000}`);
await page.waitForFunction(
  () => !!window.__zf?.viewmodel?.() && window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true,
  null,
  { timeout: 90000 }
);
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
  window.__zf.look(0.6, 0);
});
await sleep(1500);

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured', `${OUT}/${name}.png`);
};

/** Step the viewmodel (game clock frozen) until the running one-shot reaches `goal` seconds. */
const stepTo = (goal) =>
  page.evaluate(
    (g) =>
      new Promise((resolve) => {
        const z = window.__zf;
        const vm = z.viewmodel();
        z.timeScale = 0;
        let guard = 0;
        while (vm.oneShot && vm.oneShot.time < g && guard++ < 400) vm.update(z.camera, 1 / 60, 0, true, false);
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(vm.oneShot?.name ?? 'idle')));
      }),
    goal
  );
const settle = (n = 40) =>
  page.evaluate((k) => {
    const z = window.__zf;
    const vm = z.viewmodel();
    for (let i = 0; i < k; i++) vm.update(z.camera, 1 / 60, 0, true, false);
  }, n);

await page.evaluate(() => window.__zf.verbs.book());
for (const [t, name] of [[0.45, 'open-a'], [0.8, 'open-b'], [1.2, 'open-c']]) {
  await stepTo(t);
  await shot(`game-${name}`);
}
await settle();
await sleep(300);
await shot('game-idle');
await page.evaluate(() => window.__zf.verbs.flip());
for (const [t, name] of [[0.2, 'flip-a'], [0.45, 'flip-b'], [0.7, 'flip-c']]) {
  await stepTo(t);
  await shot(`game-${name}`);
}
await settle();
await page.evaluate(() => window.__zf.verbs.book());
for (const [t, name] of [[0.35, 'close-a'], [0.7, 'close-b']]) {
  await stepTo(t);
  await shot(`game-${name}`);
}

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
