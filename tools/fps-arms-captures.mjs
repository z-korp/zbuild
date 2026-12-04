// POV animation captures covering every key FPS arms state into docs/captures-neon-fps-arms/.
//
//   npm run dev & (cd server && npm start) &
//   node tools/fps-arms-captures.mjs docs/captures-neon-fps-arms http://localhost:5173

import fs from 'node:fs';
import { chromium } from 'playwright';

const OUT = process.argv[2] ?? 'docs/captures-neon-fps-arms';
const URL = process.argv[3] ?? 'http://localhost:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', (e) => {
  console.log('[pageerror]', e.message);
  errors.push(e.message);
});
page.on('console', (m) => {
  if (m.type() === 'error') {
    console.log('[console.error]', m.text().slice(0, 240));
    errors.push(m.text());
  }
});

await page.goto(`${URL}/?room=fpsarms${Date.now() % 1e5}`);
await page.waitForFunction(
  () => window.__zf?.net()?.id != null && window.__zf.lab.ingredients.length === 8 && window.__zf.viewmodel() != null,
  null,
  { timeout: 30000 }
);
await page.evaluate(() => {
  document.getElementById('overlay').classList.add('hidden');
  window.__zf.scripted = true;
});
await sleep(2200); // wait for lab assets to finish dressing

const z = (fn, arg) => page.evaluate(fn, arg);
const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('captured:', `${OUT}/${name}.png`);
};

// 1. Idle (facing the lab & cauldron)
await z(() => {
  window.__zf.teleport(0, 0, 9.2);
  window.__zf.look(0, -0.1);
});
await sleep(600);
await shot('01-idle');

// 2. Walk (moving forward mid-stride)
await z(() => window.__zf.keys.add('KeyW'));
await sleep(450);
await shot('02-walk');
await z(() => window.__zf.keys.delete('KeyW'));
await sleep(400);

// 3. Jump (airborne peak)
await z(() => window.__zf.keys.add('Space'));
await sleep(220);
await shot('03-jump');
await z(() => window.__zf.keys.delete('Space'));
await sleep(750);

// 4. Right punch & Left punch at impact peak
await z(() => window.__zf.verbs.punch());
await sleep(200);
await shot('04-punch-right');
await sleep(550);

await z(() => window.__zf.verbs.punch());
await sleep(200);
await shot('05-punch-left');
await sleep(600);

// 5. Inspect pedestals to locate Mandrake, Phoenix Feather, Toad Slime
const pedestals = await z(() =>
  window.__zf.lab.ingredients.map((ing, i) => ({ id: ing.id, name: ing.name, i }))
);
console.log('ingredients:', pedestals.map((p) => `${p.i}:${p.id}`).join(', '));

// Helper to stand in front of pedestal index i and face it
const pedestalCoords = [
  [-3.8, 2.0],
  [-3.8, 4.3],
  [-3.8, 6.6],
  [-3.8, 8.9],
  [3.8, 2.0],
  [3.8, 4.3],
  [3.8, 6.6],
  [3.8, 8.9],
];

async function standAtPedestal(idx) {
  const [px, pz] = pedestalCoords[idx];
  const standX = px < 0 ? px + 1.05 : px - 1.05;
  const yaw = px < 0 ? Math.PI / 2 : -Math.PI / 2;
  await z(([x, zz, y]) => {
    window.__zf.teleport(x, 0, zz);
    window.__zf.look(y, -0.2);
  }, [standX, pz, yaw]);
  await sleep(300);
}

// 6. Grab + Hold Mandrake (or slot 0)
const mandrakeIdx = pedestals.find((p) => p.id === 'mandrake')?.i ?? 0;
await standAtPedestal(mandrakeIdx);
await z(() => window.__zf.verbs.use());
await sleep(380);
await shot('06-grab');
await sleep(800);
await z(() => {
  window.__zf.teleport(0, 0, 7.6);
  window.__zf.look(0, -0.2);
});
await sleep(400);
await shot('07-hold-ingredient-mandrake');

