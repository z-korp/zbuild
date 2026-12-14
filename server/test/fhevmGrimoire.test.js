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
  STONE_RULE,
  UNSTABLE_AT,
} from '../grimoire.js';
import { Lab } from '../lab.js';
import { CAULDRON, PORTAL, STONE_SPOTS } from '../../shared/level.js';
import { GOALS, STONES, toGameSums } from '../../contracts/src/blindBrewGrimoire.ts';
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
 * the table "encrypted" (only handles leave it) and decrypts a handle only once the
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
  const checked = { finalizeDrink: (r) => ({ effect: r.effect }) };
  // Like server/sepoliaChain.js: a transaction's `progress` hears it is out, before its receipt
  for (const name of ['createRoom', 'brew', 'sealClue', 'drink', 'finalizeDrink', 'openStone', 'revealGrimoire', 'finalizeReveal']) {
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
      rooms.set(roomId, { rows, potions: [], clues: new Map(), stones: new Set(), state: 'active' });
      return { roomId, handle: rows[0], txHash: tx() };
    },
    async brew(roomId, ids, brewer) {
      calls.push(`brew ${ids.join(',')}${brewer ? ` for ${brewer}` : ''}`);
      const room = rooms.get(roomId);
      room.potions.push({ ids, state: 'brewed', handle: handle(sumsOf(ids)) });
      const noteHandle = brewer ? handle(effectFor(sumsOf(ids)).backfire) : null;
      return { potionId: BigInt(room.potions.length - 1), handle: room.potions.at(-1).handle, noteHandle, txHash: tx() };
    },
    async sealClue(roomId, player) {
      calls.push(`sealClue ${player}`);
      const room = rooms.get(roomId);
      if (room.clues.has(player)) throw new Error('ClueAlreadySealed');
      // One field of one row: a handle of its own, granted to the player alone (never public)
      room.clues.set(player, handle(values.get(room.rows[room.clues.size]) & 31));
      return { handle: room.clues.get(player), txHash: tx() };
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
    async finalizeDrink(roomId, potionId, ingredientCount, d) {
      calls.push(`finalizeDrink ${potionId}`);
      const potion = rooms.get(roomId).potions[Number(potionId)];
      check(d, [potion.effectHandle]);
      potion.state = 'drunk';
      return { effect: values.get(potion.effectHandle), txHash: tx() };
    },
    async openStone(roomId, potionId, stone) {
      calls.push(`openStone ${potionId} ${STONES[stone]}`);
      const room = rooms.get(roomId);
      const potion = room.potions[Number(potionId)];
      if (room.state !== 'active') throw new Error('WrongRoomState');
      if (potion?.state !== 'drunk') throw new Error('WrongPotionState');
      // The contract's rule on the stored effect
      if (!opensStone(STONES[stone], effectOf(toGameSums(values.get(potion.effectHandle))))) throw new Error('StoneStaysShut');
      if (room.stones.has(stone)) throw new Error('StoneAlreadyOpen');
      room.stones.add(stone);
      return { won: room.stones.size === STONES.length, txHash: tx() };
    },
    async revealGrimoire(roomId) {
      calls.push('revealGrimoire');
      rooms.get(roomId).state = 'revealing';
      const { rows } = rooms.get(roomId);
      rows.forEach((h) => publicHandles.add(h));
      return { handles: [...rows], txHash: tx() };
    },
    async finalizeReveal(roomId, d) {
      calls.push('finalizeReveal');
      const { rows } = rooms.get(roomId);
      check(d, rows);
      return { table: rows.map((h) => values.get(h)), txHash: tx() };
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

test('a brew for a session address seals a tasting note the relay can only point to, never read', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const brewer = '0x00000000000000000000000000000000000000Ad';
  const mine = g.mix(['bluecap', 'crimsonroot'], 'Ada', brewer);
  const bots = g.mix(['moonfin', 'amethyst'], 'bot');
  const note = await g.tastingNote(mine);
  assert.deepEqual(chain.calls.slice(1), [`brew 0,1 for ${brewer}`, 'brew 3,4']);
  assert.match(note.handle, /^0x[0-9a-f]{64}$/);
  assert.equal(note.contract, chain.address);
  assert.equal(note.chainId, 11155111);
  // The note is granted to the brewer alone: the relay cannot publicly decrypt it either
  await assert.rejects(chain.publicDecrypt([note.handle]));
  assert.equal(await g.tastingNote(bots), null, 'no brewer, no note');
  assert.equal(await g.tastingNote('p_unknown'), null);
});

test('a clue is sealed on chain for the player\'s session address: the relay only learns where it is', async () => {
  const chain = mockChain();
  const events = [];
  const g = createFhevmGrimoire({ chain, onTelemetry: (e) => events.push(e), ...fast });
  const ada = '0x00000000000000000000000000000000000000Ad';
  const bob = '0x00000000000000000000000000000000000000B0';
  const where = await g.clue('seat-ada', 'Ada', ada);
  assert.deepEqual(where, { roomId: '1', contract: chain.address, chainId: 11155111 }, 'no value, no handle: the browser reads clueOf itself');
  assert.equal(await g.clue('seat-ada', 'Ada', ada), where, 'a rejoin reads the same clue, sealed once');
  assert.equal(await g.clue('seat-anon', 'Anon', null), null, 'no session address, no clue');
  await g.clue('seat-anon', 'Anon', bob); // their session checked out since: now they get one
  assert.deepEqual(chain.calls.filter((c) => c.startsWith('sealClue')), [`sealClue ${ada}`, `sealClue ${bob}`]);
  // Granted to the player alone: the relay cannot publicly decrypt it
  const sealed = events.filter((e) => e.op === 'clue' && e.stage === 'sealed');
  assert.equal(sealed.length, 2);
  await assert.rejects(chain.publicDecrypt([sealed[0].handle]));
  assert.deepEqual(stagesOf(events, 'clue'), ['pending', 'sealed', 'pending', 'sealed']);
  checkEvents(events);
});

test('clues: at most MAX_CLUES per room, and a failed seal answers null', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const address = (k) => `0x${String(k + 1).padStart(40, '0')}`;
  for (let k = 0; k < 8; k++) assert.ok(await g.clue(`seat-${k}`, `P${k}`, address(k)));
  assert.equal(await g.clue('seat-late', 'Late', address(8)), null);
  assert.equal(chain.calls.filter((c) => c.startsWith('sealClue')).length, 8);

  // The same session key in a second seat: the contract refuses, the relay answers null and the
  // round plays on (no chain error for the HUD)
  const logged = [];
  const events = [];
  const other = createFhevmGrimoire({ chain: mockChain(), onTelemetry: (e) => events.push(e), ...fast, log: { error: (m) => logged.push(m) } });
  assert.ok(await other.clue('seat-a', 'A', address(0)));
  assert.equal(await other.clue('seat-b', 'B', address(0)), null);
  assert.match(logged.join(), /sealClue: ClueAlreadySealed/);
  assert.equal(other.info().error, null);
  assert.deepEqual(stagesOf(events, 'clue'), ['pending', 'sealed', 'pending', 'failed']);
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

test('only the drunk potion\'s effect is ever decrypted during play, never the table', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const a = g.mix(['bluecap', 'crimsonroot']);
  g.mix(['moonfin', 'amethyst']);
  await g.drink(a);
  assert.equal(chain.publicHandles.size, 1, 'one packed effect handle');
});

test('stones open by the public rule on the proven effect, for every potion and stone, with no chain call', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const local = createGrimoire();
  let opened = 0;
  for (const recipe of allRecipes()) {
    const potion = g.mix(recipe);
    const effect = await g.drink(potion);
    const fx = effect.backfire ? null : { ...withoutChain(effect), potion };
    const calls = chain.calls.length;
    for (const spot of STONES) {
      const opens = g.unlocks(spot, fx);
      assert.equal(opens, local.unlocks(spot, fx), `${recipe.join('+')} at ${spot}`);
      if (opens) opened++;
    }
    assert.equal(chain.calls.length, calls, 'the rule is public: nothing asked on chain');
  }
  assert.ok(opened > 0, 'some potions open stones');
});

