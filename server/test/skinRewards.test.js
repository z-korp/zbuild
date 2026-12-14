import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSkinRewards, createMockSkinRewards, victorySkinReward } from '../skinRewards.js';
import { SKINS } from '../../shared/skins.js';

test('victory only announces NFT waiting when the round can actually earn a reward', () => {
  assert.equal(victorySkinReward(null, {}), null);
  assert.equal(victorySkinReward({ mode: 'fhevm' }, {}), null, 'local fallback has no RoomWon');
  assert.deepEqual(victorySkinReward({ mode: 'fhevm' }, { wonRoom() {} }), { mode: 'fhevm', stage: 'confirming' });
  assert.deepEqual(victorySkinReward({ mode: 'mock' }, {}), { mode: 'mock', stage: 'confirming' });
});

/** A stand-in for sepoliaChain's MushySkins side: mints, decrypts and reveals, counting calls. */
function fakeChain({ skin = 3, failReveal = 0, failDecrypt = 0 } = {}) {
  const calls = { mint: [], decrypt: 0, reveal: 0 };
  const chain = {
    chainId: 11155111,
    retryPolicy: () => ({ retry: true, delayMs: 0 }),
    async publicDecrypt(handles) {
      calls.decrypt++;
      if (failDecrypt-- > 0) throw new Error('relayer has not seen the block');
      return { abiEncodedClearValues: `clear(${handles[0]})`, decryptionProof: '0xproof' };
    },
    skins: {
      address: '0x5k1n5',
      describeError: (err) => err.message,
      async mintSkin(roomId, to, progress) {
        calls.mint.push([roomId, to]);
        progress?.({ tx: '0xmint' });
        return { tokenId: BigInt(calls.mint.length), handle: `0xh${calls.mint.length}`, txHash: '0xmint' };
      },
      async revealSkin(tokenId, decrypted) {
        calls.reveal++;
        if (failReveal-- > 0) throw new Error('reverted');
        assert.equal(decrypted.abiEncodedClearValues, `clear(0xh${tokenId})`);
        return { skin, txHash: '0xreveal' };
      },
    },
  };
  return { chain, calls };
}

const quiet = { info() {}, error() {} };

test('a claim mints to the winner, decrypts the draw and reveals it, with every stage reported', async () => {
  const { chain, calls } = fakeChain({ failDecrypt: 2 });
  const rewards = createSkinRewards({ chain, log: quiet });
  const stages = [];
  const reward = await rewards.claim('7', 'p1', '0xAbC', (s) => stages.push(s.stage));
  assert.deepEqual(reward, { owner: '0xAbC', tokenId: '1', skin: SKINS[3].id, mintTx: '0xmint', revealTx: '0xreveal' });
  assert.deepEqual(calls.mint, [[7n, '0xAbC']]);
  assert.equal(calls.decrypt, 3, 'the relayer is asked again until it has the handle');
  assert.deepEqual([...new Set(stages)], ['minting', 'drawn', 'revealing', 'revealed']);
  assert.equal(rewards.contract, '0x5k1n5');
});

test('a winner claiming twice shares one mint; a failed reveal is retried without minting again', async () => {
  const { chain, calls } = fakeChain({ failReveal: 1 });
  const rewards = createSkinRewards({ chain, log: quiet });
  const [a, b] = [rewards.claim('7', 'p1', '0xabc'), rewards.claim('7', 'p1', '0xabc')];
  assert.equal(a, b);
  await assert.rejects(a, /reverted/);
  const reward = await rewards.claim('7', 'p1', '0xabc');
  assert.equal(reward.tokenId, '1');
  assert.equal(calls.mint.length, 1, 'a mined mint is never sent twice');
  assert.equal(calls.reveal, 2);
  await rewards.claim('7', 'p2', '0xdef');
  await rewards.claim('8', 'p1', '0xabc');
  assert.equal(calls.mint.length, 3, 'one token per winner per room');
});

