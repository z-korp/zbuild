// Painted Mushy skins (issue #64), one headless browser: the lobby picker and a lineup of skins,
// then a local game with two demo bots (third person, remote bodies) and the first-person arms.
// It checks that each Mushy samples its skin's texture and that only worn skins are fetched.
//
//   ZF_DEV=1 PORT=8897 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8897 npx vite --port 5297 --strictPort &
//   node tools/qa/painted-skin-captures.mjs qa-out/painted-skins http://localhost:5297 [--gpu]
//
// Default: SwiftShader (CPU WebGPU), so no window opens; the pictures are right, the frame rate is
// not the game's. --gpu: a visible window on the real GPU, which also logs the frame rate.
import { chromium } from 'playwright';
import { mkdirSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const OUT = process.argv[2] ?? 'qa-out/painted-skins';
const GAME_URL = process.argv[3] ?? 'http://localhost:5297';
const gpu = process.argv.includes('--gpu');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const checks = [];
const check = (ok, what) => {
  checks.push(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch({
  headless: !gpu,
  args: gpu
    ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
    : ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'],
});

async function open(path, skin) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
  await page.addInitScript(
    ([s]) => {
      localStorage.setItem('zfusion-name', 'Ada');
      if (s) localStorage.setItem('zfusion-skin', s);
    },
    [skin],
  );
  const url = new URL(path, GAME_URL);
  url.searchParams.set('tutorial', '0');
  await page.goto(url.href);
  await page.waitForFunction(() => !!window.__zf?.viewmodel?.() && window.__zf.lobby, null, { timeout: 180000 });
  // SwiftShader may never reach the boot screen's warm-up frame count: lift it by hand
  await page.evaluate(() => window.bootScreen?.done());
  return page;
}

const shot = async (page, name) => {
  await sleep(gpu ? 600 : 3000);
  const png = `${OUT}/${name}.png`;
  await page.screenshot({ path: png, timeout: 240000 });
  execFileSync('magick', [png, '-quality', '78', `${OUT}/${name}.webp`]);
  unlinkSync(png);
};

/** The textures a Mushy's meshes sample (file names; 'glb' for the GLB's own). */
const maps = (page, which) =>
  page.evaluate((w) => {
    const zf = window.__zf;
    const body = w === 'local' ? zf.localBody() : w === 'arms' ? zf.viewmodel() : [...zf.net().remotes.values()][w]?.body;
    const out = new Set();
    body?.model.traverse((o) => o.material?.userData?.baseMap && out.add((o.material.map?.image?.src ?? 'glb').split('/').pop()));
    return [...out];
  }, which);
const fetched = (page) =>
  page.evaluate(() => [
    ...new Set(
      performance
        .getEntriesByType('resource')
        .map((r) => r.name)
        .filter((n) => /\/models\/skins\/[^/]+\.webp/.test(n))
        .map((n) => n.split('/').pop()),
    ),
  ]);

// 1. Party lobby: the picker (all 38 painted skins unlocked, no wallet) and a lineup of eight skins
const lobby = await open('/?web3=1', 'golden');
await lobby.click('#party-create');
await lobby.waitForFunction(() => !!window.__zf.lobby.view?.code, null, { timeout: 20000 });
const picker = await lobby.evaluate(() => [...document.querySelectorAll('#party-skins .skin:not([hidden])')].map((b) => b.dataset.skin));
const allSkins = await lobby.evaluate(async () => (await import('/shared/skins.js')).SKINS.map((s) => s.id));
check(picker.length === allSkins.length && allSkins.every((id) => picker.includes(id)), `no wallet: the picker shows all ${allSkins.length} skins (${picker.length})`);
const LINEUP = ['golden', 'lava', 'galaxy', 'knight', 'pirate', 'robot', 'neon', 'zama_hero'];
await lobby.evaluate((ids) => {
  const members = ids.map((skin, i) => ({ id: i, name: skin, hue: (i / ids.length) * Math.PI * 2, skin, ready: i > 0 }));
  window.__zf.partyScene.sync(members, 0, 0);
}, LINEUP);
await lobby.waitForFunction(
  (n) => performance.getEntriesByType('resource').filter((r) => /\/models\/skins\/[^/]+\.webp/.test(r.name)).length >= n,
  LINEUP.length,
  { timeout: 60000 },
);
await shot(lobby, '01-lobby-picker-and-lineup');
const lobbyFetched = await fetched(lobby);
check(lobbyFetched.every((f) => LINEUP.includes(f.replace('.webp', ''))), `lobby fetches only worn skins (${lobbyFetched.join(', ')})`);

// Dark-faced skins ink their eyes and mouth cream; the lineup's earlier skins are disposed
const LIGHT = ['shadow', 'galaxy', 'knight', 'ninja', 'neon', 'zkorp', 'zama_ceo', 'ethereum'];
const lineup = (ids) =>
  lobby.evaluate((ids) => {
    const members = ids.map((skin, i) => ({ id: 100 + i, name: skin, hue: (i / ids.length) * Math.PI * 2, skin, ready: true }));
    window.__zf.partyScene.sync(members, 100, 100);
  }, ids);
const held = () => lobby.evaluate(() => window.__zf.heldSkinTextures().sort());
await lineup(LIGHT);
await lobby.waitForFunction(
  (ids) => {
    let shown = 0;
    window.__zf.partyScene.avatars.forEach((a) => a.body.model.traverse((o) => (shown += ids.includes(o.material?.userData?.shownSkin) ? 1 : 0)));
    return shown >= ids.length;
  },
  LIGHT,
  { timeout: 60000 },
);
const lightHeld = await held();
const idle = () => lobby.evaluate(() => window.__zf.idleSkinTextures());
const firstIdle = await idle();
// The swap left the first lineup's 8 unworn at once: 6 wait idle (those the new lineup wears again
// leave the list), the 2 worn longest ago are disposed
check(
  LIGHT.every((id) => lightHeld.includes(id)) && lightHeld.length <= LIGHT.length + 6 && firstIdle.every((id) => LINEUP.includes(id) && !LIGHT.includes(id)),
  `unworn skins wait in an idle list of at most 6, older ones are disposed (held ${lightHeld.join(' ')}, idle ${firstIdle.join(' ')})`,
);
const inks = await lobby.evaluate(() => {
  const out = new Set();
  window.__zf.partyScene.avatars.forEach((a) => a.body.model.traverse((o) => o.material?.userData?.ink && out.add(o.material.userData.ink.color.value.getHexString())));
  return [...out];
});
check(inks.length === 1 && inks[0] !== '000000', `dark-faced skins wear the light ink (${inks.join(', ')})`);
await lineup(['shadow', 'galaxy', 'ninja', 'zama_ceo']); // fewer, so the faces read
await sleep(1500);
await shot(lobby, '02-lobby-light-ink-on-dark-faces');
const before = (await fetched(lobby)).length;
const requests = () => lobby.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/models\/skins\/[^/]+\.webp/.test(r.name)).length);
const n0 = await requests();
await lineup([firstIdle.at(-1), 'galaxy']); // back to a skin worn a moment ago
await sleep(500);
const twoHeld = await held();
check((await requests()) === n0 && before > 0, `a recently worn skin comes back from the idle list, not the network (${firstIdle.at(-1)})`);
check(twoHeld.length <= 2 + 6 && (await idle()).length <= 6, `held stays bounded: 2 worn + at most 6 idle (${twoHeld.length})`);
await lobby.context().close();

