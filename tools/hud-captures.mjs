// In-game HUD (issue #42) at 1280x720 and 1920x1080, against a real relay, with the frame rate:
// carrying a portal stone under a long-leap potion (held item, potion, clock, chain pill,
// prompt), the stone set (banner, toast), the longest prompt (by the cauldron with a potion in
// the satchel), a chain pill docked over the potion, the grimoire open (no prompt over the book, its controls
// top right) and the last
// minute before midnight. Every shot is checked: no two visible HUD pieces overlap, and the
// prompt's text stays inside its parchment tag. Exits 1 on any overlap.
//
//   ZF_DEV=1 PORT=8942 node server/index.js &
//   VITE_ROOM_URL=ws://127.0.0.1:8942 npx vite --port 5342 --strictPort &
//   node tools/hud-captures.mjs docs/captures-hud http://localhost:5342 [--headed] [--prefix after]
//
// Screenshots are written as compressed WebP (cwebp) when it is installed, PNG otherwise.
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ACID, STONE_SPOTS, PORTAL } from '../shared/level.js';

const OUT = process.argv[2] ?? 'docs/captures-hud';
const GAME_URL = process.argv[3] ?? 'http://localhost:5342';
const headed = process.argv.includes('--headed');
const pi = process.argv.indexOf('--prefix');
const PREFIX = pi > 0 ? `${process.argv[pi + 1]}-` : '';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LEAP = { scale: 1, gravity: 1, speed: 2.2 };

