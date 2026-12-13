// src/web3/skins.js: the owned-skins mask read from MushySkins, against a fake chain read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readOwnedSkins } from '../src/web3/skins.js';
import { SKINS, STARTER_SKINS, skinTextureUrl, skinThumbUrl } from '../shared/skins.js';

const OWNER = '0x00000000000000000000000000000000000000a1';
const CONTRACT = '0x00000000000000000000000000000000000005c1';

test('ownedSkins bit i is skin i of shared/skins.js', async () => {
  const calls = [];
  const read = async (args) => {
    calls.push(args);
    return (1n << 0n) | (1n << 3n) | (1n << BigInt(SKINS.length - 1));
  };
  const owned = await readOwnedSkins(OWNER, { contract: CONTRACT, read });
  assert.deepEqual([...owned].sort(), [SKINS[0].id, SKINS[3].id, SKINS.at(-1).id].sort());
  assert.equal(calls[0].functionName, 'ownedSkins');
  assert.deepEqual(calls[0].args, [OWNER]);
  assert.equal(calls[0].address, CONTRACT);
});

test('no contract, no owner or a failing chain: nothing owned, no throw', async () => {
  const read = async () => {
    throw new Error('rpc down');
  };
  assert.equal((await readOwnedSkins(OWNER, { contract: null, read })).size, 0);
  assert.equal((await readOwnedSkins(null, { contract: CONTRACT, read })).size, 0);
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await readOwnedSkins(OWNER, { contract: CONTRACT, read })).size, 0);
  } finally {
    console.warn = warn;
  }
});

test('shared/skins.js lists the Blender manifest skins, each with its texture, thumbnail and NFT image', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const manifest = JSON.parse(readFileSync('public/models/skins/manifest.json', 'utf8'));
  assert.deepEqual(
    SKINS.map((s) => s.id),
    manifest.map((m) => m.id),
  );
  for (const [i, s] of SKINS.entries()) {
    assert.equal(s.name, manifest[i].name);
    assert.equal(skinTextureUrl(s.id), `/models/skins/${manifest[i].file}`);
    for (const url of [skinTextureUrl(s.id), skinThumbUrl(s.id), `/models/skins/nft/${i}.webp`]) assert.ok(existsSync(`public${url}`), url);
  }
  assert.ok(existsSync('public/models/skins/nft/unrevealed.webp'));
  assert.deepEqual(
    STARTER_SKINS,
    SKINS.map((s) => s.id),
    'all painted skins are unlocked from the start',
  );
});
