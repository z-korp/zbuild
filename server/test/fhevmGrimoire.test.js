import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFhevmGrimoire } from '../fhevmGrimoire.js';
import { retry } from '../retry.js';
import { grimoireFactory } from '../grimoireMode.js';
import {
  allRecipes,
  createGrimoire,
  drawTable,
  effectOf,
  INGREDIENTS,
  opensStone,
  PROPERTIES,
  RANGE,
  STONE_LOCKS,
  UNSTABLE_AT,
} from '../grimoire.js';
import { Lab } from '../lab.js';
import { CAULDRON, PORTAL, STONE_SPOTS } from '../../shared/level.js';
import { GOALS, STONES, lockValues } from '../../contracts/src/blindBrewGrimoire.ts';
import { normalize, reduce, emptyTelemetry } from '../../shared/fheTelemetry.js';

/** Deterministic rng(n) in [0, n). */
function seeded(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}

const TABLE = drawTable(seeded(42)); // a fair table: some recipes open stones, some blow up
const pack = (row) => PROPERTIES.reduce((v, p, i) => v | ((row[p] + RANGE) << (5 * i)), 0);
const sumsOf = (ids) => Object.fromEntries(PROPERTIES.map((p) => [p, ids.reduce((s, i) => s + TABLE[INGREDIENTS[i].id][p], 0)]));

/**
 * A stand-in for BlindBrewGrimoire.sol + the Zama relayer, with the contract's events: it keeps
 * the table and locks "encrypted" (only handles leave it) and decrypts a handle only once the
 * contract made it publicly decryptable, as the KMS would. Finalize calls check the proof.
 */
/**
 * `early`: like server/sepoliaChain.js, the finalize* report the proven value as 'checked' (their
 * gas estimate passed) before they are mined; `mined` then holds their receipt until released,
 * and `revert` makes the mined finalize fail after its check.
 */
function mockChain({ early = false, revert = new Set(), ...options } = {}) {
  const chain = mockContract(options);
  const gates = [];
  chain.mined = () => gates.splice(0).forEach((open) => open());
  const checked = { finalizeDrink: (r) => ({ effect: r.effect }), finalizeStone: (r) => ({ opens: r.opens }) };
  // Like server/sepoliaChain.js: a transaction's `progress` hears it is out, before its receipt
  for (const name of ['createRoom', 'brew', 'drink', 'finalizeDrink', 'askStone', 'finalizeStone', 'revealGrimoire', 'finalizeReveal']) {
    const call = chain[name];
    chain[name] = async (...args) => {
      const progress = typeof args.at(-1) === 'function' ? args.pop() : undefined;
      const result = await call(...args);
      if (early && checked[name]) {
        progress?.({ step: 'checked', ...checked[name](result) });
        await new Promise((open) => gates.push(open));
        if (revert.has(name)) throw Object.assign(new Error('execution reverted'), { code: 'CALL_EXCEPTION' });
      }
      progress?.({ tx: result.txHash });
      return result;
    };
  }
  return chain;
}

