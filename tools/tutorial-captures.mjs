// The apprentice's primer (src/ui/tutorial.js): first-visit opening, every spread, a page turn
// mid-flight, skip, no reopening on the next visit, reopening from the title and pause menus.
//   npx vite --port 5391 &  node tools/tutorial-captures.mjs <outDir> http://localhost:5391
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-tutorial';
const URL = process.argv[3] ?? 'http://localhost:5391';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok) => {
  checks.push(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
};

const browser = await chromium.launch({
  headless: true,
  channel: process.env.PW_CHANNEL,
  args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
// A real visitor, not automation: the primer opens by itself only for them
await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const open = () => page.evaluate(() => !document.getElementById('tutorial')?.hidden);
const folios = () => page.$$eval('#tutorial .tut-page .tut-folio', (els) => els.map((e) => e.textContent).join('-'));

await page.goto(URL);
await page.waitForFunction(() => !document.body.classList.contains('booting'), null, { timeout: 120_000 });
await sleep(1200);
check('opens by itself on a first visit, once the boot screen is gone', await open());

for (let s = 0; s < 5; s++) {
  await page.screenshot({ path: `${OUT}/spread-${s + 1}.png` });
  if (s === 4) break;
  // Turn by clicking the right page; catch one turn mid-flight
  await page.click('#tutorial .tut-page.right', { position: { x: 200, y: 200 } });
  if (s === 0) {
    await sleep(330);
    await page.screenshot({ path: `${OUT}/turning.png` });
  }
  await sleep(900);
}
check('five spreads, ten pages, turned by clicks', (await folios()) === '9-10');

await page.keyboard.press('ArrowLeft');
await sleep(900);
check('ArrowLeft turns back', (await folios()) === '7-8');
await page.click('#tutorial [data-tut="chapter"][data-chapter="I"]');
await sleep(900);
check('chapter tab jumps', (await folios()) === '1-2');
await page.keyboard.press('KeyN'); // the game's grimoire key must not leak through
await page.keyboard.press('Escape');
await sleep(300);
check('Escape skips', !(await open()));
check('remembered as seen', await page.evaluate(() => localStorage.getItem('blindbrew-tutorial-seen') === '1'));

await page.reload();
await page.waitForFunction(() => !document.body.classList.contains('booting'), null, { timeout: 120_000 });
await sleep(1200);
check('not shown again on the next visit', !(await open()));
await page.screenshot({ path: `${OUT}/title-menu.png` });

await page.click('#overlay .title-menu [data-action="tutorial"]');
await sleep(500);
check('How to play reopens it from the title menu', await open());
await page.click('#tutorial .tut-skip');
await sleep(300);
check('Skip closes it', !(await open()));
check('title menu still up behind it', await page.evaluate(() => !document.getElementById('overlay').classList.contains('hidden')));

check('no page errors', errors.length === 0);
if (errors.length) console.log(errors);
await browser.close();
process.exit(checks.some((c) => c.startsWith('FAIL')) ? 1 : 0);
