import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BaseContract, FeeData, id, Interface, JsonRpcProvider, Network, Transaction, Wallet } from 'ethers';
import { ConfigurationError, HcuBlockLimitExceededError, HcuTransactionLimitExceededError, RelayerRequestFailedError, RpcRateLimitError } from '@zama-fhe/sdk';
import GRIMOIRE_ABI from '../../contracts/abi/BlindBrewGrimoire.json' with { type: 'json' };
import { decodeEffect } from '../../contracts/src/blindBrewGrimoire.ts';
import {
  alreadyDone,
  bumpFee,
  connectSepolia,
  decodeHcuError,
  describeError,
  estimateGasPolicy,
  isHcuBlockLimit,
  isPreBroadcastRejection,
  isTerminalHcuLimit,
  nonceRetryPolicy,
  retryPolicy,
  sepoliaFees,
  storedEffect,
  storedTable,
  waitForNextBlock,
} from '../sepoliaChain.js';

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

test('a reveal finalized by another sender: the stored table counts, only once revealed and non-zero', () => {
  const table = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n];
  assert.deepEqual(storedTable({ state: 3n }, table), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(storedTable({ state: 2n }, table), null, 'still revealing: no table yet');
  assert.equal(storedTable({ state: 3n }, null), null, 'failed read must not fabricate a table');
  assert.equal(storedTable({ state: 3n }, []), null, 'empty array must not fabricate a table');
  assert.equal(storedTable({ state: 3n }, Array(8).fill(0n)), null, 'all-zero stale table must not fabricate -3 values');
});

const HCU_BLOCK_SELECTOR = id('HCUBlockLimitExceeded()').slice(0, 10);
const HCU_TX_SELECTOR = id('HCUTransactionLimitExceeded()').slice(0, 10);
const HCU_DEPTH_SELECTOR = id('HCUTransactionDepthLimitExceeded()').slice(0, 10);

test('HCU errors are decoded explicitly by 4-byte selector: block limit is retryable, per-tx and depth limits are terminal', () => {
  assert.equal(HCU_BLOCK_SELECTOR, '0xad251174');
  assert.equal(HCU_TX_SELECTOR, '0x77e3c293');
  assert.equal(HCU_DEPTH_SELECTOR, '0xfc344870');
  const blockErr = { code: 'CALL_EXCEPTION', action: 'estimateGas', data: HCU_BLOCK_SELECTOR };
  const nestedBlockErr = { code: 'CALL_EXCEPTION', action: 'estimateGas', info: { error: { data: HCU_BLOCK_SELECTOR } } };
  const txLimitErr = { code: 'CALL_EXCEPTION', action: 'estimateGas', data: HCU_TX_SELECTOR };
  const depthLimitErr = { code: 'CALL_EXCEPTION', action: 'estimateGas', data: HCU_DEPTH_SELECTOR };

  assert.equal(decodeHcuError(blockErr), 'HCUBlockLimitExceeded');
  assert.equal(decodeHcuError(nestedBlockErr), 'HCUBlockLimitExceeded');
  assert.equal(isHcuBlockLimit(blockErr), true);
  assert.equal(isTerminalHcuLimit(blockErr), false);
  assert.equal(describeError(blockErr, iface), 'reverted with HCUBlockLimitExceeded');
  assert.equal(estimateGasPolicy(blockErr, iface).retry, true);
  assert.equal(retryPolicy(blockErr).retry, true);
  assert.equal(retryPolicy(new HcuBlockLimitExceededError('block full')).retry, true);

  for (const err of [txLimitErr, depthLimitErr, new HcuTransactionLimitExceededError('too much HCU')]) {
    assert.equal(isTerminalHcuLimit(err), true);
    assert.equal(isHcuBlockLimit(err), false);
    assert.equal(estimateGasPolicy(err, iface).retry, false, 'terminal HCU limit must never retry estimateGas');
    assert.equal(retryPolicy(err).retry, false, 'terminal HCU limit must never retry in grimoire');
  }
  assert.equal(describeError(txLimitErr, iface), 'reverted with HCUTransactionLimitExceeded');
  assert.equal(describeError(depthLimitErr, iface), 'reverted with HCUTransactionDepthLimitExceeded');
  // Exhausted or ambiguous errors never trigger a second retry loop in fhevmGrimoire.js
  assert.equal(retryPolicy(Object.assign({}, blockErr, { retriesExhausted: true })).retry, false);
  assert.equal(retryPolicy({ code: 'NETWORK_ERROR', ambiguous: true }).retry, false);
});

