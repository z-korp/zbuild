import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BaseContract, FeeData, Interface, JsonRpcProvider, Network, Wallet } from 'ethers';
import { ConfigurationError, RelayerRequestFailedError, RpcRateLimitError } from '@zama-fhe/sdk';
import GRIMOIRE_ABI from '../../contracts/abi/BlindBrewGrimoire.json' with { type: 'json' };
import { decodeEffect } from '../../contracts/src/blindBrewGrimoire.ts';
import { alreadyDone, bumpFee, connectSepolia, describeError, estimateGasPolicy, nonceRetryPolicy, retryPolicy, sepoliaFees, storedEffect, storedTable } from '../sepoliaChain.js';

const iface = new Interface(GRIMOIRE_ABI);

test('retry policy: reverts, empty wallets and bad config stop at once', () => {
  for (const err of [{ code: 'CALL_EXCEPTION' }, { code: 'INSUFFICIENT_FUNDS' }, new ConfigurationError('bad relayer url')])
    assert.equal(retryPolicy(err).retry, false, String(err.code));
});

test('retry policy: the relayer and the RPC are retried, waiting as long as asked', () => {
  assert.deepEqual(retryPolicy(new Error('socket hang up')), { retry: true, delayMs: undefined });
  assert.equal(retryPolicy(new RelayerRequestFailedError('not ready', { statusCode: 400 })).retry, true, 'a handle the relayer has not seen yet');
  const limited = new RpcRateLimitError('slow down', { retryAfter: 3 });
  assert.equal(retryPolicy(limited).retry, true);
  assert.ok([3000, undefined].includes(retryPolicy(limited).delayMs));
});

test('describeError names the contract error a revert carries', () => {
  const data = iface.encodeErrorResult('NotHost', []);
  assert.equal(describeError({ code: 'CALL_EXCEPTION', data, shortMessage: 'execution reverted' }, iface), 'reverted with NotHost');
  assert.equal(describeError({ revert: { name: 'RoomNotActive' } }, iface), 'reverted with RoomNotActive');
  assert.match(describeError(new ConfigurationError('no relayer'), iface), /^CONFIGURATION: no relayer/);
  assert.equal(describeError({ data: '0xdeadbeef', shortMessage: 'execution reverted' }, iface), 'execution reverted');
});

test('a transaction is sent again only when its gas estimation failed', () => {
  // ethers marks a revert during estimateGas with action 'estimateGas': nothing reached the chain
  assert.equal(estimateGasPolicy({ code: 'CALL_EXCEPTION', action: 'estimateGas' }).retry, true);
  assert.equal(estimateGasPolicy({ code: 'CALL_EXCEPTION', action: 'sendTransaction' }).retry, false);
  assert.equal(estimateGasPolicy(new Error('nonce too low')).retry, false);
});

test('a transaction whose nonce another sender took is sent again with a fresh nonce', () => {
  assert.equal(nonceRetryPolicy({ code: 'NONCE_EXPIRED' }).retry, true);
  assert.equal(nonceRetryPolicy({ code: 'REPLACEMENT_UNDERPRICED' }).retry, true);
  assert.equal(nonceRetryPolicy({ code: 'CALL_EXCEPTION' }).retry, false);
  assert.equal(nonceRetryPolicy({ code: 'INSUFFICIENT_FUNDS' }).retry, false);
});

test('decodeEffect reads the packed effect like the contract', () => {
  const pack = (size, gravity, speed, count) => [size, gravity, speed].reduce((v, x, i) => v | ((x + 3 * count) << (5 * i)), 0);
  assert.deepEqual(decodeEffect(pack(-1, 2, 0, 2), 2), { size: -1, gravity: 2, speed: 0, backfire: false });
  assert.deepEqual(decodeEffect(pack(9, -9, 4, 3), 3n), { size: 9, gravity: -9, speed: 4, backfire: false });
  assert.deepEqual(decodeEffect((1 << 15) | pack(1, 1, 1, 2), 2), { size: 0, gravity: 0, speed: 0, backfire: true });
});

test('a finalize mined first by another sender: the stored result counts, only once stored', () => {
  const effect = { size: 2n, gravity: -1n, speed: 0n, backfire: false };
  assert.deepEqual(storedEffect({ state: 3n, effect }), { size: 2, gravity: -1, speed: 0, backfire: false });
  assert.equal(storedEffect({ state: 2n, effect }), null, 'still drinking: no result yet');
});

test('a transaction already sent is never retried: a second room or potion would follow', () => {
  assert.equal(retryPolicy(Object.assign(new Error('timeout'), { code: 'TIMEOUT', sent: true })).retry, false);
  assert.equal(retryPolicy({ code: 'TIMEOUT' }).retry, true, 'before the send it is');
});

test('a stuck transaction is sent again 30 % dearer, or at the current fee if that is higher', () => {
  assert.equal(bumpFee(100n, 50n), 130n);
  assert.equal(bumpFee(100n, 200n), 200n);
  assert.equal(bumpFee(null, 7n), 7n);
});

