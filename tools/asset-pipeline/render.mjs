// Render a board spec (see page.js) in headless Chromium.
// renderSpec(spec, { grid: 'out.png', cellsDir: 'dir/' }) screenshots the whole grid and/or each cell (<id>.png).
// CLI: node render.mjs <spec.json> <out.png>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const here = path.dirname(new URL(import.meta.url).pathname);
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json' };

export async function renderSpec(spec, { grid, cellsDir } = {}) {
  // Read-only static server for the page, three.js and the .glb files (absolute paths)
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    fs.readFile(p, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' }).end(data);
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: spec.width ?? 1600, height: 800 }, deviceScaleFactor: 1 });
    page.on('console', (m) => m.text().startsWith('ERR') && console.log('[page]', m.text()));
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}${here}/page.html#${encodeURIComponent(JSON.stringify(spec))}`);
    await page.waitForFunction('window.__done === true', null, { timeout: 300000 });
    if (grid) await page.locator('#grid').screenshot({ path: grid });
    if (cellsDir) {
      fs.mkdirSync(cellsDir, { recursive: true });
      for (const cell of await page.locator('.cell[data-id]').all())
        await cell.screenshot({ path: path.join(cellsDir, `${await cell.getAttribute('data-id')}.png`) });
    }
  } finally {
    await browser.close();
    server.close();
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [specPath, out] = process.argv.slice(2);
  await renderSpec(JSON.parse(fs.readFileSync(specPath, 'utf8')), { grid: out });
  console.log('wrote', out);
}
