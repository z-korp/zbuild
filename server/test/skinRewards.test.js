import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSkinRewards, createMockSkinRewards } from '../skinRewards.js';
import { SKINS } from '../../shared/skins.js';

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
  const reward = await rewards.claim('7', '0xAbC', (s) => stages.push(s.stage));
  assert.deepEqual(reward, { tokenId: '1', skin: SKINS[3].id, mintTx: '0xmint', revealTx: '0xreveal' });
  assert.deepEqual(calls.mint, [[7n, '0xAbC']]);
  assert.equal(calls.decrypt, 3, 'the relayer is asked again until it has the handle');
  assert.deepEqual([...new Set(stages)], ['minting', 'drawn', 'revealing', 'revealed']);
  assert.equal(rewards.contract, '0x5k1n5');
});

test('a winner claiming twice shares one mint; a failed reveal is retried without minting again', async () => {
  const { chain, calls } = fakeChain({ failReveal: 1 });
  const rewards = createSkinRewards({ chain, log: quiet });
  const [a, b] = [rewards.claim('7', '0xabc'), rewards.claim('7', '0xABC')];
  assert.equal(a, b);
  await assert.rejects(a, /reverted/);
  const reward = await rewards.claim('7', '0xabc');
  assert.equal(reward.tokenId, '1');
  assert.equal(calls.mint.length, 1, 'a mined mint is never sent twice');
  assert.equal(calls.reveal, 2);
  await rewards.claim('7', '0xdef');
  await rewards.claim('8', '0xabc');
  assert.equal(calls.mint.length, 3, 'one token per winner per room');
});

test('mock rewards (ZF_DEV): the same stages, no transaction', async () => {
  const rewards = createMockSkinRewards({ delayMs: 0, random: () => 0.99 });
  const stages = [];
  const reward = await rewards.claim('mock-1', '0xabc', (s) => stages.push(s));
  assert.equal(reward.skin, SKINS.at(-1).id);
  assert.equal(rewards.mode, 'mock');
  assert.deepEqual(stages.map((s) => s.stage), ['minting', 'drawn', 'revealing', 'revealed']);
  assert.ok(stages.every((s) => !s.tx));
  assert.equal(await rewards.claim('mock-1', '0xABC'), reward);
});
