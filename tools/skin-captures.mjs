// Mushy skins end to end, two real browsers against a real relay: the host gets the first skin,
// the friend who joins without a pick is given another one, both pick, each sees the other's
// pick in the lobby list and on their Mushy, in the lobby and in the game, and the pick is kept.
//
//   ZF_DEV=1 PORT=8897 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8897 npx vite --port 5297 --strictPort &
//   node tools/skin-captures.mjs docs/captures-skins http://localhost:5297 --headed
//
// --headed: headless Chromium on macOS loses its WebGPU device, so the 3D scene needs a window.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/captures-skins';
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

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });

async function client(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${name} pageerror] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${name} console] ${m.text().slice(0, 300)}`));
  await page.addInitScript((n) => localStorage.setItem('zfusion-name', n), name);
  return page;
}

const shot = async (page, name) => {
  await sleep(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const ready = (page) => page.waitForFunction(() => !!window.__zf?.viewmodel?.() && window.__zf.lobby, null, { timeout: 60000 });
const skins = (page) => page.evaluate(() => window.__zf.lobby.view?.members.map((m) => m.skin) ?? []);
const pick = (page, id) => page.click(`#party-skins [data-skin="${id}"]`);
/** The skin a Mushy wears: its id, and whether its material samples that skin's texture yet. */
const worn = (page, which) =>
  page.evaluate((w) => {
    const body = w === 'local' ? window.__zf.localBody?.() : [...window.__zf.net().remotes.values()][0]?.body;
    let on = 0;
    body?.model.traverse((o) => (on ||= o.material?.map?.image?.src?.endsWith(`/${body.skin}.webp`) ? 1 : 0));
    return body ? { on, skin: body.skin } : null;
  }, which);

const host = await client('Ada');
await host.goto(`${GAME_URL}/?web3=1`);
await ready(host);
await host.click('#party-create');
await host.waitForFunction(() => !!window.__zf.lobby.view?.code, null, { timeout: 10000 });
const code = (await host.evaluate(() => window.__zf.lobby.view)).code;

// Every skin side by side in the lobby lineup (the host alone, plus stand-ins)
await host.evaluate(async () => {
  const { SKINS } = await import('/shared/skins.js');
  const members = SKINS.slice(0, 8).map((s, i) => ({ id: i, name: s.name, hue: (i / SKINS.length) * Math.PI * 2, skin: s.id, ready: false }));
  window.__zf.partyScene.sync(members, null, 0);
});
await sleep(3000);
await shot(host, '00-eight-skins');
await host.evaluate(() => window.__zf.partyScene.clear());

const friend = await client('Brune');
await friend.goto(`${GAME_URL}/?web3=1`);
await ready(friend);
await friend.fill('#party-code', code);
await friend.click('#party-join');
await host.waitForFunction(() => window.__zf.lobby.view?.members.length === 2, null, { timeout: 10000 });
const given = await skins(host);
check(given[0] !== given[1], `no pick yet: the relay gives different skins (${given.join(', ')})`);

await pick(host, 'golden');
await pick(friend, 'moss');
await host.waitForFunction(() => window.__zf.lobby.view?.members.map((m) => m.skin).join() === 'golden,moss', null, { timeout: 10000 });
await friend.waitForFunction(() => window.__zf.lobby.view?.members.map((m) => m.skin).join() === 'golden,moss', null, { timeout: 10000 });
check(true, 'both see the picks: golden, moss');
const listed = await host.evaluate(() => [...document.querySelectorAll('#party-members .skin-dot')].map((d) => d.title).join());
check(listed === 'Golden,Moss', `member list shows each pick next to the name (${listed})`);
check((await friend.evaluate(() => localStorage.getItem('zfusion-skin'))) === 'moss', 'the pick is kept in localStorage');
await sleep(2500); // the lineup turns around to show the new skins
await shot(host, '01-lobby-host-golden');

await friend.click('#party-ready');
await host.waitForFunction(() => !document.getElementById('party-launch').disabled, null, { timeout: 10000 });
await host.click('#party-launch');
for (const page of [host, friend])
  await page.waitForFunction(() => window.__zf.lab?.ingredients?.length === 8 && window.__zf.net()?.remotes.size === 1, null, { timeout: 30000 });
for (const page of [host, friend])
  await page.evaluate(() => {
    document.getElementById('overlay').classList.add('hidden');
    window.__zf.scripted = true;
  });
await sleep(4000); // the worn skins' textures arrive
const seen = { hostSeesFriend: await worn(host, 'remote'), friendSeesHost: await worn(friend, 'remote'), hostLocal: await worn(host, 'local') };
check(seen.hostSeesFriend?.skin === 'moss' && seen.hostSeesFriend.on === 1, `host sees the friend in moss (${JSON.stringify(seen.hostSeesFriend)})`);
check(seen.friendSeesHost?.skin === 'golden' && seen.friendSeesHost.on === 1, `friend sees the host in golden (${JSON.stringify(seen.friendSeesHost)})`);
check(seen.hostLocal?.skin === 'golden', `host's own third-person body is golden (${JSON.stringify(seen.hostLocal)})`);

await host.evaluate(() => {
  window.__zf.teleport(-0.6, 0, 4.6);
  window.__zf.look(-0.6, -0.05);
});
await friend.evaluate(() => {
  window.__zf.teleport(0.9, 0, 3.2);
  window.__zf.look(Math.PI - 0.3, -0.05);
});
await sleep(2500);
await shot(host, '02-in-game-host-sees-moss');
await shot(friend, '03-in-game-friend-sees-golden');

check(errors.length === 0, `no page or console errors${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`);
await browser.close();
const failed = checks.filter((c) => c.startsWith('FAIL')).length;
console.log(`${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