function mockContract({ failDecrypts = 0 } = {}) {
  const values = new Map(); // handle -> clear value
  const publicHandles = new Set();
  const rooms = new Map();
  const calls = [];
  let n = 0;
  const handle = (value) => {
    const h = `0x${(++n).toString(16).padStart(64, 'a')}`;
    values.set(h, value);
    return h;
  };
  const tx = () => `0x${(++n).toString(16).padStart(64, 'f')}`;
  const proofOf = (handles) => `proof(${handles.join(',')})`;
  const check = (d, handles) => assert.equal(d.decryptionProof, proofOf(handles), 'KMS proof checked on chain');
  /** The contract's published effect: the sums, or "backfire" alone. */
  const effectFor = (sums) =>
    sums.instability >= UNSTABLE_AT
      ? { size: 0, gravity: 0, speed: 0, backfire: true }
      : { size: sums.size, gravity: sums.gravity, speed: sums.speed, backfire: false };
  return {
    calls,
    publicHandles,
    chainId: 11155111,
    address: '0x000000000000000000000000000000000000b1d0',
    async createRoom() {
      calls.push('createRoom');
      const roomId = BigInt(rooms.size + 1);
      const rows = INGREDIENTS.map(({ id }) => handle(pack(TABLE[id])));
      const locks = lockValues(STONE_LOCKS).map(handle);
      rooms.set(roomId, { rows, locks, potions: [], questions: [] });
      return { roomId, handle: rows[0], txHash: tx() };
    },
    async brew(roomId, ids) {
      calls.push(`brew ${ids.join(',')}`);
      const room = rooms.get(roomId);
      room.potions.push({ ids, state: 'brewed', handle: handle(sumsOf(ids)) });
      return { potionId: BigInt(room.potions.length - 1), handle: room.potions.at(-1).handle, txHash: tx() };
    },
    async discard(roomId, potionId) {
      calls.push(`discard ${potionId}`);
      rooms.get(roomId).potions[Number(potionId)].state = 'discarded';
      return { txHash: tx() };
    },
    async drink(roomId, potionId) {
      calls.push(`drink ${potionId}`);
      const potion = rooms.get(roomId).potions[Number(potionId)];
      if (potion.state !== 'brewed') throw new Error('PotionNotBrewed');
      potion.state = 'drinking';
      potion.effectHandle = handle(effectFor(values.get(potion.handle)));
      publicHandles.add(potion.effectHandle);
      return { handle: potion.effectHandle, txHash: tx() };
    },
    async finalizeDrink(roomId, potionId, d) {
      calls.push(`finalizeDrink ${potionId}`);
      const potion = rooms.get(roomId).potions[Number(potionId)];
      check(d, [potion.effectHandle]);
      potion.state = 'drunk';
      return { effect: values.get(potion.effectHandle), txHash: tx() };
    },
    async askStone(roomId, potionId, stone) {
      calls.push(`askStone ${potionId} ${stone}`);
      const room = rooms.get(roomId);
      const potion = room.potions[Number(potionId)];
      if (potion.state !== 'drunk') throw new Error('PotionNotDrunk');
      const effect = values.get(potion.effectHandle);
      const fx = effect.backfire ? null : effectOf({ ...effect, instability: 0 });
      const questionId = BigInt(room.questions.length);
      if (!STONES.some((spot) => opensStone(spot, fx))) {
        // The effect reaches no goal: answered in plain at once, no lock involved
        room.questions.push({});
        return { questionId, opens: false, txHash: tx() };
      }
      const opens = opensStone(STONES[stone], fx);
      const answerHandle = handle(opens);
      publicHandles.add(answerHandle);
      room.questions.push({ answerHandle });
      return { questionId, handle: answerHandle, txHash: tx() };
    },
    async finalizeStone(roomId, questionId, d) {
      calls.push(`finalizeStone ${questionId}`);
      const { answerHandle } = rooms.get(roomId).questions[Number(questionId)];
      check(d, [answerHandle]);
      return { opens: values.get(answerHandle), txHash: tx() };
    },
    async revealGrimoire(roomId) {
      calls.push('revealGrimoire');
      const { rows, locks } = rooms.get(roomId);
      const handles = [...rows, ...locks];
      handles.forEach((h) => publicHandles.add(h));
      return { handles, txHash: tx() };
    },
    async finalizeReveal(roomId, d) {
      calls.push('finalizeReveal');
      const { rows, locks } = rooms.get(roomId);
      check(d, [...rows, ...locks]);
      return { table: rows.map((h) => values.get(h)), locks: locks.map((h) => values.get(h)), txHash: tx() };
    },
    async publicDecrypt(handles) {
      calls.push('publicDecrypt');
      if (failDecrypts-- > 0) throw new Error('relayer: not ready');
      for (const h of handles) if (!publicHandles.has(h)) throw new Error(`not publicly decryptable: ${h}`);
      return { abiEncodedClearValues: `abi(${handles.length})`, decryptionProof: proofOf(handles) };
    },
  };
}

const fast = { retryOptions: { wait: async () => {} }, log: { error() {} } };
const settle = () => new Promise((resolve) => setImmediate(resolve));
const withoutChain = ({ chain, ...fx }) => fx;

