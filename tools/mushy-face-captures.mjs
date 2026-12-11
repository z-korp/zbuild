// Mushy's eyes and mouth (markMushyFaceInk in src/mushy.js): close-ups of a second Mushy in the
// local room, by the campfire, in the moonlight away from it, and lit by the potion brew glow.
// The local player's own body is the same Apprentice model, so these cover it too.
//   npx vite --port 5193 &  node tools/mushy-face-captures.mjs <outDir> http://localhost:5193 [before|after]
// docs/captures-mushy-face holds the before | after pairs side by side.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-mushy-face';
const URL = process.argv[3] ?? 'http://localhost:5193';
const PREFIX = process.argv[4] ?? 'after';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

const browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
await page.goto(`${URL}/`);
await page.waitForFunction(() => window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true && !!window.__zf?.viewmodel?.(), null, { timeout: 120000 });
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
  window.__zf.onEnterGame();
  const ws = window.__zf.localRoom().connect();
  window.__mate = (msg) => ws.send(JSON.stringify(msg));
  ws.addEventListener('open', () => window.__mate({ t: 'hello', name: 'Mate', hue: 2.2 }));
});
await page.waitForFunction(() => (window.__zf.net()?.remotes?.size ?? 0) >= 1, null, { timeout: 20000 });

// Put the mate at (x, z) facing +Z, then the camera `dist` in front of its face, looking at it
async function closeUp(name, x, z, dist = 0.5) {
  await page.evaluate(({ x, z }) => window.__mate({ t: 'state', p: [x, 0, z], yaw: 0, pitch: 0, anim: 'idle', back: false }), { x, z });
  await page.evaluate(({ x, z, dist }) => {
    const zf = window.__zf;
    zf.teleport(x, 0, z + dist + 0.6); // the player's camera sits ahead of the player origin
    zf.look(0, 0);
  }, { x, z, dist });
  await sleep(1500);
  await page.evaluate(() => {
    const zf = window.__zf;
    const Vec3 = zf.camera.position.constructor;
    const mate = [...zf.net().remotes.values()][0];
    mate.nameTag.visible = false;
    zf.viewmodel().model.visible = false;
    // The face sits on the stalk, a little above the Neck bone
    const face = mate.body.model.getObjectByName('mixamorigNeck').getWorldPosition(new Vec3());
    face.y += 0.22;
    const cam = zf.camera.getWorldPosition(new Vec3());
    const dx = face.x - cam.x;
    const dz = face.z - cam.z;
    zf.look(Math.atan2(-dx, -dz), Math.atan2(face.y - cam.y, Math.hypot(dx, dz)));
  });
  await sleep(500);
  await page.screenshot({ path: `${OUT}/${PREFIX}-${name}.png`, clip: { x: 240, y: 120, width: 480, height: 300 } });
}

const setGlow = (hex, k) =>
  page.evaluate(({ hex, k }) => {
    const mate = [...window.__zf.net().remotes.values()][0];
    mate.body.model.traverse((o) => {
      const u = o.material?.userData?.brewGlow;
      if (u) u.value.setHex(hex).multiplyScalar(k);
    });
  }, { hex, k });

await closeUp('1-campfire', 0, 2.0);
await setGlow(0x7cff6a, 1);
await closeUp('3-potion-glow', 0, 2.0);
await setGlow(0, 0);
await closeUp('2-moonlight', 10, -10);

console.log(errors.length ? `ERRORS\n${errors.join('\n')}` : 'no page errors');
await browser.close();
