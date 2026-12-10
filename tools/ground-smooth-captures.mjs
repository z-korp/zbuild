// Compare main with this branch using the running Vite server and unchanged assets.
//   node tools/ground-smooth-captures.mjs docs/captures-ground-smooth/before http://localhost:5177 --baseline --headed
//   node tools/ground-smooth-captures.mjs docs/captures-ground-smooth/after http://localhost:5177 --headed
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const out = process.argv[2];
const url = process.argv[3] ?? 'http://localhost:5177';
const baseline = process.argv.includes('--baseline');
const headed = process.argv.includes('--headed');
const frames = Number(process.env.FRAMES ?? 240);
mkdirSync(out, { recursive: true });

const lookAt = (from, to) => Math.atan2(-(to[0] - from[0]), -(to[2] - from[2]));
const spots = [
  // NE Crag close-up by Amethyst & Skull Candles (reproducing user report off the path)
  { id: 'crag-close', pos: [12.9, 0, -12.1], yaw: lookAt([12.9, 0, -12.1], [15.1, 0, -13.6]), pitch: -0.62 },
  // NE Crag mid-distance across the rocky crag floor
  { id: 'crag-wide', pos: [12.0, 0, -10.4], yaw: lookAt([12.0, 0, -10.4], [16.2, 0, -13.4]), pitch: -0.45 },
  // SE Oak Grove leaf carpet near Grove Honey & Pumpkin
  { id: 'grove-close', pos: [12.6, 0, 13.0], yaw: lookAt([12.6, 0, 13.0], [14.8, 0, 15.0]), pitch: -0.62 },
  // NW Undergrowth off-path near Bluecap mushrooms
  { id: 'undergrowth-close', pos: [-13.4, 0, -11.5], yaw: lookAt([-13.4, 0, -11.5], [-15.2, 0, -13.2]), pitch: -0.62 },
  // SW trail close-up (verify stone/soil relief is preserved)
  { id: 'trail-close', pos: [-7.4, 0, 6.6], yaw: Math.atan2(4.4, -6), pitch: -0.75 },
  // Central clearing
  { id: 'clearing', pos: [0, 0, 5.2], yaw: 0, pitch: -0.42 },
];

const browser = await chromium.launch({
  headless: !headed,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [], networkErrors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  (m.text().includes('WebSocket connection') ? networkErrors : errors).push(m.text());
});

try {
  if (headed && process.platform === 'darwin') {
    await page.waitForTimeout(1000);
    const format = '%{window-id}|%{app-bundle-id}|%{workspace}';
    const list = () => execFileSync('aerospace', ['list-windows', '--all', '--format', format], { encoding: 'utf8' });
    for (const line of list().trim().split('\n')) {
      const [id, bundle, workspace] = line.split('|');
      if (/^com\.google\.chrome\.for\.testing$/i.test(bundle) && workspace !== '4') {
        execFileSync('aerospace', ['move-node-to-workspace', '--window-id', id, '4']);
      }
    }
  }
  if (!baseline) {
    const transformed = await (await fetch(`${url}/src/forest.js`)).text();
    const aliases = {};
    for (const [bare, name] of [
      ['three/webgpu', 'three_webgpu'], ['three/tsl', 'three_tsl'],
      ['three/addons/loaders/GLTFLoader.js', 'three_addons_loaders_GLTFLoader__js'],
    ]) {
      const match = transformed.match(new RegExp(`from ["']([^"']*/${name}\\.js[^"']*)["']`));
      if (!match) throw new Error(`Vite dependency mapping missing: ${bare}`);
      aliases[bare] = match[1];
    }
    const files = new Set(['materials.js', 'groundDetail.js', 'groundRelief.js', 'forest.js']);
    await page.route('**/src/*.js*', async (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      const source = files.has(name) ? readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
        : await (await route.fetch()).text();
      const body = source.replace(/(\/src\/[^"'\s?]+)\?t=\d+/g, '$1')
        .replace(/from ['"](three[^'"]+)['"]/g, (_, bare) => {
          if (!aliases[bare]) throw new Error(`Unmapped import: ${bare}`);
          return `from '${aliases[bare]}'`;
        });
      await route.fulfill({ contentType: 'text/javascript', body });
    });
  }
  await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Ground'));
  await page.goto(`${url}/?grass=high`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__zf?.scene.getObjectByName('cc0_forest')?.userData.ready && window.__zf.viewmodel(), null, { timeout: 120000 });
  await page.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });

  const rows = [];
  for (const spot of spots) {
    const row = await page.evaluate(async ({ spot, frames }) => {
      const z = window.__zf;
      z.timeScale = 1;
      z.teleport(...spot.pos);
      z.look(spot.yaw, spot.pitch);
      await new Promise((r) => setTimeout(r, 1100));
      z.teleport(spot.pos[0], z.player.position.y, spot.pos[2]);
      z.look(spot.yaw, spot.pitch);
      await new Promise((r) => setTimeout(r, 400));
      z.timeScale = 0;
      const info = z.renderer.info;
      const raf = () => new Promise(requestAnimationFrame);
      info.autoReset = false;
      await raf();
      info.reset();
      const ms = [];
      let prev = await raf(), calls = 0, triangles = 0;
      for (let i = 0; i < frames; i++) {
        const now = await raf();
        ms.push(now - prev);
        prev = now;
        calls += info.render.drawCalls;
        triangles += info.render.triangles;
        info.reset();
      }
      info.autoReset = true;
      ms.sort((a, b) => a - b);
      return {
        spot: spot.id,
        camera: z.camera.position.toArray(),
        medianMs: +ms[ms.length >> 1].toFixed(2),
        p95Ms: +ms[Math.floor(ms.length * 0.95)].toFixed(2),
        drawCalls: Math.round(calls / frames),
        triangles: Math.round(triangles / frames),
      };
    }, { spot, frames });
    rows.push(row);
    console.log(JSON.stringify(row));
    await page.screenshot({ path: `${out}/${spot.id}.png` });
  }
  const env = await page.evaluate(() => ({
    backend: window.__zf.renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL',
  }));
  writeFileSync(`${out}/frames.json`, JSON.stringify({ baseline, env, frames, rows, errors, networkErrors }, null, 2));
  if (errors.length) throw new Error(errors.slice(0, 5).join('\n'));
} finally {
  await browser.close();
}
