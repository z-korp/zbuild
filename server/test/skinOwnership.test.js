// server/skinOwnership.js: every valid skin is unlocked to wear; `owns` tracks MushySkins NFT
// ownership with one cached chain read per wallet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSkinOwnership, skinRequests } from '../skinOwnership.js';
import { SKINS } from '../../shared/skins.js';

const A = '0x00000000000000000000000000000000000000Aa';
const B = '0x00000000000000000000000000000000000000bB';
const nft = 10; // galaxy
const other = SKINS.length - 1; // starknet
const quiet = { warn: () => {} };

test('mayWear allows every valid skin for guests and wallets alike, and rejects unknown ids', async () => {
  const reads = [];
  const own = createSkinOwnership({
    read: async (w) => (reads.push(w), 0n),
  });
  for (const s of SKINS) {
    assert.equal(await own.mayWear(null, s.id), true, `guest may wear ${s.id}`);
    assert.equal(await own.mayWear(A, s.id), true, `wallet may wear ${s.id}`);
  }
  assert.equal(await own.mayWear(null, 'nope'), false);
  assert.equal(await own.mayWear(A, ''), false);
  assert.equal(await own.mayWear(A, undefined), false);
  assert.deepEqual(reads, [], 'wearing a skin never needs a chain read');
});

test('owns reads ownedSkins once per wallet, caches for ttlMs, and does not cache failures', async () => {
  let t = 0;
  let mask = 1n << BigInt(nft);
  let fail = false;
  let reads = 0;
  const own = createSkinOwnership({
    read: async () => {
      reads++;
      if (fail) throw new Error('rpc down');
      return mask;
    },
    ttlMs: 1000,
    now: () => t,
    log: quiet,
  });
  assert.equal(await own.owns(null, SKINS[nft].id), false);
  assert.equal(await own.owns(A, SKINS[nft].id), true);
  assert.equal(await own.owns(A.toLowerCase(), SKINS[other].id), false);
  assert.equal(await own.owns(A, 'nope'), false);
  assert.equal(reads, 1, 'one cached read per wallet, whatever its case');

  mask = (1n << BigInt(nft)) | (1n << BigInt(other));
  t = 999;
  assert.equal(await own.owns(A, SKINS[other].id), false, 'still the cached answer');
  t = 1000;
  assert.equal(await own.owns(A, SKINS[other].id), true, 'read again after ttlMs');
  t = 5000;
  fail = true;
  assert.equal(await own.owns(A, SKINS[other].id), false);
  fail = false;
  assert.equal(await own.owns(A, SKINS[other].id), true, 'the failure was not cached');
  assert.equal(reads, 4);
});

test('grant marks a freshly won skin as owned at once, also with no contract', async () => {
  const own = createSkinOwnership({ read: null });
  assert.equal(await own.owns(A, SKINS[nft].id), false);
  own.grant(A, SKINS[nft].id);
  assert.equal(await own.owns(A.toLowerCase(), SKINS[nft].id), true);
  assert.equal(await own.owns(B, SKINS[nft].id), false);
});

test('skinRequests: accepts any valid skin, rejects invalid ones, latest pick wins', async () => {
  let release;
  const slowWallet = new Promise((r) => (release = r));
  const own = createSkinOwnership({ read: null });
  const want = skinRequests(own);
  const firstPick = want(SKINS[nft].id, slowWallet);
  const secondPick = want(SKINS[other].id, Promise.resolve(null));
  assert.equal(await secondPick, SKINS[other].id);
  release(A);
  assert.equal(await firstPick, null, 'overtaken by the later pick');
  assert.equal(await want(SKINS[nft].id, Promise.resolve(null)), SKINS[nft].id);
  assert.equal(await want('nope', Promise.resolve(A)), null);
});
