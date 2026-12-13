// The satchel's private tasting note (issue #71): shown only on a potion this player brewed, with
// its padlock and "only you can read this", in each decryption state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderBeltSlots } from '../src/ui/hud.js';

const ingredientNames = new Map([
  ['bluecap', 'Bluecap'],
  ['pumpkin', 'Pumpkin'],
]);
const render = (notes) => {
  const el = { innerHTML: '' };
  renderBeltSlots(el, { belt: [1, 2], selected: 0, mine: new Map([[1, 'bluecap+pumpkin']]), notes, ingredientNames });
  return el.innerHTML.split('</div>');
};

test('a decrypted note shows under the brewer’s own potion only', () => {
  const [mine, theirs] = render(new Map([[1, 'unstable'], [2, 'stable']]));
  assert.match(mine, /Bluecap \+ Pumpkin/);
  assert.match(mine, /private-note unstable/);
  assert.match(mine, /Unstable: it will explode/);
  assert.match(mine, /only you can read this/);
  assert.match(mine, /class="note-lock"/);
  // A potion someone else brewed: a mystery, never a note
  assert.match(theirs, /Mystery elixir/);
  assert.doesNotMatch(theirs, /private-note/);
});

test('each decryption state has its line; no note before one arrives', () => {
  for (const [state, text] of [
    ['reading', /Decrypting your private note/],
    ['stable', /Stable: no explosion/],
    ['unreadable', /Private note unreadable/],
  ])
    assert.match(render(new Map([[1, state]]))[0], text);
  assert.doesNotMatch(render(new Map())[0], /private-note/);
  assert.doesNotMatch(render(undefined)[0], /private-note/);
});

// The round's private clue (issue #86): one fact about the grimoire, shown to its holder alone.
const { describeClue, renderPrivateClue, createBannerController } = await import('../src/ui/hud.js');
const { INGREDIENTS } = await import('../shared/grimoire.js');

test('a clue reads as one plain fact, whatever its sign', () => {
  assert.equal(describeClue({ property: 'size', value: -3 }), 'Size −3: makes a potion smaller');
  assert.equal(describeClue({ property: 'gravity', value: 2 }), 'Gravity +2: makes a potion heavier');
  assert.equal(describeClue({ property: 'speed', value: 1 }), 'Speed +1: makes a potion faster');
  assert.equal(describeClue({ property: 'instability', value: 3 }), 'Instability +3: makes a potion more explosive');
  assert.equal(describeClue({ property: 'speed', value: 0 }), 'Speed 0: no effect on speed');
});

test('the clue card names the ingredient, says it is private and asks to share it', () => {
  const el = { innerHTML: '' };
  renderPrivateClue(el, { state: 'ready', sealed: true, ingredient: 'bluecap', property: 'size', value: -3 }, ingredientNames);
  assert.match(el.innerHTML, /Your private clue/);
  assert.match(el.innerHTML, /only you can read this/);
  assert.match(el.innerHTML, /<b>Bluecap<\/b>/);
  assert.match(el.innerHTML, /Size −3: makes a potion smaller/);
  assert.match(el.innerHTML, /tell your team/);
  assert.match(el.title, /your session key alone/);
  renderPrivateClue(el, { state: 'ready', sealed: false, ingredient: 'pumpkin', property: 'speed', value: 1 }, ingredientNames);
  assert.match(el.title, /local grimoire/);
  renderPrivateClue(el, { state: 'reading' }, ingredientNames);
  assert.match(el.innerHTML, /Decrypting your private clue/);
  renderPrivateClue(el, { state: 'unreadable' }, ingredientNames);
  assert.match(el.innerHTML, /Private clue unreadable/);
  renderPrivateClue(el, null, ingredientNames);
  assert.equal(el.innerHTML, '');
});

