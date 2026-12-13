import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GrimoirePages, brewRowText } from '../src/grimoirePages.js';
import { Notebook } from '../src/notebook.js';
import { Viewmodel } from '../src/viewmodel.js';

function loadGlb(path) {
  const buf = fs.readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.register(() => ({
    name: 'NODE_TEXTURE_STUB',
    loadTexture() {
      const tex = new THREE.Texture();
      tex.flipY = false;
      return Promise.resolve(tex);
    },
  }));
  return new Promise((res, rej) => loader.parse(ab, '', res, rej));
}

test('GrimoirePages manages 3 base spreads (Quest, Herbarium, Notes) and expands dynamically with recipes', () => {
  const pages = new GrimoirePages();
  const nb = new Notebook(pages);

  // Empty grimoire: 6 pages / 3 spreads (Frontispiece+Portal, Herbarium West+East, Notes+Blank)
  assert.equal(pages.count, 6);
  assert.equal(pages.spreads, 3);
  assert.equal(pages.spreadForSection('quest'), 0);
  assert.equal(pages.spreadForSection('herbarium'), 1);
  assert.equal(pages.spreadForSection('notes'), 2);

  // Add 13 distinct brewed recipes -> 3 notes pages of 6 lines (4 + 3 = 7 pages -> 4 spreads)
  const recipes = [
    ['amethyst', 'bluecap'],
    ['crimsonroot', 'skullcandle'],
    ['marshfrog', 'moonfin'],
    ['grovehoney', 'pumpkin'],
    ['amethyst', 'pumpkin'],
    ['bluecap', 'moonfin'],
    ['crimsonroot', 'grovehoney'],
    ['marshfrog', 'skullcandle'],
    ['bluecap', 'pumpkin'],
    ['amethyst', 'moonfin'],
    ['grovehoney', 'skullcandle'],
    ['crimsonroot', 'pumpkin'],
    ['bluecap', 'marshfrog', 'moonfin'],
  ];
  recipes.forEach((r, idx) => nb.brewed(idx + 1, r));
  assert.equal(pages.count, 7);
  assert.equal(pages.spreads, 4);
  assert.equal(pages.spreadForSection('notes'), 3);

  // Headless texture & glowTexture accessors return valid THREE.Texture instances
  assert.ok(pages.texture(0)?.isTexture);
  assert.ok(pages.glowTexture(0)?.isTexture);
});

test('GrimoirePages deduces player-observed ingredient notes strictly from own drunk potions (never leaking secrets)', () => {
  const pages = new GrimoirePages();
  const nb = new Notebook(pages);

  // Untested reagent
  assert.deepEqual(pages.deduceIngredientNotes('bluecap'), { brews: 0, exploded: 0, pending: 0, tags: [] });

  // Brewed but not drunk yet -> pending only, zero observed tags
  nb.brewed(10, ['amethyst', 'bluecap']);
  assert.deepEqual(pages.deduceIngredientNotes('bluecap'), { brews: 1, exploded: 0, pending: 1, tags: [] });

  // Drunk with giant + low-gravity effect -> tags observed
  nb.drank(10, { scale: 1.59, gravity: 0.6, speed: 1, backfire: false });
  const obs1 = pages.deduceIngredientNotes('bluecap');
  assert.equal(obs1.brews, 1);
  assert.equal(obs1.pending, 0);
  assert.ok(obs1.tags.includes('giant'));
  assert.ok(obs1.tags.includes('low-grav'));

  // Brewed & exploded -> volatility recorded
  nb.brewed(11, ['bluecap', 'crimsonroot']);
  nb.drank(11, { scale: 1, gravity: 1, speed: 1, backfire: true });
  const obs2 = pages.deduceIngredientNotes('bluecap');
  assert.equal(obs2.brews, 2);
  assert.equal(obs2.exploded, 1);
});

test('Notebook lists who drank each of this player\'s brews, once per name', () => {
  const pages = new GrimoirePages();
  const nb = new Notebook(pages);
  nb.brewed(1, ['moonfin', 'bluecap']);
  nb.brewed(2, ['bluecap', 'moonfin']);
  nb.brewed(3, ['bluecap', 'moonfin']);
  const effect = { scale: 2, gravity: 1, speed: 1, backfire: false };
  nb.drank(1, effect, 'You');
  nb.drank(2, effect, 'Ana');
  nb.drank(3, effect, 'Ana');
  assert.equal(nb.drank(99, effect, 'Bo'), null, 'someone else\'s potion is not in this notebook');
  assert.deepEqual(pages.entries, [
    {
      recipe: ['bluecap', 'moonfin'],
      effects: ['giant +3 · opens the ledge'],
      gauges: 'leap 5.91/6.25 m · ✓ reach 2.15/1.7 m · height 3.2 ≤ 0.95 m',
      drinkers: ['You', 'Ana'],
      pending: 0,
    },
  ]);
});

