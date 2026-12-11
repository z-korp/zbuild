// Mushy skin NFT reward (issue #44) in a real browser against a real relay, with screenshots:
// the lobby with owned skins marked, a round won, the reward card, a wallet connected at the end,
// the skin drawn and revealed. ZF_DEV=1 with the local grimoire gives simulated rewards (same
// stages, no transaction); against GRIMOIRE_MODE=fhevm and a deployed MushySkins, the same
// script mints on Sepolia (pass --chain: it then waits for real blocks).
//
//   ZF_DEV=1 PORT=8893 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8893 npx vite --port 5293 --strictPort &
//   node tools/skin-nft-captures.mjs docs/captures-skin-nft http://localhost:5293 --headed
//
// The browser wallet is a stand-in: it answers eth_requestAccounts and signs the session grant
// with a throwaway key (never a funded one).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { PORTAL } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-skin-nft';
const GAME_URL = process.argv[3] ?? 'http://localhost:5293';
const headed = process.argv.includes('--headed');
const onChain = process.argv.includes('--chain');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const checks = [];
const check = (ok, what) => {
  checks.push(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const account = privateKeyToAccount(process.env.CAPTURE_WALLET_KEY ?? generatePrivateKey());
const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));

// A stand-in browser wallet (EIP-1193): accounts, and the EIP-712 grant signed here in Node
let connected = false;
await page.exposeFunction('__walletSign', async (json) => {
  const { domain, types, primaryType, message } = JSON.parse(json);
  const { EIP712Domain, ...rest } = types;
  return account.signTypedData({ domain, types: rest, primaryType, message: { ...message, expires: BigInt(message.expires) } });
});
await page.exposeFunction('__walletConnect', () => ((connected = true), account.address));
await page.exposeFunction('__walletAccounts', () => (connected ? [account.address] : []));
await page.addInitScript(() => {
  localStorage.setItem('zfusion-name', 'Winner');
  window.ethereum = {
    async request({ method, params }) {
      if (method === 'eth_requestAccounts') return [await window.__walletConnect()];
      if (method === 'eth_accounts') return window.__walletAccounts();
      if (method === 'eth_signTypedData_v4') return window.__walletSign(params[1]);
      if (method === 'eth_chainId') return '0xaa36a7';
      throw Object.assign(new Error(`unsupported ${method}`), { code: 4200 });
    },
  };
});

const shot = async (name) => {
  await sleep(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};

// 1. Lobby: a random starting skin; the skins the wallet owns carry a gold gem
await page.goto(`${GAME_URL}/?web3=1`);
await page.waitForFunction(() => !!window.__zf?.viewmodel?.() && window.__zf.lobby, null, { timeout: 60000 });
await sleep(1500);
const startSkin = await page.evaluate(() => window.__zf.lobby.skin);
check(!!startSkin, `the lobby starts on a random skin (${startSkin})`);
await page.evaluate(() => {
  // Stand-in for ownedSkins() until MushySkins is deployed: two skins held as NFTs
  window.__zf.lobby.owned = new Set(['golden', 'shadow']);
  window.__zf.renderSkins();
});
check((await page.locator('#party-skins .skin.owned').count()) === 2, 'owned skins are marked in the picker');
await page.click('#party-skins [data-skin="golden"]');
check(/owned/.test(await page.textContent('#party-skin-name')), 'an owned skin says so under its name');
await shot('01-lobby-owned-skins');

// 2. A round: the portal opened by a dev hook, the player walks through it
const room = `skin${Date.now().toString(36)}`;
await page.goto(`${GAME_URL}/?room=${room}`);
await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(), null, { timeout: 60000 });
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(2500);
await page.evaluate(() => window.__zf.net().send({ t: 'dev', openPortal: true }));
await sleep(500);
await page.evaluate(([x, z]) => {
  const zf = window.__zf;
  zf.teleport(x + 1.5, 0, z + 2.5);
  zf.look(0, 0);
  zf.keys.add('KeyW');
}, [PORTAL.x, PORTAL.z]);
await page.waitForFunction(() => document.getElementById('reveal').classList.contains('visible'), null, { timeout: 10000 }).catch(() => {});
await page.evaluate(() => window.__zf.keys.clear());
check(await page.evaluate(() => document.getElementById('reveal').classList.contains('visible')), 'walking through the open portal wins');

// 3. The reward card: offered to the winner, with no wallet yet
await page.waitForSelector('#skin-reward.visible', { timeout: onChain ? 180000 : 15000 }).catch(() => {});
check(await page.isVisible('#skin-reward [data-action="claim"]'), 'the winner is offered a skin');
check(/Connect wallet/.test(await page.textContent('#skin-reward')), 'a burner player is asked to connect a real wallet');
await shot('02-victory-skin-offer');

// 4. Connect at the end, claim: minting, drawn in secret, decrypting, revealed
await page.click('#skin-reward [data-action="claim"]');
await page.waitForFunction(() => /Minting/.test(document.getElementById('skin-reward').textContent), null, { timeout: 10000 });
await shot('03-skin-minting');
await page.waitForFunction(() => document.querySelector('#skin-reward .steps li.now')?.textContent.includes('Decrypting'), null, { timeout: onChain ? 300000 : 15000 }).catch(() => {});
await shot('04-skin-decrypting');
await page.waitForSelector('#skin-reward.is-revealed', { timeout: onChain ? 300000 : 15000 }).catch(() => {});
await sleep(1200); // the reveal animation
const revealed = await page.evaluate(() => ({ name: document.querySelector('#skin-reward .skin-name')?.textContent, links: [...document.querySelectorAll('#skin-reward a')].map((a) => a.href) }));
check(!!revealed.name, `the drawn skin is revealed: ${revealed.name}`);
check(await page.evaluate((a) => document.getElementById('skin-reward').textContent.includes(`${a.slice(0, 6)}`), account.address), 'the skin goes to the wallet connected at the end');
if (onChain) check(revealed.links.some((l) => l.includes('etherscan.io/nft/')), `Etherscan token link: ${revealed.links[0]}`);
check(await page.evaluate(() => window.__zf.lobby.owned.size >= 1), 'the lobby now counts the new skin as owned');
await shot('05-skin-revealed');

console.log(`\n${checks.filter((c) => c.startsWith('PASS')).length}/${checks.length} checks passed`);
if (errors.length) console.log(`page errors:\n${errors.join('\n')}`);
await browser.close();
process.exitCode = checks.every((c) => c.startsWith('PASS')) ? 0 : 1;
