// Ingredient pouch and effect readout (issue #89) in the real client, offline room, headless:
// forages a whole recipe in one trip, pours it, brews, drinks, and saves the HUD at each step.
//   npm run dev -- --port 5183 &   then   node tools/qa/pacing-captures.mjs http://localhost:5183 qa-out/pacing
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { FORAGE_SPOTS, CAULDRON } from '../../shared/level.js';

const URL_ = process.argv[2] ?? 'http://localhost:5173';
const OUT = process.argv[3] ?? 'qa-out/pacing';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (ok, what) => {
  checks.push(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  console.log(checks.at(-1));
  if (!ok) process.exitCode = 1;
};

const browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL ?? 'chromium', args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on('pageerror', (e) => check(false, `page error: ${e.message.slice(0, 200)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-tutorial-done', '1'));
await page.goto(`${URL_}/?offline=1`);
await page.waitForFunction(() => window.__zf?.scene?.getObjectByName('cc0_forest')?.userData?.ready === true && !!window.__zf?.viewmodel?.(), null, { timeout: 120000 });
await page.evaluate(() => {
  window.__zf.scripted = true;
  window.__zf.onEnterGame();
  document.getElementById('overlay')?.classList.add('hidden');
});
const send = (m) => page.evaluate((x) => window.__zf.net().send(x), m);
const at = async (p, yaw = 0, pitch = -0.5) => {
  await page.evaluate(([x, y, z, a, b]) => (window.__zf.teleport(x, y, z), window.__zf.look(a, b)), [...p, yaw, pitch]);
  await sleep(350);
};
const text = (sel) => page.locator(sel).innerText().catch(() => '');
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });

// One trip: three ingredients from the marsh (two Marsh Frogs, one Moonfin Fish)
const spots = [...FORAGE_SPOTS.filter((s) => s.id === 'marshfrog').slice(0, 2), FORAGE_SPOTS.find((s) => s.id === 'moonfin')];
for (const s of spots) {
  await at([s.pos[0] + 0.9, 0, s.pos[2] + 0.9], Math.PI / 4);
  await send({ t: 'take', i: s.index });
  await sleep(500);
}
const lab = () => page.evaluate(() => ({ hand: window.__zf.lab.hand, pouch: window.__zf.lab.pouch, belt: window.__zf.lab.belt, cauldron: window.__zf.lab.cauldron }));
let state = await lab();
check(state.hand === 'marshfrog' && state.pouch.join() === 'marshfrog,moonfin', `three ingredients carried in one trip: ${state.hand} + ${state.pouch.join(', ')}`);
check(/Marsh Frog[\s\S]*Marsh Frog[\s\S]*Moonfin Fish/.test(await text('#held-item')), `the HUD lists the hand and the pouch: ${(await text('#held-item')).replace(/\s+/g, ' ')}`);
const fourth = FORAGE_SPOTS.filter((s) => s.id === 'moonfin')[1];
await at([fourth.pos[0] + 0.9, 0, fourth.pos[2] + 0.9], Math.PI / 4);
await send({ t: 'take', i: fourth.index });
await sleep(400);
check((await lab()).pouch.length === 2, 'a fourth ingredient is refused');
await shot('01-pouch');

await at([CAULDRON[0] + 1.3, 0, CAULDRON[2] + 1.3], Math.PI / 4, -0.6);
check(/pour Marsh Frog/.test(await text('#hud-hint')), `by the cauldron E pours the one in hand: ${(await text('#hud-hint')).replace(/\s+/g, ' ')}`);
for (let n = 0; n < 3; n++) {
  await send({ t: 'pour' });
  await sleep(450);
}
state = await lab();
check(state.hand === null && state.pouch.length === 0 && state.cauldron.join() === 'marshfrog,marshfrog,moonfin', `poured in order: ${state.cauldron.join(' + ')}`);
await shot('02-poured');

const t0 = Date.now();
await send({ t: 'brew' });
await page.waitForFunction(() => window.__zf.lab.potions.size > 0, null, { timeout: 10000 });
const potion = await page.evaluate(() => [...window.__zf.lab.potions.keys()][0]);
await page.waitForFunction(() => window.__zf.lab.brewing === false, null, { timeout: 10000 });
check(Date.now() - t0 < 2000, `the cauldron unlocks ${((Date.now() - t0) / 1000).toFixed(1)} s after the brew`);
await send({ t: 'pick', id: potion });
await sleep(400);
const t1 = Date.now();
await page.evaluate(() => window.__zf.verbs.drink());
await page.waitForFunction(() => /opens|EXPLODES/.test(document.getElementById('hud-banner')?.innerText ?? ''), null, { timeout: 10000 });
const banner = (await text('#hud-banner')).replace(/\s+/g, ' ');
check(Date.now() - t1 < 2500, `the effect lands ${((Date.now() - t1) / 1000).toFixed(1)} s after the click`);
check(/EXPLODES/.test(banner) || /opens (no stone|the )/.test(banner), `the drinker is told what the potion does: ${banner}`);
await sleep(300);
await shot('03-drunk');

// The notebook keeps the steps, stone opened, and three stone gauges; if the first random brew
// exploded, brew a fallback pair until one non-backfiring brew lands in the notebook.
let entries = await page.evaluate(() => [...window.__zf.notebook.entries.values()].map((e) => ({ effects: e.effects.join(' | '), gauges: e.gauges })));
if (entries.every((e) => !e.gauges)) {
  for (const id of ['bluecap', 'amethyst', 'pumpkin', 'grovehoney']) {
    const pair = FORAGE_SPOTS.filter((s) => s.id === id).slice(0, 2);
    for (const s of pair) {
      await at([s.pos[0] + 0.9, 0, s.pos[2] + 0.9], Math.PI / 4);
      await send({ t: 'take', i: s.index });
      await sleep(300);
    }
    await at([CAULDRON[0] + 1.3, 0, CAULDRON[2] + 1.3], Math.PI / 4, -0.6);
    await send({ t: 'pour' });
    await sleep(300);
    await send({ t: 'pour' });
    await sleep(300);
    await send({ t: 'brew' });
    await page.waitForFunction(() => window.__zf.lab.potions.size > 0 && !window.__zf.lab.brewing, null, { timeout: 10000 });
    const nextPotion = await page.evaluate(() => [...window.__zf.lab.potions.keys()].at(-1));
    await send({ t: 'pick', id: nextPotion });
    await sleep(300);
    await page.evaluate(() => window.__zf.verbs.drink());
    await sleep(1200);
    entries = await page.evaluate(() => [...window.__zf.notebook.entries.values()].map((e) => ({ effects: e.effects.join(' | '), gauges: e.gauges })));
    if (entries.some((e) => e.gauges)) break;
  }
}
const nonBoom = entries.find((e) => e.gauges);
check(entries.length >= 1 && /EXPLOSION|no effect|[−+]\d/.test(entries[0].effects), `the notebook entry is in steps: ${entries[0]?.effects}`);
check(Boolean(nonBoom && /(✓ )?leap [\d.]+\/6\.25 m · (✓ )?reach [\d.]+\/1\.7 m · (✓ )?height [\d.]+ ≤ 0\.95 m/.test(nonBoom.gauges)), `the notebook keeps the three stone gauges: ${nonBoom?.gauges ?? 'none'}`);

// A known effect (dev message, as the relay would land it): size -3, speed +2
await sleep(500);
await send({ t: 'dev', fx: { scale: 0.5, gravity: 1, speed: 1.5 } });
await page.waitForFunction(() => /opens the burrow/.test(document.getElementById('hud-banner')?.innerText ?? '') && /opens the burrow/.test(document.getElementById('hud-effect')?.innerText ?? ''), null, { timeout: 10000 }).catch(() => {});
const read = (await text('#hud-banner')).replace(/\s+/g, ' ');
check(/small −3 · fast \+2/.test(read) && /opens the burrow/.test(read) && /leap [\d.]+ m of 6\.25 m/.test(read) && /✓ height 0\.8 m/.test(read), `the banner reads the effect against the stones: ${read}`);
check(/small −3 · fast \+2 · opens the burrow/.test(await text('#hud-effect')), `the effect tag says what it opens: ${(await text('#hud-effect')).replace(/\s+/g, ' ')}`);
await shot('04-effect-readout');

// A stone that will not budge says what it asks
const stone = await page.evaluate(() => window.__zf.quest.stones[1].root.position.toArray());
await at(stone, 0, 0);
await send({ t: 'takeStone', id: 1 });
await page.waitForFunction(() => /will not budge/.test(document.getElementById('hud-banner')?.innerText ?? ''), null, { timeout: 5000 }).catch(() => {});
const locked = (await text('#hud-banner')).replace(/\s+/g, ' ');
check(/will not budge\. Your reach [\d.]+ m of 1\.7 m/.test(locked), `a locked stone says what it asks: ${locked}`);
await shot('05-locked-stone');

writeFileSync(`${OUT}/checks.txt`, checks.join('\n') + '\n');
await browser.close();