const hasCwebp = (() => {
  try {
    execFileSync('cwebp', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const report = [];
const failures = [];

/** In the page: visible HUD pieces that overlap, and prompt text spilling out of its tag. */
const LAYOUT_CHECK = () => {
  const ids = ['hud-hint', 'hud-effect', 'fhe-status', 'fhe-pill', 'hud-clock', 'hud-status', 'hud-inventory', 'ui-toast', 'hud-banner'];
  const shown = (el) => {
    if (!el || !el.childElementCount) return false;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
  };
  const els = ids.map((id) => [id, document.getElementById(id)]).filter(([, el]) => shown(el));
  const problems = [];
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  for (let i = 0; i < els.length; i++)
    for (let j = i + 1; j < els.length; j++) {
      const a = els[i][1].getBoundingClientRect();
      const b = els[j][1].getBoundingClientRect();
      if (hit(a, b)) problems.push(`#${els[i][0]} overlaps #${els[j][0]}`);
    }
  const hint = document.getElementById('hud-hint');
  if (shown(hint)) {
    const box = hint.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(hint);
    for (const r of range.getClientRects())
      if (r.left < box.left - 1 || r.right > box.right + 1 || r.bottom > box.bottom + 1 || r.top < box.top - 1) {
        problems.push(`#hud-hint text spills out of its tag (${Math.round(r.left)}..${Math.round(r.right)} vs ${Math.round(box.left)}..${Math.round(box.right)})`);
        break;
      }
  }
  return { problems, shown: els.map(([id]) => id) };
};

for (const [w, h] of [
  [1280, 720],
  [1920, 1080],
]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.addInitScript(() => localStorage.setItem('zfusion-name', 'Questor'));

  const shot = async (name) => {
    await sleep(250);
    const { problems, shown } = await page.evaluate(LAYOUT_CHECK);
    console.log(`${problems.length ? 'FAIL' : 'PASS'} ${name} ${w}x${h}: ${problems.join('; ') || `no overlap (${shown.join(', ')})`}`);
    for (const p of problems) failures.push(`${name} ${w}x${h}: ${p}`);
    const base = `${OUT}/${PREFIX}${name}-${w}`;
    if (!hasCwebp) return page.screenshot({ path: `${base}.png` });
    await page.screenshot({ path: `${base}.png` });
    execFileSync('cwebp', ['-quiet', '-q', '80', `${base}.png`, '-o', `${base}.webp`]);
    rmSync(`${base}.png`);
  };
  const dev = (msg) => page.evaluate((m) => window.__zf.net().send({ t: 'dev', ...m }), msg);
  const lookAt = (x, y, z) =>
    page.evaluate(
      ([x, y, z]) => {
        const zf = window.__zf;
        const c = zf.camera.position;
        zf.look(Math.atan2(-(x - c.x), -(z - c.z)), Math.atan2(y - c.y, Math.hypot(x - c.x, z - c.z)));
      },
      [x, y, z]
    );
  const fps = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          let n = 0;
          const t0 = performance.now();
          const tick = () => {
            n++;
            if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
            else resolve(Math.round((n * 1000) / (performance.now() - t0)));
          };
          requestAnimationFrame(tick);
        })
    );

  await page.goto(`${GAME_URL}/?room=hud${w}${Date.now() % 100000}`);
  await page.waitForFunction(() => window.__zf?.lab?.ingredients?.length === 8 && !!window.__zf?.viewmodel?.() && window.__zf.quest.stones.length === 3, null, {
    timeout: 60000,
  });
  await page.evaluate(() => {
    document.getElementById('overlay')?.classList.add('hidden');
    window.__zf.scripted = true;
  });
  await sleep(2500);

  // 1. Long-leap potion, onto the acid island, take its stone, look back at the clearing
  await dev({ fx: LEAP });
  await sleep(600);
  const edge = ACID.x + ACID.radius;
  await page.evaluate(
    ({ from, edge, ax }) =>
      new Promise((resolve) => {
        const zf = window.__zf;
        zf.teleport(from, 0, 0);
        zf.look(Math.PI / 2, 0);
        zf.keys.add('KeyW');
        zf.keys.add('ShiftLeft');
        let jumped = false;
        const tick = () => {
          const p = zf.player.position;
          if (!jumped && p.x <= edge + 0.3) {
            jumped = true;
            zf.keys.add('Space');
            setTimeout(() => zf.keys.delete('Space'), 120);
          }
          if (jumped && p.x <= ax + 0.2) {
            zf.keys.clear();
            return setTimeout(resolve, 1200);
          }
          requestAnimationFrame(tick);
        };
        tick();
        setTimeout(() => (zf.keys.clear(), resolve()), 7000);
      }),
    { from: edge + 3, edge, ax: ACID.x }
  );
  await lookAt(...STONE_SPOTS[0].stone);
  await sleep(300);
  await page.evaluate(() => window.__zf.verbs.use());
  await sleep(900);
  await page.evaluate(() => window.__zf.look(-Math.PI / 2, -0.1));
  await sleep(600);
  const carrying = await fps();
  await shot('01-carrying');

  // 2. At the portal: the snap prompt, then the stone set (banner) and a toast
  await page.evaluate(([x, z]) => window.__zf.teleport(x + 2.2, 0, z + 5.5), [PORTAL.x, PORTAL.z]);
  await sleep(250);
  await lookAt(PORTAL.x, 3.2, PORTAL.z);
  await sleep(700);
  await shot('02-portal-prompt');
  await page.evaluate(() => window.__zf.verbs.use());
  await sleep(1400);
  await page.evaluate(() => import('/src/ui/hud.js').then((m) => m.showToast('Invite link for this party copied', 4000)));
  await shot('03-stone-set');

  // 3. The longest prompt: by the cauldron, two ingredients in it, a potion in the satchel
  await dev({ fx: LEAP });
  const stuff = () =>
    page.evaluate(() => {
      const zf = window.__zf;
      zf.teleport(0.4, 0, 1.6);
      zf.look(0, -0.35);
      zf.lab.belt = ['qa-potion'];
      zf.lab.cauldron = zf.lab.ingredients.slice(0, 2).map((i) => i.id);
    });
  await stuff();
  await sleep(500);
  await stuff();
  await shot('05-long-hint');

  // 4. A drink decrypting on chain: its pill docks at the bottom, over the potion
  await page.evaluate(() => window.__zf.fheHud.receive({ t: 'fhe', kind: 'op', id: 'qa-drink', op: 'drink', stage: 'decrypting', step: 'kms', by: 'Questor' }));
  await sleep(300);
  await stuff();
  await shot('06-chain-pill-docked');

  // 5. Grimoire open: no prompt over the book (it would cover the page footer); the book's
  // controls replace the grimoire key under the clock
  await page.evaluate(() => window.__zf.viewmodel().openBook());
  await sleep(1200);
  await shot('07-grimoire-open');
  const book = await page.evaluate(() => ({
    hint: document.getElementById('hud-hint').textContent.trim(),
    controls: document.getElementById('book-hint').textContent,
  }));
  const bookOk = book.hint === '' && /next page/.test(book.controls) && /close/.test(book.controls);
  console.log(`${bookOk ? 'PASS' : 'FAIL'} 07-grimoire-open ${w}x${h}: ${bookOk ? 'no prompt over the book, controls top right' : JSON.stringify(book)}`);
  if (!bookOk) failures.push(`07-grimoire-open ${w}x${h}: prompt over the book or controls missing`);
  await page.evaluate(() => {
    const zf = window.__zf;
    zf.viewmodel().closeBook?.();
    zf.fheHud.receive({ t: 'fhe', kind: 'op', id: 'qa-drink', op: 'drink', stage: 'verified' });
    zf.lab.belt = [];
    zf.lab.cauldron = [];
  });

  // 6. The last minute before midnight
  await dev({ nightLeft: 50000 });
  await page.evaluate(() => {
    window.__zf.teleport(0.5, 0, 6);
    window.__zf.look(0, 0.25);
  });
  await sleep(2500);
  await shot('04-midnight-close');
  report.push(`${w}x${h}: ${carrying} FPS while carrying (rAF over 3 s)`);
  await ctx.close();
}

await browser.close();
console.log(report.join('\n'));
if (failures.length) {
  console.log(`\n${failures.length} layout problem(s):\n${failures.join('\n')}`);
  process.exit(1);
}
