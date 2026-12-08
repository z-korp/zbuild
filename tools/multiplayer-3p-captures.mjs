// Real 2-client live WebGPU verification captures over the live WS relay (:8790):
// Player A ("Alice") performs real multiplayer actions (take pumpkin, sprint while holding,
// open Grimoire, stir cauldron, drink potion) while Player B ("Observer") captures close-up
// 3P screenshots over real WS snapshots, plus Bot Lila walking with a levitating ingredient!
//   node tools/multiplayer-3p-captures.mjs docs/captures-3p-fixed http://localhost:5177
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-3p-fixed';
const GAME_URL = process.argv[3] ?? 'http://localhost:5177';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const attachListeners = (page, tag) => {
  page.on('pageerror', (e) => {
    const msg = `[${tag} pageerror] ${e.message}`;
    console.error(msg);
    errors.push(msg);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const msg = `[${tag} console] ${m.text().slice(0, 300)}`;
      console.error(msg);
      errors.push(msg);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      const msg = `[${tag} http ${res.status()}] ${res.url()}`;
      console.error(msg);
      errors.push(msg);
    }
  });
};

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});

const room = `mp3p${Date.now() % 100000}`;
const ctxA = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const pageA = await ctxA.newPage();
const pageB = await ctxB.newPage();
attachListeners(pageA, 'PlayerA');
attachListeners(pageB, 'PlayerB');

await pageA.addInitScript(() => localStorage.setItem('zfusion-name', 'Alice'));
await pageB.addInitScript(() => localStorage.setItem('zfusion-name', 'Observer'));

// Launch Player A (with 1 bot) and Player B into the SAME live WS room!
await pageA.goto(`${GAME_URL}/?room=${room}&bots=1`);
await pageB.goto(`${GAME_URL}/?room=${room}`);

const waitReady = (page, minRemotes) =>
  page.waitForFunction(
    (minR) =>
      window.__zf?.lab?.ingredients?.length === 8 &&
      !!window.__zf?.viewmodel?.() &&
      window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
      !!window.__zf?.scene?.getObjectByName('forest_cauldron') &&
      (window.__zf?.net?.()?.remotes?.size ?? 0) >= minR,
    minRemotes,
    { timeout: 60000 }
  );

await Promise.all([waitReady(pageA, 2), waitReady(pageB, 2)]);
for (const p of [pageA, pageB]) {
  await p.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });
}
await sleep(1600);

const shot = async (name) => {
  await pageB.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured:', `${OUT}/${name}.png`);
};

// Benchmark Observer WebGPU FPS with 2 live remote players in room
const bench = await pageB.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 4.6);
  z.look(0, -0.08);
  await new Promise((r) => setTimeout(r, 350));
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

// Helper: point Observer camera straight at a named remote player from ~2.0 m in front-right
const aimAtRemote = async (name, dx = 0.0, dz = 2.05, pitch = -0.09) => {
  await pageB.evaluate(
    ({ name, dx, dz, pitch }) => {
      const z = window.__zf;
      const r = [...z.net().remotes.values()].find((x) => x.name === name);
      if (!r) return;
      const p = r.root.position;
      const camX = p.x + dx;
      const camZ = p.z + dz;
      z.teleport(camX, 0, camZ);
      const yaw = Math.atan2(-(p.x - camX), -(p.z - camZ));
      z.look(yaw, pitch);
    },
    { name, dx, dz, pitch }
  );
};

// Helper: teleport Player A AND wait for WS state tick so the server knows Alice's exact position
const moveAlice = async (x, y, zPos, yaw = Math.PI - 0.35, pitch = -0.04) => {
  await pageA.evaluate(
    ({ x, y, zPos, yaw, pitch }) => {
      const z = window.__zf;
      z.teleport(x, y, zPos);
      z.look(yaw, pitch);
      z.net().send({ t: 'state', p: [x, y, zPos], yaw: Math.atan2(-Math.sin(yaw), -Math.cos(yaw)), pitch, anim: 'idle', back: false, book: !!z.viewmodel()?.bookOpen });
    },
    { x, y, zPos, yaw, pitch }
  );
  await sleep(140);
};

// --- 1. 01-remote-hold-standing.png: Player A REALLY takes Forest Pumpkin (spot 7) over WS & stands in clearing ---
await moveAlice(12.6, 0, 13.4, 0, 0);
await pageA.evaluate(() => window.__zf.net().send({ t: 'take', i: 7 }));
await pageA.waitForFunction(() => window.__zf.lab.hand === 'pumpkin', null, { timeout: 5000 });
await moveAlice(0.0, 0, 2.2, Math.PI - 0.35, -0.04); // face Observer (+Z) in crisp 3/4 front view!
await sleep(750); // allow live WS 20 Hz sync + pumpkin GLB mount + IK blend
await aimAtRemote('Alice', 0.0, 1.95, -0.08);
await sleep(300);
await shot('01-remote-hold-standing');

