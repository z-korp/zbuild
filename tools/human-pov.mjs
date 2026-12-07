// Plays like a person in a real, windowed Chrome on WebGPU: pointer lock from a click on the
// overlay, mouse look, W to walk to a pedestal, a click to take its ingredient, N twice for the
// grimoire, then a pause and Enter to resume. No teleport and no verbs: only keys and the mouse.
// window.__zf is read for the log only.
//
//   node tools/human-pov.mjs [captures dir]   (vite on :5173 and the relay running)

import { chromium } from 'playwright';
import { PEDESTALS } from '../shared/level.js';
const OUT = process.argv[2] ?? 'docs/captures';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ headless: false, channel: 'chrome', args: ['--enable-unsafe-webgpu'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => ['error','warning'].includes(m.type()) && !/404/.test(m.text()) && console.log('[console]', m.text().slice(0, 200)));
await page.goto(`http://localhost:5173/?room=s${Date.now()%10000}`);
await page.waitForFunction(() => window.__zf?.net()?.id != null && window.__zf.viewmodel() && window.__zf.lab.ingredients.length === 8, null, { timeout: 30000 });
await page.bringToFront();
await sleep(1500);
const st = () => page.evaluate(() => { const z = window.__zf, vm = z.viewmodel(); return { locked: !!document.pointerLockElement, p: z.player.position.toArray().map((v) => +v.toFixed(2)), yaw: +z.camera.rotation.y.toFixed(2), hand: z.lab.hand, held: z.lab.held?.parent?.name ?? null, socket: vm.socket.visible, hint: document.getElementById('hud-hint').textContent }; });
for (let k = 0; k < 10 && !(await st()).locked; k++) { await page.bringToFront(); await page.mouse.click(640, 250); await sleep(1200); }
console.log('start', JSON.stringify(await st()));
// Mouse look: turn until facing the target, then walk with W
let mx = 640;
async function turnTo(tx, tz) {
  for (let k = 0; k < 60; k++) {
    const s = await st();
    const want = Math.atan2(-(tx - s.p[0]), -(tz - s.p[2]));
    const d = Math.atan2(Math.sin(want - s.yaw), Math.cos(want - s.yaw));
    if (Math.abs(d) < 0.05) return;
    const px = Math.max(-60, Math.min(60, -d / 0.002));
    await page.mouse.move(mx + px, 360); mx += px; await sleep(30);
  }
}
const [x, , z] = PEDESTALS[1];
for (let leg = 0; leg < 6; leg++) {
  await turnTo(x + 1.1, z);
  const s = await st();
  if (Math.hypot(x + 1.1 - s.p[0], z - s.p[2]) < 0.35) break;
  await page.keyboard.down('KeyW'); await sleep(Math.min(1500, Math.hypot(x + 1.1 - s.p[0], z - s.p[2]) * 700)); await page.keyboard.up('KeyW'); await sleep(300);
}
await turnTo(x, z);
await page.mouse.move(mx, 360 + 30); await sleep(300); // look down at the ingredient
console.log('at shelf', JSON.stringify(await st()));
await page.screenshot({ path: `${OUT}/42-human-look-at-ingredient.png` });
await page.mouse.down(); await page.mouse.up(); await sleep(500);
await page.screenshot({ path: `${OUT}/43-human-click-take.png` });
await sleep(1800);
await page.screenshot({ path: `${OUT}/44-human-hold.png` });
console.log('held', JSON.stringify(await st()));
await page.keyboard.press('KeyN'); await sleep(2000);
await page.keyboard.press('KeyN'); await sleep(2500);
await page.screenshot({ path: `${OUT}/45-human-hold-after-grimoire.png` });
console.log('after book', JSON.stringify(await st()));
await page.evaluate(() => document.exitPointerLock()); await sleep(1500);
await page.screenshot({ path: `${OUT}/46-paused.png` });
await page.keyboard.press('Enter'); await sleep(800);
console.log('resumed', JSON.stringify(await st()));
await browser.close();