test('wonRoom: the room id once the third stone is recorded on chain (RoomWon), null before', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  assert.equal(await g.wonRoom(), null, 'no stone yet');
  const open = new Set();
  for (const recipe of allRecipes()) {
    if (open.size === STONES.length) break;
    const potion = g.mix(recipe);
    const effect = await g.drink(potion);
    if (effect.backfire) continue;
    for (const spot of STONES) if (!open.has(spot) && g.unlocks(spot, { ...withoutChain(effect), potion })) open.add(spot);
  }
  assert.equal(open.size, STONES.length, 'a fair table opens every stone');
  const roomId = await g.wonRoom();
  assert.equal(String(roomId), g.info().roomId);
  assert.equal(g.info().won, true);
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
});

test('a relayer that is not ready yet is retried', async () => {
  const chain = mockChain({ failDecrypts: 2 });
  const g = createFhevmGrimoire({ chain, ...fast });
  assert.ok(await g.drink(g.mix(['bluecap', 'crimsonroot'])));
  assert.equal(chain.calls.filter((c) => c === 'publicDecrypt').length, 3);
});

test('a chain failure fizzles the potion and is reported', async () => {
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

test('reveal decrypts the packed table with a proof checked on chain, once', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const [first, second] = [g.reveal(), g.reveal()];
  assert.equal(first, second);
  const revealed = await first;
  assert.deepEqual(revealed.table, INGREDIENTS.map(({ id }) => ({ id, ...TABLE[id] })));
  assert.equal(revealed.locks, undefined, 'the stone rule is public: not part of the reveal');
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

test('a lab plays a round through the chain: status, verified effect, stone, reveal', async () => {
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
  assert.equal(await l.takeStone(pl, index), true, `${spot} opens by the public rule on the proven effect`);
  assert.equal(pl.stone, index);

  const end = l.finish(5000);
  assert.ok(end.reveal instanceof Promise);
  assert.equal((await end.reveal).table.length, 8);
});

// --- Telemetry (shared/fheTelemetry.js) -------------------------------------------------------

/** Words that would betray a secret: recipes, ingredient properties (goals are public, but never sent either). */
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
  assert.equal(g.unlocks(spot, fx, 'Ada'), true);
  await g.reveal();
  checkEvents(events);
  const calls = chain.calls.filter((c) => /^(openStone|revealGrimoire)/.test(c));
  assert.deepEqual(calls, [`openStone 0 ${spot}`, 'revealGrimoire'], 'the stone is on chain before the round closes');

  const room = events.find((e) => e.kind === 'room');
  assert.equal(room.tx, g.commitment);
  assert.match(room.handle, /^0x[0-9a-f]{64}$/);
  assert.equal(room.roomId, '1');
  assert.deepEqual(stagesOf(events, 'brew'), ['pending', 'sealed']);
  assert.deepEqual(stagesOf(events, 'drink'), ['pending', 'decrypting', 'verified']);
  assert.deepEqual(stagesOf(events, 'unlock'), ['pending', 'verified'], 'recorded on chain by openStone');
  assert.deepEqual(stagesOf(events, 'reveal'), ['pending', 'decrypting', 'verified']);
  // Step by step, each transaction linked as soon as it is out
  assert.deepEqual(stepsOf(events, 'brew'), ['pending:sending', 'pending:mining']);
  const steps = ['pending:sending', 'pending:mining', 'decrypting:kms', 'decrypting:proving', 'decrypting:proving'];
  assert.deepEqual(stepsOf(events, 'drink'), steps);
  assert.deepEqual(stepsOf(events, 'reveal'), steps);
  assert.deepEqual(stepsOf(events, 'unlock'), ['pending:sending', 'pending:mining']);
  assert.match(events.filter((e) => e.op === 'unlock').at(-1).tx, /^0x/);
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

test('telemetry: failures are reported as failed', async () => {
  const chain = mockChain();
  chain.drink = async () => {
    throw new Error('execution reverted');
  };
  const events = [];
  const g = createFhevmGrimoire({ chain, onTelemetry: (e) => events.push(e), ...fast });
  await g.drink(g.mix(['bluecap', 'crimsonroot']));
  assert.deepEqual(stagesOf(events, 'drink'), ['pending', 'failed']);
  checkEvents(events);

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

test('early answers: a drink finalize that reverts after its check takes the effect back', async () => {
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
  const call = chain.finalizeDrink;
  chain.finalizeDrink = async (...args) => ({ ...(await call(...args.slice(0, 4))), txHash: null });
  const revoked = [];
  const g = createFhevmGrimoire({ chain, onRevoked: (ev) => revoked.push(ev), ...fast });
  const p = g.mix(recipe);
  const effect = await g.drink(p);
  assert.ok(effect, 'the stored effect applies');
  assert.equal(g.potionInfo(p).state, 'drunk');
  const fx = { ...withoutChain(effect), potion: p };
  const spot = STONES.find((s) => opensStone(s, fx));
  assert.equal(g.unlocks(spot, fx), true, 'the stored effect opens the stone');
  await settle();
  assert.deepEqual(revoked, []);
});

test('FHEVM thrown handoff preserves the first taker’s on-chain openStone and needs no teammate potion', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const lab = new Lab(() => g);
  const recipe = allRecipes().find((r) => {
    const fx = effectOf(sumsOf(r.map((id) => INGREDIENTS.findIndex((i) => i.id === id))));
    return !fx.backfire && opensStone('island', fx);
  });
  const potion = g.mix(recipe, 'Ada');
  const effect = await g.drink(potion, 'Ada');
  const ada = { id: 1, name: 'Ada', p: [...STONE_SPOTS[0].stone], fx: { ...withoutChain(effect), potion }, hand: null, stone: null, belt: [] };
  assert.equal(await lab.takeStone(ada, 0), true);
  // Recording starts at the initial unlock (asynchronously after finalize), never at handoff.
  for (let i = 0; i < 50 && !chain.calls.some((c) => c.startsWith('openStone')); i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(chain.calls.filter((c) => c.startsWith('openStone')), ['openStone 0 island']);
  ada.p = [0, 0, 5];
  ada.fx = null; // original drink may expire while carrying
  assert.equal(lab.throwStone(ada, [0, 0, -1], 0), true);
  lab.stepStones(7000);
  const bob = { id: 2, name: 'Bob', p: [...lab.stones[0].p], fx: null, hand: null, stone: null, belt: [] };
  assert.equal(await lab.takeStone(bob, 0), true);
  assert.equal(lab.stones[0].openedBy, potion);
  assert.equal(lab.placeStone(bob), true);
  await g.reveal();
  assert.deepEqual(chain.calls.filter((c) => c.startsWith('openStone')), ['openStone 0 island'], 'one original proven opening, no duplicate transaction');
});

test('burrow as third stone: full inventory, pending openStone, and expired Tiny agree with the proven drink', async () => {
  const chain = mockChain();
  const g = createFhevmGrimoire({ chain, ...fast });
  const lab = new Lab(() => g);
  const pl = { id: 1, name: 'Noe', p: [...CAULDRON], hand: null, pouch: [], belt: [], stone: null, fx: null };
  let finishOpening;
  const originalOpen = chain.openStone;
  chain.openStone = async (...args) => {
    if (args[2] === 2) await new Promise((resolve) => { finishOpening = resolve; });
    return originalOpen(...args);
  };
  for (let id = 0; id < 3; id++) {
    const spot = STONE_SPOTS[id];
    const recipe = allRecipes().find((r) => opensStone(spot.id, effectOf(sumsOf(r.map((ing) => INGREDIENTS.findIndex((i) => i.id === ing))))));
    const potion = g.mix(recipe);
    const fx = await g.drink(potion);
    pl.fx = { ...fx, potion, until: Date.now() + 30000 };
    pl.p = [...spot.stone];
    if (id === 2) {
      // A historically proven Tiny drink alone is insufficient: the active effect is required.
      lab.expire([pl], pl.fx.until + 1);
      assert.equal(await lab.takeStone(pl, id), 'locked');
      pl.fx = { ...fx, potion, until: Date.now() + 30000 };
      pl.hand = 'bluecap'; pl.pouch = ['moonfin', 'amethyst'];
    }
    assert.equal(await lab.takeStone(pl, id), true);
    assert.equal(pl.hand, null);
    assert.equal(pl.pouch.length, 0);
    pl.p = [PORTAL.x, 0, PORTAL.z + 2];
    assert.equal(lab.placeStone(pl), true);
    await settle();
  }
  assert.equal(lab.portalOpen, true, 'pending chain recording never blocks the third pickup/socket');
  assert.equal(typeof finishOpening, 'function');
  finishOpening();
  assert.equal(await g.wonRoom(), 1n, 'third openStone records the win after the proven drink');
  assert.equal(chain.calls.filter((c) => c.startsWith('openStone')).length, 3);
});

test('concurrent revealGrimoire triggered by a third party completes cleanly in both Revealing and Revealed states', async () => {
  // Case 1: room already Revealing (txHash: null) -> proceeds to publicDecrypt + finalizeReveal
  const chain1 = mockChain();
  const events1 = [];
  const origReveal1 = chain1.revealGrimoire;
  chain1.revealGrimoire = async (roomId) => {
    const res = await origReveal1(roomId);
    return { handles: res.handles, txHash: null };
  };
  const g1 = createFhevmGrimoire({ chain: chain1, onTelemetry: (e) => events1.push(e), ...fast });
  const r1 = await g1.reveal();
  assert.deepEqual(r1.table, INGREDIENTS.map(({ id }) => ({ id, ...TABLE[id] })));
  assert.equal(r1.chain.revealTx, null);
  assert.match(r1.chain.finalizeTx, /^0x/);
  checkEvents(events1);

  // Case 2: room already Revealed (table already on chain) -> skips publicDecrypt and finalizeReveal
  const chain2 = mockChain();
  const events2 = [];
  const origReveal2 = chain2.revealGrimoire;
  chain2.revealGrimoire = async (roomId) => {
    const res = await origReveal2(roomId);
    return { handles: res.handles, txHash: null, table: INGREDIENTS.map(({ id }) => pack(TABLE[id])) };
  };
  const g2 = createFhevmGrimoire({ chain: chain2, onTelemetry: (e) => events2.push(e), ...fast });
  const r2 = await g2.reveal();
  assert.deepEqual(r2.table, INGREDIENTS.map(({ id }) => ({ id, ...TABLE[id] })));
  assert.equal(r2.chain.revealTx, null);
  assert.equal(r2.chain.finalizeTx, null);
  assert.equal(chain2.calls.includes('publicDecrypt'), false, 'skips redundant relayer decrypt when table is already stored');
  assert.equal(chain2.calls.includes('finalizeReveal'), false, 'skips redundant finalizeReveal when table is already stored');
  checkEvents(events2);
});

test('single retry budget and ambiguous broadcast: fhevmGrimoire never retries exhausted or ambiguous sends', async () => {
  const { retryPolicy } = await import('../sepoliaChain.js');

  // Exhausted HCUBlockLimitExceeded inside sepoliaChain.send() is not retried again by fhevmGrimoire
  const chain1 = mockChain();
  let brewCalls1 = 0;
  chain1.retryPolicy = retryPolicy;
  chain1.brew = async () => {
    brewCalls1++;
    throw Object.assign(new Error('block HCU full'), { code: 'HCU_BLOCK_LIMIT_EXCEEDED', retriesExhausted: true });
  };
  const g1 = createFhevmGrimoire({ chain: chain1, ...fast });
  assert.equal(await g1.drink(g1.mix(['bluecap', 'crimsonroot'])), null);
  assert.equal(brewCalls1, 1, 'no double retry loop after sepoliaChain exhausts its budget');

  // Ambiguous broadcast is never retried by fhevmGrimoire (zero double send)
  const chain2 = mockChain();
  let brewCalls2 = 0;
  chain2.retryPolicy = retryPolicy;
  chain2.brew = async () => {
    brewCalls2++;
    throw Object.assign(new Error('socket hang up'), { code: 'NETWORK_ERROR', sent: true, ambiguous: true });
  };
  const g2 = createFhevmGrimoire({ chain: chain2, ...fast });
  assert.equal(await g2.drink(g2.mix(['bluecap', 'crimsonroot'])), null);
  assert.equal(brewCalls2, 1, 'ambiguous broadcast must never trigger a second send');
});