test('HCUBlockLimitExceeded waits for a strictly higher block height and succeeds on the next block', async (t) => {
  const hash = `0x${'b'.repeat(64)}`;
  const receipt = { status: 1, hash, blockNumber: 101, logs: [] };
  const blocks = [100, 100, 100, 101];
  let blockReads = 0;
  let estimates = 0;
  let sends = 0;
  const waits = [];
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getBlockNumber', async () => blocks[Math.min(blockReads++, blocks.length - 1)]);
  t.mock.method(JsonRpcProvider.prototype, 'getFeeData', async () => new FeeData(1_000_002n, 2_000_002n, 2n));
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
  t.mock.method(BaseContract.prototype, 'getFunction', (method) => {
    assert.equal(method, 'discard');
    const call = async (_room, _potion, options) => {
      sends++;
      return { ...options, hash, nonce: 1, to: '0x0000000000000000000000000000000000000001', data: '0x', chainId: 11155111n, wait: async () => receipt };
    };
    call.estimateGas = async () => {
      estimates++;
      if (estimates === 1) throw Object.assign(new Error('block HCU full'), { code: 'CALL_EXCEPTION', action: 'estimateGas', data: HCU_BLOCK_SELECTOR });
      assert.ok(blocks[Math.min(blockReads - 1, blocks.length - 1)] > 100, 'retry happens only after block height strictly increases');
      return 50_000n;
    };
    return call;
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: '0x0000000000000000000000000000000000000001',
    log: { info() {} },
    blockPollMs: 500,
    maxBlockWaitMs: 5000,
    wait: async (ms) => { waits.push(ms); },
  });

  assert.deepEqual(await chain.discard(1n, 2n), { txHash: hash });
  assert.equal(estimates, 2);
  assert.equal(sends, 1);
  assert.deepEqual(waits, [500, 500], 'waited while block stayed at 100, proceeded as soon as block reached 101');
});

test('HCUBlockLimitExceeded respects bounded max wait delay and marks retriesExhausted (single retry budget)', async (t) => {
  const waits = [];
  let estimates = 0;
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getBlockNumber', async () => 500); // stuck block
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
  t.mock.method(BaseContract.prototype, 'getFunction', () => {
    const call = async () => { throw new Error('must not send'); };
    call.estimateGas = async () => {
      estimates++;
      throw Object.assign(new Error('block HCU full'), { code: 'CALL_EXCEPTION', action: 'estimateGas', data: HCU_BLOCK_SELECTOR });
    };
    return call;
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: '0x0000000000000000000000000000000000000001',
    log: { info() {} },
    blockPollMs: 1000,
    maxBlockWaitMs: 2500,
    wait: async (ms) => { waits.push(ms); },
  });

  await assert.rejects(
    chain.discard(1n, 2n),
    (err) => err.retriesExhausted === true && chain.retryPolicy(err).retry === false,
  );
  assert.equal(estimates, 1, 'stops once maxBlockWaitMs expires without a higher block');
  assert.deepEqual(waits, [1000, 1000, 500], 'total wait is strictly bounded by maxBlockWaitMs');

  // Direct waitForNextBlock check
  const directWaits = [];
  const next = await waitForNextBlock({ getBlockNumber: async () => 42 }, 42, { maxWaitMs: 1500, pollMs: 600, wait: async (ms) => { directWaits.push(ms); } });
  assert.equal(next, null);
  assert.deepEqual(directWaits, [600, 600, 300]);
});

