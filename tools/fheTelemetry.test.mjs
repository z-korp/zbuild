import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, reduce, emptyTelemetry, txUrl, addressUrl, isPending, MAX_OPS, SEPOLIA } from '../shared/fheTelemetry.js';

const H = (c) => `0x${c.repeat(64)}`;

test('normalize keeps only the public telemetry fields', () => {
  const ev = normalize({ t: 'fhe', kind: 'op', id: 'b1', op: 'brew', stage: 'pending', handle: H('a'), recipe: ['bluecap'], sums: { size: 3 }, by: 'Ada' });
  assert.deepEqual(ev, { kind: 'op', id: 'b1', op: 'brew', stage: 'pending', by: 'Ada', handle: H('a') });
});

test('normalize refuses malformed telemetry', () => {
  assert.equal(normalize({ t: 'lab' }), null);
  assert.equal(normalize({ t: 'fhe', kind: 'op', id: 'x', op: 'steal', stage: 'pending' }), null);
  assert.equal(normalize({ t: 'fhe', kind: 'room', mode: 'mainnet' }), null);
  assert.equal(normalize({ t: 'fhe', kind: 'op', id: 'x', op: 'drink', stage: 'verified', handle: 'not-a-hash' }).handle, undefined);
});

test('reconnecting to an existing Sepolia room initializes empty telemetry', () => {
  const state = emptyTelemetry();
  const room = {
    kind: 'room',
    mode: 'fhevm',
    chainId: 11155111,
    roomId: '9',
    contract: '0xB86CE16D938CD04c979E38c34630595A034dAC15',
  };
  assert.deepEqual(reduce(state, room), { room, ops: [] });
  assert.deepEqual(state, emptyTelemetry(), 'the input state is not changed');
});

test('reduce merges stages of one operation, newest first, and a room starts over', () => {
  let s = emptyTelemetry();
  s = reduce(s, normalize({ t: 'fhe', kind: 'room', mode: 'fhevm', chainId: SEPOLIA.chainId, tx: H('1') }), 0);
  s = reduce(s, normalize({ t: 'fhe', kind: 'op', id: 'b1', op: 'brew', stage: 'pending', handle: H('a'), tx: H('b') }), 1);
  s = reduce(s, normalize({ t: 'fhe', kind: 'op', id: 'd1', op: 'drink', stage: 'decrypting' }), 2);
  s = reduce(s, normalize({ t: 'fhe', kind: 'op', id: 'b1', op: 'brew', stage: 'sealed' }), 3);
  assert.deepEqual(s.ops.map((o) => o.id), ['b1', 'd1']);
  assert.equal(s.ops[0].handle, H('a'), 'handle kept from the earlier stage');
  assert.equal(s.ops[0].started, 1);
  assert.deepEqual(s.ops.filter(isPending).map((o) => o.id), ['d1']);
  s = reduce(s, normalize({ t: 'fhe', kind: 'room', mode: 'fhevm', chainId: SEPOLIA.chainId }), 4);
  assert.equal(s.ops.length, 0);
});

test('reduce keeps the latest operations only', () => {
  let s = emptyTelemetry();
  for (let i = 0; i < MAX_OPS + 5; i++) s = reduce(s, normalize({ t: 'fhe', kind: 'op', id: `o${i}`, op: 'brew', stage: 'sealed' }));
  assert.equal(s.ops.length, MAX_OPS);
  assert.equal(s.ops[0].id, `o${MAX_OPS + 4}`);
});

test('explorer links only for a real Sepolia room', () => {
  const chain = { mode: 'fhevm', chainId: SEPOLIA.chainId };
  assert.equal(txUrl(chain, H('c')), `https://sepolia.etherscan.io/tx/${H('c')}`);
  assert.equal(addressUrl(chain, '0x' + '1'.repeat(40)), `https://sepolia.etherscan.io/address/0x${'1'.repeat(40)}`);
  assert.equal(txUrl({ mode: 'mock' }, H('c')), null);
  assert.equal(txUrl({ mode: 'fhevm', chainId: 1 }, H('c')), null);
});

test('a pending FHEVM room completed by its roomId keeps the operations in flight; a new room starts over', () => {
  const base = { kind: 'room', mode: 'fhevm', chainId: SEPOLIA.chainId, contract: `0x${'b'.repeat(40)}` };
  let s = reduce(emptyTelemetry(), base, 0);
  s = reduce(s, { kind: 'op', id: 'brew-1', op: 'brew', stage: 'pending' }, 1);
  s = reduce(s, { ...base, roomId: '7', handle: H('c'), tx: H('d') }, 2);
  assert.equal(s.room.roomId, '7');
  assert.deepEqual(s.ops.map((o) => o.id), ['brew-1'], 'the early brew stays');
  s = reduce(s, { kind: 'op', id: 'brew-1', op: 'brew', stage: 'sealed', handle: H('e') }, 3);
  assert.equal(s.ops[0].started, 1, 'one entry from pending to sealed');
  assert.deepEqual(reduce(s, base, 4).ops, [], 'restart: a new pending room starts over');
  assert.deepEqual(reduce(s, { ...base, roomId: '8' }, 4).ops, [], 'another room starts over');
  const local = reduce(reduce(emptyTelemetry(), { kind: 'room', mode: 'local' }, 0), { kind: 'op', id: 'b', op: 'brew', stage: 'sealed' }, 1);
  assert.deepEqual(reduce(local, { kind: 'room', mode: 'local' }, 2).ops, [], 'a local restart starts over');
});

test('normalize keeps a known progress step and drops an unknown one', () => {
  const ev = (step) => normalize({ t: 'fhe', kind: 'op', id: 'd1', op: 'drink', stage: 'decrypting', step, tx: H('b') });
  assert.equal(ev('proving').step, 'proving');
  assert.equal(ev('mining').step, 'mining');
  assert.equal(ev('<img src=x>').step, undefined);
});