test('Sepolia fees raise the live RPC\'s 2-wei tip without consuming base-fee headroom', () => {
  const quoted = { maxFeePerGas: 2_246_582n, maxPriorityFeePerGas: 2n };
  const fees = sepoliaFees(quoted);
  assert.equal(fees.maxPriorityFeePerGas, 100_000_000n);
  assert.equal(fees.maxFeePerGas, 102_246_580n);
  assert.equal(fees.maxFeePerGas - fees.maxPriorityFeePerGas, quoted.maxFeePerGas - quoted.maxPriorityFeePerGas);
  assert.equal(quoted.maxPriorityFeePerGas, 2n, 'the RPC quote is unchanged');
});

test('Sepolia fees respect higher RPC tips during spikes and handle zero tips', () => {
  const spike = { maxFeePerGas: 8_000_000_000n, maxPriorityFeePerGas: 2_000_000_000n };
  assert.deepEqual(sepoliaFees(spike), spike);
  assert.deepEqual(sepoliaFees({ maxFeePerGas: 2_000_000n, maxPriorityFeePerGas: 0n }), {
    maxFeePerGas: 102_000_000n, maxPriorityFeePerGas: 100_000_000n,
  });
  assert.throws(() => sepoliaFees({ maxFeePerGas: null, maxPriorityFeePerGas: null }), /EIP-1559/);
  assert.throws(() => sepoliaFees({ maxFeePerGas: 1n, maxPriorityFeePerGas: null }), /EIP-1559/);
  assert.throws(() => sepoliaFees({ maxFeePerGas: null, maxPriorityFeePerGas: 1n }), /EIP-1559/);
});

test('replacement fees preserve the floor when RPC tips fall back to 2 wei', () => {
  const sent = sepoliaFees({ maxFeePerGas: 2_000_002n, maxPriorityFeePerGas: 2n });
  const current = sepoliaFees({ maxFeePerGas: 4_000_002n, maxPriorityFeePerGas: 2n });
  assert.equal(bumpFee(sent.maxPriorityFeePerGas, current.maxPriorityFeePerGas), 130_000_000n);
  assert.equal(bumpFee(sent.maxFeePerGas, current.maxFeePerGas), 132_600_000n);
});

test('the adapter uses faster polling and floored fees for both sends and same-nonce replacements', async (t) => {
  const hash = `0x${'a'.repeat(64)}`;
  const receipt = { status: 1, hash, blockNumber: 123, logs: [] };
  const sent = [];
  const replacements = [];
  let provider;
  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getFeeData', async () => new FeeData(1_000_002n, 2_000_002n, 2n));
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
  t.mock.method(BaseContract.prototype, 'getFunction', (method) => {
    assert.equal(method, 'discard');
    const call = async (room, potion, options) => {
      sent.push({ room, potion, ...options });
      return {
        ...options, hash, nonce: 7, to: '0x0000000000000000000000000000000000000001', data: '0x', chainId: 11155111n,
        wait: async () => { throw Object.assign(new Error('unmined'), { code: 'TIMEOUT' }); },
      };
    };
    call.estimateGas = async () => 50_000n;
    return call;
  });
  t.mock.method(Wallet.prototype, 'sendTransaction', async (tx) => {
    replacements.push(tx);
    return { ...tx, hash, wait: async () => receipt };
  });
  t.after(() => provider?.destroy());
  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1', privateKey: Wallet.createRandom().privateKey,
    address: '0x0000000000000000000000000000000000000001', log: { info() {} },
  });
  assert.equal(provider.pollingInterval, 1000);
  assert.deepEqual(await chain.discard(1n, 2n), { txHash: hash });
  assert.deepEqual(sent, [{ room: 1n, potion: 2n, gasLimit: 60_000n, maxFeePerGas: 102_000_000n, maxPriorityFeePerGas: 100_000_000n }]);
  assert.equal(replacements.length, 1);
  assert.equal(replacements[0].nonce, 7, 'a replacement cannot consume a new nonce');
  assert.equal(replacements[0].maxPriorityFeePerGas, 130_000_000n);
  assert.equal(replacements[0].maxFeePerGas, 132_600_000n);
});

test('a revert saying the work is done stops the estimate retries at once; a stale state does not', () => {
  const revert = (name, args = []) => ({ code: 'CALL_EXCEPTION', action: 'estimateGas', data: iface.encodeErrorResult(name, args) });
  const drunk = revert('WrongPotionState', [3]);
  const revealed = revert('WrongRoomState', [3]);
  assert.equal(alreadyDone(drunk, iface), true, 'another sender finalized the drink');
  assert.equal(alreadyDone(revealed, iface), true, 'another sender finalized the reveal');
  assert.equal(alreadyDone(revert('StoneAlreadyOpen'), iface), true);
  assert.equal(estimateGasPolicy(drunk, iface).retry, false);
  assert.equal(estimateGasPolicy(revealed, iface).retry, false);
  // A node a block behind: the potion it sees is not brewed yet, the next try may see it
  assert.equal(estimateGasPolicy(revert('WrongPotionState', [0]), iface).retry, true);
  assert.equal(estimateGasPolicy(revert('WrongRoomState', [2]), iface).retry, true);
});

test('a reveal finalized by another sender: the stored table counts, only once revealed', () => {
  const table = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n];
  assert.deepEqual(storedTable({ state: 3n }, table), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(storedTable({ state: 2n }, table), null, 'still revealing: no table yet');
});