test('the clue card resolves public ingredient names even before welcome populates ingredientNames', () => {
  const el = { innerHTML: '' };
  // Empty map (before `welcome`) and omitted map both fall back to shared/grimoire.js display names
  renderPrivateClue(el, { state: 'ready', sealed: false, ingredient: 'skullcandle', property: 'size', value: 2 }, new Map());
  assert.match(el.innerHTML, /<b>Skull Candle<\/b>/);
  assert.doesNotMatch(el.innerHTML, /skullcandle/);
  for (const ing of INGREDIENTS) {
    renderPrivateClue(el, { state: 'ready', sealed: false, ingredient: ing.id, property: 'speed', value: 1 }, undefined);
    assert.ok(el.innerHTML.includes(`<b>${ing.name}</b>`), `expected display name for ${ing.id}`);
  }
});

function fakeBannerEl() {
  const classes = new Set();
  return {
    innerHTML: '',
    classes,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    },
  };
}

function fakeClock() {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    pending() {
      return [...timers.entries()];
    },
    fireNext() {
      const first = timers.entries().next().value;
      if (!first) return false;
      timers.delete(first[0]);
      first[1].fn();
      return true;
    },
  };
}

test('a deferred clue banner waits until the boot/title screen clears, then runs its full duration', () => {
  const el = fakeBannerEl();
  const clock = fakeClock();
  let visible = false;
  const banners = createBannerController(el, {
    canShow: () => visible,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });

  // Clue arrives while #boot or #overlay covers the HUD
  banners.show('<b>You hold a private clue</b>', 6, { key: 'clue', defer: true, priority: 1 });
  // Duplicate arrival before entry does not queue a second banner
  banners.show('<b>You hold a private clue</b>', 6, { key: 'clue', defer: true, priority: 1 });
  assert.equal(el.classList.contains('visible'), false);
  assert.equal(clock.pending().length, 0, 'timer must not start while hidden behind #boot');

  // Still hidden on flush -> stays deferred
  banners.flush();
  assert.equal(el.classList.contains('visible'), false);

  // Player enters the game -> banner appears immediately for the full 6 s
  visible = true;
  banners.flush();
  assert.equal(el.classList.contains('visible'), true);
  assert.match(el.innerHTML, /You hold a private clue/);
  assert.equal(clock.pending().length, 1);
  assert.equal(clock.pending()[0][1].ms, 6000);

  // When the timer expires, banner hides and does not replay
  clock.fireNext();
  assert.equal(el.classList.contains('visible'), false);
  banners.flush();
  assert.equal(el.classList.contains('visible'), false);
});

test('a lower-priority off-chain banner queues behind an active or deferred clue banner instead of overwriting it', () => {
  const el = fakeBannerEl();
  const clock = fakeClock();
  let visible = true;
  const banners = createBannerController(el, {
    canShow: () => visible,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });

  // Active clue banner is not stomped when the off-chain notice fires 1.5 s later
  banners.show('<b>You hold a private clue</b>', 6, { key: 'clue', defer: true, priority: 1 });
  banners.show('<b>This round plays off chain</b>', 8, { key: 'offchain', defer: true, queue: true, priority: -1 });
  assert.match(el.innerHTML, /You hold a private clue/);
  assert.equal(clock.pending()[0][1].ms, 6000);

  // Once the clue banner finishes, the queued off-chain notice displays for its full 8 s
  clock.fireNext();
  assert.equal(el.classList.contains('visible'), true);
  assert.match(el.innerHTML, /This round plays off chain/);
  assert.equal(clock.pending()[0][1].ms, 8000);
  clock.fireNext();
  assert.equal(el.classList.contains('visible'), false);

  // Even when both arrive while hidden (in reverse order), priority shows clue first, then off-chain
  visible = false;
  banners.show('<b>This round plays off chain</b>', 8, { key: 'offchain', defer: true, queue: true, priority: -1 });
  banners.show('<b>You hold a private clue</b>', 6, { key: 'clue', defer: true, priority: 1 });
  visible = true;
  banners.flush();
  assert.match(el.innerHTML, /You hold a private clue/);
  clock.fireNext();
  assert.match(el.innerHTML, /This round plays off chain/);

  // Dropping a deferred clue on round reset cancels it before it ever shows
  banners.clear();
  visible = false;
  banners.show('<b>You hold a private clue</b>', 6, { key: 'clue', defer: true, priority: 1 });
  banners.drop('clue');
  visible = true;
  banners.flush();
  assert.equal(el.classList.contains('visible'), false);
});

