// Mushy skin NFT reward (issue #44) in a real browser against a real relay, with screenshots:
// the lobby with owned skins marked, a round won, the reward card, a wallet connected at the end,
// the skin drawn and revealed. ZF_DEV=1 with the local grimoire gives simulated rewards (same
// stages, no transaction), and a dev hook opens the portal:
//
//   ZF_DEV=1 PORT=8893 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8893 npx vite --port 5293 --strictPort &
//   node tools/skin-nft-captures.mjs docs/captures-skin-nft http://localhost:5293 --headed
//
// --chain plays a real round on Sepolia: the page launches a party (only a launched room plays on
// chain), a scripted teammate (a plain WebSocket client) brews, drinks and sets the three stones
// through the relay, which proves each effect and records each stone on chain until RoomWon; then
// both walk through the portal and the page claims its skin. Every transaction is the relay's.
//
//   GRIMOIRE_MODE=fhevm NIGHT_MS=3600000 PORT=8894 node server/index.js &   (server/.env: key, RPC)
//   VITE_ROOM_URL=ws://127.0.0.1:8894 npx vite --port 5294 --strictPort &
//   node tools/skin-nft-captures.mjs docs/captures-skin-nft-sepolia http://localhost:5294 --headed --chain ws://127.0.0.1:8894
//
// The browser wallet is a stand-in: it answers eth_requestAccounts and signs the session grant
// with a throwaway key (never a funded one).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CAULDRON, FORAGE_SPOTS, PORTAL, STONE_SPOTS } from '../shared/level.js';
import { allRecipes, INGREDIENTS, opensStone } from '../shared/grimoire.js';

const OUT = process.argv[2] ?? 'docs/captures-skin-nft';
const GAME_URL = process.argv[3] ?? 'http://localhost:5293';
const headed = process.argv.includes('--headed');
const chainAt = process.argv.indexOf('--chain');
const onChain = chainAt > 0;
const RELAY = onChain ? process.argv[chainAt + 1] : null;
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

/**
 * The scripted teammate: brews every recipe in turn through the relay, drinks each potion, and
 * whenever the proven effect opens a stone still on its spot (the public rule), takes it and sets
 * it in its socket; then walks through the portal. Resolves once the three stones are set.
 */