test('one claim per player: other wallets named by the same player get the first token, no new mint', async () => {
  const { chain, calls } = fakeChain();
  const rewards = createSkinRewards({ chain, log: quiet });
  const first = await rewards.claim('7', 'p1', '0xaaa');
  const owners = [];
  const stages = [];
  const again = await rewards.claim('7', 'p1', '0xbbb', (s) => (owners.push(s.owner), stages.push(s)));
  await rewards.claim('7', 'p1', '0xccc');
  assert.deepEqual(calls.mint, [[7n, '0xaaa']], 'a second wallet would take a teammate\'s place (RoomFull)');
  assert.equal(calls.decrypt, 1, 'an already revealed token is cached and never decrypted again');
  assert.equal(calls.reveal, 1, 'an already revealed token is never submitted to revealSkin again');
  assert.equal(again.owner, '0xaaa');
  assert.equal(again.tokenId, first.tokenId);
  assert.equal(again.revealTx, '0xreveal', 'cached reveal preserves revealTx');
  assert.ok(owners.every((o) => o === '0xaaa'), 'the card is told the wallet that holds the token');
  assert.deepEqual(stages.map((s) => s.stage), ['drawn', 'revealed']);
  assert.deepEqual(
    rewards.stateOf('7', 'p1').map((s) => s.stage),
    ['drawn', 'revealed'],
  );
});

test('a second listener joining mid-claim hears the current stage and all remaining stages', async () => {
  const { chain } = fakeChain();
  let releaseDecrypt;
  chain.publicDecrypt = async (handles) => {
    await new Promise((r) => (releaseDecrypt = r));
    return { abiEncodedClearValues: `clear(${handles[0]})`, decryptionProof: '0xproof' };
  };
  const rewards = createSkinRewards({ chain, log: quiet });
  const firstStages = [];
  const secondStages = [];
  const p1 = rewards.claim('9', 'p1', '0xaaa', (s) => firstStages.push(s.stage));
  // Wait until mintSkin resolved and decrypt is paused
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(rewards.stateOf('9', 'p1').map((s) => s.stage), ['drawn']);
  const p2 = rewards.claim('9', 'p1', '0xaaa', (s) => secondStages.push(s.stage));
  assert.equal(p1, p2);
  releaseDecrypt();
  await p1;
  assert.deepEqual(secondStages, ['drawn', 'revealing', 'revealed']);
});

test('a mint sent but not confirmed binds the wallet: the retry never mints to another one', async () => {
  const { chain, calls } = fakeChain();
  const mint = chain.skins.mintSkin;
  let fail = true;
  chain.skins.mintSkin = async (roomId, to, progress) => {
    progress?.({ tx: '0xsent' });
    if (fail) throw ((fail = false), new Error('receipt timeout'));
    return mint(roomId, to, progress);
  };
  const rewards = createSkinRewards({ chain, log: quiet });
  await assert.rejects(rewards.claim('7', 'p1', '0xaaa'), /timeout/);
  const reward = await rewards.claim('7', 'p1', '0xbbb');
  assert.equal(reward.owner, '0xaaa');
  assert.deepEqual(calls.mint, [[7n, '0xaaa']]);
});

test('mock rewards (ZF_DEV): the same stages, no transaction', async () => {
  const rewards = createMockSkinRewards({ delayMs: 0, random: () => 0.99 });
  const stages = [];
  const reward = await rewards.claim('mock-1', 'p1', '0xabc', (s) => stages.push(s));
  assert.equal(reward.skin, SKINS.at(-1).id);
  assert.equal(rewards.mode, 'mock');
  assert.deepEqual(stages.map((s) => s.stage), ['minting', 'drawn', 'revealing', 'revealed']);
  assert.ok(stages.every((s) => !s.tx));
  assert.equal(await rewards.claim('mock-1', 'p1', '0xdef'), reward, 'one claim per player');
});
