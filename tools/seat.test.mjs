import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameHref } from '../src/seat.js';

test('gameHref: the room always, so a reload rejoins even after the relay forgot the party', () => {
  const href = gameHref('http://x/?party=ABCDE&bots=1', 'party-ABCDE-1f2e', 'ABCDE');
  const url = new URL(href);
  assert.equal(url.searchParams.get('room'), 'party-ABCDE-1f2e');
  assert.equal(url.searchParams.get('party'), 'ABCDE');
  assert.equal(url.searchParams.get('bots'), '1', 'other parameters stay');
});

test('gameHref: lobby and offline switches go, no party code without a party', () => {
  const url = new URL(gameHref('http://x/?web3=1&lobby=1&offline=1&room=old', 'r1'));
  assert.deepEqual([...url.searchParams.keys()], ['room']);
  assert.equal(url.searchParams.get('room'), 'r1');
});
