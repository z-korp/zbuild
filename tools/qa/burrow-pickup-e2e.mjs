// Headless only, no chain access. Run Vite and a GRIMOIRE_MODE=local ZF_DEV=1 relay
// (MOVE_CHECK=0 permits scene setup), then pass the Vite URL. Exercises both transports.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { STONE_SPOTS, PORTAL, FORAGE_SPOTS, BURROW } from '../../shared/level.js';

const url = process.argv[2] ?? 'http://127.0.0.1:5298';
const browser = await chromium.launch({ headless: true, channel: 'chromium', args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
try {
  for (const mode of ['offline=1', `room=burrowqa${Date.now()}`]) {
    const context = await browser.newContext({ viewport: { width: 960, height: 640 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${url}/?grass=off&bgfps=30&bots=0&${mode}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__zf?.net()?.id && window.__zf?.viewmodel?.(), null, { timeout: 90000 });
    await page.evaluate(() => {
      const z = window.__zf;
      z.scripted = true;
      z.onEnterGame();
      document.getElementById('overlay').classList.add('hidden');
      window.received = [];
      const receive = z.net().events.onMessage;
      z.net().events.onMessage = (m) => { received.push(m); receive(m); };
    });
    const teleport = async (p) => {
      await page.evaluate((p) => window.__zf.teleport(...p), p);
      await page.waitForTimeout(150);
    };
    const effect = async (fx) => {
      await page.evaluate((fx) => window.__zf.net().send({ t: 'dev', fx }), fx);
      await page.waitForFunction((scale) => window.__zf.effect.fx.scale === scale, fx.scale);
      await page.waitForTimeout(500);
    };
    const aim = async (p) => {
      await page.evaluate((p) => {
        const z = window.__zf, c = z.camera.position;
        z.look(Math.atan2(c.x - p[0], c.z - p[2]), Math.atan2(p[1] - c.y, Math.hypot(p[0] - c.x, p[2] - c.z)));
      }, p);
    };
    for (let id = 0; id < 2; id++) {
      await effect(id === 0 ? { scale: 1, gravity: 0.3, speed: 2 } : { scale: 2.4, gravity: 1, speed: 1 });
      const p = STONE_SPOTS[id].stone;
      await teleport([p[0], id === 1 ? 1.6 : 0.25, p[2] + 0.5]);
      await aim(p);
      await page.keyboard.press('KeyE');
      await page.waitForFunction((id) => window.__zf.lab.stone === id, id);
      await teleport([PORTAL.x, 0, PORTAL.z + 3]);
      await page.keyboard.press('KeyE');
      await page.waitForFunction((id) => window.__zf.quest.sockets[id] === id, id);
    }
    // Exact live drink: visibly small, but size -2 is not a Tiny stone potion.
    await effect({ scale: 0.63, gravity: 0.3, speed: 0.5 });
    await teleport([0, 0, BURROW.mouth[2] - 0.5]);
    await page.evaluate(() => { window.__zf.look(Math.PI); window.__zf.keys.add('KeyW'); });
    await page.waitForTimeout(1600);
    await page.evaluate(() => window.__zf.keys.clear());
    assert.ok(await page.evaluate((mouth) => window.__zf.player.position.z < mouth, BURROW.mouth[2]));
    assert.match(await page.locator('#hud-hint').textContent(), /Too big.*small −3/);

    // Collect a full recipe, then target the last stone right under the Tiny eye.
    for (const index of [0, 8, 16]) {
      await teleport(FORAGE_SPOTS[index].pos);
      await page.evaluate(([i, p]) => { const net = window.__zf.net(); net.send({ t: 'state', p }); net.send({ t: 'take', i }); }, [index, FORAGE_SPOTS[index].pos]);
    }
    await page.waitForFunction(() => window.__zf.lab.carried === 3);
    await effect({ scale: 0.5, gravity: 1, speed: 1 });
    const stone = STONE_SPOTS[2].stone;
    await teleport([0, 0, stone[2]]);
    await page.evaluate(() => window.__zf.look(Math.PI, 0));
    assert.match(await page.locator('#hud-hint').textContent(), /set down ingredients and take/);

    // Expire before pickup: offline drives the real room tick; relay waits its real 30 s timer.
    if (mode === 'offline=1') {
      await page.evaluate(() => {
        const z = window.__zf, room = z.localRoom();
        room.players.get(z.net().id).fx.until = Date.now() - 1;
        room.tick();
      });
    } else await page.waitForFunction(() => received.some((m) => m.t === 'faded'), null, { timeout: 35000 });
    await page.waitForFunction(() => document.getElementById('hud-hint').textContent.includes('Tiny potion wore off'));
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => received.some((m) => m.t === 'locked' && m.reason === 'tiny-expired'));
    assert.equal(await page.evaluate(() => window.__zf.lab.carried), 3);
    assert.equal(await page.evaluate(() => window.__zf.lab.stone), null);
    await effect({ scale: 0.5, gravity: 1, speed: 1 });
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => window.__zf.lab.stone === 2);
    assert.equal(await page.evaluate(() => window.__zf.lab.carried), 0);
    assert.equal(await page.evaluate(() => received.findLast((m) => m.t === 'lab').ground.length), 3);
    await teleport([PORTAL.x, 0, PORTAL.z + 3]);
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => window.__zf.quest.open && window.__zf.quest.placed === 3);
    assert.deepEqual(errors, []);
    console.log(`PASS ${mode.split('=')[0]}: size -2 blocked with hint; expired crouch explained; one E takes final stone with full inventory; portal opens`);
    await context.close();
  }
} finally { await browser.close(); }
