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
