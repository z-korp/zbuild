import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLaunchMode } from '../src/launchMode.js';

test('parseLaunchMode: default landing (/) and ?web3=1 / ?lobby=1 open the Web3 party lobby', () => {
  assert.deepEqual(parseLaunchMode(''), { mode: 'web3', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?web3=1'), { mode: 'web3', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?lobby=1'), { mode: 'web3', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?bots=2&grass=low'), { mode: 'web3', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?offline=0'), { mode: 'web3', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?offline=false'), { mode: 'web3', room: null, partyCode: '' });
});

test('parseLaunchMode: ?offline=1 and ?web3=0 open the local offline solo title screen', () => {
  assert.deepEqual(parseLaunchMode('?offline=1'), { mode: 'offline', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?offline'), { mode: 'offline', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?offline=true'), { mode: 'offline', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?web3=0'), { mode: 'offline', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?web3=false'), { mode: 'offline', room: null, partyCode: '' });
  assert.deepEqual(parseLaunchMode('?offline=1&bots=1'), { mode: 'offline', room: null, partyCode: '' });
});

test('parseLaunchMode: ?party=<code> opens the Web3 lobby and normalizes the invite code', () => {
  assert.deepEqual(parseLaunchMode('?party=ABCDE'), { mode: 'web3', room: null, partyCode: 'ABCDE' });
  assert.deepEqual(parseLaunchMode('?party=abcde'), { mode: 'web3', room: null, partyCode: 'ABCDE' });
  assert.deepEqual(parseLaunchMode('?party=bad'), { mode: 'web3', room: null, partyCode: '' });
});

test('parseLaunchMode: ?room=<id> joins the relay room directly, keeping any party code for rejoin', () => {
  assert.deepEqual(parseLaunchMode('?room=solo'), { mode: 'room', room: 'solo', partyCode: '' });
  assert.deepEqual(parseLaunchMode('?party=ABCDE&room=party-ABCDE-1f2e'), {
    mode: 'room',
    room: 'party-ABCDE-1f2e',
    partyCode: 'ABCDE',
  });
  assert.deepEqual(parseLaunchMode(new URLSearchParams('?room=solo&offline=1')), {
    mode: 'room',
    room: 'solo',
    partyCode: '',
  });
});