test('terminal HCU transaction/depth limit fails immediately without retry', async (t) => {
  for (const selector of [HCU_TX_SELECTOR, HCU_DEPTH_SELECTOR]) {
    let estimates = 0;
    let sends = 0;
    const waits = [];
    let provider;

    t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
      provider = this;
      return Network.from(11155111);
    });
    t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
    t.mock.method(BaseContract.prototype, 'getFunction', () => {
      const call = async () => { sends++; throw new Error('must not send'); };
      call.estimateGas = async () => {
        estimates++;
        throw Object.assign(new Error('terminal HCU'), { code: 'CALL_EXCEPTION', action: 'estimateGas', data: selector });
      };
      return call;
    });

    const chain = await connectSepolia({
      rpcUrl: 'http://127.0.0.1:1',
      privateKey: Wallet.createRandom().privateKey,
      address: '0x0000000000000000000000000000000000000001',
      log: { info() {} },
      wait: async (ms) => { waits.push(ms); },
    });

    await assert.rejects(chain.discard(1n, 2n), (err) => chain.retryPolicy(err).retry === false);
    assert.equal(estimates, 1, `selector ${selector} must not retry`);
    assert.equal(sends, 0);
    assert.deepEqual(waits, []);
    provider?.destroy();
    t.mock.restoreAll();
  }
});

test('stale RPC state during estimateGas is still retried with backoff and succeeds', async (t) => {
  const hash = `0x${'c'.repeat(64)}`;
  const receipt = { status: 1, hash, blockNumber: 200, logs: [] };
  let estimates = 0;
  const waits = [];
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getFeeData', async () => new FeeData(1_000_002n, 2_000_002n, 2n));
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
  t.mock.method(BaseContract.prototype, 'getFunction', () => {
    const call = async (_room, _potion, options) => ({
      ...options, hash, nonce: 2, to: '0x0000000000000000000000000000000000000001', data: '0x', chainId: 11155111n, wait: async () => receipt,
    });
    call.estimateGas = async () => {
      estimates++;
      if (estimates === 1) {
        throw Object.assign(new Error('stale state'), {
          code: 'CALL_EXCEPTION', action: 'estimateGas', data: iface.encodeErrorResult('WrongPotionState', [0]),
        });
      }
      return 45_000n;
    };
    return call;
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: '0x0000000000000000000000000000000000000001',
    log: { info() {} },
    estimateDelayMs: 250,
    wait: async (ms) => { waits.push(ms); },
  });

  assert.deepEqual(await chain.discard(1n, 2n), { txHash: hash });
  assert.equal(estimates, 2);
  assert.deepEqual(waits, [250]);
});

test('ambiguous broadcast never resends: marks sent/ambiguous when unconfirmed and reconciles receipt when mined', async (t) => {
  const hash = `0x${'d'.repeat(64)}`;
  const receipt = { status: 1, hash, blockNumber: 300, logs: [] };
  let sends = 0;
  let receiptChecks = 0;
  let minedReceipt = null;
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getBlockNumber', async () => 299);
  t.mock.method(JsonRpcProvider.prototype, 'getFeeData', async () => new FeeData(1_000_002n, 2_000_002n, 2n));
  t.mock.method(JsonRpcProvider.prototype, 'getTransaction', async () => null);
  t.mock.method(JsonRpcProvider.prototype, 'getTransactionReceipt', async (h) => {
    receiptChecks++;
    assert.equal(h, hash);
    return minedReceipt;
  });
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
  t.mock.method(BaseContract.prototype, 'getFunction', () => {
    const call = async () => {
      sends++;
      throw Object.assign(new Error('socket hang up'), { code: 'NETWORK_ERROR', transactionHash: hash });
    };
    call.estimateGas = async () => 50_000n;
    return call;
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: '0x0000000000000000000000000000000000000001',
    log: { info() {} },
    reconcileTries: 1,
    wait: async () => {},
  });

  // Case 1: no receipt found yet -> throws with sent=true, ambiguous=true, ZERO double send
  await assert.rejects(
    chain.discard(1n, 2n),
    (err) => err.sent === true && err.ambiguous === true && chain.retryPolicy(err).retry === false,
  );
  assert.equal(sends, 1, 'must never resend after an ambiguous broadcast');
  assert.equal(receiptChecks, 1);

  // Case 2: receipt already mined on chain -> reconciles and returns it without resending
  minedReceipt = receipt;
  assert.deepEqual(await chain.discard(1n, 2n), { txHash: hash });
  assert.equal(sends, 2, 'one send attempt for the second call, reconciled via receipt');
  assert.equal(receiptChecks, 2);
});