const { renderRevealLedger } = await import('../src/ui/hud.js');
const { readPrivateClue } = await import('../src/web3/privateClue.js');
const { readTastingNote } = await import('../src/web3/tastingNote.js');
const { GRIMOIRE_CONTRACT } = await import('../shared/contract.js');

test('renderRevealLedger handles a null finalizeTx (permissionless finalize mined by another sender)', () => {
  const el = fakeBannerEl();
  const msg = {
    t: 'victory',
    ms: 120_000,
    stones: 3,
    brews: 2,
    drinks: 2,
    team: ['Judge'],
    commitment: `0x${'a'.repeat(64)}`,
    reveal: {
      table: INGREDIENTS.map((i) => ({ id: i.id, size: 0, gravity: 0, speed: 0, instability: 0 })),
      chain: {
        roomId: '1',
        contract: GRIMOIRE_CONTRACT.address,
        createTx: `0x${'a'.repeat(64)}`,
        revealTx: `0x${'b'.repeat(64)}`,
        finalizeTx: null,
      },
    },
  };
  renderRevealLedger(el, {
    msg,
    hash: null,
    commitmentSeen: msg.commitment,
    ingredients: new Map(INGREDIENTS.map((i) => [i.id, i])),
    verified: { ok: true, effects: 2, stones: 3, won: true },
  });
  assert.match(el.innerHTML, /Checked on Sepolia by this browser/);
  assert.match(el.innerHTML, /verified on chain/);
});

test('readPrivateClue and readTastingNote retry transient RPC/relayer lag and reject unknown contracts', async () => {
  const account = { address: '0x1111111111111111111111111111111111111111' };
  const handle = `0x${'1'.repeat(64)}`;
  const where = { roomId: '1', contract: GRIMOIRE_CONTRACT.address, chainId: 11155111 };

  // Unknown contract rejects immediately without calling RPC
  await assert.rejects(
    readPrivateClue(account, { ...where, contract: '0x0000000000000000000000000000000000000001' }, { tries: 3, delayMs: 0 }),
    /unknown contract/,
  );
  await assert.rejects(
    readTastingNote(account, { handle, contract: '0x0000000000000000000000000000000000000001', chainId: 11155111 }, { tries: 3, delayMs: 0 }),
    /unknown contract/,
  );

  // Lagging RPC returns isSealed=false on attempt 1, then succeeds on attempt 2
  let clueReads = 0;
  const fakeClient = {
    readContract: async () => (++clueReads === 1 ? [false, 0, 0, handle] : [true, 2, 0, handle]),
  };
  const fakeSdk = {
    decryption: {
      decryptValues: async () => ({ [handle]: 0n }), // biased 0 -> value -3
    },
  };
  const clue = await readPrivateClue(account, where, { tries: 3, delayMs: 0, client: fakeClient, sdk: fakeSdk });
  assert.equal(clueReads, 2);
  assert.deepEqual(clue, { ingredient: 'marshfrog', property: 'size', value: -3 });

  // Relayer fails on attempt 1, then returns boolean on attempt 2
  let noteCalls = 0;
  const noteSdk = {
    decryption: {
      decryptValues: async () => {
        if (++noteCalls === 1) throw new Error('ACL not indexed yet');
        return { [handle]: true };
      },
    },
  };
  assert.equal(
    await readTastingNote(account, { handle, contract: GRIMOIRE_CONTRACT.address, chainId: 11155111 }, { tries: 3, delayMs: 0, sdk: noteSdk }),
    true,
  );
  assert.equal(noteCalls, 2);
});