// 2. In game: local room, two demo bots in random painted skins
const game = await open('/?bots=2', 'galaxy');
await game.waitForFunction(() => window.__zf.localBody?.() && window.__zf.net?.()?.remotes?.size === 2, null, { timeout: 120000 });
const botSkins = await game.evaluate(() => {
  document.getElementById('overlay')?.classList.add('hidden');
  window.__zf.scripted = true;
  return [...window.__zf.net().remotes.values()].map((r) => r.body.skin);
});
await game.waitForFunction(
  () => {
    const zf = window.__zf;
    const bodies = [[zf.localBody(), 'galaxy'], [zf.viewmodel(), 'galaxy'], ...[...zf.net().remotes.values()].map((r) => [r.body, r.body.skin])];
    return bodies.every(([b, id]) => {
      let ok = false;
      b.model.traverse((o) => (ok ||= !!o.material?.map?.image?.src?.endsWith(`/${id}.webp`)));
      return ok;
    });
  },
  null,
  { timeout: 60000 },
);
check((await maps(game, 'local')).join() === 'galaxy.webp', `own third-person body wears galaxy (${await maps(game, 'local')})`);
check((await maps(game, 'arms')).join() === 'galaxy.webp', `first-person arms wear galaxy (${await maps(game, 'arms')})`);
check(
  (await maps(game, 0)).join() === `${botSkins[0]}.webp` && (await maps(game, 1)).join() === `${botSkins[1]}.webp`,
  `remote bots wear their random skins ${botSkins.join(' and ')} (${await maps(game, 0)} / ${await maps(game, 1)})`,
);

// Bots in front of the camera, facing it
await game.evaluate(() => {
  const zf = window.__zf;
  const [a, b] = [...zf.net().remotes.values()];
  zf.teleport(0, 0, 6.2);
  zf.look(0, -0.08);
  for (const [r, x] of [
    [a, -0.75],
    [b, 0.75],
  ]) {
    r.root.position.set(x, 0, 3.8);
    r.root.rotation.y = 0;
    r.update = (dt) => r.body.update('idle', 0, false, 1, dt, 0); // stand still, keep breathing
  }
});
// The galaxy hands at the bottom are the first-person arms
await shot(game, `03-in-game-bots-${botSkins.join('-and-')}-first-person-galaxy`);
if (gpu) {
  const fps = await game.evaluate(
    () =>
      new Promise((done) => {
        let n = 0;
        const t0 = performance.now();
        const tick = () => (performance.now() - t0 < 4000 ? (n++, requestAnimationFrame(tick)) : done(Math.round(n / 4)));
        requestAnimationFrame(tick);
      }),
  );
  check(fps >= 58, `${fps} FPS in game with three painted skins worn`);
}
const gameFetched = await fetched(game);
check(
  gameFetched.length === new Set(['galaxy', ...botSkins]).size && gameFetched.every((f) => ['galaxy', ...botSkins].includes(f.replace('.webp', ''))),
  `game fetches only worn skins (${gameFetched.join(', ')})`,
);

check(errors.length === 0, `no page or console errors${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`);
await browser.close();
const failed = checks.filter((c) => c.startsWith('FAIL')).length;
console.log(`${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
