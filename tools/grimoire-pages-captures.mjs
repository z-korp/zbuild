// Flat captures of the POV grimoire's pages, drawn by src/grimoirePages.js with a sample notebook
// (no game, no relay): a quick before/after for changes to the book's layout.
//   npx vite --port 5298 &
//   node tools/grimoire-pages-captures.mjs docs/captures-grimoire/after http://localhost:5298
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-grimoire';
const URL = process.argv[3] ?? 'http://localhost:5298';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route(`${URL}/__blank`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>pages</title>' }));
await page.goto(`${URL}/__blank`);

const spreads = await page.evaluate(async () => {
  const { GrimoirePages } = await import('/src/grimoirePages.js');
  const { describeEffect } = await import('/src/notebook.js');
  const fx = (o) => describeEffect({ scale: 1, gravity: 1, speed: 1, ...o });
  const book = new GrimoirePages();
  book.setCommitment('9f3c2a71be04d5e8aa10c4f2');
  book.update(
    [
      { recipe: ['bluecap', 'moonfin'], effects: [fx({ scale: 2 })], drinkers: ['You'], pending: 0 },
      { recipe: ['crimsonroot', 'marshfrog', 'pumpkin'], effects: [fx({ backfire: true })], drinkers: ['Ana'], pending: 0 },
      { recipe: ['amethyst', 'grovehoney'], effects: [fx({ gravity: 0.4 }), fx({ gravity: 0.4, speed: 1.6 })], drinkers: ['You', 'Bo'], pending: 0 },
      { recipe: ['skullcandle', 'bluecap'], effects: [], drinkers: [], pending: 2 },
      { recipe: ['moonfin', 'pumpkin', 'grovehoney'], effects: [fx({})], drinkers: ['Bo'], pending: 1 },
    ],
    new Map()
  );
  for (let i = 0; i < book.count; i++) book.texture(i);
  await document.fonts.ready;
  await new Promise((r) => setTimeout(r, 2500)); // parchment and ingredient art
  book.redrawAll();
  const out = [];
  for (let s = 0; s < book.spreads; s++) {
    const a = book.texture(2 * s).image;
    const b = book.texture(2 * s + 1).image;
    const c = document.createElement('canvas');
    c.width = a.width * 2;
    c.height = a.height;
    const g = c.getContext('2d');
    g.drawImage(a, 0, 0);
    g.drawImage(b, a.width, 0);
    const small = document.createElement('canvas');
    small.width = c.width / 2;
    small.height = c.height / 2;
    small.getContext('2d').drawImage(c, 0, 0, small.width, small.height);
    out.push(small.toDataURL('image/png'));
  }
  return out;
});
spreads.forEach((d, s) => {
  writeFileSync(`${OUT}/spread-${s}.png`, Buffer.from(d.split(',')[1], 'base64'));
  console.log('captured', `${OUT}/spread-${s}.png`);
});
await browser.close();
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
