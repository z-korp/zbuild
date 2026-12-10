// src/web3/verifyReveal.js against a fake Sepolia client: each lie of a relay is caught.
// Run with --experimental-strip-types (it imports contracts/src/blindBrewGrimoire.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import GRIMOIRE_ABI from '../contracts/abi/BlindBrewGrimoire.json' with { type: 'json' };
import { GRIMOIRE_CONTRACT } from '../shared/contract.js';
import { revealedTable } from '../contracts/src/blindBrewGrimoire.ts';
import { verifyChainReveal } from '../src/web3/verifyReveal.js';

const address = GRIMOIRE_CONTRACT.address;
const createTx = `0x${'c'.repeat(64)}`;
const h = (i) => `0x${i.toString(16).padStart(64, '0')}`;
const tableHandles = Array.from({ length: 8 }, (_, i) => h(i + 1));
const table = [0x1234, 0x2345, 0x3456, 0x0567, 0x1678, 0x2789, 0x389a, 0x09ab];

/** A Sepolia where room 7 was created by `createTx` and revealed with `table`. */
function fakeClient({ state = 3, handles = tableHandles } = {}) {
  const log = {
    address,
    topics: encodeEventTopics({ abi: GRIMOIRE_ABI, eventName: 'RoomCreated', args: { roomId: 7n, host: GRIMOIRE_CONTRACT.deployer } }),
    data: encodeAbiParameters([{ type: 'bytes32[8]' }], [tableHandles]),
    blockNumber: 1n, logIndex: 0, transactionIndex: 0, transactionHash: createTx, blockHash: h(9), removed: false,
  };
  const reads = { roomInfo: [GRIMOIRE_CONTRACT.deployer, 0n, state, 0], revealHandles: handles, revealedGrimoire: table };
  return {
    getTransactionReceipt: async ({ hash }) => ({ status: 'success', logs: hash === createTx ? [log] : [] }),
    readContract: async ({ functionName, args }) => {
      assert.equal(args[0], 7n);
      return reads[functionName];
    },
  };
}
const reveal = () => ({ ...revealedTable(table), chain: { contract: address, roomId: '7', createTx } });

test('reveal check: the honest reveal passes', async () => {
  assert.deepEqual(await verifyChainReveal(reveal(), createTx, fakeClient()), { ok: true });
});

test('reveal check: a forged table, another room, a swapped seal or contract, an unrevealed room fail', async () => {
  const forged = reveal();
  forged.table[0].size += 1;
  const lies = [
    [forged, createTx, fakeClient(), /differs from the one decrypted/],
    [{ ...reveal(), chain: { ...reveal().chain, roomId: '8' } }, createTx, fakeClient(), /did not create this room/],
    [reveal(), `0x${'d'.repeat(64)}`, fakeClient(), /not the room sealed/],
    [{ ...reveal(), chain: { ...reveal().chain, contract: h(5).slice(0, 42) } }, createTx, fakeClient(), /not the deployed/],
    [reveal(), createTx, fakeClient({ state: 2 }), /not revealed on chain/],
    [reveal(), createTx, fakeClient({ handles: [...tableHandles.slice(1), h(99)] }), /no longer holds the ciphertexts/],
  ];
  for (const [r, seen, client, reason] of lies) {
    const out = await verifyChainReveal(r, seen, client);
    assert.equal(out.ok, false);
    assert.match(out.reason, reason);
  }
});

test('reveal check: stone locks other than the public rule fail', async () => {
  const r = reveal();
  r.locks = r.locks.map((l, i) => ({ ...l, goal: r.locks[(i + 1) % r.locks.length].goal }));
  const out = await verifyChainReveal(r, createTx, fakeClient());
  assert.equal(out.ok, false);
  assert.match(out.reason, /differs from the one decrypted/);
});
