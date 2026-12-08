// Live WebGPU multi-frame captures for the 2nd-order spring-damped FPS IK viewmodel.
// Uses the already-running Vite/WS dev server (default http://localhost:5177).
//   node tools/fps-spring-captures.mjs docs/captures-fps-spring http://localhost:5177
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-fps-spring';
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

await page.addInitScript(() => localStorage.setItem('zfusion-name', 'SpringTester'));
const url = `${GAME_URL}/?room=spring${Date.now() % 100000}&bots=1`;
await page.goto(url);
await page.waitForFunction(
  () =>
    window.__zf?.lab?.ingredients?.length === 8 &&
    !!window.__zf?.viewmodel?.() &&
    window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
    !!window.__zf?.scene?.getObjectByName('forest_cauldron'),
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

// 1. Live WebGPU FPS benchmark + Idle capture
const bench = await page.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 4.6);
  z.look(0, -0.04);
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
await shot('01-idle');

// 2. Sprint 2 opposite phases (drive sprint directly via vm.update in frozen simulation for exact opposite peak frames!)
async function captureSprintPhase(phaseRad, filename) {
  await page.evaluate((ph) => {
    const z = window.__zf;
    const vm = z.viewmodel();
    z.timeScale = 0;
    vm.setHeld(null);
    vm.bobPhase = ph;
    // Settle sprintWeight & hand springs cleanly at this exact sprint phase
    for (let i = 0; i < 45; i++) {
      vm.bobPhase = ph;
      vm.update(z.camera, 1 / 60, 5.8, true, true);
    }
  }, phaseRad);
  await sleep(120);
  await shot(filename);
}
await captureSprintPhase(Math.PI * 0.5, '02-sprint-phaseA');
await captureSprintPhase(Math.PI * 1.5, '03-sprint-phaseB');

// Resume live time and settle back to idle
await page.evaluate(() => {
  window.__zf.timeScale = 1;
});
await sleep(400);

// Helper: step live one-shot cleanly to exact time `tGoal` and freeze 1 frame
async function stepOneShotTo(tGoal) {
  return page.evaluate(
    (goal) =>
      new Promise((resolve) => {
        const z = window.__zf;
        const vm = z.viewmodel();
        z.timeScale = 0;
        const dt = 1 / 120;
        let guard = 0;
        while (vm.oneShot && vm.oneShot.time < goal && guard++ < 400) {
          vm.update(z.camera, dt, 0, true, false);
        }
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const s = vm.oneShot;
            resolve({
              name: s?.name ?? null,
              time: s ? +s.time.toFixed(3) : null,
              held: vm.held,
              cameraPitch: +vm.cameraPitch.toFixed(3),
            });
          })
        );
      }),
    tGoal
  );
}

// 3. Pickup 3-frame sequence (start 0.06s -> contact 0.14s -> lift 0.22s)
const groundSpot = FORAGE_SPOTS.find((s) => s.id === 'amethyst' && s.pos[1] === 0) ?? FORAGE_SPOTS[1];
await page.evaluate((spot) => {
  const z = window.__zf;
  const [x, y, zc] = spot.pos;
  z.teleport(x, 0, zc + 1.15);
  z.look(0, Math.atan2(y + 0.16 - 1.5, 1.15));
  z.timeScale = 1;
}, groundSpot);
await sleep(350);

await page.evaluate(() => {
  window.__zf.verbs.use();
});
console.log('PICKUP F1 (reach):', JSON.stringify(await stepOneShotTo(0.065)));
await shot('04-pickup-start');
console.log('PICKUP F2 (contact):', JSON.stringify(await stepOneShotTo(0.142)));
await shot('05-pickup-contact');
console.log('PICKUP F3 (lift):', JSON.stringify(await stepOneShotTo(0.225)));
await shot('06-pickup-lift');

// Resume and settle into holding ingredient looking toward clearing
await page.evaluate(() => {
  const z = window.__zf;
  z.timeScale = 1;
  z.teleport(0, 0, 4.4);
  z.look(0, -0.02);
});
await sleep(500);
await shot('07-hold-ingredient');

// Verify left arm stays completely off-screen during hold-walk & hold-sprint (peak opposite stride phase)
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.timeScale = 0;
  for (let i = 0; i < 45; i++) {
    vm.bobPhase = Math.PI * 1.5;
    vm.update(z.camera, 1 / 60, 2.8, true, false);
  }
});
await sleep(120);
await shot('16-hold-walk');

