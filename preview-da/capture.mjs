import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const base = process.env.PREVIEW_URL || 'http://localhost:4178/preview-da/';
const output = fileURLToPath(new URL('../preview/', import.meta.url));
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  for (const [number, id] of [['01', 'bonbon'], ['02', 'nocturne'], ['03', 'acide']]) {
    await page.goto(`${base}${id}.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__PREVIEW_READY__ === true, null, { timeout: 30000 });
    await page.screenshot({ path: `${output}/${number}-${id}.png`, fullPage: true });
    await page.locator('#scene').screenshot({
      path: `${output}/scene-${id}.png`,
      style: '.scene-stage > :not(canvas) { visibility: hidden !important; }',
    });
    console.log(`Captured ${number} — ${id}`);
  }
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.screenshot({ path: `${output}/00-directions.png`, fullPage: true });
  if (errors.length) throw new Error(errors.join('\n'));
} finally { await browser.close(); }