// Pour Mandrake into cauldron -> capture Throw/Pour mid-whip!
await z(() => {
  window.__zf.teleport(0, 0, 7.3);
  window.__zf.look(0, -0.35);
});
await sleep(250);
await z(() => window.__zf.verbs.use());
await sleep(420);
await shot('08-throw-pour');
await sleep(900);

// 7. Hold Phoenix Feather (tall thin prop alignment check)
const phoenixIdx = pedestals.find((p) => p.id === 'phoenix')?.i ?? 4;
await standAtPedestal(phoenixIdx);
await z(() => window.__zf.verbs.use());
await sleep(1100);
await z(() => {
  window.__zf.teleport(0, 0, 7.6);
  window.__zf.look(0, -0.18);
});
await sleep(350);
await shot('09-hold-ingredient-phoenix');

// Pour Phoenix Feather into cauldron (now 2 ingredients in cauldron!)
await z(() => {
  window.__zf.teleport(0, 0, 7.3);
  window.__zf.look(0, -0.35);
});
await sleep(250);
await z(() => window.__zf.verbs.use());
await sleep(1100);

// 8. Stir the cauldron (check seamless upper arm + ladle black grip + bowl submerged in brew!)
await z(() => window.__zf.verbs.brew());
await sleep(920);
await shot('10-stir');
await sleep(1400);

// 9. Pick up brewed potion -> Hold potion flask
await z(() => {
  window.__zf.teleport(0, 0, 7.3);
  window.__zf.look(0, -0.45);
});
await sleep(250);
await z(() => window.__zf.verbs.use());
await sleep(1400);
await z(() => {
  window.__zf.teleport(0, 0, 8.2);
  window.__zf.look(0, -0.12);
});
await sleep(400);
await shot('11-hold-potion');

// 10. Grimoire open -> flip -> settled after flip -> closed (while holding potion in satchel!)
await z(() => window.__zf.verbs.book());
await sleep(1500);
const bookCheckOpen = await z(() => {
  const vm = window.__zf.viewmodel();
  return {
    bookOpen: vm.bookOpen,
    socketVisible: vm.socket.visible,
    flipVisible: vm.bookFlipMeshes.map((m) => m.visible),
    staticVisible: vm.bookStaticMeshes.map((m) => m.visible),
  };
});
console.log('book open state:', JSON.stringify(bookCheckOpen));
await shot('12-book-open');

await z(() => window.__zf.verbs.flip());
await sleep(480);
await shot('13-book-flip');
await sleep(800);
const bookCheckSettled = await z(() => {
  const vm = window.__zf.viewmodel();
  return {
    flipVisible: vm.bookFlipMeshes.map((m) => m.visible),
    oneShot: vm.oneShot?.name ?? null,
  };
});
console.log('book after flip state:', JSON.stringify(bookCheckSettled));
await shot('14-book-after-flip');

await z(() => window.__zf.verbs.book());
await sleep(1500);
const bookCheckClosed = await z(() => {
  const vm = window.__zf.viewmodel();
  return {
    bookOpen: vm.bookOpen,
    socketVisible: vm.socket.visible,
    bookVisible: vm.bookMeshes.map((m) => m.visible),
    zoom: Number(vm.zoom.toFixed(3)),
  };
});
console.log('book closed state:', JSON.stringify(bookCheckClosed));
await shot('15-book-closed-restored');

// 11. Drink potion (capture mid-gulp before any backfire triggers!)
await z(() => window.__zf.verbs.drink());
await sleep(580);
await shot('16-drink');
await sleep(1250);

// 12. Hold Toad Slime (flat wide prop check)
const slimeIdx = pedestals.find((p) => p.id === 'toadslime')?.i ?? 6;
await standAtPedestal(slimeIdx);
await z(() => window.__zf.verbs.use());
await sleep(1100);
await z(() => {
  window.__zf.teleport(0, 0, 8.2);
  window.__zf.look(0, -0.15);
});
await sleep(350);
await shot('17-hold-ingredient-toadslime');

await browser.close();
if (errors.length) {
  console.error('Errors during capture:', errors);
  process.exit(1);
}
console.log('All 17 POV captures completed cleanly with zero runtime errors.');
