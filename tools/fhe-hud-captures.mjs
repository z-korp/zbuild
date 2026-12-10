// FHE HUD end to end, in a real browser against a real relay, with screenshots: 5 potions
// brewed and drunk in a row while counting every wallet request, the brew sealing pill over the
// cauldron, the KMS decrypt pill and the encrypted-state inspector. (The lobby and its wallet
// connect: tools/party-lobby-captures.mjs.)
//
//   ZF_DEV=1 PORT=8893 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8893 npx vite --port 5293 --strictPort &
//   node tools/fhe-hud-captures.mjs docs/captures-fhe-hud http://localhost:5293 --headed
//
// The browser wallet is a stub (window.ethereum) that answers like MetaMask and logs each call.
// Until the Sepolia adapter (issue #4) sends telemetry, the HUD runs on the client's mock chain.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { FORAGE_SPOTS, CAULDRON } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-fhe-hud';
const GAME_URL = process.argv[3] ?? 'http://localhost:5293';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const checks = [];
const check = (ok, what) => {
  checks.push(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
await page.addInitScript(() => {
  localStorage.setItem('zfusion-name', 'Ada');
  // MetaMask-like stub: logs every request
  window.__walletCalls = [];
  window.ethereum = {
    isMetaMask: true,
    async request({ method }) {
      window.__walletCalls.push(method);
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return ['0x5eB0a1cE00000000000000000000000000c0FFee'];
      if (method === 'eth_signTypedData_v4') return `0x${'ab'.repeat(65)}`;
      if (method === 'eth_chainId') return '0xaa36a7';
      throw new Error(`unexpected ${method}`);
    },
  };
});

const shot = async (name) => {
  await sleep(300);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};

await page.goto(`${GAME_URL}/?room=fhe-${Date.now()}`);
await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(), null, { timeout: 60000 });
await sleep(1500);
await page.evaluate(() => {
  document.getElementById('overlay').classList.add('hidden');
  window.__zf.scripted = true;
});

// 2. Five potions in a row, each brewed and drunk, watching the wallet
const send = (msg) => page.evaluate((m) => window.__zf.net().send(m), msg);
const at = (p) => send({ t: 'state', p, yaw: 0, pitch: 0, anim: 'idle', back: false, book: false });
await page.evaluate(() => {
  window.__brewed = [];
  window.__zf.net().ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'brewed') window.__brewed.push(m.id);
  });
});
// Flat-ground spots (crag and grove ones sit on rocks the teleport can land inside)
const SPOTS = FORAGE_SPOTS.filter((s) => s.zone === 'undergrowth' || s.zone === 'marsh');
const nearCauldron = [CAULDRON[0] + 2.1, 0, CAULDRON[2] + 0.8];
let drunk = 0;
let spot = 0;
for (let n = 0; n < 5; n++) {
  for (let k = 0; k < 2; k++, spot++) {
    const s = SPOTS[spot];
    // A potion's effect (speed, size, backfire knock-back) can carry the player off the spot: retry
    for (let tries = 0; tries < 5 && !(await page.evaluate(() => window.__zf.lab.hand)); tries++) {
      await page.evaluate(([x, y, z]) => window.__zf.teleport(x, y, z), [s.pos[0] + 0.6, 0, s.pos[2]]);
      await at([s.pos[0] + 0.6, 0, s.pos[2]]);
      await sleep(150);
      await send({ t: 'take', i: s.index });
      await sleep(250);
    }
    await page.evaluate(([x, y, z]) => window.__zf.teleport(x, y, z), nearCauldron);
    await at(nearCauldron);
    await sleep(120);
    await send({ t: 'pour' });
    await sleep(150);
  }
  await page.evaluate(() => window.__zf.look(Math.atan2(2.1, 0.8), -0.22)); // facing the cauldron
  await send({ t: 'brew' });
  await page.waitForFunction((c) => window.__brewed.length > c, n, { timeout: 5000 });
  if (n === 0) {
    await page.waitForFunction(() => document.getElementById('fhe-status').classList.contains('on'), null, { timeout: 3000 });
    const text = await page.textContent('#fhe-status');
    check(/Sealing encrypted brew/.test(text), `brew pill: "${text}"`);
    await shot('01-brew-sealing');
  }
  const id = await page.evaluate(() => window.__brewed.at(-1));
  await at([CAULDRON[0] + 1.2, 0, CAULDRON[2] + 0.4]); // within reach of the potion on the rim
  await send({ t: 'pick', id });
  await sleep(200);
  await send({ t: 'drink', slot: 0 });
  await page.waitForFunction((c) => window.__zf.fheHud.state.ops.filter((o) => o.op === 'drink').length > c, drunk, { timeout: 5000 });
  drunk++;
  if (n === 0) {
    const text = await page.textContent('#fhe-status');
    check(/Decrypting effect via Zama KMS/.test(text), `drink pill: "${text}"`);
    await shot('02-drink-decrypting');
  }
  await sleep(400);
}
check(drunk === 5, `5 potions brewed and drunk (${drunk})`);
const gameCalls = await page.evaluate(() => window.__walletCalls.length);
check(gameCalls === 0, `no wallet request during play (${gameCalls})`);
check((await page.evaluate(() => window.__zf.fheHud.walletPrompts)) === 0, 'HUD counts 0 in-game wallet prompts');

// 3. Inspector once everything is sealed and verified
await page.waitForFunction(() => window.__zf.fheHud.pending.length === 0, null, { timeout: 15000 });
await page.keyboard.press('KeyI');
await sleep(400);
const drawer = await page.textContent('#fhe-drawer');
check(/Session wallet/.test(drawer) && /session key\s*0x/i.test(drawer), 'inspector shows the session key');
check((drawer.match(/verified/g) ?? []).length >= 5 && (drawer.match(/sealed/g) ?? []).length >= 5, 'inspector lists 5 sealed brews and 5 verified drinks');
const leaks = await page.evaluate(() => {
  const html = document.getElementById('fhe-drawer').innerHTML + document.getElementById('fhe-pill').innerHTML;
  return window.__zf.lab.ingredients.filter((i) => html.includes(i.id) || html.includes(i.name)).map((i) => i.id);
});
check(leaks.length === 0, `no ingredient or recipe in the HUD (${leaks.join(', ') || 'none'})`);
await shot('03-inspector');

// 4. Frame rate with the HUD running
const fps = await page.evaluate(
  () =>
    new Promise((resolve) => {
      let n = 0;
      const t0 = performance.now();
      const tick = () => (++n < 120 ? requestAnimationFrame(tick) : resolve((n * 1000) / (performance.now() - t0)));
      requestAnimationFrame(tick);
    }),
);
console.log(`fps ~${fps.toFixed(1)} (headless, software GPU: indicative only)`);

check(errors.length === 0, `no page or console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
await browser.close();
const failed = checks.filter((c) => c.startsWith('FAIL')).length;
console.log(`${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
