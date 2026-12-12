// server/skinOwnership.js: starters free, NFT skins only for a wallet that holds them, one cached
// chain read per wallet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSkinOwnership } from '../skinOwnership.js';
import { SKINS, STARTER_SKINS } from '../../shared/skins.js';

const A = '0x00000000000000000000000000000000000000Aa';
const B = '0x00000000000000000000000000000000000000bB';
const nft = SKINS.findIndex((s) => !s.starter);
const other = SKINS.findIndex((s, i) => i > nft && !s.starter);
const quiet = { warn: () => {} };

test('starters are free; an NFT skin needs a wallet whose ownedSkins mask has its bit', async () => {
  const reads = [];
  const own = createSkinOwnership({
    read: async (w) => (reads.push(w), w === A ? 1n << BigInt(nft) : 0n),
  });
  assert.equal(await own.mayWear(null, STARTER_SKINS[0]), true);
  assert.equal(await own.mayWear(null, SKINS[nft].id), false);
  assert.equal(await own.mayWear(A, SKINS[nft].id), true);
  assert.equal(await own.mayWear(A.toLowerCase(), SKINS[other].id), false);
  assert.equal(await own.mayWear(B, SKINS[nft].id), false);
  assert.equal(await own.mayWear(A, 'nope'), false);
  assert.deepEqual(reads, [A, B], 'one read per wallet, whatever its case');
});

test('the read is cached for ttlMs, then asked again; a failed read owns nothing and is not cached', async () => {
  let t = 0;
  let mask = 0n;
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
  assert.equal(await own.mayWear(A, SKINS[nft].id), false);
  mask = 1n << BigInt(nft); // the player wins the skin
  t = 999;
  assert.equal(await own.mayWear(A, SKINS[nft].id), false, 'still the cached answer');
  t = 1000;
  assert.equal(await own.mayWear(A, SKINS[nft].id), true, 'read again after ttlMs');
  t = 5000;
  fail = true;
  assert.equal(await own.mayWear(A, SKINS[nft].id), false);
  fail = false;
  assert.equal(await own.mayWear(A, SKINS[nft].id), true, 'the failure was not cached');
  assert.equal(reads, 4);
});

test('a skin the relay saw a wallet win is wearable at once, also with no contract', async () => {
  const own = createSkinOwnership({ read: null });
  assert.equal(await own.mayWear(A, SKINS[nft].id), false);
  own.grant(A, SKINS[nft].id);
  assert.equal(await own.mayWear(A.toLowerCase(), SKINS[nft].id), true);
  assert.equal(await own.mayWear(B, SKINS[nft].id), false);
  assert.equal(await own.mayWear(null, STARTER_SKINS.at(-1)), true);
});
