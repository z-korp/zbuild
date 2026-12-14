// Headless hardware-WebGPU camera sweep; one browser at a time for comparable GPU load.
// Start Vite, then: LABEL=before node tools/qa/render-sweep.mjs http://127.0.0.1:5318
// Repeat the SAME viewport/duration on the candidate: LABEL=after ASSERT_60=1 node ...
// Artifacts: /tmp/perf-60fps/<LABEL>/{results.json,*.png}; never written under docs/.
// VIEWPORT=3440,1300,1 DURATION=12 (seconds per view), VIEWS=acid,pond, NO_SHOTS=1.
// PROFILE=1 saves a CPU profile; SHADERS=1 saves acid WGSL; SETUP runs diagnostic JS.
// TIMESTAMPS=1 is profiling ONLY: queries change the workload; aggregate GPU pass
// durations are diagnostic values, not the wall-frame pacing used by the FPS gate.
// UNLIMITED=1 disables vsync to measure headroom. Normal runs retain vsync.
// ASSERT_60 gates 59.5+ FPS, p99 <20 ms, rendered frames, hardware backend and WGSL errors.
// CAULDRON=1 adds a close view of the simmering brew (also selectable with VIEWS).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
const url = process.argv[2] ?? process.env.URL ?? 'http://127.0.0.1:5318';
const label = process.env.LABEL ?? 'baseline';
const dir = `/tmp/perf-60fps/${label}`;
mkdirSync(dir, { recursive: true });
const seconds = Number(process.env.DURATION ?? 12);
const [width, height, dpr] = (process.env.VIEWPORT ?? '3440,1300,1').split(',').map(Number);
assert.ok(
  [width, height, dpr, seconds].every((v) => Number.isFinite(v) && v > 0),
  'positive viewport/DPR/duration required',
);
const browser = await chromium.launch({
  headless: true,
  channel: 'chromium',
  args: [
    '--enable-unsafe-webgpu',
    '--ignore-gpu-blocklist',
    '--enable-precise-memory-info',
    ...(process.env.UNLIMITED ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  ],
});
const errors = [];
const result = { label, viewport: { width, height, dpr }, seconds, rows: [], errors };
try {
  const sys = await browser.newBrowserCDPSession();
  const gpu = (await sys.send('SystemInfo.getInfo')).gpu;
  result.gpu = { devices: gpu.devices, features: gpu.featureStatus };
  console.log('GPU', result.gpu.devices);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || /WGSL|validation error/i.test(m.text())) errors.push(m.text());
  });
  await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Perf'));
  await page.goto(`${url}/?offline=1&bots=0&bgfps=0${process.env.TIMESTAMPS ? '&gputime=1' : ''}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(
    () => window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready && !!window.__zf?.viewmodel?.() && !!window.__zf?.net?.(),
    null,
    { timeout: 120000 },
  );
  console.log('Scene loaded');
  result.adapter = await page.evaluate(async () => {
    const z = window.__zf;
    await z.grass.ready;
    z.scripted = true;
    z.onEnterGame();
    document.getElementById('overlay')?.classList.add('hidden');
    const a = await navigator.gpu.requestAdapter();
    return {
      info: { vendor: a.info.vendor, architecture: a.info.architecture, device: a.info.device, description: a.info.description },
      backend: z.renderer.backend.constructor.name,
      grass: z.grass.stats(),
      pixelRatio: z.renderer.getPixelRatio(),
    };
  });
  if (process.env.SHADERS) {
    const shaders = await page.evaluate(async () => {
      const z = __zf,
        out = {};
      const acid = z.scene.getObjectByName('acid-pool').children.find((o) => o.material?.opacityNode && o.material?.positionNode && !o.isInstancedMesh);
      out.acid = await z.renderer.debug.getShaderAsync(z.scene, z.camera, acid);
      return out;
    });
    for (const [name, shader] of Object.entries(shaders)) writeFileSync(`${dir}/${name}.wgsl`, shader.fragmentShader);
  }
  assert.equal(result.adapter.backend, 'WebGPUBackend');
  assert.doesNotMatch(JSON.stringify(result.gpu.devices), /swiftshader|llvmpipe/i, 'requires hardware WebGPU');
  if (process.platform === 'darwin') assert.match(result.adapter.info.architecture, /metal/i);
  if (process.env.SETUP) await page.evaluate(process.env.SETUP);
  const views = await page.evaluate(async () => {
    const { ACID, POND } = await import('/shared/level.js');
    return [
      { name: 'clearing', pos: [0, 0, 5.2], yaw: 0, pitch: -0.08 },
      { name: 'acid', pos: [ACID.x, 0, ACID.z + ACID.radius + 1.4], yaw: 0, pitch: -0.23 },
      { name: 'pond', pos: [POND.x + 1, 0, POND.z - POND.rz - 1.6], yaw: Math.PI, pitch: -0.24 },
      { name: 'forest_walk', pos: [-10, 0, -6], yaw: 0, pitch: 0, motion: 'walk' },
      { name: 'turn_360', pos: [0, 0, 5.2], yaw: 0, pitch: -0.08, motion: 'turn' },
    ];
  });
  if (process.env.CAULDRON) views.push({ name: 'cauldron', pos: [0, 0, 1.8], yaw: 0, pitch: -0.65 });
  const selected = process.env.VIEWS?.split(',');
  assert.ok(!selected || selected.every((name) => views.some((v) => v.name === name)), 'unknown camera view');
  // Visit each camera area before collecting; the game's warmScene also compiles culled meshes.
  for (const v of views) {
    await page.evaluate((v) => {
      __zf.keys.clear();
      __zf.teleport(...v.pos);
      __zf.look(v.yaw, v.pitch);
    }, v);
    await page.waitForTimeout(1400);
  }
  await page.evaluate(() => {
    const z = __zf;
    const render = z.pipeline.render.bind(z.pipeline);
    window.perfSamples = [];
    let pending = false;
    z.pipeline.render = () => {
      const start = performance.now();
      render();
      const info = z.renderer.info.render;
      if (window.collectPerf)
        perfSamples.push({ t: performance.now(), cpu: performance.now() - start, drawCalls: info.drawCalls, triangles: info.triangles, gpu: info.timestamp });
      if (location.search.includes('gputime') && !pending) {
        pending = true;
        z.renderer
          .resolveTimestampsAsync()
          .catch(() => {})
          .finally(() => {
            pending = false;
          });
      }
    };
  });
  const cdp = await context.newCDPSession(page);
  if (process.env.PROFILE) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdp.send('Profiler.start');
  }
  for (const v of views.filter((v) => !selected || selected.includes(v.name))) {
    await page.evaluate((v) => {
      __zf.keys.clear();
      __zf.teleport(...v.pos);
      __zf.look(v.yaw, v.pitch);
    }, v);
    await page.waitForTimeout(2500);
    const row = await page.evaluate(
      async ({ v, seconds }) => {
        const z = __zf;
        window.perfSamples = [];
        window.collectPerf = true;
        const start = performance.now();
        const raf = [];
        const begin = z.player.position.toArray();
        await new Promise((resolve) => {
          const tick = (t) => {
            raf.push(t);
            const elapsed = (t - start) / 1000;
            if (v.motion === 'turn') z.look(v.yaw + (elapsed / seconds) * Math.PI * 2, v.pitch);
            if (v.motion === 'walk') {
              // Fixed speed and route regardless of delivered FPS; deterministic foliage/grass coverage.
              const phase = (elapsed / seconds) * Math.PI * 2;
              z.teleport(-10 - Math.sin(phase) * 5, 0, -6 - Math.sin(phase * 0.5) * 12);
              z.look(phase, v.pitch);
            }
            if (elapsed < seconds) requestAnimationFrame(tick);
            else resolve();
          };
          requestAnimationFrame(tick);
        });
        window.collectPerf = false;
        const frames = raf.slice(1).map((t, i) => t - raf[i]);
        const completionMs = perfSamples.slice(1).map((s, i) => s.t - perfSamples[i].t);
        const summarize = (arr) => {
          const s = arr.toSorted((a, b) => a - b);
          const q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
          return { mean: arr.reduce((a, b) => a + b, 0) / arr.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: s.at(-1) };
        };
        return {
          name: v.name,
          renderedFrames: perfSamples.length,
          completionMs: summarize(completionMs),
          frames: frames.length,
          fps: 1000 / summarize(frames).mean,
          frameMs: summarize(frames),
          cpuRenderMs: summarize(perfSamples.map((s) => s.cpu)),
          gpuMs: summarize(perfSamples.map((s) => s.gpu)),
          drawCalls: summarize(perfSamples.map((s) => s.drawCalls)),
          triangles: summarize(perfSamples.map((s) => s.triangles)),
          over20ms: frames.filter((t) => t > 20).length,
          positionStart: begin,
          positionEnd: z.player.position.toArray(),
        };
      },
      { v, seconds },
    );
    result.rows.push(row);
    console.log(JSON.stringify(row));
    if (!process.env.NO_SHOTS) {
      await page.evaluate((v) => {
        __zf.teleport(...v.pos);
        __zf.look(v.yaw, v.pitch);
      }, v);
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${dir}/${v.name}.png` });
    }
    if (!process.env.TIMESTAMPS) delete row.gpuMs;
    writeFileSync(`${dir}/results.json`, JSON.stringify(result, null, 2));
  }
  if (process.env.PROFILE) writeFileSync(`${dir}/cpu.cpuprofile`, JSON.stringify((await cdp.send('Profiler.stop')).profile));
  console.log(JSON.stringify({ adapter: result.adapter, errors }));
  assert.deepEqual(errors, [], 'browser/WGSL errors');
  if (process.env.ASSERT_60)
    for (const row of result.rows) {
      assert.ok(row.fps >= 59.5, `${row.name}: ${row.fps.toFixed(2)} FPS`);
      assert.ok(row.frameMs.p99 < 20, `${row.name}: p99 ${row.frameMs.p99.toFixed(2)} ms`);
      assert.ok(Math.abs(row.renderedFrames - row.frames) <= 2, 'every animation frame must actually render');
    }
} finally {
  writeFileSync(`${dir}/results.json`, JSON.stringify(result, null, 2));
  await browser.close();
}
