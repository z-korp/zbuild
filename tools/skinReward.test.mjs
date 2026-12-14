import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SkinRewardCard } from '../src/web3/skins.js';

const OWNER = '0x00000000000000000000000000000000000000A1';
const OFFER = { mode: 'fhevm', roomId: '42', contract: '0x00000000000000000000000000000000000005c1' };
const MINT = `0x${'a'.repeat(64)}`;
const REVEAL = `0x${'b'.repeat(64)}`;

function fixture({ connected = false, hasWallet = true, send = () => true, connect } = {}) {
  const classes = new Set();
  const el = {
    innerHTML: '', addEventListener() {},
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      toggle: (n, on) => on ? classes.add(n) : classes.delete(n),
    },
  };
  const wallet = {
    address: '0x00000000000000000000000000000000000000b2',
    owner: connected ? OWNER : null,
    async connect() { if (connect) await connect(); this.owner = OWNER; },
  };
  const sent = [];
  const card = new SkinRewardCard(el, {
    wallet: () => wallet, hasWallet: () => hasWallet,
    handshake: async () => ({ room: 'game-room' }),
    send: (msg) => { sent.push(msg); return send(msg); },
  });
  return { card, el, classes, sent, wallet };
}

test('only an eligible victory starts the prominent wait, before the claim offer arrives', () => {
  const { card, el, classes } = fixture();
  for (const reward of [null, undefined, { mode: 'local' }]) card.begin(reward);
  assert.equal(card.state, null);
  assert.equal(el.innerHTML, '');
  card.begin({ mode: 'fhevm' });
  assert.ok(classes.has('is-pending'));
  assert.match(el.innerHTML, /Wait for your mystery skin/);
  assert.match(el.innerHTML, /aria-current="step">Confirming your escape/);
  assert.match(el.innerHTML, /Keep this page open/);
  assert.match(el.innerHTML, /10–25 seconds/);
  assert.doesNotMatch(el.innerHTML, /data-action="claim"|Sent to/);
  card.unavailable();
  assert.match(el.innerHTML, /Skin reward unavailable/);
  assert.ok(!classes.has('is-pending'));
  card.newRound();
  assert.equal(card.state, null);
});

test('session player must connect before mint; each chain stage advances to a revealed delivery', async () => {
  const { card, el, classes, sent } = fixture();
  card.begin({ mode: 'fhevm' });
  card.offer(OFFER);
  assert.match(el.innerHTML, /Connect wallet to claim skin/);
  assert.ok(!classes.has('is-pending'));
  await card.claim();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].t, 'claimSkin');
  assert.equal(card.state.stage, 'minting');
  assert.match(el.innerHTML, /aria-current="step">Drawing your mystery skin/);
  assert.doesNotMatch(el.innerHTML, /Sent to your wallet/);
  await card.claim();
  assert.equal(sent.length, 1, 'double-clicks do not mint twice');
  card.update({ stage: 'minting', tx: MINT, owner: OWNER, roomId: '42' });
  assert.match(el.innerHTML, new RegExp(`/tx/${MINT}`));
  card.update({ stage: 'drawn', tx: MINT, tokenId: '7' });
  assert.match(el.innerHTML, /aria-current="step">Unwrapping your mystery skin/);
  card.update({ stage: 'revealing', tx: REVEAL });
  card.update({ stage: 'revealed', skin: 'galaxy', tokenId: '7', tx: REVEAL });
  assert.match(el.innerHTML, /Reward Unlocked/);
  assert.match(el.innerHTML, /Galaxy/);
  assert.match(el.innerHTML, /thumbs\/galaxy.webp/);
  assert.match(el.innerHTML, /etherscan.io\/nft\/.*\/7/);
  assert.match(el.innerHTML, /Sent to your wallet/);
  assert.match(el.innerHTML, /No further claim needed/);
  assert.doesNotMatch(el.innerHTML, /Wait for your|reward-spinner|data-action="claim"/);
  assert.ok(classes.has('is-revealed'));
  assert.ok(!classes.has('is-pending'));
  card.offer(OFFER);
  assert.equal(card.state.stage, 'revealed', 'duplicate offers keep the completed reward');
  await card.claim();
  assert.equal(sent.length, 1, 'completed rewards cannot be claimed again');
});