test('concurrent revealGrimoire triggered by a third party reconciles Revealing and Revealed states cleanly', async (t) => {
  const handles = Array.from({ length: 8 }, (_, i) => `0x${String(i + 1).padStart(64, '0')}`);
  const table = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n];
  let roomState = 2n; // RoomState.Revealing
  let estimates = 0;
  let sends = 0;
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
  t.mock.method(BaseContract.prototype, 'getFunction', (method) => {
    if (method === 'revealGrimoire') {
      const call = async () => { sends++; throw new Error('must not send'); };
      call.estimateGas = async () => {
        estimates++;
        throw Object.assign(new Error('wrong state'), {
          code: 'CALL_EXCEPTION', action: 'estimateGas', data: iface.encodeErrorResult('WrongRoomState', [roomState]),
        });
      };
      return call;
    }
    if (method === 'roomInfo') return async () => ({ state: roomState });
    if (method === 'revealHandles') return async () => handles;
    if (method === 'revealedGrimoire') return async () => table;
    throw new Error(`unexpected method ${method}`);
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: '0x0000000000000000000000000000000000000001',
    log: { info() {} },
    reconcileTries: 1,
    wait: async () => {},
  });

  // Third party already called revealGrimoire (Revealing): stops estimate retries at once and returns handles
  assert.deepEqual(await chain.revealGrimoire(1n), { handles, txHash: null });
  assert.equal(estimates, 1, 'alreadyDone stops estimateGas retries immediately for revealGrimoire');
  assert.equal(sends, 0);

  // Third party already finalized reveal too (Revealed): returns handles and stored table
  roomState = 3n;
  assert.deepEqual(await chain.revealGrimoire(1n), { handles, txHash: null, table: [1, 2, 3, 4, 5, 6, 7, 8] });
  assert.equal(estimates, 2);
  assert.equal(sends, 0);
});

test('Revealed reconciliation omits table when revealedGrimoire fails or returns all-zero stale data', async (t) => {
  const handles = Array.from({ length: 8 }, (_, i) => `0x${String(i + 1).padStart(64, '0')}`);
  let mode = 'reject';
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
  t.mock.method(BaseContract.prototype, 'getFunction', (method) => {
    if (method === 'revealGrimoire') {
      const call = async () => { throw new Error('must not send'); };
      call.estimateGas = async () => {
        throw Object.assign(new Error('wrong state'), {
          code: 'CALL_EXCEPTION', action: 'estimateGas', data: iface.encodeErrorResult('WrongRoomState', [3n]),
        });
      };
      return call;
    }
    if (method === 'roomInfo') return async () => ({ state: 3n });
    if (method === 'revealHandles') return async () => handles;
    if (method === 'revealedGrimoire') {
      return async () => {
        if (mode === 'reject') throw new Error('RPC read failed');
        return Array(8).fill(0n);
      };
    }
    throw new Error(`unexpected method ${method}`);
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: '0x0000000000000000000000000000000000000001',
    log: { info() {} },
    wait: async () => {},
  });

  // (a) revealedGrimoire(roomId) rejects -> omits table so caller falls through to decrypt + finalizeReveal
  const rejected = await chain.revealGrimoire(1n);
  assert.deepEqual(rejected, { handles, txHash: null });
  assert.equal('table' in rejected, false);

  // (b) revealedGrimoire(roomId) returns all-zero rows from a stale node -> omits table (no fabricated -3 values)
  mode = 'zeros';
  const stale = await chain.revealGrimoire(1n);
  assert.deepEqual(stale, { handles, txHash: null });
  assert.equal('table' in stale, false);
});

