// Party code UX, two real browsers against a real local relay, with screenshots: the host creates
// a party and copies its code (and its link), a friend types the code on the title screen and
// lands in the same party. A third page without navigator.clipboard checks the copy fallback.
//
//   ZF_DEV=1 PORT=8897 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8897 npx vite --port 5297 --strictPort &
//   [PW_CHANNEL=chrome] node tools/party-code-captures.mjs docs/captures-party-code http://localhost:5297 --headed
//
// --headed: headless Chromium on macOS loses its WebGPU device, so the 3D scene needs a window.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-party-code';
const GAME_URL = process.argv[3] ?? 'http://localhost:5297';
const headed = process.argv.includes('--headed');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const checks = [];
const check = (ok, what) => {
  checks.push(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch({ headless: !headed, channel: process.env.PW_CHANNEL, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });

async function client(name, { clipboard = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  if (clipboard) await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: GAME_URL });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${name} pageerror] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${name} console] ${m.text().slice(0, 300)}`));
  await page.addInitScript(
    ([n, c]) => {
      localStorage.setItem('zfusion-name', n);
      if (!c) Object.defineProperty(navigator, 'clipboard', { value: undefined }); // plain-http LAN page
    },
    [name, clipboard],
  );
  return page;
}
const shot = async (page, name) => {
  await sleep(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const ready = (page) => page.waitForFunction(() => !!window.__zf?.viewmodel?.() && window.__zf.lobby, null, { timeout: 60000 });
const view = (page) => page.evaluate(() => window.__zf.lobby.view);
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());

// 1. Host creates a party: big code, Copy code, Copy link, local-only hint
const host = await client('Ada');
await host.goto(`${GAME_URL}/?web3=1`);
await ready(host);
await sleep(1500);
await host.click('#party-create');
await host.waitForFunction(() => !!window.__zf.lobby.view?.code, null, { timeout: 10000 });
const code = (await view(host)).code;
check(/^[A-Z0-9]{5}$/.test(code), `party code ${code}`);
check(await host.isVisible('#party-local-hint'), 'localhost: local-only hint shown');
await host.click('#party-copy-code');
const copied = (page, sel) => page.waitForFunction((s) => document.querySelector(s).textContent === 'Copied!', sel, { timeout: 3000 }).then(() => true, () => false);
check(await copied(host, '#party-copy-code'), 'Copy code says Copied!');
check((await clip(host)) === code, 'clipboard holds the code');
await sleep(1000);
await shot(host, '01-host-code-copied');
await sleep(1500);
check((await host.textContent('#party-copy-code')) === 'Copy code', 'Copy code label comes back');
await host.click('#party-invite');
await copied(host, '#party-invite');
check((await clip(host)) === `${GAME_URL}/?party=${code}`, `Copy link: ${await clip(host)}`);

// 2. Friend on the title screen types the code (lower case, with a space) and joins
const friend = await client('Brune');
await friend.goto(GAME_URL);
await ready(friend);
await friend.waitForSelector('.join-code input', { state: 'visible', timeout: 30000 });
await friend.fill('.join-code input', 'XX');
await friend.click('.join-code button');
check((await friend.getAttribute('.join-code input', 'aria-invalid')) === 'true', 'bad code refused on the title screen');
await friend.fill('.join-code input', ` ${code.toLowerCase()} `);
await sleep(600);
await shot(friend, '02-friend-title-join-with-code');
await friend.click('.join-code button');
await friend.waitForFunction(() => window.__zf.lobby.view?.members.length === 2, null, { timeout: 15000 });
await host.waitForFunction(() => window.__zf.lobby.view?.members.length === 2, null, { timeout: 10000 });
const names = (await view(host)).members.map((m) => m.name);
check(names.join() === 'Ada,Brune', `both in party ${code}: ${names.join(', ')}`);
await sleep(1500);
await shot(friend, '03-friend-joined');
await shot(host, '04-host-sees-friend');

// 3. No navigator.clipboard: execCommand fallback still copies, or the text shows to copy by hand
const guest = await client('Cid', { clipboard: false });
await guest.goto(`${GAME_URL}/?party=${code}`);
await ready(guest);
await guest.waitForFunction(() => window.__zf.lobby.view?.members.length === 3, null, { timeout: 15000 });
await guest.click('#party-invite');
await copied(guest, '#party-invite');
const label = await guest.textContent('#party-invite');
const manual = await guest.isVisible('#party-share-text');
check(label === 'Copied!' || (manual && (await guest.inputValue('#party-share-text')).endsWith(`?party=${code}`)), `fallback without navigator.clipboard: ${manual ? 'shown to copy by hand' : label}`);
await shot(guest, '05-fallback-no-clipboard-api');

check(errors.length === 0, `no page or console errors${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`);
await browser.close();
const failed = checks.filter((c) => c.startsWith('FAIL')).length;
console.log(`${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