await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.timeScale = 0;
  for (let i = 0; i < 45; i++) {
    vm.bobPhase = Math.PI * 1.5;
    vm.update(z.camera, 1 / 60, 5.8, true, true);
  }
});
await sleep(120);
await shot('17-hold-sprint');

await page.evaluate(() => {
  window.__zf.timeScale = 1;
});
await sleep(180);

// 4. Brew a potion cleanly (pour 2 ingredients -> brew -> pick up potion) and inspect Hold Potion + Drink + Stir!
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 1.7);
  z.look(0, -0.35);
});
await sleep(200);
await page.evaluate(() => window.__zf.verbs.use()); // pour 1st
await sleep(550);

const secondSpot = FORAGE_SPOTS.find((s) => s.id === 'bluecap' && s.pos[1] >= 0.4) ?? FORAGE_SPOTS[0];
await page.evaluate((spot) => {
  const z = window.__zf;
  const [x, y, zc] = spot.pos;
  z.teleport(x, 0, zc + 1.15);
  z.look(0, Math.atan2(y + 0.16 - 1.5, 1.15));
}, secondSpot);
await sleep(250);
await page.evaluate(() => window.__zf.verbs.use()); // grab 2nd
await sleep(550);

await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 1.7);
  z.look(0, -0.35);
});
await sleep(200);
await page.evaluate(() => window.__zf.verbs.use()); // pour 2nd
await sleep(550);

// Trigger brew -> capture Stir mid-circle!
await page.evaluate(() => window.__zf.verbs.brew());
await sleep(320); // let server reply startStir + player align slightly
await page.waitForFunction(() => window.__zf.viewmodel()?.oneShot?.name === 'stir', null, { timeout: 5000 });
await sleep(250); // mid-stir circle with ladle visibly in brew
await page.evaluate(() => {
  window.__zf.timeScale = 0;
});
await sleep(120);
await shot('12-stir');

// Finish stir so potion spawns
await page.evaluate(() => {
  window.__zf.timeScale = 1;
});
await sleep(1400);

// Pick up brewed potion
await page.evaluate(() => {
  const z = window.__zf;
  const firstPotion = [...z.lab.potions.values()].find((p) => p.state.holder === null);
  if (firstPotion) {
    const p = firstPotion.root.position;
    z.teleport(p.x, 0, p.z + 1.0);
    z.look(0, -0.75);
  }
});
await sleep(250);
await page.evaluate(() => window.__zf.verbs.use());
await sleep(600);

// Hold potion looking at clearing
await page.evaluate(() => {
  const z = window.__zf;
  z.teleport(0, 0, 4.4);
  z.look(0, -0.02);
});
await sleep(450);
await shot('08-hold-potion');

// 5. Drink mid-gulp (~95° tilt at t = 0.44s)
await page.evaluate(() => {
  window.__zf.viewmodel().act('drink');
});
console.log('DRINK:', JSON.stringify(await stepOneShotTo(0.45)));
await shot('09-drink');

// 6. Throw release (fingers splaying open at exact release t = 0.15s)
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.timeScale = 1;
  vm.oneShot = null;
  vm.act('throw', {
    at: () => {
      z.lab.setInventory(null, []);
      z.lab.showHeld();
      vm.setHeld(null);
    },
  });
});
console.log('THROW:', JSON.stringify(await stepOneShotTo(0.155)));
await shot('15-throw-release');

// 7. Punch Right & Punch Left (empty hands, true alternating R/L!)
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.lab.setInventory(null, []);
  z.lab.showHeld();
  vm.setHeld(null);
  vm.oneShot = null;
  for (let i = 0; i < 30; i++) vm.update(z.camera, 1 / 60, 0, true, false);
  vm.punchLeft = false;
  vm.act('punch'); // right punch
});
console.log('PUNCH R:', JSON.stringify(await stepOneShotTo(0.1)));
await shot('10-punch-right');

await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  vm.oneShot = null;
  for (let i = 0; i < 30; i++) vm.update(z.camera, 1 / 60, 0, true, false);
  vm.act('punch'); // left punch (alternated!)
});
console.log('PUNCH L:', JSON.stringify(await stepOneShotTo(0.1)));
await shot('11-punch-left');

// 7. Grimoire open & page flip (Mushy's two hands cupping bottom corners, right hand lifting on flip)
await page.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.timeScale = 1;
  vm.oneShot = null;
  z.verbs.book();
});
await sleep(1700);
await shot('13-grimoire-open');

await page.evaluate(() => {
  window.__zf.verbs.flip();
});
console.log('BOOK FLIP:', JSON.stringify(await stepOneShotTo(0.42)));
await shot('14-grimoire-flip');

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
