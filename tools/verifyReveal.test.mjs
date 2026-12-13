// src/web3/verifyReveal.js against a fake Sepolia client: each lie of a relay is caught.
// Run with --experimental-strip-types (it imports contracts/src/blindBrewGrimoire.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import GRIMOIRE_ABI from '../contracts/abi/BlindBrewGrimoire.json' with { type: 'json' };
import { GRIMOIRE_CONTRACT } from '../shared/contract.js';
import { effectOf } from '../shared/grimoire.js';
import { revealedTable, toGameSums } from '../contracts/src/blindBrewGrimoire.ts';
import { FRESH_ROOM_S, verifyChainReveal } from '../src/web3/verifyReveal.js';

const address = GRIMOIRE_CONTRACT.address;
const createTx = `0x${'c'.repeat(64)}`;
const h = (i) => `0x${i.toString(16).padStart(64, '0')}`;
const tableHandles = Array.from({ length: 8 }, (_, i) => h(i + 1));
const table = [0x1234, 0x2345, 0x3456, 0x0567, 0x1678, 0x2789, 0x389a, 0x09ab];
const CREATED_AT = 1_800_000_000; // createRoom block timestamp (s)
const sums = { 1: { size: 2, gravity: -1, speed: 1, backfire: false }, 2: { size: 0, gravity: 0, speed: 0, backfire: true } };
const seenEffect = (id) => ({ ...effectOf(toGameSums(sums[id])), chain: { potion: String(id) } });

/**
 * A Sepolia where room 7 was created by `createTx`, potions 1 and 2 drunk with `sums`, `stones`
 * opened (won at 3) and revealed with `table`. `preplayed` adds a potion 9 drunk before them.
 */
function fakeClient({ state = 3, handles = tableHandles, stones = 3, preplayed = false } = {}) {
  const log = {
    address,
    topics: encodeEventTopics({ abi: GRIMOIRE_ABI, eventName: 'RoomCreated', args: { roomId: 7n, host: GRIMOIRE_CONTRACT.deployer } }),
    data: encodeAbiParameters([{ type: 'bytes32[8]' }], [tableHandles]),
    blockNumber: 1n, logIndex: 0, transactionIndex: 0, transactionHash: createTx, blockHash: h(9), removed: false,
  };
  const at = (blockNumber, args) => ({ blockNumber: BigInt(blockNumber), logIndex: 0, args: { roomId: 7n, ...args } });
  const drinks = [...(preplayed ? [9] : []), 1, 2];
  const events = {
    DrinkRequested: drinks.map((id, i) => at(2 + i, { potionId: BigInt(id) })),
    PotionDrunk: drinks.map((id, i) => at(3 + i, { potionId: BigInt(id), ...(sums[id] ?? sums[1]) })),
    StoneOpened: Array.from({ length: stones }, (_, s) => at(10 + s, { stone: s, potionId: 1n })),
    RoomWon: stones === 3 ? [at(12, {})] : [],
  };
  const reads = { roomInfo: [GRIMOIRE_CONTRACT.deployer, BigInt(CREATED_AT), state, 2, (1 << stones) - 1, stones === 3], revealHandles: handles, revealedGrimoire: table };
  return {
    getBlockNumber: async () => 20n,
    getTransactionReceipt: async ({ hash }) => ({ status: 'success', blockNumber: 1n, logs: hash === createTx ? [log] : [] }),
    readContract: async ({ functionName, args }) => {
      assert.equal(args[0], 7n);
      return reads[functionName];
    },
    getContractEvents: async ({ eventName, args, fromBlock }) => {
      assert.equal(args.roomId, 7n);
      assert.equal(fromBlock, 1n);
      return events[eventName];
    },
  };
}
const fast = { tries: 2, delayMs: 0 };
const end = (over = {}) => ({ t: 'victory', stones: 3, reveal: { ...revealedTable(table), chain: { contract: address, roomId: '7', createTx } }, ...over });
const seen = (over = {}) => ({ sealAt: (CREATED_AT + 20) * 1000, fromStart: true, drinks: [1, 2].map((id) => ({ potionId: String(id), effect: seenEffect(id) })), ...over });

test('round check: the honest round passes, with its effects and stones counted', async () => {
  assert.deepEqual(await verifyChainReveal(end(), createTx, seen(), fakeClient(), fast), { ok: true, effects: 2, stones: 3, won: true });
});

