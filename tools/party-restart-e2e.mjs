// A party round survives a relay restart in the address bar (issue #49, QA): create a party, launch
// it, restart the relay, reload. The tab must land back in the game room, not on "No party with
// that code". An old invite link (?party=<code> alone) must leave a lobby that can create a party.
// The script runs its own relay on 8890; Vite must point at it:
//   VITE_ROOM_URL=ws://localhost:8890 npx vite --port 5290
//   node tools/party-restart-e2e.mjs http://localhost:5290 docs/captures-rejoin
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const URL_ = process.argv[2] ?? 'http://localhost:5290';
const OUT = process.argv[3] ?? 'docs/captures-rejoin';
const PORT = 8890;
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let relay = null;
const fail = (m) => {
  console.error('FAIL', m);
  relay?.kill();
  process.exit(1);
};
const check = (ok, m) => (ok ? console.log('ok', m) : fail(m));

async function startRelay() {
  relay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
    cwd: new URL('../server', import.meta.url),
    env: { ...process.env, PORT: String(PORT), GRIMOIRE_MODE: 'local' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((r) => relay.stdout.on('data', (d) => String(d).includes('relay on') && r()));
  await sleep(300);
}
async function stopRelay() {
  const exited = new Promise((r) => relay.once('exit', r));
  relay.kill();
  await exited;
}

await startRelay();
const browser = await chromium.launch({ headless: false, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
page.on('pageerror', (e) => console.error(e.message));
const booted = () => page.waitForFunction(() => !document.body.classList.contains('booting') && window.__zf, null, { timeout: 120000 });
const inRoom = () => page.waitForFunction(() => window.__zf?.net()?.id != null, null, { timeout: 60000 });
const params = () => page.evaluate(() => Object.fromEntries(new URLSearchParams(location.search)));

// Create a party alone and launch it
await page.goto(`${URL_}/?web3=1`);
await booted();
await page.click('#party-create');
await page.waitForFunction(() => window.__zf.lobby.view?.code, null, { timeout: 20000 });
const code = await page.evaluate(() => window.__zf.lobby.view.code);
await page.click('#party-launch');
await inRoom();
const launched = await params();
console.log('launched', launched);
check(launched.party === code && launched.room?.startsWith(`party-${code}`), 'the address bar keeps the party code and its room');

// The relay restarts mid-round; the player reloads
await stopRelay();
await startRelay();
await page.reload();
await inRoom();
check((await page.evaluate(() => location.search)).includes(`room=${launched.room}`), 'reload after the relay restart: back in the game room');
check(!(await page.evaluate(() => document.getElementById('party-error').textContent)), 'no lobby error');
await booted();
await sleep(1500);
await page.screenshot({ path: `${OUT}/08-reload-after-relay-restart.png` });

// An old invite link: the code is gone, the lobby says so and can create a new party
await page.goto(`${URL_}/?party=${code}`);
await booted();
await page.waitForFunction(() => document.getElementById('party-error').textContent.includes('No party'), null, { timeout: 20000 });
const p = await params();
check(!p.party && p.web3 === '1', `dead code dropped from the address bar (${JSON.stringify(p)})`);
await sleep(800);
await page.screenshot({ path: `${OUT}/09-dead-invite-code.png` });
await page.click('#party-create');
await page.waitForFunction((old) => window.__zf.lobby.view?.code && window.__zf.lobby.view.code !== old, code, { timeout: 20000 });
check(true, 'a new party is created from there');
// A reload there stays in the lobby, without the error
await page.reload();
await booted();
check(await page.evaluate(() => window.__zf.mode() === 'web3' && !document.getElementById('party-error').textContent), 'reload: a clean lobby');

console.log('PASS');
await browser.close();
await stopRelay();