test('connected and manual wallet recipients are explicit and a manual recipient survives retry', async () => {
  const connected = fixture({ connected: true });
  connected.card.offer(OFFER);
  assert.match(connected.el.innerHTML, /Claim skin to your wallet/);
  const manual = fixture({ hasWallet: false });
  manual.card.offer(OFFER);
  assert.match(manual.el.innerHTML, /manual-claim/);
  await manual.card.claim('bad-address');
  assert.equal(manual.sent.length, 0);
  assert.match(manual.el.innerHTML, /valid wallet address starting with 0x/);
  await manual.card.claim(OWNER);
  assert.equal(manual.sent[0].to.toLowerCase(), OWNER.toLowerCase());
  manual.card.update({ stage: 'drawn', tokenId: '8', tx: MINT });
  manual.card.update({ stage: 'failed', reason: 'KMS temporarily unavailable' });
  assert.equal(manual.card.state.tokenId, '8');
  assert.equal(manual.card.state.mintTx, MINT);
  assert.match(manual.el.innerHTML, /Try again/);
  assert.ok(!manual.classes.has('is-pending'));
  await manual.card.claim(manual.card.state.manualTo);
  assert.equal(manual.sent[1].to.toLowerCase(), OWNER.toLowerCase());
  assert.equal(manual.card.state.stage, 'drawn');
});

test('declined wallet, lost connection and server failure leave an actionable, honest state', async () => {
  const declined = fixture({ connect: async () => { throw Object.assign(new Error('no'), { code: 4001 }); } });
  declined.card.offer(OFFER);
  await declined.card.claim();
  assert.match(declined.el.innerHTML, /Claim cancelled/);
  assert.equal(declined.card.expectingPrompt, false);
  assert.equal(declined.card.state.busy, false);
  const offline = fixture({ connected: true, send: () => false });
  offline.card.offer(OFFER);
  await offline.card.claim();
  assert.equal(offline.card.state.stage, 'offer');
  assert.match(offline.el.innerHTML, /Connection lost/);
  offline.card.connectionStatus('offline');
  assert.match(offline.el.innerHTML, /Reward updates are paused/);
  offline.card.connectionStatus('2 players');
  assert.doesNotMatch(offline.el.innerHTML, /Reward updates are paused/);
  offline.card.update({ stage: 'failed', reason: '<bad>' });
  assert.match(offline.el.innerHTML, /Your reward could not be collected/);
  assert.doesNotMatch(offline.el.innerHTML, /bad|&#60;/);
});

test('an in-flight mint survives play again and ignores late messages for another room', async () => {
  const { card, el } = fixture({ connected: true });
  card.offer(OFFER);
  await card.claim();
  card.newRound();
  assert.equal(card.state.stage, 'minting');
  card.update({ roomId: 'old-room', stage: 'revealed', skin: 'swamp' });
  assert.equal(card.state.stage, 'minting');
  card.update({ roomId: '42', stage: 'revealed', skin: 'galaxy' });
  assert.match(el.innerHTML, /Reward Unlocked/);
  card.newRound();
  assert.equal(card.state, null);
});

test('mock rewards never claim that a real NFT, FHEVM draw or KMS proof is in progress', async () => {
  const { card, el } = fixture({ connected: true });
  card.begin({ mode: 'mock' });
  assert.match(el.innerHTML, /practice skin preview/);
  assert.doesNotMatch(el.innerHTML, /Wait for your|on Sepolia|Zama FHEVM|KMS proof/);
  card.offer({ mode: 'mock', roomId: 'mock-1' });
  await card.claim();
  assert.doesNotMatch(el.innerHTML, /Wait for your|on Sepolia|Zama FHEVM|KMS proof/);
  card.update({ stage: 'revealed', tokenId: '1', skin: 'galaxy' });
  assert.match(el.innerHTML, /This skin cannot be kept/);
  assert.doesNotMatch(el.innerHTML, /Sent to your wallet|etherscan/);
});