test('round check: a forged table, another room, a swapped seal or contract, an unrevealed room fail', async () => {
  const forged = end();
  forged.reveal.table[0].size += 1;
  const lies = [
    [forged, createTx, fakeClient(), /differs from the one decrypted/],
    [end({ reveal: { ...end().reveal, chain: { ...end().reveal.chain, roomId: '8' } } }), createTx, fakeClient(), /did not create this room/],
    [end(), `0x${'d'.repeat(64)}`, fakeClient(), /not the room sealed/],
    [end({ reveal: { ...end().reveal, chain: { ...end().reveal.chain, contract: h(5).slice(0, 42) } } }), createTx, fakeClient(), /not the deployed/],
    [end(), createTx, fakeClient({ state: 2 }), /not revealed on chain/],
    [end(), createTx, fakeClient({ handles: [...tableHandles.slice(1), h(99)] }), /no longer holds the ciphertexts/],
  ];
  for (const [r, sealSeen, client, reason] of lies) {
    const out = await verifyChainReveal(r, sealSeen, seen(), client, { tries: 2, delayMs: 0 });
    assert.equal(out.ok, false);
    assert.match(out.reason, reason);
  }
});

test('round check: an RPC a block behind the relay is read again until the room shows Revealed', async () => {
  const client = fakeClient();
  const readContract = client.readContract;
  let behind = 2;
  client.readContract = async (q) => {
    const out = await readContract(q);
    return q.functionName === 'roomInfo' && behind-- > 0 ? [...out.slice(0, 2), 2, ...out.slice(3)] : out;
  };
  assert.deepEqual(await verifyChainReveal(end(), createTx, seen(), client, { tries: 3, delayMs: 0 }), { ok: true, effects: 2, stones: 3, won: true });
});

test('round check: a load-balanced RPC with one node a block behind never mixes two blocks in one verdict', async () => {
  // Node A is at block 20, where finalizeReveal landed; node B is still at 19, where the room is
  // Decrypting and its revealedGrimoire reads zeros. Requests alternate between the two nodes.
  // Unpinned, roomInfo could come from A (Revealed) and revealedGrimoire from B (zeros): a false red.
  // B catches up after its first dozen answers.
  const honest = fakeClient();
  let calls = 0;
  const node = () => (calls++ % 2 === 0 || calls > 24 ? 20n : 19n);
  const at = (head, block = head) => {
    if (block > head) throw new Error(`header not found (block ${block}, node at ${head})`);
    return block >= 20n;
  };
  const client = {
    ...honest,
    getBlockNumber: async () => node(),
    readContract: async (q) => {
      const revealed = at(node(), q.blockNumber);
      const out = await honest.readContract(q);
      if (revealed) return out;
      if (q.functionName === 'roomInfo') return [...out.slice(0, 2), 2, ...out.slice(3)];
      if (q.functionName === 'revealedGrimoire') return out.map(() => 0);
      return out;
    },
    getContractEvents: async (q) => {
      assert.notEqual(q.toBlock, 'latest');
      at(node(), q.toBlock);
      return honest.getContractEvents(q);
    },
  };
  assert.deepEqual(await verifyChainReveal(end(), createTx, seen(), client, { tries: 10, delayMs: 0 }), { ok: true, effects: 2, stones: 3, won: true });
});

test('round check: an effect other than the proven one, or never proven, fails', async () => {
  const wrong = seen();
  wrong.drinks[0].effect = { ...wrong.drinks[0].effect, scale: wrong.drinks[0].effect.scale + 0.5 };
  assert.match((await verifyChainReveal(end(), createTx, wrong, fakeClient(), fast)).reason, /potion 1's effect differs/);
  const unproven = seen({ drinks: [...seen().drinks, { potionId: '5', effect: seenEffect(1) }] });
  assert.match((await verifyChainReveal(end(), createTx, unproven, fakeClient(), fast)).reason, /potion 5's effect was never proven/);
});

test('round check: stones or a victory the contract never recorded fail', async () => {
  assert.match((await verifyChainReveal(end(), createTx, seen(), fakeClient({ stones: 2 }), fast)).reason, /3 stone\(s\) shown, 2 opened on chain/);
  assert.match((await verifyChainReveal(end({ stones: 2 }), createTx, seen(), fakeClient({ stones: 2 }), fast)).reason, /never recorded \(no RoomWon\)/);
  assert.equal((await verifyChainReveal(end({ t: 'midnight', stones: 2 }), createTx, seen(), fakeClient({ stones: 2 }), fast)).ok, true);
});

test('round check: a stale room, or one played before the round, fails for a player there from the start', async () => {
  const late = seen({ sealAt: (CREATED_AT + FRESH_ROOM_S + 60) * 1000 });
  assert.match((await verifyChainReveal(end(), createTx, late, fakeClient(), fast)).reason, /created \d+ s before this round started/);
  assert.match((await verifyChainReveal(end(), createTx, seen(), fakeClient({ preplayed: true }), fast)).reason, /1 potion\(s\) were drunk in this room before/);
  // Someone who joined mid-round cannot tell: they missed the first drinks
  assert.equal((await verifyChainReveal(end(), createTx, { ...late, fromStart: false }, fakeClient({ preplayed: true }), fast)).ok, true);
});