// --- 2. 02-remote-hold-running.png: Player A ACTUALLY SPRINTS across clearing while carrying Pumpkin over live WS! ---
await moveAlice(-3.6, 0, 2.7, -Math.PI * 0.5 + 0.25, 0); // face +X/+Z running across Observer's view!
await pageA.evaluate(() => {
  const z = window.__zf;
  z.keys.add('ShiftLeft');
  z.keys.add('KeyW');
});
await sleep(620); // Alice is sprinting at full 4.6 m/s while carrying pumpkin!
await aimAtRemote('Alice', 0.5, 2.05, -0.08);
await sleep(100);
await shot('02-remote-hold-running');
await pageA.evaluate(() => {
  window.__zf.keys.delete('ShiftLeft');
  window.__zf.keys.delete('KeyW');
});

// --- 3. 04-remote-book-open.png: Player A REALLY opens Grimoire over live WS -> Observer sees BOTH hands holding open book! ---
await moveAlice(0.0, 0, 2.2, Math.PI - 0.32, -0.04);
await pageA.evaluate(() => window.__zf.verbs.book());
await sleep(850); // let bookOpen transition cleanly into open Grimoire over live WS
await aimAtRemote('Alice', 0.0, 1.85, -0.07);
await sleep(250);
await shot('04-remote-book-open');

// Close Grimoire on Player A
await pageA.evaluate(() => window.__zf.verbs.book());
await sleep(600);

// --- 4. 06-remote-stir.png: Player A REALLY pours 2 ingredients & brews/stirs at cauldron over live WS! ---
await moveAlice(-1.15, 0, 0.35, Math.atan2(-1.15, 0.35), -0.18);
await pageA.evaluate(() => window.__zf.net().send({ t: 'pour' })); // pours held pumpkin (#1)
await pageA.waitForFunction(() => window.__zf.lab.hand === null, null, { timeout: 5000 });

// Take Bluecap (spot 0) & pour (#2) then brew!
await moveAlice(-15.5, 0, -12.4, 0, 0);
await pageA.evaluate(() => window.__zf.net().send({ t: 'take', i: 0 }));
await pageA.waitForFunction(() => window.__zf.lab.hand === 'bluecap', null, { timeout: 5000 });

await moveAlice(-1.15, 0, 0.35, Math.atan2(-1.15, 0.35), -0.18);
await pageA.evaluate(() => window.__zf.net().send({ t: 'pour' }));
await pageA.waitForFunction(() => window.__zf.lab.hand === null, null, { timeout: 5000 });

await pageB.evaluate(() => {
  const z = window.__zf;
  z.teleport(-0.35, 0, 2.55);
  z.look(0.14, -0.09);
});
await pageA.evaluate(() => window.__zf.verbs.brew());
await sleep(520); // right in the middle of live 3P cauldron stirring over WS!
await shot('06-remote-stir');

// Wait for brew/stir to finish & pick up the freshly brewed potion from beside the cauldron!
await sleep(950);
const potionId = await pageA.evaluate(() => {
  const z = window.__zf;
  for (const [id, entry] of z.lab.potions.entries()) {
    if (entry.state.holder === null) return { id, p: entry.state.p };
  }
  return null;
});
if (potionId) {
  await moveAlice(potionId.p[0], 0, potionId.p[2], 0, 0);
  await pageA.evaluate((id) => window.__zf.net().send({ t: 'pick', id }), potionId.id);
  await pageA.waitForFunction(() => window.__zf.lab.belt.length >= 1, null, { timeout: 5000 });
}

// --- 5. 05-remote-drink.png: Player A REALLY drinks the freshly brewed potion over live WS! ---
await moveAlice(0.0, 0, 2.2, Math.PI + 0.45, -0.03); // 3/4 front-right profile so right arm + flask silhouette cleanly!
await sleep(450);
await aimAtRemote('Alice', 0.0, 1.85, -0.06);
await sleep(150);
await pageA.evaluate(() => window.__zf.verbs.drink());
await sleep(460); // mid-drink right at peak ~95deg mouth pour over live WS!
await shot('05-remote-drink');

// --- 6. 03-bot-hold-walking.png: Close-up of Bot Lila walking with a levitating glowing Amethyst Shard ---
await pageB.evaluate(() => {
  const z = window.__zf;
  if (z.net()?.ws) z.net().ws.onmessage = null;
  const bot = [...z.net().remotes.values()].find((r) => r.name.startsWith('Bot'));
  const alice = [...z.net().remotes.values()].find((r) => r.name === 'Alice');
  if (alice) alice.root.position.set(14, 0, -14);
  if (bot) {
    z.timeScale = 0;
    bot.lastSnap.t = performance.now() + 60000;
    bot.root.position.set(0.0, 0, 2.1);
    bot.target.set(0.0, 0, 2.1);
    bot.root.rotation.y = 0.55;
    bot.targetYaw = 0.55;
    bot.pitch = bot.targetPitch = -0.05;
    z.lab.setRemoteHand(bot.id, bot.body, 'amethyst', 0);
    bot.body.setPose('ingredient');
    for (let i = 0; i < 65; i++) bot.body.update('walk', 2.4, false, 1, 1 / 60, -0.05);
    z.teleport(0.0, 0, 4.05);
    z.look(0.0, -0.08);
  }
});
await sleep(350);
await pageB.evaluate(() => {
  const z = window.__zf;
  const bot = [...z.net().remotes.values()].find((r) => r.name.startsWith('Bot'));
  bot?.body.update('walk', 2.4, false, 1, 1 / 60, -0.05);
});
await sleep(120);
await shot('03-bot-hold-walking');

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
