import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Parties, STARTED_TTL_MS } from '../party.js';
import { CODE_ALPHABET, CODE_LENGTH, MAX_PARTY, isCode, normalizeCode } from '../../shared/party.js';
import { SKINS, STARTER_SKINS, freeSkin, isSkin } from '../../shared/skins.js';

const member = (id, extra = {}) => ({ id, name: `P${id}`, hue: 1, wallet: null, ...extra });
const fresh = () => {
  let room = 0;
  return new Parties({ newRoom: (code) => `party-${code}-${++room}` });
};

test('create: a 5-character code from the unambiguous alphabet, creator hosts', () => {
  const parties = fresh();
  const party = parties.create(member(1));
  assert.equal(party.code.length, CODE_LENGTH);
  assert.ok([...party.code].every((c) => CODE_ALPHABET.includes(c)));
  assert.ok(!/[01OIL]/.test(party.code));
  assert.equal(party.host, 1);
  assert.equal(parties.of(1), party);
});

test('codes: typed codes are normalized and checked', () => {
  assert.equal(normalizeCode(' ab-c2d '), 'ABC2D');
  assert.ok(isCode('ABC2D'));
  assert.ok(!isCode('ABC0D'));
  assert.ok(!isCode('ABCD'));
});

test('join by code: members listed in order, unknown code and full party refused', () => {
  const parties = fresh();
  const { code } = parties.create(member(1));
  assert.equal(parties.join('ZZZZZ', member(2)), 'unknown');
  for (let id = 2; id <= MAX_PARTY; id++) assert.equal(typeof parties.join(code, member(id)), 'object');
  assert.equal(parties.join(code, member(99)), 'full');
  const view = Parties.view(parties.of(1), 1);
  assert.deepEqual(view.members.map((m) => m.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(view.room, null);
});

test('start: host only, once every other member is ready', () => {
  const parties = fresh();
  const { code } = parties.create(member(1));
  parties.join(code, member(2));
  assert.equal(parties.start(2), 'not-host');
  assert.equal(parties.start(1), 'not-ready');
  parties.setReady(2, true);
  const party = parties.start(1);
  assert.equal(party.room, `party-${code}-1`);
  assert.equal(parties.start(1).room, party.room, 'a second click keeps the same room');
});

test('solo: a host alone can launch at once', () => {
  const parties = fresh();
  parties.create(member(1));
  assert.ok(parties.start(1).room);
});

test('leave: the next member hosts, an empty lobby party disappears', () => {
  const parties = fresh();
  const { code } = parties.create(member(1));
  parties.join(code, member(2));
  parties.leave(1);
  assert.equal(parties.of(2).host, 2);
  parties.leave(2);
  assert.equal(parties.join(code, member(3)), 'unknown');
});

test('a launched party still lets late friends in, then expires', () => {
  const parties = fresh();
  const { code } = parties.create(member(1), 0);
  const { room } = parties.start(1, 0);
  parties.leave(1, 10); // went to the game
  const late = parties.join(code, member(2), 1000);
  assert.equal(late.room, room);
  parties.leave(2, 1000);
  parties.sweep(STARTED_TTL_MS + 1001);
  assert.equal(parties.join(code, member(3), STARTED_TTL_MS + 1002), 'unknown');
});

test('joining another party leaves the first one', () => {
  const parties = fresh();
  const a = parties.create(member(1));
  const b = parties.create(member(2));
  parties.join(a.code, member(3));
  parties.join(b.code, member(3));
  assert.deepEqual(a.members.map((m) => m.id), [1]);
  assert.deepEqual(b.members.map((m) => m.id), [2, 3]);
});

test('launched: only a room a party started', () => {
  const parties = fresh();
  const party = parties.create(member(1));
  assert.equal(parties.launched('party-x-1'), false);
  parties.start(1);
  assert.ok(parties.launched(party.room));
  assert.equal(parties.launched('lobby'), false);
});

test('skins: a member without a pick gets one nobody wears; a pick is kept, even a shared one', () => {
  const parties = fresh();
  const { code } = parties.create(member(1));
  parties.join(code, member(2));
  parties.join(code, member(3, { skin: 'toadstool' }));
  const [a, b, c] = Parties.view(parties.of(1), 1).members.map((m) => m.skin);
  assert.ok(isSkin(a) && isSkin(b) && a !== b);
  assert.equal(c, 'toadstool');
  parties.update(2, { skin: 'golden' });
  parties.join(code, member(4));
  const skins = Parties.view(parties.of(1), 1).members.map((m) => m.skin);
  assert.deepEqual(skins.slice(0, 3), [a, 'golden', 'toadstool']);
  assert.ok(!skins.slice(0, 3).includes(skins[3]));
});

test('freeSkin: a random unworn starter skin, any starter once every starter is worn', () => {
  const ids = STARTER_SKINS;
  assert.ok(ids.length >= 2 && ids.every((id) => SKINS.find((s) => s.id === id).starter));
  assert.equal(freeSkin([], () => 0), ids[0]);
  assert.equal(freeSkin([], () => 0.999), ids.at(-1));
  assert.equal(freeSkin([ids[0], ids[2]], () => 0), ids[1]);
  assert.equal(freeSkin([ids[0], ids[2]], () => 0.999), ids.at(-1));
  assert.equal(freeSkin(ids.slice(1), () => 0.5), ids[0]);
  assert.equal(freeSkin(ids, () => 0.999), ids.at(-1));
  const seen = new Set(Array.from({ length: 400 }, () => freeSkin([])));
  assert.equal(seen.size, ids.length, 'every starter can be the starting one');
  assert.ok(SKINS.every((s) => isSkin(s.id)) && !isSkin('nope') && !isSkin(undefined));
  assert.equal(new Set(SKINS.map((s) => s.id)).size, SKINS.length);
});