test('Brew rows wrap long effects at a readable size and sum up extra effects', () => {
  const measure = (text, px) => text.length * px * 0.5; // fixed-width stand-in
  const maxW = 400;
  const base = { recipe: ['bluecap'], drinkers: [], pending: 0 };

  const short = brewRowText({ ...base, effects: ['giant ×2'], drinkers: ['You', 'Ana'] }, measure, maxW);
  assert.deepEqual(short, { size: 44, lines: ['giant ×2'], sub: 'drunk by you, Ana' });

  const long = brewRowText({ ...base, effects: ['giant ×2 · low-grav ×0.4 · fast ×1.5'] }, measure, maxW);
  assert.equal(long.size, 36, 'long effect wraps instead of shrinking');
  assert.ok(long.lines.length === 2 && long.lines.every((l) => measure(l, 36) <= maxW));
  assert.equal(long.lines.join(' '), 'giant ×2 · low-grav ×0.4 · fast ×1.5');

  const many = brewRowText(
    { ...base, effects: ['giant ×2 · low-grav ×0.4', 'tiny ×0.5', 'EXPLOSION'], pending: 2 },
    measure,
    maxW,
  );
  assert.equal(many.size, 36);
  assert.deepEqual(many.lines, ['giant ×2 · low-grav…', '+ 2 other effects']);
  assert.equal(many.sub, '2 flasks left');
  assert.ok(!/brewed by/.test(short.sub + long.sub + many.sub));

  // Worst-case 3-axis effects with clamp bounds and stone unlocks never truncate the opened stone
  for (const [fx, expectedStone] of [
    ['small ≤−4 · light −2 · slow ≤−2 · opens the burrow', 'opens the burrow'],
    ['giant ≥+4 · light ≤−4 · fast ≥+6 · opens the acid island and the ledge', 'opens the acid island and the ledge'],
  ]) {
    const row = brewRowText({ ...base, effects: [fx] }, measure, maxW);
    assert.equal(row.lines.length, 2, fx);
    assert.ok(row.lines.every((l) => measure(l, row.size) <= maxW), `every line fits maxW: ${row.lines.join(' | ')}`);
    assert.equal(row.lines[1], expectedStone, `stone unlock stays intact: ${row.lines.join(' | ')}`);
    assert.ok(!row.lines.join(' ').includes('…'), `never ellipsized: ${row.lines.join(' | ')}`);
  }
});

test('GrimoirePages tracks cryptographic commitment seal and public portal quest state', () => {
  const pages = new GrimoirePages();
  pages.setCommitment('abcdef1234567890abcdef');
  assert.equal(pages.commitment, 'abcdef1234567890abcdef');

  pages.setQuestState({
    stones: [
      { id: 0, at: 'socket', holder: null },
      { id: 1, at: 'held', holder: 2 },
      { id: 2, at: 'home', holder: null },
    ],
    sockets: [0, null, null],
    portalOpen: false,
  });
  assert.equal(pages.quest.sockets[0], 0);
  assert.equal(pages.quest.portalOpen, false);

  pages.noteLockedAttempt('burrow');
  assert.equal(pages.quest.lockedAttempts.burrow, 1);
  pages.setQuestState({ resetLocks: true });
  assert.deepEqual(pages.quest.lockedAttempts, {});
});

test('Viewmodel equips TSL page shaders, candlelight, arcane motes, and forward + reverse page flips', async () => {
  const [mushy, book] = await Promise.all([
    loadGlb('public/models/mushy_33anims.glb'),
    loadGlb('public/models/apprenti_fp.glb'),
  ]);
  const vm = new Viewmodel(mushy, book);
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.01, 10);

  for (const name of ['Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack']) {
    assert.ok(vm.pageShaders[name], `missing page shader slot for ${name}`);
    assert.ok(vm.pageMaterials[name]?.emissiveNode, `${name} should have TSL emissiveNode`);
  }

  // Assigning custom color & glow textures updates the TSL texture nodes cleanly
  const cTex = new THREE.Texture();
  const gTex = new THREE.Texture();
  vm.setPageTexture('Grimoire_PageL', cTex, gTex);
  assert.equal(vm.pageShaders.Grimoire_PageL.pageTex.value, cTex);
  assert.equal(vm.pageShaders.Grimoire_PageL.glowTex.value, gTex);

  // Open book lights candlelight & shows arcane motes
  vm.openBook();
  for (let i = 0; i < 60; i++) vm.update(cam, 1 / 60, 0, true, false);
  assert.ok(vm.bookLight.intensity > 0.15, `expected warm candlelight > 0.15, got ${vm.bookLight.intensity}`);
  assert.equal(vm.bookFx.visible, true);

  // Forward flip invokes landed callback and animates flip sheen
  let fwdLanded = false;
  let maxSheen = 0;
  vm.flipPage(() => {
    fwdLanded = true;
  });
  for (let i = 0; i < 70; i++) {
    vm.update(cam, 1 / 60, 0, true, false);
    maxSheen = Math.max(maxSheen, vm.uFlipSheen.value);
  }
  assert.equal(fwdLanded, true, 'forward flipPage did not invoke landed callback');
  assert.ok(maxSheen > 0.7, `expected flip sheen peak > 0.7, got ${maxSheen}`);

  // Reverse flip invokes landed callback and restores timeScale = 1
  let revLanded = false;
  vm.flipPage(
    () => {
      revLanded = true;
    },
    { reverse: true }
  );
  for (let i = 0; i < 70; i++) vm.update(cam, 1 / 60, 0, true, false);
  assert.equal(revLanded, true, 'reverse flipPage did not invoke landed callback');
  assert.equal(vm.actions.fp_book_flip.timeScale, 1, 'reverse flip must restore timeScale = 1');

  // Closing book extinguishes candlelight & hides motes
  vm.closeBook();
  for (let i = 0; i < 120; i++) vm.update(cam, 1 / 60, 0, true, false);
  assert.ok(vm.bookLight.intensity < 0.05, `bookLight should fade out on close, got ${vm.bookLight.intensity}`);
  assert.equal(vm.bookFx.visible, false);
});
