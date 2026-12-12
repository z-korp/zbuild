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
const { describeClue, renderPrivateClue } = await import('../src/ui/hud.js');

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
