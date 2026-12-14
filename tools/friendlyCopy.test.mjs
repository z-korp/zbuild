import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FheHud } from '../src/web3/fheHud.js';
import { SkinRewardCard } from '../src/web3/skins.js';
import { renderBeltSlots, renderPrivateClue, renderSeal } from '../src/ui/hud.js';
import { advanceObjective, initialObjectiveProgress } from '../src/ui/objectiveHint.js';
import { MODES, OPS, STEPS, SEPOLIA } from '../shared/fheTelemetry.js';

const JARGON = /\b(?:Sepolia|KMS|EIP[- ]?712|ciphertext|handles?|relayer|relay|FHEVM|FHE|Web3|NFT|tx|transaction|contract|signature|session key|gas)\b|on[- ]chain/i;
// Test visible copy and tooltips, not internal identifiers such as mode-fhevm or tx URLs.
const playerText = (html) => [html.replace(/<[^>]*>/g, ' '), ...Array.from(html.matchAll(/(?:title|aria-label|placeholder)="([^"]*)"/g), (m) => m[1])].join(' ');
const friendly = (html) => assert.doesNotMatch(playerText(html), JARGON);
const hash = `0x${'a'.repeat(64)}`;
const address = `0x${'b'.repeat(40)}`;
const element = () => {
  const classes = new Set();
  return {
    innerHTML: '', title: '', dataset: {}, addEventListener() {},
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
    },
  };
};

test('every live brew, drink, clue and stone step uses player copy in all room modes', () => {
  for (const mode of MODES) {
    const el = { pill: element(), drawer: element(), status: element() };
    const hud = new FheHud(el);
    friendly(el.pill.innerHTML);
    hud.receive({ t: 'fhe', kind: 'room', mode, chainId: SEPOLIA.chainId, contract: address, handle: hash, tx: hash });
    for (const op of OPS) {
      for (const step of [undefined, ...STEPS]) {
        hud.receive({ t: 'fhe', kind: 'op', id: op, op, stage: 'decrypting', step, handle: hash, tx: hash });
        assert.ok(el.status.classList.contains('on'));
        friendly(el.pill.innerHTML);
        friendly(el.status.innerHTML);
        assert.doesNotMatch(playerText(el.status.innerHTML), /0x[a-f0-9]/i);
        assert.doesNotMatch(el.status.innerHTML, /<a\b/);
      }
      if (op === 'brew') assert.match(el.status.innerHTML, /Brewing secret potion…/);
      if (op === 'drink') assert.match(el.status.innerHTML, /Revealing potion effect…/);
      if (op === 'clue') assert.match(el.status.innerHTML, /Unsealing secret clue…/);
      hud.receive({ t: 'fhe', kind: 'op', id: op, op, stage: 'verified', proof: hash });
      assert.equal(el.status.classList.contains('on'), false);
    }
    if (mode === 'fhevm') {
      assert.match(el.drawer.innerHTML, /ciphertext/);
      assert.match(el.drawer.innerHTML, /KMS proof/);
      assert.ok(el.drawer.innerHTML.includes(`${SEPOLIA.explorer}/tx/${hash}`));
      assert.ok(el.drawer.innerHTML.includes(`${SEPOLIA.explorer}/address/${address}`));
    } else assert.match(el.pill.innerHTML, /Practice round/);
  }
});

test('private notes, clues and the pause seal stay friendly, including their tooltips', () => {
  const el = element();
  for (const state of ['reading', 'stable', 'unstable', 'unreadable']) {
    renderBeltSlots(el, { belt: [1], selected: 0, mine: new Map([[1, 'bluecap+pumpkin']]), notes: new Map([[1, state]]) });
    friendly(el.innerHTML);
  }
  for (const state of ['reading', 'ready', 'unreadable']) {
    for (const sealed of [false, true]) {
      renderPrivateClue(el, { state, sealed, ingredient: 'bluecap', property: 'size', value: -3 });
      friendly(el.innerHTML);
      friendly(el.title);
    }
  }
  for (const seal of ['pending', hash, 'a'.repeat(64)]) {
    renderSeal(el, seal);
    friendly(el.innerHTML);
    friendly(el.title);
    assert.doesNotMatch(el.innerHTML, /<code>/);
  }
});

test('reward progress uses mystery skin copy and retains the end-of-round explorer links', () => {
  for (const mode of ['mock', 'fhevm']) {
    const el = element();
    const card = new SkinRewardCard(el, { wallet: () => ({}), handshake: async () => ({}), send() {}, hasWallet: () => false });
    card.begin({ mode });
    friendly(el.innerHTML);
    card.connectionStatus('offline');
    friendly(el.innerHTML);
    card.connectionStatus('1 player');
    card.unavailable();
    friendly(el.innerHTML);
    card.offer({ mode, roomId: '1', contract: mode === 'fhevm' ? address : null });
    friendly(el.innerHTML);
    if (mode === 'mock') assert.match(el.innerHTML, /previews and cannot be kept/);
    for (const stage of ['minting', 'drawn', 'revealing', 'revealed']) {
      card.update({ stage, tokenId: '1', skin: 'golden', ...(mode === 'fhevm' && { tx: hash }) });
      friendly(el.innerHTML);
      if (mode === 'fhevm') assert.ok(el.innerHTML.includes(`${SEPOLIA.explorer}/tx/${hash}`));
      else assert.doesNotMatch(el.innerHTML, /etherscan/);
    }
  }
});

test('progressive objective hints stay player-friendly throughout the first-potion journey', () => {
  for (const [state, progress] of [
    [{}, {}],
    [{ carried: 1 }, {}],
    [{ cauldron: 2 }, {}],
    [{ brewing: true }, {}],
    [{ availablePotion: true }, {}],
    [{ carried: 1, availablePotion: true }, {}],
    [{ potions: 1, potionReady: false }, {}],
    [{ potions: 1, carried: 1 }, {}],
    [{ potions: 1 }, {}],
    [{}, { drinking: true }],
    [{}, { drank: true }],
    [{ bookOpen: true }, { drank: true }],
    [{ placed: 2 }, {}],
  ]) {
    const { hint } = advanceObjective({ ...initialObjectiveProgress(), ...progress }, { active: true, ...state });
    assert.ok(hint);
    friendly(hint.text);
  }
});

test('reward failures never expose raw relay or wallet errors and still allow retry', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const el = element();
  const card = new SkinRewardCard(el, {
    wallet: () => ({ connect: async () => { throw new Error('EIP-712 signature failed on Sepolia relayer'); } }),
    handshake: async () => ({}), send() {}, hasWallet: () => true,
  });
  card.offer({ mode: 'fhevm', roomId: '1' });
  await card.claim();
  friendly(el.innerHTML);
  assert.match(el.innerHTML, /Please try again/);
  assert.equal(card.state.busy, false);
  card.update({ stage: 'drawn', tokenId: '1' });
  card.update({ stage: 'failed', reason: 'KMS ciphertext relayer timeout' });
  friendly(el.innerHTML);
  assert.match(el.innerHTML, /Try again<\/button>/);
  assert.equal(card.state.stage, 'drawn');
});

test('the mandatory Zama disclaimer is preserved on boot, both menus and in the README', () => {
  const disclaimer = 'This project is not audited, endorsed or operated by Zama. Use at your own risk.';
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal(html.split(disclaimer).length - 1, 3);
  assert.ok(html.includes(`<p class="boot-disclaimer">${disclaimer}</p>`));
  assert.ok(readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes(disclaimer));
});
