// Live WebGPU verification captures for textured Mushy (1024x1024 texture_25.png):
//   01-3p-textured-mushy-pumpkin.png    - 3P textured Mushy close-up holding levitating pumpkin
//   02-1p-pov-textured-hands-pumpkin.png - 1P POV textured hands holding levitating pumpkin
//   03-3p-textured-mushy-grimoire.png   - 3P textured Mushy reading open Grimoire
// Usage: node tools/mushy-textured-captures.mjs docs/captures-mushy-textured http://localhost:5177
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-mushy-textured';
const GAME_URL = process.argv[3] ?? 'http://localhost:5177';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const glbRequests = [];

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});

const room = `mushytex${Date.now() % 100000}`;
const ctxA = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const pageA = await ctxA.newPage();
const pageB = await ctxB.newPage();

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
    if (res.url().includes('mushy_33anims.glb')) {
      glbRequests.push({ tag, status: res.status(), url: res.url() });
    }
    if (res.status() >= 400) {
      const msg = `[${tag} http ${res.status()}] ${res.url()}`;
      console.error(msg);
      errors.push(msg);
    }
  });
};

attachListeners(pageA, 'Alice');
attachListeners(pageB, 'Observer');

await pageA.addInitScript(() => localStorage.setItem('zfusion-name', 'Alice'));
await pageB.addInitScript(() => localStorage.setItem('zfusion-name', 'Observer'));

await pageA.goto(`${GAME_URL}/?room=${room}`);
await pageB.goto(`${GAME_URL}/?room=${room}`);

const waitReady = (page) =>
  page.waitForFunction(
    () =>
      window.__zf?.lab?.ingredients?.length === 8 &&
      !!window.__zf?.viewmodel?.() &&
      window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true &&
      !!window.__zf?.scene?.getObjectByName('forest_cauldron') &&
      (window.__zf?.net?.()?.remotes?.size ?? 0) >= 1,
    null,
    { timeout: 60000 }
  );

await Promise.all([waitReady(pageA), waitReady(pageB)]);
for (const p of [pageA, pageB]) {
  await p.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });
}
await sleep(1600);

// Inspect live material & texture state on both 3P and 1P meshes
const matCheck = await pageB.evaluate(() => {
  const z = window.__zf;
  const alice = [...z.net().remotes.values()].find((r) => r.name === 'Alice');
  const mesh3p = alice?.body?.model?.getObjectByName('mesh_char_27');
  const mesh1p = z.viewmodel()?.model?.getObjectByName('mesh_char_27');
  const info = (m) =>
    m
      ? {
          materialName: m.material.name,
          colorHex: m.material.color?.getHexString?.(),
          hasMap: !!m.material.map,
          mapName: m.material.map?.name,
          colorSpace: m.material.map?.colorSpace,
          imageSize: m.material.map?.image
            ? [m.material.map.image.width, m.material.map.image.height]
            : null,
        }
      : null;
  return { tp: info(mesh3p), fp: info(mesh1p) };
});
console.log('MATERIALS:', JSON.stringify(matCheck));
console.log('GLB_REQUESTS:', JSON.stringify(glbRequests));

// Live WebGPU FPS benchmark
const bench = await pageB.evaluate(async () => {
  const z = window.__zf;
  z.teleport(0, 0, 4.4);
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

const shot = async (name) => {
  await pageB.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured:', `${OUT}/${name}.png`);
};

const moveAlice = async (x, y, zPos, yaw = Math.PI - 0.35, pitch = -0.04) => {
  await pageA.evaluate(
    ({ x, y, zPos, yaw, pitch }) => {
      const z = window.__zf;
      z.teleport(x, y, zPos);
      z.look(yaw, pitch);
      z.net().send({
        t: 'state',
        p: [x, y, zPos],
        yaw: Math.atan2(-Math.sin(yaw), -Math.cos(yaw)),
        pitch,
        anim: 'idle',
        back: false,
        book: !!z.viewmodel()?.bookOpen,
      });
    },
    { x, y, zPos, yaw, pitch }
  );
  await sleep(160);
};

const aimAtAlice = async (dx = 0.0, dz = 1.85, pitch = -0.08) => {
  await pageB.evaluate(
    ({ dx, dz, pitch }) => {
      const z = window.__zf;
      const r = [...z.net().remotes.values()].find((x) => x.name === 'Alice');
      if (!r) return;
      const p = r.root.position;
      const camX = p.x + dx;
      const camZ = p.z + dz;
      z.teleport(camX, 0, camZ);
      const yaw = Math.atan2(-(p.x - camX), -(p.z - camZ));
      z.look(yaw, pitch);
    },
    { dx, dz, pitch }
  );
};

// --- 01: 3P textured Mushy close-up holding levitating pumpkin ---
await moveAlice(12.6, 0, 13.4, 0, 0);
await pageA.evaluate(() => window.__zf.net().send({ t: 'take', i: 7 }));
await pageA.waitForFunction(() => window.__zf.lab.hand === 'pumpkin', null, { timeout: 5000 });
await moveAlice(0.0, 0, 2.0, Math.PI - 0.42, -0.04); // warm campfire + moonlit clearing, crisp 3/4 view!
await sleep(850);
await aimAtAlice(0.0, 1.85, -0.09);
await sleep(300);
await shot('01-3p-textured-mushy-pumpkin');

// --- 03: 3P textured Mushy open Grimoire ---
await pageA.evaluate(() => window.__zf.verbs.book());
await sleep(900);
await aimAtAlice(0.0, 1.78, -0.08);
await sleep(250);
await shot('03-3p-textured-mushy-grimoire');

// Close Alice's Grimoire & step her aside for clean 1P POV shot on Observer
await pageA.evaluate(() => window.__zf.verbs.book());
await sleep(350);
await moveAlice(10.0, 0, -10.0, 0, 0);

// --- 02: 1P POV textured hands holding levitating pumpkin ---
await pageB.evaluate(() => {
  const z = window.__zf;
  const vm = z.viewmodel();
  z.teleport(0.0, 0, 3.4);
  z.look(0.0, -0.06);
  z.lab.hand = 'pumpkin';
  z.lab.belt = [];
  vm.setHeld(z.lab.showHeld());
  vm.oneShot = null;
});
await sleep(900);
await shot('02-1p-pov-textured-hands-pumpkin');

await browser.close();
console.log('ERRORS:', errors.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
