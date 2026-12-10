// Close-up captures of a remote Mushy under the moon's shadow map, to check for shadow acne
// (self-shadow striping on the toon-shaded body) and peter-panning (contact shadow detached).
// Usage: node tools/shadow-acne-captures.mjs <outDir> http://localhost:5173
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-shadow-acne';
const GAME_URL = process.argv[3] ?? 'http://localhost:5173';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const room = `acne${Date.now() % 100000}`;
const pageA = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage();
const pageB = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })).newPage();
for (const [p, tag] of [[pageA, 'Alice'], [pageB, 'Observer']]) {
  p.on('pageerror', (e) => errors.push(`[${tag}] ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && errors.push(`[${tag}] ${m.text().slice(0, 300)}`));
  await p.addInitScript((n) => localStorage.setItem('zfusion-name', n), tag);
  await p.goto(`${GAME_URL}/?room=${room}`);
}
const waitReady = (page) =>
  page.waitForFunction(
    () =>
      window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
      (window.__zf?.net?.()?.remotes?.size ?? 0) >= 1,
    null,
    { timeout: 90000 }
  );
await Promise.all([waitReady(pageA), waitReady(pageB)]);
for (const p of [pageA, pageB]) {
  await p.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });
}
await sleep(1500);

const moveAlice = (x, zPos, yaw) =>
  pageA.evaluate(
    ({ x, zPos, yaw }) => {
      const z = window.__zf;
      z.teleport(x, 0, zPos);
      z.look(yaw, 0);
      z.net().send({ t: 'state', p: [x, 0, zPos], yaw: Math.atan2(-Math.sin(yaw), -Math.cos(yaw)), pitch: 0, anim: 'idle', back: false, book: false });
    },
    { x, zPos, yaw }
  );

// Observer camera at (dx, dz) from Alice, looking at her chest.
const aim = (dx, dz, pitch) =>
  pageB.evaluate(
    ({ dx, dz, pitch }) => {
      const z = window.__zf;
      const r = [...z.net().remotes.values()].find((x) => x.name === 'Alice');
      const p = r.root.position;
      z.teleport(p.x + dx, 0, p.z + dz);
      z.look(Math.atan2(-(-dx), -(-dz)), pitch);
    },
    { dx, dz, pitch }
  );

// Alice in an open moonlit patch, several angles relative to the moon (which sits at -z, -x).
const shots = [
  ['01-mushy-moonlit-front', 6.0, 6.0, Math.PI, 0.0, -1.25, -0.12],
  ['02-mushy-moonlit-side', 6.0, 6.0, Math.PI / 2, -1.2, -0.5, -0.12],
  ['03-mushy-grazing-back', 6.0, 6.0, 0.0, 0.4, 1.25, -0.12],
  ['04-mushy-cast-shadow', -3.0, 3.0, Math.PI / 2, -1.6, 2.2, -0.42],
];
for (const [name, x, zPos, yaw, dx, dz, pitch] of shots) {
  await moveAlice(x, zPos, yaw);
  await sleep(1500); // let the remote body settle on the observer
  await aim(dx, dz, pitch);
  await sleep(600);
  await pageB.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured', name);
}

// Scenery close-up: Observer alone looking at nearby trunks / rocks.
await moveAlice(30, 30, 0);
await pageB.evaluate(() => {
  window.__zf.teleport(-4, 0, 9);
  window.__zf.look(0.6, -0.15);
});
await sleep(900);
await pageB.screenshot({ path: `${OUT}/05-scenery.png` });

await browser.close();
console.log('ERRORS:', errors.length, errors.slice(0, 5).join('\n'));
