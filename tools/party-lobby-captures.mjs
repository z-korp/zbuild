// Party lobby end to end, two real browsers against a real relay, with screenshots: the host
// creates a party, a friend joins with the 5-character code, readies up, the host launches, and
// both land in the same game room, seeing each other, with no wallet pop-up during play.
//
//   ZF_DEV=1 PORT=8893 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8893 npx vite --port 5293 --strictPort &
//   node tools/party-lobby-captures.mjs docs/captures-party-lobby http://localhost:5293 --headed
//
// --headed: headless Chromium on macOS loses its WebGPU device, so the 3D scene needs a window.
// The host has a browser wallet (a stub that logs every call and signs with a throwaway key),
// the friend plays as a guest.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';

/** The host's "MetaMask": a throwaway key, signing for real so the relay verifies the grant. */
const walletAccount = privateKeyToAccount(generatePrivateKey());

const OUT = process.argv[2] ?? 'docs/captures-party-lobby';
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

async function client(name, { wallet = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${name} pageerror] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${name} console] ${m.text().slice(0, 300)}`));
  if (wallet)
    await page.exposeFunction('__signTypedData', (json) => {
      const { domain, types, primaryType, message } = JSON.parse(json);
      delete types.EIP712Domain;
      return walletAccount.signTypedData({ domain, types, primaryType, message: { ...message, expires: BigInt(message.expires) } });
    });
  await page.addInitScript(
    ([n, w, address]) => {
      localStorage.setItem('zfusion-name', n);
      if (!w) return;
      window.__walletCalls = [];
      window.ethereum = {
        isMetaMask: true,
        async request({ method, params }) {
          window.__walletCalls.push(method);
          if (method === 'eth_requestAccounts') return [address];
          if (method === 'eth_signTypedData_v4') return window.__signTypedData(params[1]);
          throw new Error(`unexpected ${method}`);
        },
      };
    },
    [name, wallet, walletAccount.address],
  );
  return page;
}

const shot = async (page, name) => {
  await sleep(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const ready = (page) => page.waitForFunction(() => !!window.__zf?.viewmodel?.() && window.__zf.lobby, null, { timeout: 60000 });
const view = (page) => page.evaluate(() => window.__zf.lobby.view);

// 1. Host alone in the clearing, then creates a party
const host = await client('Ada', { wallet: true });
await host.goto(`${GAME_URL}/?web3=1`);
await ready(host);
await sleep(2500);
check(await host.evaluate(() => document.body.classList.contains('in-lobby')), 'host starts in the 3D lobby');
await shot(host, '01-lobby-solo');

await host.click('#party-connect');
await host.waitForFunction(() => !!window.__zf.lobby.wallet.owner, null, { timeout: 10000 });
check((await host.evaluate(() => window.__walletCalls.join())) === 'eth_requestAccounts,eth_signTypedData_v4', 'wallet connect: one account request and one grant signature');

await host.click('#party-create');
await host.waitForFunction(() => !!window.__zf.lobby.view?.code, null, { timeout: 10000 });
const code = (await view(host)).code;
check(/^[A-HJ-KM-NP-Z2-9]{5}$/.test(code), `party code ${code}`);
await sleep(1200);
await shot(host, '02-party-created');

// 2. A friend types the code and joins
const friend = await client('Brune');
await friend.goto(`${GAME_URL}/?web3=1`);
await ready(friend);
await sleep(1500);
await friend.fill('#party-code', code.toLowerCase());
await friend.click('#party-join');
await host.waitForFunction(() => window.__zf.lobby.view?.members.length === 2, null, { timeout: 10000 });
await friend.waitForFunction(() => window.__zf.lobby.view?.members.length === 2, null, { timeout: 10000 });
const names = (await view(host)).members.map((m) => m.name);
check(names.join() === 'Ada,Brune', `both see the party: ${names.join(', ')}`);
const wallets = (await view(friend)).members.map((m) => m.wallet);
check(wallets[0] === walletAccount.address && /^0x[0-9a-fA-F]{40}$/.test(wallets[1] ?? ''), 'relay verified both: host shows their wallet, friend their session key');
check(await host.evaluate(() => document.getElementById('party-launch').disabled), 'host cannot launch before the friend is ready');
await sleep(1500);
await shot(host, '03-friend-joined-host-view');

await friend.click('#party-ready');
await host.waitForFunction(() => window.__zf.lobby.view?.members.every((m) => m.ready || m.id === window.__zf.lobby.view.host), null, { timeout: 10000 });
check(!(await host.evaluate(() => document.getElementById('party-launch').disabled)), 'friend ready: launch enabled');
await sleep(1500);
await shot(friend, '04-friend-ready-friend-view');
await shot(host, '05-all-ready-host-view');

// 3. Launch: both in the same game room, seeing each other
const before = await host.evaluate(() => window.__walletCalls.length);
await host.click('#party-launch');
for (const page of [host, friend]) {
  await page.waitForFunction(() => window.__zf.lab?.ingredients?.length === 8 && window.__zf.net()?.remotes.size === 1, null, { timeout: 30000 });
}
const rooms = await Promise.all([host, friend].map((p) => p.evaluate(() => window.__zf.net().url)));
check(rooms[0] === rooms[1] && /\/room\/party-/.test(rooms[0]), `same game room: ${rooms[0].split('/').pop()}`);
for (const page of [host, friend]) {
  await page.evaluate(() => {
    document.getElementById('overlay').classList.add('hidden');
    window.__zf.scripted = true;
  });
}
await host.evaluate(() => {
  window.__zf.teleport(-0.6, 0, 4.6);
  window.__zf.look(0.25, -0.05);
});
await friend.evaluate(() => {
  window.__zf.teleport(0.9, 0, 3.2);
  window.__zf.look(Math.PI - 0.3, -0.05);
});
await sleep(2500);
await host.keyboard.press('KeyI');
await sleep(500);
await shot(host, '06-in-game-host-inspector');
await shot(friend, '07-in-game-friend');
const after = await host.evaluate(() => window.__walletCalls.length);
check(after === before, `no wallet request after the lobby (${after - before})`);
check((await host.evaluate(() => window.__zf.fheHud.session?.owner)) === walletAccount.address, 'HUD shows the wallet that vouched for the session');

check(errors.length === 0, `no page or console errors${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`);
await browser.close();
const failed = checks.filter((c) => c.startsWith('FAIL')).length;
console.log(`${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