test('retry repeats a failing step, then gives up with its error', async () => {
  let n = 0;
  const wait = async () => {};
  assert.equal(await retry(async () => (++n < 3 ? Promise.reject(new Error('busy')) : 'ok'), { wait }), 'ok');
  assert.equal(n, 3);
  await assert.rejects(retry(async () => Promise.reject(new Error('down')), { tries: 2, wait }), /down/);
  // The chain's policy stops on what retrying cannot fix, and sets the delay it was asked for
  let calls = 0;
  const waits = [];
  await assert.rejects(
    retry(async () => (calls++, Promise.reject(new Error('reverted'))), { wait, policy: () => ({ retry: false }) }),
    /reverted/,
  );
  assert.equal(calls, 1);
  n = 0;
  await retry(async () => (++n < 2 ? Promise.reject(new Error('rate')) : 'ok'), { wait: async (ms) => waits.push(ms), policy: () => ({ retry: true, delayMs: 7000 }) });
  assert.deepEqual(waits, [7000]);
});

test('the chain retry policy and error names reach the adapter', async () => {
  const chain = mockChain();
  let brews = 0;
  chain.brew = async () => {
    brews++;
    throw Object.assign(new Error('execution reverted'), { code: 'CALL_EXCEPTION' });
  };
  chain.retryPolicy = (err) => ({ retry: err.code !== 'CALL_EXCEPTION' });
  chain.describeError = () => 'reverted with InvalidRecipe';
  const g = createFhevmGrimoire({ chain, ...fast });
  assert.equal(await g.drink(g.mix(['bluecap', 'crimsonroot'])), null);
  assert.equal(brews, 1, 'a revert is not retried');
  assert.match(g.info().error, /reverted with InvalidRecipe/);
});

test('mix answers at once and brews on chain in the background, catalogue index as ingredient id', async () => {
  const chain = mockChain();
  let changes = 0;
  const g = createFhevmGrimoire({ chain, onChange: () => changes++, ...fast });
  assert.equal(g.commitment, 'pending');
  const h = g.mix(['bluecap', 'pumpkin', 'bluecap']);
  assert.match(h, /^p_[0-9a-f]{16}$/);
  assert.equal(g.potionInfo(h).state, 'brewing');
  assert.equal(g.info().brewing, 1);
  await settle();
  assert.deepEqual(chain.calls, ['createRoom', 'brew 0,7,0']);
  assert.match(g.commitment, /^0x[0-9a-f]{64}$/);
  assert.equal(g.info().createTx, g.commitment);
  assert.equal(g.info().roomId, '1');
  assert.equal(g.info().contract, chain.address);
  assert.equal(g.potionInfo(h).state, 'sealed');
  assert.match(g.potionInfo(h).handle, /^0x/);
  assert.ok(changes >= 3, 'room, potion and brew updates reach the clients');
  assert.throws(() => g.mix(['bluecap']), /invalid recipe/);
});

test('every recipe drinks to the local rule, verified on chain, once', async () => {
  const g = createFhevmGrimoire({ chain: mockChain(), ...fast });
  let backfires = 0;
  for (const recipe of allRecipes()) {
    const h = g.mix(recipe);
    const effect = await g.drink(h);
    const sums = sumsOf(recipe.map((id) => INGREDIENTS.findIndex((i) => i.id === id)));
    assert.deepEqual(withoutChain(effect), effectOf(sums), recipe.join('+'));
    assert.match(effect.chain.drinkTx, /^0x/);
    assert.match(effect.chain.finalizeTx, /^0x/);
    if (effect.backfire) backfires++;
    assert.equal(await g.drink(h), null, 'a potion is drunk only once');
  }
  assert.ok(backfires > 0, 'the table has unstable recipes');
  assert.equal(await g.drink('nope'), null);
});

test('only the drunk potion\'s effect is ever decrypted during play, never the table or locks', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const a = g.mix(['bluecap', 'crimsonroot']);
  g.mix(['moonfin', 'amethyst']);
  await g.drink(a);
  assert.equal(chain.publicHandles.size, 1, 'one packed effect handle');
});