function playOnChain(url) {
  const ws = new WebSocket(url);
  const waiters = [];
  const me = { id: null, p: [...CAULDRON] };
  const next = (pred, ms = 240000) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('teammate: timed out waiting for the relay')), ms);
      waiters.push({ pred, resolve: (m) => (clearTimeout(t), resolve(m)) });
    });
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.t === 'welcome') me.id = msg.id;
    for (const w of [...waiters]) if (w.pred(msg)) waiters.splice(waiters.indexOf(w), 1) && w.resolve(msg);
  };
  const send = (m) => ws.send(JSON.stringify(m));
  const at = (p) => {
    me.p = [...p];
    send({ t: 'state', p: me.p, yaw: 0, pitch: 0, anim: 'idle' });
  };
  const sockets = new Set();
  let brews = 0;
  const take = async (ingredient) => {
    const index = INGREDIENTS.findIndex((i) => i.id === ingredient);
    for (const spot of FORAGE_SPOTS.filter((f) => f.ingredientIndex === index)) {
      at(spot.pos);
      await sleep(120);
      send({ t: 'take', i: spot.index });
      const inv = await next((m) => m.t === 'inventory', 1500).catch(() => null);
      if (inv?.hand) return;
    }
    throw new Error(`teammate: no ${ingredient} to gather`);
  };
  return new Promise((resolve, reject) => {
    ws.onerror = () => reject(new Error(`teammate: cannot reach ${url}`));
    ws.onopen = async () => {
      try {
        await next((m) => m.t === 'welcome', 15000);
        send({ t: 'hello', name: 'Brewer' });
        // Pairs first; a recipe holding one that blew up (instability only adds up) is likely to as well
        const blewUp = [];
        const contains = (recipe, sub) => {
          const left = [...recipe];
          return sub.every((id) => left.includes(id) && left.splice(left.indexOf(id), 1));
        };
        const recipes = allRecipes().sort((a, b) => a.length - b.length);
        for (const recipe of recipes) {
          if (sockets.size === 3) break;
          if (blewUp.some((sub) => contains(recipe, sub))) continue;
          for (const ingredient of recipe) {
            await take(ingredient);
            at(CAULDRON);
            await sleep(120);
            send({ t: 'pour' });
            await next((m) => m.t === 'inventory');
          }
          send({ t: 'brew' });
          const { id } = await next((m) => m.t === 'brewed');
          brews++;
          send({ t: 'pick', id });
          await next((m) => m.t === 'inventory');
          send({ t: 'drink', slot: 0 });
          const drunk = await next((m) => (m.t === 'drank' || m.t === 'fizzled') && m.target === me.id, 600000);
          console.log(`  teammate: ${recipe.join('+')} -> ${drunk.t === 'drank' ? JSON.stringify(drunk.effect) : 'fizzled'}`);
          if (drunk.t === 'drank' && drunk.effect.backfire) blewUp.push(recipe);
          if (drunk.t !== 'drank' || drunk.effect.backfire) continue;
          for (const [i, spot] of STONE_SPOTS.entries()) {
            if (sockets.has(i) || !opensStone(spot.id, drunk.effect)) continue;
            at(spot.stone);
            await sleep(150);
            send({ t: 'takeStone', id: i });
            const took = await next((m) => (m.t === 'inventory' && m.stone === i) || (m.t === 'locked' && m.id === i), 120000);
            if (took.t === 'locked') continue;
            at(PORTAL.sockets[i]);
            await sleep(150);
            send({ t: 'placeStone' });
            await next((m) => m.t === 'socketed');
            sockets.add(i);
            console.log(`  teammate: stone ${spot.id} set (${sockets.size}/3)`);
          }
        }
        // Through the portal gate, then stay in the room until the end
        at([PORTAL.x, 0, PORTAL.z]);
        resolve({ stones: sockets.size, brews, ws });
      } catch (err) {
        reject(err);
      }
    };
  });
}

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

// 2. A round. Simulated: the portal opened by a dev hook. On chain: a launched party, the stones
// set by a scripted teammate under potions proven on chain.
let room = `skin${Date.now().toString(36)}`;
if (onChain) {
  await page.click('#party-create');
  await page.waitForFunction(() => !!window.__zf.lobby.view?.code, null, { timeout: 15000 });
  await page.click('#party-launch');
  await page.waitForFunction(() => !!window.__zf.lobby.gameRoom, null, { timeout: 30000 });
  room = await page.evaluate(() => window.__zf.lobby.gameRoom);
  check(await page.evaluate(() => window.__zf.lobby.view?.chain?.mode === 'fhevm'), `the party plays on chain (room ${room})`);
} else await page.goto(`${GAME_URL}/?room=${room}`);
await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(), null, { timeout: 60000 });
await page.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(2500);
if (onChain) {
  const log = await playOnChain(`${RELAY}/room/${room}`);
  check(log.stones === 3, `three stones set under proven effects (${log.brews} potions brewed on chain)`);
} else {
  await page.evaluate(() => window.__zf.net().send({ t: 'dev', openPortal: true }));
  await sleep(500);
}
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
const offerText = await page.textContent('#skin-reward');
check(onChain ? /minted on Sepolia/.test(offerText) : !/Sepolia|minted on/.test(offerText) && /Simulated/.test(offerText), 'the offer says what will happen: a Sepolia mint, or a simulation');
const clear = await page.evaluate(() => {
  const [a, b] = ['#reveal .reveal-sheet', '#skin-reward'].map((q) => document.querySelector(q).getBoundingClientRect());
  return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
});
check(clear, 'the reward card does not cover the reveal sheet');
await shot('02-victory-skin-offer');

// 4. Connect at the end, claim: minting, drawn in secret, decrypting, revealed
await page.click('#skin-reward [data-action="claim"]');
await page.waitForSelector('#skin-reward .steps', { timeout: 10000 });
await shot('03-skin-minting');
await page.waitForFunction(() => document.querySelector('#skin-reward .steps li:nth-child(3).now'), null, { timeout: onChain ? 300000 : 15000 }).catch(() => {});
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