test('real-shape broadcast reconciles via locally computed txHash even when RPC error carries no transactionHash', async (t) => {
  const addr = '0x0000000000000000000000000000000000000001';
  let mode = 'unconfirmed';
  let broadcasts = 0;
  let lastSignedHash = null;
  let receiptPolls = 0;
  let txPolls = 0;
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getBlockNumber', async () => 500);
  t.mock.method(JsonRpcProvider.prototype, 'getFeeData', async () => new FeeData(1_000_002n, 2_000_002n, 2n));
  t.mock.method(JsonRpcProvider.prototype, 'getTransactionCount', async () => 10);
  t.mock.method(JsonRpcProvider.prototype, 'estimateGas', async () => 50_000n);
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async (signed) => {
    broadcasts++;
    lastSignedHash = Transaction.from(signed).hash;
    // Real ethers v6 NETWORK_ERROR has NO transactionHash / hash property
    throw Object.assign(new Error('socket hang up'), { code: 'NETWORK_ERROR' });
  });
  t.mock.method(JsonRpcProvider.prototype, 'getTransactionReceipt', async (h) => {
    receiptPolls++;
    assert.equal(h, lastSignedHash);
    if (mode === 'mined') return { status: 1, hash: h, blockNumber: 501, logs: [] };
    return null;
  });
  t.mock.method(JsonRpcProvider.prototype, 'getTransaction', async (h) => {
    txPolls++;
    assert.equal(h, lastSignedHash);
    if (mode === 'pending' && txPolls >= 2) {
      return {
        hash: h, nonce: 10, to: addr, data: '0x', chainId: 11155111n,
        maxFeePerGas: 102_000_000n, maxPriorityFeePerGas: 100_000_000n,
        wait: async () => ({ status: 1, hash: h, blockNumber: 502, logs: [] }),
      };
    }
    return null;
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: addr,
    log: { info() {} },
    reconcileTries: 2,
    reconcileDelayMs: 10,
    wait: async () => {},
  });

  // 1. Neither receipt nor pending tx found -> throws sent/ambiguous with ZERO resend
  await assert.rejects(
    chain.discard(1n, 2n),
    (err) => err.sent === true && err.ambiguous === true && chain.retryPolicy(err).retry === false,
  );
  assert.equal(broadcasts, 1);
  assert.equal(receiptPolls, 2);
  assert.equal(txPolls, 2);

  // 2. Pending tx found on poll 2 -> proceeds cleanly into mined() with ZERO resend
  mode = 'pending';
  txPolls = 0;
  assert.deepEqual(await chain.discard(1n, 2n), { txHash: lastSignedHash });
  assert.equal(broadcasts, 2);
  assert.equal(txPolls, 2);

  // 3. Receipt already mined -> returns receipt directly with ZERO resend
  mode = 'mined';
  assert.deepEqual(await chain.discard(1n, 2n), { txHash: lastSignedHash });
  assert.equal(broadcasts, 3);
});

test('mined() wait failure reconciles receipt on chain instead of failing', async (t) => {
  const addr = '0x0000000000000000000000000000000000000001';
  let signedHash = null;
  let receiptChecks = 0;
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getBlockNumber', async () => 600);
  t.mock.method(JsonRpcProvider.prototype, 'getFeeData', async () => new FeeData(1_000_002n, 2_000_002n, 2n));
  t.mock.method(JsonRpcProvider.prototype, 'getTransactionCount', async () => 3);
  t.mock.method(JsonRpcProvider.prototype, 'estimateGas', async () => 50_000n);
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async (signed) => {
    signedHash = Transaction.from(signed).hash;
    return {
      hash: signedHash, nonce: 3, to: addr, data: '0x', chainId: 11155111n,
      maxFeePerGas: 102_000_000n, maxPriorityFeePerGas: 100_000_000n,
      wait: async () => { throw Object.assign(new Error('rpc disconnect during wait'), { code: 'NETWORK_ERROR' }); },
    };
  });
  t.mock.method(JsonRpcProvider.prototype, 'getTransactionReceipt', async (h) => {
    receiptChecks++;
    assert.equal(h, signedHash);
    return { status: 1, hash: h, blockNumber: 601, logs: [] };
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: addr,
    log: { info() {} },
    wait: async () => {},
  });

  assert.deepEqual(await chain.discard(1n, 2n), { txHash: signedHash });
  assert.equal(receiptChecks, 1);
});

