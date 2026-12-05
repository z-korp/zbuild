// Snap detector for the first-person arms: steps the viewmodel at a fixed 60 Hz through rapid
// input chains (spammed punches, a grab cut by a punch, the grimoire closed while opening, a
// jump right after landing...) and reports the largest frame-to-frame jump of each hand, in
// camera space. A crossfade that restarts from full weight shows up as a spike far above what
// the clips themselves move in one frame.
//
//   npm run dev & (cd server && npm start) &
//   node tools/arms-glitch-probe.mjs [game url]

import { chromium } from 'playwright';

const URL = process.argv[2] ?? 'http://localhost:5173';
const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`${URL}/?room=probe${Date.now() % 1e5}`);
await page.waitForFunction(() => window.__zf?.viewmodel(), null, { timeout: 60000 });

const result = await page.evaluate(() => {
  const vm = window.__zf.viewmodel();
  const cam = window.__zf.camera;
  const hands = ['Hand_R', 'Hand_L'].map((n) => vm.model.getObjectByName(n));
  const dt = 1 / 60;
  const scenarios = {
    'single punch (reference)': [[0, 'punch']],
    'single throw (reference)': [[0, 'throw']],
    'single grimoire open (reference)': [[0, 'open']],
    'punch spam (every 50 ms)': [[0, 'punch'], [3, 'punch'], [6, 'punch'], [9, 'punch'], [12, 'punch']],
    'grab cut by a punch': [[0, 'grab'], [6, 'punch']],
    'throw twice in a row': [[0, 'throw'], [20, 'throw']],
    'grimoire closed while opening': [[0, 'open'], [12, 'close'], [30, 'open']],
    'page flip spam': [[0, 'open'], [80, 'flip'], [84, 'flip'], [88, 'flip']],
    'walk to run to idle': [[0, 'walk'], [30, 'run'], [60, 'stop']],
    'jump right after landing': [[0, 'air'], [20, 'land'], [21, 'air'], [40, 'land']],
    'pickup cut by stir': [[0, 'pickup'], [10, 'stir']],
  };
  const out = {};
  for (const [name, events] of Object.entries(scenarios)) {
    // Settle in idle, book closed
    vm.bookOpen = false;
    vm.oneShot = null;
    vm.setHeld(null);
    let speed = 0, running = false, grounded = true;
    for (let i = 0; i < 90; i++) vm.update(cam, dt, 0, true, false);
    const prev = hands.map((h) => vm.root.worldToLocal(h.getWorldPosition(h.position.clone())));
    let worst = [0, 0];
    let worstFrame = [0, 0];
    for (let f = 0; f < 150; f++) {
      for (const [at, what] of events) {
        if (at !== f) continue;
        if (what === 'open') vm.openBook();
        else if (what === 'close') vm.closeBook();
        else if (what === 'flip') vm.flipPage(() => {});
        else if (what === 'walk') speed = 2;
        else if (what === 'run') (speed = 4.5), (running = true);
        else if (what === 'stop') (speed = 0), (running = false);
        else if (what === 'air') grounded = false;
        else if (what === 'land') grounded = true;
        else vm.act(what);
      }
      vm.update(cam, dt, speed, grounded, running, { verticalSpeed: grounded ? 0 : 3 });
      hands.forEach((h, i) => {
        const p = vm.root.worldToLocal(h.getWorldPosition(h.position.clone()));
        const d = p.distanceTo(prev[i]);
        if (d > worst[i]) (worst[i] = d), (worstFrame[i] = f);
        prev[i].copy(p);
      });
    }
    out[name] = { right: +(worst[0] * 100).toFixed(1), left: +(worst[1] * 100).toFixed(1), frames: worstFrame };
  }
  return out;
});
console.log('largest hand jump in one 60 Hz frame (cm):');
for (const [k, v] of Object.entries(result)) console.log(`  ${k.padEnd(32)} right ${String(v.right).padStart(5)}  left ${String(v.left).padStart(5)}  (frames ${v.frames})`);
await browser.close();
