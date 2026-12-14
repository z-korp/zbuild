// Headless only. Start a LOCAL grimoire relay with ZF_DEV=1 MOVE_CHECK=1, and Vite
// with VITE_ROOM_URL pointing at it; then: node tools/qa/punch-e2e.mjs http://127.0.0.1:5297 ws://127.0.0.1:8897
// One rendered client at a time: macOS headless WebGPU can suspend background tabs.
// Real left-click -> offline bot; real relay attacker -> rendered human victim.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://127.0.0.1:5297';
const relay = process.argv[3] ?? 'ws://127.0.0.1:8897';
// Bundled Chromium's new headless mode keeps Metal/WebGPU acceleration on macOS.
const browser = await chromium.launch({ headless: true, channel: 'chromium', args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const errors = [];
let attacker;
let lastPage;
async function open(query) {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const page = await context.newPage();
  lastPage = page;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    let locked = null;
    Object.defineProperty(Document.prototype, 'pointerLockElement', { get: () => locked });
    Element.prototype.requestPointerLock = function () {
      locked = this;
      document.dispatchEvent(new Event('pointerlockchange'));
      return Promise.resolve();
    };
    Document.prototype.exitPointerLock = function () { locked = null; document.dispatchEvent(new Event('pointerlockchange')); };
  });
  await page.goto(`${url}/?grass=off&bgfps=20&${query}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForFunction(() => window.__zf?.net()?.id && window.__zf?.viewmodel?.(), null, { timeout: 90000 });
  await page.bringToFront();
  await page.evaluate(() => {
    const z = window.__zf;
    z.scripted = true;
    z.onEnterGame();
    document.getElementById('overlay').classList.add('hidden');
    z.renderer.domElement.requestPointerLock();
    window.hits = [];
    window.moved = [];
    window.thuds = 0;
    window.peakY = 0;
    const sampleHop = () => { peakY = Math.max(peakY, z.player.position.y); requestAnimationFrame(sampleHop); };
    requestAnimationFrame(sampleHop);
    const receive = z.net().events.onMessage;
    z.net().events.onMessage = (m) => {
      receive(m);
      if (m.t === 'knockback') {
        const struck = m.to === z.net().id ? z.localBody() : z.net().remotes.get(m.to)?.body;
        hits.push({ ...m, flash: z.vfx.flash.alpha, recoil: struck?.recoil?.left ?? 0 });
      }
      if (m.t === 'moved') moved.push(m);
    };
    const blip = z.audio.blip.bind(z.audio);
    z.audio.blip = (kind, ...args) => { if (kind === 'punch') thuds++; return blip(kind, ...args); };
  });
  return page;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn) {
  const deadline = Date.now() + 10000;
  while (!fn()) {
    assert.ok(Date.now() < deadline, 'timed out waiting for local relay');
    await sleep(20);
  }
}
try {
  const solo = await open('offline=1&bots=1');
  await solo.evaluate(() => {
    const z = window.__zf;
    const bot = z.demoBots().bots[0];
    bot.p.set(1.5, 0, 5);
    bot.target = null;
    bot.wait = 10;
    bot.flushState();
    z.teleport(0, 0, 5);
    z.look(-Math.PI / 2);
    z.renderer.domElement.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  });
  await solo.waitForFunction(() => hits.length === 1 && window.__zf.demoBots().bots[0].p.x > 5.7, null, { timeout: 60000 });
  assert.equal(await solo.evaluate(() => thuds), 1);
  assert.ok(await solo.evaluate(() => hits[0].recoil > 0), 'attacker sees the bot recoil in third person');
  console.log('PASS offline: left-click handler knocks real bot back >4.2 m with third-person recoil and impact sound');
  await solo.context().close();

  const room = `punchqa${Date.now()}`;
  const victim = await open(`room=${room}`);
  const seen = [];
  attacker = new WebSocket(`${relay}/room/${room}`);
  attacker.addEventListener('message', ({ data }) => seen.push(JSON.parse(data)));
  await until(() => seen.some((m) => m.t === 'welcome'));
  const spawn = seen.find((m) => m.t === 'welcome').spawn;
  const send = (msg) => attacker.send(JSON.stringify(msg));
  // Walk both clients through the production movement guard before the hit.
  await Promise.all([
    (async () => {
      for (let i = 1; i <= 40; i++) {
        send({ t: 'state', p: [spawn[0] * (1 - i / 40), 0, spawn[2] + (5 - spawn[2]) * i / 40] });
        await sleep(50);
      }
    })(),
    victim.evaluate(async () => {
      const z = window.__zf;
      const start = z.player.position.toArray();
      for (let i = 1; i <= 40; i++) {
        z.teleport(start[0] + (1.5 - start[0]) * i / 40, 0, start[2] + (5 - start[2]) * i / 40);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      z.net().send({ t: 'state', p: z.player.position.toArray() });
    }),
  ]);
  await until(() => seen.findLast((m) => m.t === 'snap')?.players.some((p) => Math.abs(p.p[0] - 1.5) < 0.02));
  send({ t: 'punch', dir: [1, 0] });
  await victim.waitForFunction(() => hits.length === 1, null, { timeout: 15000 });
  const feel = await victim.evaluate(() => hits[0]);
  assert.ok(feel.flash > 0 && feel.recoil > 0, 'victim received camera flash and physical recoil');
  // Software WebGPU can still be compiling a remote avatar; wait for simulated motion,
  // not a desktop frame-rate assumption (the game's dt is intentionally capped at 50 ms).
  await victim.waitForFunction(() => window.__zf.player.position.x > 5.7 && window.__zf.movement().knockback.remaining === 0, null, { timeout: 60000 });
  const result = await victim.evaluate(() => ({ x: window.__zf.player.position.x, moved: moved.length, thuds, peakY }));
  assert.equal(result.moved, 0);
  assert.equal(result.thuds, 1);
  assert.ok(result.peakY > 0.3, 'victim visibly hops');
  assert.equal(seen.filter((m) => m.t === 'knockback').length, 1, 'attacker receives the same room broadcast');
  console.log('PASS online: real relay hit moves human >4.2 m with hop, camera/3P reaction and sound, zero moved corrections');
  assert.deepEqual(errors, [], 'no browser runtime errors');
} catch (error) {
  if (lastPage && !lastPage.isClosed()) console.log(JSON.stringify(await lastPage.evaluate(() => ({ p: __zf.player.position.toArray(), hits, moved, peakY, motion: __zf.movement() }))));
  console.log({ errors });
  throw error;
} finally {
  attacker?.close();
  await browser.close();
}