test('pre-broadcast failures (eth_getTransactionCount and node fee/pool rejections) remain retryable', async (t) => {
  const addr = '0x0000000000000000000000000000000000000001';
  let nonceFails = true;
  let broadcasts = 0;
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getBlockNumber', async () => 700);
  t.mock.method(JsonRpcProvider.prototype, 'getFeeData', async () => new FeeData(1_000_002n, 2_000_002n, 2n));
  t.mock.method(JsonRpcProvider.prototype, 'estimateGas', async () => 50_000n);
  t.mock.method(JsonRpcProvider.prototype, 'getTransactionCount', async () => {
    if (nonceFails) throw Object.assign(new Error('ethtxcount timeout'), { code: 'NETWORK_ERROR' });
    return 4;
  });
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => {
    broadcasts++;
    throw Object.assign(new Error('could not coalesce error'), {
      code: 'UNKNOWN_ERROR',
      info: { error: { message: 'max fee per gas less than block base fee: address 0x1' } },
    });
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: addr,
    log: { info() {} },
    wait: async () => {},
  });

  // 1. eth_getTransactionCount fails before broadcast -> unmarked and retryable; broadcast never called
  await assert.rejects(
    chain.discard(1n, 2n),
    (err) => !err.sent && !err.ambiguous && chain.retryPolicy(err).retry === true,
  );
  assert.equal(broadcasts, 0);

  // 2. Node rejects tx with "max fee per gas less than block base fee" -> unmarked and retryable
  nonceFails = false;
  await assert.rejects(
    chain.discard(1n, 2n),
    (err) => !err.sent && !err.ambiguous && chain.retryPolicy(err).retry === true,
  );
  assert.equal(broadcasts, 1);

  assert.equal(isPreBroadcastRejection({ message: 'transaction underpriced' }), true);
  assert.equal(isPreBroadcastRejection({ message: 'txpool is full' }), true);
  assert.equal(isPreBroadcastRejection({ code: 'NETWORK_ERROR', message: 'socket hang up' }), false);
});

test('HCUBlockLimitExceeded waits one fallback poll when getBlockNumber transiently fails', async (t) => {
  const hash = `0x${'e'.repeat(64)}`;
  const receipt = { status: 1, hash, blockNumber: 801, logs: [] };
  let estimates = 0;
  let blockReads = 0;
  const waits = [];
  let provider;

  t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async function () {
    provider = this;
    return Network.from(11155111);
  });
  t.mock.method(JsonRpcProvider.prototype, 'getBlockNumber', async () => {
    if (++blockReads === 1) throw new Error('transient RPC hiccup');
    return 801;
  });
  t.mock.method(JsonRpcProvider.prototype, 'getFeeData', async () => new FeeData(1_000_002n, 2_000_002n, 2n));
  t.mock.method(JsonRpcProvider.prototype, 'broadcastTransaction', async () => { throw new Error('Tests must never broadcast'); });
  t.mock.method(BaseContract.prototype, 'getFunction', () => {
    const call = async (_room, _potion, options) => ({
      ...options, hash, nonce: 1, to: '0x0000000000000000000000000000000000000001', data: '0x', chainId: 11155111n, wait: async () => receipt,
    });
    call.estimateGas = async () => {
      if (++estimates === 1) throw Object.assign(new Error('block HCU full'), { code: 'CALL_EXCEPTION', action: 'estimateGas', data: HCU_BLOCK_SELECTOR });
      return 50_000n;
    };
    return call;
  });
  t.after(() => provider?.destroy());

  const chain = await connectSepolia({
    rpcUrl: 'http://127.0.0.1:1',
    privateKey: Wallet.createRandom().privateKey,
    address: '0x0000000000000000000000000000000000000001',
    log: { info() {} },
    blockPollMs: 400,
    wait: async (ms) => { waits.push(ms); },
  });

  assert.deepEqual(await chain.discard(1n, 2n), { txHash: hash });
  assert.equal(estimates, 2);
  assert.deepEqual(waits, [400], 'waited one fallback poll instead of exhausting retries immediately');
});