test('stone answers match the local rule for every potion and stone, asked once each', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const local = createGrimoire();
  let opened = 0;
  for (const recipe of allRecipes()) {
    const potion = g.mix(recipe);
    const effect = await g.drink(potion);
    const fx = effect.backfire ? null : { ...withoutChain(effect), potion };
    for (const spot of STONES) {
      const opens = await g.unlocks(spot, fx);
      assert.equal(opens, local.unlocks(spot, fx), `${recipe.join('+')} at ${spot}`);
      if (opens) opened++;
    }
  }
  assert.ok(opened > 0, 'some potions open stones');
  const asked = chain.calls.filter((c) => c.startsWith('askStone')).length;
  assert.ok(asked > 0 && chain.calls.filter((c) => c.startsWith('finalizeStone')).length > 0);
  // Asking again hits the per-potion cache
  const p = g.mix(allRecipes()[0]);
  const fx = { ...withoutChain(await g.drink(p)), potion: p };
  const before = chain.calls.length;
  await Promise.all([g.unlocks('island', fx), g.unlocks('island', fx)]);
  await g.unlocks('island', fx);
  assert.ok(chain.calls.length - before <= 3, 'one question per potion and stone');
});

test('no potion, an unknown one or an unknown spot opens nothing, without a chain call', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const giant = { scale: 2.5, gravity: 1, speed: 1 };
  assert.equal(await g.unlocks('ledge', null), false);
  assert.equal(await g.unlocks('ledge', giant), false, 'an effect not brewed here (dev hook)');
  assert.equal(await g.unlocks('ledge', { ...giant, potion: 'p_unknown' }), false);
  const undrunk = g.mix(['bluecap', 'crimsonroot']);
  assert.equal(await g.unlocks('ledge', { ...giant, potion: undrunk }), false, 'not drunk yet');
  assert.equal(await g.unlocks('nowhere', { ...giant, potion: undrunk }), false);
  assert.ok(!chain.calls.some((c) => c.startsWith('askStone')));
});

test('a relayer that is not ready yet is retried', async () => {
  const chain = mockChain({ failDecrypts: 2 });
  const g = createFhevmGrimoire({ chain, ...fast });
  assert.ok(await g.drink(g.mix(['bluecap', 'crimsonroot'])));
  assert.equal(chain.calls.filter((c) => c === 'publicDecrypt').length, 3);
});

test('a chain failure fizzles the potion, fails a stone question softly, and is reported', async () => {
  const chain = mockChain();
  chain.drink = async () => {
    throw new Error('execution reverted');
  };
  const errors = [];
  const g = createFhevmGrimoire({ chain, ...fast, log: { error: (e) => errors.push(e) } });
  const h = g.mix(['bluecap', 'crimsonroot']);
  assert.equal(await g.drink(h), null);
  assert.equal(g.potionInfo(h).state, 'failed');
  assert.match(g.info().error, /drink: execution reverted/);
  assert.equal(errors.length, 1);

  const ok = mockChain();
  const g2 = createFhevmGrimoire({ chain: ok, ...fast });
  const p = g2.mix(['bluecap', 'crimsonroot']);
  const fx = { ...withoutChain(await g2.drink(p)), potion: p };
  let fails = 1;
  const ask = ok.askStone;
  ok.askStone = async (...args) => (fails-- > 0 ? Promise.reject(new Error('rpc down')) : ask(...args));
  assert.equal(await g2.unlocks('island', fx), false, 'failure answers no');
  assert.match(g2.info().error, /askStone: rpc down/);
  assert.equal(g2.info().asking, 0);
  await g2.unlocks('island', fx);
  assert.equal(ok.calls.filter((c) => c.startsWith('askStone')).length, 1, 'a failed question is asked again');
});

test('a room that cannot be created fails its brews and reveal cleanly', async () => {
  const chain = mockChain();
  chain.createRoom = async () => {
    throw new Error('insufficient funds');
  };
  const g = createFhevmGrimoire({ chain, ...fast });
  const h = g.mix(['bluecap', 'crimsonroot']);
  assert.equal(await g.drink(h), null);
  assert.equal(await g.reveal(), null);
  assert.equal(g.commitment, 'pending');
  assert.match(g.info().error, /insufficient funds/);
});

