// Music, sound and effects (issue #45), in a real browser against a real relay: screenshots of
// the new VFX (brew done, drinking, stone set, portal opening, victory, midnight), the sound
// settings in the pause menu, and a recording of the game's audio
// (music bed, tension layer, cues) taken from the page's own Web Audio output.
//
//   ZF_DEV=1 PORT=8895 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8895 npx vite --port 5295 --strictPort &
//   node tools/sound-fx-captures.mjs docs/captures-sound-fx http://localhost:5295
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PORTAL } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-sound-fx';
const GAME_URL = process.argv[3] ?? 'http://localhost:5295';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
const browser = await chromium.launch({
  headless: !process.argv.includes('--headed'),
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text().slice(0, 300)}`));
await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Sound'));

await page.goto(`${GAME_URL}/?room=soundfx`);
await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.(), null, { timeout: 90000 });
// The boot screen stays up until assets and shader warm-up are done
await page.waitForFunction(() => !document.body.classList.contains('booting'), null, { timeout: 90000 }).catch(() => {});
await sleep(1500);

// Sound settings in the pause menu
await page.evaluate(() => window.__zf.showPause());
await sleep(400);
await page.screenshot({ path: `${OUT}/0-sound-settings.png` });

// Into the game; record the audio output from here
await page.evaluate(() => {
  const z = window.__zf;
  document.getElementById('overlay').classList.add('hidden');
  z.scripted = true;
  z.onEnterGame();
  z.audio.unlock();
  const dest = z.audio.ctx.createMediaStreamDestination();
  z.audio.listener.getInput().connect(dest);
  const chunks = [];
  const rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm' });
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.start();
  window.__rec = { rec, chunks };
});
const shot = async (name, ms = 350) => {
  await sleep(ms);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const z = (fn, arg) => page.evaluate(fn, arg);

// Night ambience a few seconds, then cues at the cauldron
await z(() => {
  window.__zf.teleport(0, 0, 4.2);
  window.__zf.look(0, -0.35);
});
await sleep(4000);
await z(() => window.__zf.audio.blip('pickup'));
await sleep(500);
await z(() => window.__zf.audio.blip('pour'));
await sleep(700);
await z(() => window.__zf.audio.blip('stir'));
await sleep(1600);
await z(() => {
  window.__zf.audio.blip('brew');
  window.__zf.vfx.cauldronBrewComplete(0x7fe0ee);
});
await shot('1-brew-done', 450);
await sleep(1200);

// Drinking a potion (giant)
await z(() => {
  const zf = window.__zf;
  zf.audio.blip('pop');
  const at = zf.camera.getWorldPosition(zf.player.position.clone());
  at.add(zf.camera.getWorldDirection(at.clone()).multiplyScalar(0.75));
  zf.vfx.potionReaction(at, { scale: 2, gravity: 1, speed: 1 }, { isLocal: true });
  setTimeout(() => zf.audio.effect({ scale: 2, gravity: 1, speed: 1 }), 280);
});
await shot('2-drink', 180);
await sleep(1500);
for (const fx of [{ scale: 0.5, gravity: 1, speed: 1 }, { scale: 1, gravity: 0.4, speed: 1 }, { scale: 1, gravity: 1, speed: 2 }]) {
  await z((f) => window.__zf.audio.effect(f), fx);
  await sleep(1100);
}

// At the portal: a stone set, then the portal waking up
await z(([x, zz]) => {
  window.__zf.teleport(x, 0, zz + 9);
  window.__zf.look(0, 0.12);
}, [PORTAL.x, PORTAL.z]);
await sleep(1200);
await z((s) => {
  const zf = window.__zf;
  zf.audio.blip('socket');
  zf.vfx.stoneSocketed(new zf.player.position.constructor(...s), { near: false });
}, PORTAL.sockets[0]);
await shot('3-stone-set', 250);
await sleep(1600);
await z(([x, zz]) => {
  const zf = window.__zf;
  zf.audio.blip('portal');
  zf.quest.open = true;
  if (zf.quest.active) zf.quest.active.visible = true;
  zf.vfx.portalOpening(new zf.player.position.constructor(x, 3.2, zz + 0.3));
}, [PORTAL.x, PORTAL.z]);
await shot('4-portal-opening', 500);
await sleep(2500);
// The same, from the socket (QA: the wash must not white out the screen close up)
await z(([x, zz]) => {
  const zf = window.__zf;
  zf.teleport(x - 2.6, 0, zz + 2.6);
  const c = zf.camera.position;
  zf.look(Math.atan2(-(x - c.x), -(zz - c.z)), 0.25);
}, [PORTAL.x, PORTAL.z]);
await sleep(800);
await z(([x, zz]) => {
  const zf = window.__zf;
  const center = new zf.player.position.constructor(x, 3.2, zz + 0.3);
  zf.vfx.portalOpening(center, { distance: zf.camera.getWorldPosition(center.clone()).distanceTo(center) });
}, [PORTAL.x, PORTAL.z]);
await shot('4b-portal-opening-at-socket', 500);
await sleep(2000);
await z(([x, zz]) => {
  window.__zf.teleport(x, 0, zz + 9);
  window.__zf.look(0, 0.12);
}, [PORTAL.x, PORTAL.z]);
await z(([x, zz]) => {
  const zf = window.__zf;
  zf.audio.setMood('end');
  zf.audio.blip('win');
  zf.vfx.victoryBurst(new zf.player.position.constructor(x, 3.2, zz + 0.3));
}, [PORTAL.x, PORTAL.z]);
await shot('5-victory', 600);
// The victory screen: the burst plays above the reveal panel (stand-in panel, same element)
await z(async () => {
  const el = document.getElementById('reveal');
  el.innerHTML = '<div class="reveal-sheet"><header><h2>The portal is open!</h2><p class="reveal-stats">Everyone made it home before midnight.</p></header></div>';
  el.classList.add('visible');
  (await import('/src/ui/hud.js')).celebrateVictory();
  window.__zf.audio.blip('win');
});
await shot('5b-victory-reveal', 450);
await sleep(2500);
await z(() => document.getElementById('reveal').classList.remove('visible'));

// Tension: the music's last stretch of the night, then midnight (the real sequence, via the dev
// short night)
await z(() => {
  const zf = window.__zf;
  zf.quest.open = false;
  zf.audio.setMood('play');
  zf.teleport(0, 0, 5);
  zf.look(Math.PI, 0);
  zf.audio.setTension(0.9);
});
await sleep(4500);
await z(() => window.__zf.net().send({ t: 'dev', nightLeft: 0 }));
await page.waitForFunction(() => !!window.__zf.midnight(), null, { timeout: 20000 });
await shot('6-midnight', 900);
await sleep(6000);
await shot('7-game-over', 0);

const audio = await page.evaluate(
  () =>
    new Promise((resolve) => {
      const { rec, chunks } = window.__rec;
      rec.onstop = async () => {
        const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
        let s = '';
        for (const b of buf) s += String.fromCharCode(b);
        resolve(btoa(s));
      };
      rec.stop();
    })
);
writeFileSync(`${OUT}/sound.webm`, Buffer.from(audio, 'base64'));

await ctx.close();
await browser.close();
console.log(errors.length ? errors.join('\n') : 'no page errors');
