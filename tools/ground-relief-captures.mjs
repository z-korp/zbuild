// Compare main with this worktree using the SAME running Vite server and unchanged assets.
// Branch mode overrides only the ground modules inside this browser; it never edits main,
// restarts Noé's server, or opens a second server. For a branch's own Vite, overrides also work.
// node tools/ground-relief-captures.mjs docs/captures-ground-relief/before http://localhost:5177 --baseline --headed
// node tools/ground-relief-captures.mjs docs/captures-ground-relief/after http://localhost:5177 --headed
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const out = process.argv[2];
const url = process.argv[3] ?? 'http://localhost:5177';
const baseline = process.argv.includes('--baseline');
const headed = process.argv.includes('--headed');
const frames = Number(process.env.FRAMES ?? 240);
mkdirSync(out, { recursive: true });
const spots = [
  { id: 'clearing', pos: [0, 0, 5.2], yaw: 0, pitch: -0.42 },
  { id: 'sw-trail', pos: [-5.6, 0, 5], yaw: Math.atan2(6.2, -7.6), pitch: -0.32 },
  { id: 'ne-trail', pos: [6.2, 0, -4.4], yaw: Math.atan2(-7, 6.1), pitch: -0.32 },
  { id: 'trail-close', pos: [-7.4, 0, 6.6], yaw: Math.atan2(4.4, -6), pitch: -0.75 },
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
    console.log('TEST WINDOWS', list().split('\n').filter((s) => /for.testing/i.test(s)).join('\n'));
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
    const files = new Set(['forest.js', 'world.js', 'materials.js', 'grass.js', 'pathLeaves.js', 'groundRelief.js', 'groundDetail.js']);
    await page.route('**/src/*.js*', async (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      // Vite may have HMR timestamps left by an earlier main edit. Canonicalize source URLs
      // throughout the graph so raw branch imports share the SAME beauty uniforms/listeners.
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
  await page.goto(`${url}/?room=relief-capture&grass=high`, { waitUntil: 'domcontentloaded' });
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
      await new Promise((r) => setTimeout(r, 1200));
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
      return { spot: spot.id, camera: z.camera.position.toArray(), medianMs: +ms[ms.length >> 1].toFixed(2),
        p95Ms: +ms[Math.floor(ms.length * 0.95)].toFixed(2), drawCalls: Math.round(calls / frames), triangles: Math.round(triangles / frames) };
    }, { spot, frames });
    rows.push(row);
    console.log(JSON.stringify(row));
    await page.screenshot({ path: `${out}/${spot.id}.png` });
  }
  const env = await page.evaluate(() => ({
    backend: window.__zf.renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL',
    relief: window.__zf.scene.getObjectByName('ground_relief')?.userData.counts,
    leaves: window.__zf.scene.getObjectByName('path_leaves').count,
  }));
  if (!baseline) {
    env.walkable = await page.evaluate(async () => {
      const z = window.__zf;
      z.timeScale = 1;
      const mesh = z.scene.getObjectByName('path_slabs_0');
      const a = mesh.instanceMatrix.array;
      const x = a[12], y = a[13], depth = a[14];
      z.teleport(x, y + 0.6, depth);
      await new Promise((r) => setTimeout(r, 1100));
      const standingY = z.player.position.y;
      z.keys.add('KeyW');
      await new Promise((r) => setTimeout(r, 900));
      z.keys.delete('KeyW');
      const distance = Math.hypot(z.player.position.x - x, z.player.position.z - depth);
      z.teleport(x, y + 0.6, depth);
      z.beauty.set('slabs', false);
      await new Promise((r) => setTimeout(r, 1100));
      const hiddenY = z.player.position.y;
      z.grass.setQuality('low');
      await new Promise((r) => setTimeout(r, 200));
      z.grass.setQuality('off');
      await new Promise((r) => setTimeout(r, 200));
      z.grass.setQuality('high');
      z.teleport(-7.4, 0, 6.6);
      z.look(Math.atan2(4.4, -6), -0.75);
      await new Promise((r) => setTimeout(r, 300));
      return { standingY, hiddenY, distance, supported: standingY > y + 0.05, noInvisibleStep: hiddenY < 0.04, walked: distance > 1 };
    });
    if (!env.walkable.supported || !env.walkable.noInvisibleStep || !env.walkable.walked) {
      throw new Error(`Ground traversal failed: ${JSON.stringify(env.walkable)}`);
    }
    await page.evaluate(() => window.__zf.beauty.set('slabs', false));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/toggle-off.png` });
    env.toggleHidden = await page.evaluate(() => !window.__zf.scene.getObjectByName('ground_relief').visible && !window.__zf.scene.getObjectByName('path_leaves').visible);
    if (!env.toggleHidden) throw new Error('Slab toggle did not hide relief and leaves');
  }
  writeFileSync(`${out}/frames.json`, JSON.stringify({ baseline, source: baseline ? 'Vite main' : 'worktree source overrides; Vite main assets', env, frames, rows, errors, networkErrors }, null, 2));
  if (errors.length) throw new Error(errors.slice(0, 5).join('\n'));
} finally {
  await browser.close();
}