test('discard marks the potion discarded on chain, never decrypted', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const h = g.mix(['bluecap', 'crimsonroot']);
  g.discard(h);
  await settle();
  await settle();
  assert.ok(chain.calls.includes('discard 0'));
  assert.equal(g.potionInfo(h), null);
  assert.equal(await g.drink(h), null);
  assert.equal(chain.publicHandles.size, 0);
});

test('reveal decrypts the packed table and the locks with a proof checked on chain, once', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const [first, second] = [g.reveal(), g.reveal()];
  assert.equal(first, second);
  const revealed = await first;
  assert.deepEqual(revealed.table, INGREDIENTS.map(({ id }) => ({ id, ...TABLE[id] })));
  assert.deepEqual(revealed.locks, STONE_SPOTS.map(({ id }) => ({ spot: id, goal: STONE_LOCKS[id] })));
  assert.ok(revealed.locks.every((l) => GOALS.includes(l.goal)));
  assert.equal(revealed.chain.createTx, g.commitment);
  assert.match(revealed.chain.revealTx, /^0x/);
  assert.match(revealed.chain.finalizeTx, /^0x/);
  assert.equal(chain.calls.filter((c) => c === 'revealGrimoire').length, 1);
});

test('GRIMOIRE_MODE selects the grimoire: local by default, fhevm needs its Sepolia config', async () => {
  const local = await grimoireFactory({});
  assert.match(local().commitment, /^[0-9a-f]{64}$/);
  assert.equal((await grimoireFactory({ GRIMOIRE_MODE: 'local' }))().info, undefined);
  await assert.rejects(grimoireFactory({ GRIMOIRE_MODE: 'chain' }), /local or fhevm/);
  await assert.rejects(
    grimoireFactory({ GRIMOIRE_MODE: 'fhevm', SEPOLIA_RPC_URL: 'http://x' }),
    /needs GRIMOIRE_PRIVATE_KEY \(/,
  );
});

test('a lab plays a round through the chain: status, verified effect, stone question, reveal', async () => {
  const chain = mockChain();
  const l = new Lab(() => createFhevmGrimoire({ chain, ...fast }), { now: 0 });
  const pl = { id: 1, name: 'a', p: [...CAULDRON], hand: null, belt: [], stone: null, fx: null };
  // A recipe that opens some stone
  const recipe = allRecipes().find((r) => {
    const fx = effectOf(sumsOf(r.map((id) => INGREDIENTS.findIndex((i) => i.id === id))));
    return !fx.backfire && STONES.some((s) => opensStone(s, fx));
  });
  l.cauldron = recipe;
  const { id } = l.brew(pl);
  assert.equal(l.public(0).potions[0].chain.state, 'brewing');
  await settle();
  const snap = l.public(0);
  assert.equal(snap.potions[0].chain.state, 'sealed');
  assert.equal(snap.chain.brewing, 0);
  assert.equal(snap.commitment, snap.chain.createTx);
  assert.ok(l.pick(pl, id));
  const drinking = l.drink(pl, pl, 0, 1000);
  assert.deepEqual(pl.belt, [], 'the potion leaves the satchel at once');
  assert.equal(l.public(0).chain.decrypting, 1);
  const { effect } = await drinking;
  assert.equal(l.drinks, 1);
  assert.equal(pl.fx.scale, effect.scale);
  assert.match(pl.fx.potion, /^p_/);
  assert.ok(!JSON.stringify(l.public(0)).includes(pl.fx.potion), 'the potion handle stays on the server');

  const spot = STONES.find((s) => opensStone(s, pl.fx));
  const index = STONE_SPOTS.findIndex((s) => s.id === spot);
  pl.p = [...STONE_SPOTS[index].stone];
  assert.equal(await l.takeStone(pl, index), true, `${spot} opens on the contract's answer`);
  assert.equal(pl.stone, index);

  const end = l.finish(5000);
  assert.ok(end.reveal instanceof Promise);
  assert.equal((await end.reveal).table.length, 8);
});

// --- Telemetry (shared/fheTelemetry.js) -------------------------------------------------------

/** Words that would betray a secret: recipes, ingredient properties, lock goals. */
const SECRET = new RegExp([...INGREDIENTS.flatMap((i) => [i.id, i.name]), ...PROPERTIES, ...GOALS, 'sums', 'recipe'].join('|'), 'i');

/** Every event must be valid telemetry that normalize() passes through whole: all of it public. */
function checkEvents(events) {
  for (const ev of events) {
    assert.deepEqual(normalize({ t: 'fhe', ...ev }), JSON.parse(JSON.stringify(ev)), JSON.stringify(ev));
    assert.ok(!SECRET.test(JSON.stringify(ev)), `no secret in ${JSON.stringify(ev)}`);
  }
}
/** The stages an operation went through (a stage repeats while its step changes). */
const stagesOf = (events, op) => events.filter((e) => e.op === op).map((e) => e.stage).filter((st, i, all) => st !== all[i - 1]);
const stepsOf = (events, op) => events.filter((e) => e.op === op && e.step).map((e) => `${e.stage}:${e.step}`);

test('telemetry: an FHEVM round reports each operation stage by stage, with handles, txs and proofs only', async () => {
  const chain = mockChain();
  const events = [];
  const g = createFhevmGrimoire({ chain, onTelemetry: (e) => events.push(e), ...fast });
  const g0 = g.fheRoom(); // what a player joining now receives: the pending room
  assert.deepEqual(g0, { kind: 'room', mode: 'fhevm', chainId: 11155111, contract: chain.address, roomId: undefined, handle: undefined, tx: undefined });
  const recipe = allRecipes().find((r) => {
    const fx = effectOf(sumsOf(r.map((id) => INGREDIENTS.findIndex((i) => i.id === id))));
    return !fx.backfire && STONES.some((spot) => opensStone(spot, fx));
  });
  const p = g.mix(recipe, 'Ada');
  const effect = await g.drink(p, 'Ada');
  const fx = { ...withoutChain(effect), potion: p };
  const spot = STONES.find((s) => opensStone(s, fx));
  assert.equal(await g.unlocks(spot, fx, 'Ada'), true);
  await g.reveal();
  checkEvents(events);

  const room = events.find((e) => e.kind === 'room');
  assert.equal(room.tx, g.commitment);
  assert.match(room.handle, /^0x[0-9a-f]{64}$/);
  assert.equal(room.roomId, '1');
  assert.deepEqual(stagesOf(events, 'brew'), ['pending', 'sealed']);
  assert.deepEqual(stagesOf(events, 'drink'), ['pending', 'decrypting', 'verified']);
  assert.deepEqual(stagesOf(events, 'unlock'), ['pending', 'decrypting', 'verified']);
  assert.deepEqual(stagesOf(events, 'reveal'), ['pending', 'decrypting', 'verified']);
  // Step by step, each transaction linked as soon as it is out
  assert.deepEqual(stepsOf(events, 'brew'), ['pending:sending', 'pending:mining']);
  const steps = ['pending:sending', 'pending:mining', 'decrypting:kms', 'decrypting:proving', 'decrypting:proving'];
  assert.deepEqual(stepsOf(events, 'drink'), steps);
  assert.deepEqual(stepsOf(events, 'unlock'), steps);
  assert.deepEqual(stepsOf(events, 'reveal'), steps);
  const drinkSteps = events.filter((e) => e.op === 'drink');
  assert.equal(drinkSteps.find((e) => e.step === 'mining').tx, effect.chain.drinkTx);
  assert.equal(drinkSteps.findLast((e) => e.step === 'proving').tx, effect.chain.finalizeTx);
  const brew = events.filter((e) => e.op === 'brew');
  assert.ok(brew.every((e) => e.id === brew[0].id), 'one id per operation');
  assert.equal(brew.at(-1).by, 'Ada');
  assert.equal(brew.at(-1).handle, g.potionInfo(p).handle);
  const drunk = events.filter((e) => e.op === 'drink').at(-1);
  assert.equal(drunk.tx, effect.chain.finalizeTx);
  assert.match(drunk.proof, /^0x[0-9a-f]{64}$/);
  assert.equal(events.filter((e) => e.op === 'unlock').at(-1).result, 'yes');

  // The HUD's reducer folds them into one entry per operation
  const trail = [g0, ...events];
  assert.ok(trail.findIndex((e) => e.op === 'brew') < trail.findIndex((e, i) => i > 0 && e.kind === 'room'), 'the brew starts before createRoom is mined');
  const hud = trail.reduce((s, e, i) => reduce(s, normalize({ t: 'fhe', ...e }), i), emptyTelemetry());
  assert.deepEqual(hud.ops.map((o) => `${o.op}:${o.stage}`), ['reveal:verified', 'unlock:verified', 'drink:verified', 'brew:sealed']);
  assert.equal(hud.room.roomId, '1');
  const brewEntry = hud.ops.find((o) => o.op === 'brew');
  assert.equal(brewEntry.started, trail.findIndex((e) => e.op === 'brew'), 'the early brew keeps its pending stage');
  assert.ok(brewEntry.handle);
});

test('telemetry: failures are reported as failed, and a cached stone answer asks nothing again', async () => {
  const chain = mockChain();
  chain.drink = async () => {
    throw new Error('execution reverted');
  };
  const events = [];
  const g = createFhevmGrimoire({ chain, onTelemetry: (e) => events.push(e), ...fast });
  await g.drink(g.mix(['bluecap', 'crimsonroot']));
  assert.deepEqual(stagesOf(events, 'drink'), ['pending', 'failed']);
  checkEvents(events);

  const ok = mockChain();
  const seen = [];
  const g2 = createFhevmGrimoire({ chain: ok, onTelemetry: (e) => seen.push(e), ...fast });
  const p = g2.mix(['bluecap', 'crimsonroot']);
  const fx = { ...withoutChain(await g2.drink(p)), potion: p };
  await g2.unlocks('island', fx);
  const asked = seen.filter((e) => e.op === 'unlock').length;
  await g2.unlocks('island', fx);
  assert.equal(seen.filter((e) => e.op === 'unlock').length, asked);
  assert.equal(seen.filter((e) => e.op === 'unlock').at(-1).stage, 'verified');
  checkEvents(seen);
});

test('telemetry: the local grimoire says it is local, and leaks nothing either', () => {
  const events = [];
  const g = createGrimoire({ rng: seeded(7), onTelemetry: (e) => events.push(e) });
  assert.deepEqual(g.fheRoom(), { kind: 'room', mode: 'local' });
  const p = g.mix(['bluecap', 'pumpkin'], 'Ada');
  const fx = g.drink(p, 'Ada');
  g.unlocks('island', null, 'Ada');
  g.unlocks('island', fx.backfire ? null : fx, 'Ada');
  g.reveal();
  checkEvents(events);
  assert.deepEqual(events.map((e) => `${e.op}:${e.stage}`).slice(0, 2), ['brew:sealed', 'drink:verified']);
  assert.ok(events.every((e) => !e.handle && !e.tx && !e.proof), 'no fake chain data');
  assert.equal(events.at(-1).op, 'reveal');
});

test('early answers: a drink applies its proven effect before finalizeDrink is mined', async () => {
  const chain = mockChain({ early: true });
  const events = [];
  const revoked = [];
  const g = createFhevmGrimoire({ chain, onTelemetry: (e) => events.push(e), onRevoked: (ev) => revoked.push(ev), ...fast });
  const p = g.mix(['bluecap', 'crimsonroot']);
  const effect = await g.drink(p, 'Ada'); // resolves while the finalize is still unmined
  assert.equal(effect.chain.finalizeTx, null, 'not mined yet');
  assert.deepEqual(withoutChain(effect), effectOf(sumsOf([0, 1])));
  assert.notEqual(events.filter((e) => e.op === 'drink').at(-1).stage, 'verified', 'verified only once mined');
  chain.mined();
  await settle();
  assert.equal(events.filter((e) => e.op === 'drink').at(-1).stage, 'verified');
  assert.deepEqual(revoked, [], 'the mined effect is the one applied');
  checkEvents(events);
});

test('early answers: a finalize that reverts after its check takes the effect and the stone back', async () => {
  const recipe = allRecipes().find((r) => {
    const fx = effectOf(sumsOf(r.map((id) => INGREDIENTS.findIndex((i) => i.id === id))));
    return !fx.backfire && STONES.some((spot) => opensStone(spot, fx));
  });
  // The drink's finalize reverts: the effect given early is revoked, the potion failed
  const chain = mockChain({ early: true, revert: new Set(['finalizeDrink']) });
  const revoked = [];
  const g = createFhevmGrimoire({ chain, onRevoked: (ev) => revoked.push(ev), ...fast });
  const p = g.mix(recipe);
  assert.ok(await g.drink(p));
  chain.mined();
  await settle();
  assert.deepEqual(revoked, [{ kind: 'drink', potion: p }]);
  assert.equal(g.potionInfo(p).state, 'failed');

  // The stone's finalize reverts after a "yes": the stone is revoked, and asked again next time
  const chain2 = mockChain({ early: true, revert: new Set(['finalizeStone']) });
  const revoked2 = [];
  const g2 = createFhevmGrimoire({ chain: chain2, onRevoked: (ev) => revoked2.push(ev), ...fast });
  const p2 = g2.mix(recipe);
  const drinking = g2.drink(p2);
  await settle();
  chain2.mined(); // the drink's finalize
  const fx = { ...withoutChain(await drinking), potion: p2 };
  const spot = STONES.find((s) => opensStone(s, fx));
  const unlocking = g2.unlocks(spot, fx);
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(await unlocking, true, 'the proven yes, before the block');
  chain2.mined();
  await settle();
  assert.deepEqual(revoked2, [{ kind: 'unlock', potion: p2, spot }]);
});

test('a lab takes back a revoked effect and the stone it opened, out of its socket', () => {
  const l = new Lab(undefined, { now: 0 });
  const pl = { id: 1, name: 'a', p: [...STONE_SPOTS[0].stone], hand: null, belt: [], stone: null, fx: { scale: 1, gravity: 1, speed: 1, until: 9e9, potion: 'p_1' } };
  const other = { id: 2, name: 'b', p: [0, 0, 0], hand: null, belt: [], stone: null, fx: { scale: 1, gravity: 1, speed: 1, until: 9e9, potion: 'p_2' } };
  l.grimoire.unlocks = () => true;
  return l.takeStone(pl, 0).then((took) => {
    assert.equal(took, true);
    pl.p = [...PORTAL.sockets[0]];
    assert.ok(l.placeStone(pl));
    assert.deepEqual(l.revoke({ kind: 'drink', potion: 'p_1' }, [pl, other]), [pl]);
    assert.equal(pl.fx, null);
    assert.ok(other.fx, 'another potion stays');
    assert.equal(l.sockets[0], null, 'out of its socket');
    assert.equal(l.stones[0].at, 'home');
    assert.ok(!JSON.stringify(l.public(0)).includes('p_1'), 'the potion handle stays on the server');
  });
});

test('a finalize another sender mined first: the stored result counts, nothing fizzles or is revoked', async () => {
  const recipe = allRecipes().find((r) => {
    const fx = effectOf(sumsOf(r.map((id) => INGREDIENTS.findIndex((i) => i.id === id))));
    return !fx.backfire && STONES.some((spot) => opensStone(spot, fx));
  });
  // Like server/sepoliaChain.js when its finalize reverts on a result already stored: no 'checked', no tx
  const chain = mockChain();
  for (const name of ['finalizeDrink', 'finalizeStone']) {
    const call = chain[name];
    chain[name] = async (...args) => ({ ...(await call(...args.slice(0, 3))), txHash: null });
  }
  const revoked = [];
  const g = createFhevmGrimoire({ chain, onRevoked: (ev) => revoked.push(ev), ...fast });
  const p = g.mix(recipe);
  const effect = await g.drink(p);
  assert.ok(effect, 'the stored effect applies');
  assert.equal(g.potionInfo(p).state, 'drunk');
  const fx = { ...withoutChain(effect), potion: p };
  const spot = STONES.find((s) => opensStone(s, fx));
  assert.equal(await g.unlocks(spot, fx), true, 'the stored answer opens the stone');
  await settle();
  assert.deepEqual(revoked, []);
});
