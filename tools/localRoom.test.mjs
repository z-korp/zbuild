import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { commit, createGrimoire, INGREDIENTS } from '../shared/grimoire.js';
import { CAULDRON, FORAGE_SPOTS, PORTAL, STONE_SPOTS } from '../shared/level.js';
import { LocalRoom } from '../src/localRoom.js';

function connectClient(room) {
  const msgs = [];
  const ws = room.connect();
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  return {
    ws,
    msgs,
    send: (msg) => ws.send(JSON.stringify(msg)),
    flush: () => new Promise((r) => setTimeout(r, 10)),
  };
}

test('shared/grimoire commit() matches node:crypto SHA-256 byte-for-bit', () => {
  const sample = { salt: 'deadbeef', table: [{ id: 'bluecap', size: 1, gravity: -2, speed: 3, instability: 0 }] };
  const expected = createHash('sha256').update(JSON.stringify(sample)).digest('hex');
  assert.equal(commit(sample), expected);
  const g = createGrimoire();
  assert.equal(g.commitment, createHash('sha256').update(JSON.stringify(g.reveal())).digest('hex'));
});

test('LocalRoom hands each player a private clue of their own, bots none, and a new one each round', async () => {
  const room = new LocalRoom({ dev: true, restartMs: 60_000 });
  try {
    const [ada, bob, bot] = [connectClient(room), connectClient(room), connectClient(room)];
    await ada.flush();
    ada.send({ t: 'hello', name: 'Ada' });
    bob.send({ t: 'hello', name: 'Bob' });
    bot.send({ t: 'hello', name: 'Bot', bot: true });
    await ada.flush();
    const clueOf = (c) => c.msgs.filter((m) => m.t === 'clue').map((m) => m.clue);
    assert.equal(clueOf(ada).length, 1);
    assert.equal(clueOf(bob).length, 1);
    assert.equal(clueOf(bot).length, 0, 'a bot gets no clue');
    assert.notEqual(clueOf(ada)[0].ingredient, clueOf(bob)[0].ingredient, 'two players, two different ingredients');
    // True: the clue is that field of the grimoire the room reveals at the end
    const table = Object.fromEntries(room.lab.grimoire.reveal().table.map((row) => [row.id, row]));
    for (const c of [...clueOf(ada), ...clueOf(bob)]) assert.equal(c.value, table[c.ingredient][c.property]);

    room.restart();
    await ada.flush();
    assert.equal(clueOf(ada).length, 2, 'a new round, a new clue');
    const next = Object.fromEntries(room.lab.grimoire.reveal().table.map((row) => [row.id, row]));
    assert.equal(clueOf(ada)[1].value, next[clueOf(ada)[1].ingredient][clueOf(ada)[1].property]);
  } finally {
    room.close();
  }
});

test('LocalRoom plays a complete offline round from forage to victory with verified SHA-256 reveal', async () => {
  const room = new LocalRoom({ dev: true });
  try {
    const client = connectClient(room);
    await client.flush();

    const welcome = client.msgs.find((m) => m.t === 'welcome');
    assert.ok(welcome, 'receives welcome without relay or wallet');
    assert.equal(welcome.ingredients.length, INGREDIENTS.length);

    const labInit = client.msgs.find((m) => m.t === 'lab');
    assert.ok(labInit?.commitment && /^[0-9a-f]{64}$/.test(labInit.commitment), 'publishes SHA-256 commitment');

    // Forage 2 ingredients, pour into cauldron, brew, pick up, drink
    for (const idx of [0, 1]) {
      const spot = FORAGE_SPOTS[idx];
      client.send({ t: 'state', p: [...spot.pos], yaw: 0, pitch: 0, anim: 'idle', back: false });
      client.send({ t: 'take', i: idx });
      client.send({ t: 'state', p: [...CAULDRON], yaw: 0, pitch: 0, anim: 'idle', back: false });
      client.send({ t: 'pour' });
    }
    client.send({ t: 'brew' });
    const brewed = client.msgs.find((m) => m.t === 'brewed');
    assert.ok(brewed && brewed.recipe.length === 2, 'brewed a potion locally');

    client.send({ t: 'pick', id: brewed.id });
    client.send({ t: 'drink', slot: 0 });
    await client.flush(); // shared/lab.js answers drink and takeStone asynchronously
    const drank = client.msgs.find((m) => m.t === 'drank' && m.potion === brewed.id);
    assert.ok(drank?.effect, 'drank potion and received effect');
    // The "taking effect" build-up (src/brewFx.js) starts on 'drinking', just before 'drank'
    const drinking = client.msgs.findIndex((m) => m.t === 'drinking');
    assert.ok(drinking >= 0 && drinking < client.msgs.indexOf(drank), "'drinking' comes before 'drank'");
    assert.equal(client.msgs[drinking].target, drank.target);

    // Trying to take a stone without the matching effect gets 'locked'
    client.send({ t: 'dev', fx: { scale: 1, gravity: 1, speed: 1 } });
    client.send({ t: 'state', p: [...STONE_SPOTS[0].stone], yaw: 0, pitch: 0, anim: 'idle', back: false });
    client.send({ t: 'takeStone', id: 0 });
    await client.flush();
    assert.ok(client.msgs.some((m) => m.t === 'locked' && m.id === 0), 'plain player is locked out of stone 0');

    // Unlock and socket all 3 stones with their matching effects
    const goalFx = [
      { scale: 1, gravity: 0.3, speed: 2.0 }, // island: leap
      { scale: 2.4, gravity: 1, speed: 1 },   // ledge: giant
      { scale: 0.45, gravity: 1, speed: 1 },  // burrow: tiny
    ];
    for (let id = 0; id < 3; id++) {
      client.send({ t: 'dev', fx: goalFx[id] });
      client.send({ t: 'state', p: [...STONE_SPOTS[id].stone], yaw: 0, pitch: 0, anim: 'idle', back: false });
      client.send({ t: 'takeStone', id });
      await client.flush();
      client.send({ t: 'state', p: [...PORTAL.sockets[id]], yaw: 0, pitch: 0, anim: 'idle', back: false });
      client.send({ t: 'placeStone' });
    }
    const lastSocket = client.msgs.filter((m) => m.t === 'socketed').at(-1);
    assert.equal(lastSocket?.count, 3);
    assert.equal(lastSocket?.open, true);

    // Walk through open portal -> victory + verified SHA-256 reveal
    client.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z], yaw: 0, pitch: 0, anim: 'idle', back: false });
    room.tick();
    const victory = client.msgs.find((m) => m.t === 'victory');
    assert.ok(victory, 'walking through open portal triggers victory');
    assert.equal(victory.stones, 3);
    assert.equal(commit(victory.reveal), labInit.commitment, 'revealed grimoire matches starting SHA-256 commitment');

    // The end screen stays until the player asks to play again (issue #78)
    for (let i = 0; i < 5; i++) room.tick();
    assert.ok(!client.msgs.some((m) => m.t === 'restart'), 'no next night on its own');
    client.send({ t: 'again' });
    await client.flush();
    assert.equal(client.msgs.filter((m) => m.t === 'restart').length, 1, 'Play again starts the next night');
    client.send({ t: 'again' });
    await client.flush();
    assert.equal(client.msgs.filter((m) => m.t === 'restart').length, 1, 'a second ask mid-night changes nothing');
  } finally {
    room.close();
  }
});

test('LocalRoom supports bots alongside the local player without blocking victory', async () => {
  const room = new LocalRoom({ dev: true });
  try {
    const human = connectClient(room);
    const bot = connectClient(room);
    await human.flush();
    human.send({ t: 'hello', name: 'Noe', hue: 1 });
    bot.send({ t: 'hello', name: 'Bot Lila', hue: 2, bot: true });

    assert.ok(human.msgs.some((m) => m.t === 'join' && m.player.name === 'Bot Lila'), 'human sees local bot join');

    // Open portal and walk only the human through
    const goalFx = [
      { scale: 1, gravity: 0.3, speed: 2.0 },
      { scale: 2.4, gravity: 1, speed: 1 },
      { scale: 0.45, gravity: 1, speed: 1 },
    ];
    for (let id = 0; id < 3; id++) {
      human.send({ t: 'dev', fx: goalFx[id] });
      human.send({ t: 'state', p: [...STONE_SPOTS[id].stone], yaw: 0, pitch: 0, anim: 'idle', back: false });
      human.send({ t: 'takeStone', id });
      await human.flush();
      human.send({ t: 'state', p: [...PORTAL.sockets[id]], yaw: 0, pitch: 0, anim: 'idle', back: false });
      human.send({ t: 'placeStone' });
    }
    human.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z], yaw: 0, pitch: 0, anim: 'idle', back: false });
    room.tick();
    assert.ok(human.msgs.some((m) => m.t === 'victory'), 'bot does not block solo victory');
  } finally {
    room.close();
  }
});

test('dev nightMs (?clock=Nx) shortens the night, keeps its progress, and lasts into the next night', async () => {
  const room = new LocalRoom({ dev: true, nightMs: 600_000 });
  try {
    const client = connectClient(room);
    await client.flush();
    const lab = room.lab;
    const now = Date.now();
    lab.midnightAt = now + 300_000; // half the night gone
    client.send({ t: 'dev', nightMs: 30_000 });
    await client.flush();
    assert.equal(lab.nightMs, 30_000);
    assert.ok(Math.abs(lab.nightLeft() - 15_000) < 200, `half of the short night left: ${lab.nightLeft()}`);
    const sync = client.msgs.filter((m) => m.t === 'lab').at(-1);
    assert.equal(sync.nightMs, 30_000, 'clients learn the new night length');
    client.send({ t: 'dev', nightMs: 10 });
    await client.flush();
    assert.equal(lab.nightMs, 30_000, 'a night under 5 s is refused');
    room.restart();
    assert.ok(Math.abs(lab.nightLeft() - 30_000) < 200, 'the next night has the short length too');
  } finally {
    room.close();
  }
});

test('offline stone throw broadcasts the same flight and landing to both clients, then permits a neutral handoff', async () => {
  const room = new LocalRoom({ dev: true });
  try {
    const ada = connectClient(room), bob = connectClient(room);
    await ada.flush();
    ada.send({ t: 'dev', fx: { scale: 1, gravity: 0.3, speed: 2 } });
    ada.send({ t: 'state', p: [...STONE_SPOTS[0].stone] });
    ada.send({ t: 'takeStone', id: 0 });
    await ada.flush();
    ada.send({ t: 'state', p: [0, 0, 5] });
    bob.send({ t: 'throwStone', aim: [0, 0, -1] });
    assert.equal(room.lab.stones[0].at, 'held');
    ada.send({ t: 'throwStone', aim: [0, 0, -1] });
    assert.equal(ada.msgs.findLast((m) => m.t === 'inventory').stone, null);
    assert.deepEqual(ada.msgs.findLast((m) => m.t === 'lab').stones, bob.msgs.findLast((m) => m.t === 'lab').stones);
    assert.equal(room.lab.stones[0].at, 'flying');
    room.tick(Date.now() + 7000);
    const landing = ada.msgs.findLast((m) => m.t === 'stoneLanded');
    assert.equal(landing.reason, null);
    assert.deepEqual(landing, bob.msgs.findLast((m) => m.t === 'stoneLanded'));
    bob.send({ t: 'state', p: landing.p });
    bob.send({ t: 'takeStone', id: 0 });
    await bob.flush();
    assert.equal(bob.msgs.findLast((m) => m.t === 'inventory').stone, 0);
    bob.send({ t: 'placeStone' });
    assert.equal(room.lab.sockets[0], 0);
  } finally { room.close(); }
});

test('remote snapshots expose all carried ingredients; repeated pours advance the same visible order', async () => {
  const room = new LocalRoom({ dev: true });
  try {
    const carrier = connectClient(room);
    const observer = connectClient(room);
    await carrier.flush();
    const id = carrier.msgs.find((m) => m.t === 'welcome').id;
    for (const i of [0, 1, 2]) {
      carrier.send({ t: 'state', p: FORAGE_SPOTS[i].pos });
      carrier.send({ t: 'take', i });
      await carrier.flush();
    }
    const inventory = carrier.msgs.findLast((m) => m.t === 'inventory');
    assert.equal(inventory.pouch.length, 2);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const snapshot = observer.msgs.findLast((m) => m.t === 'snap').players.find((p) => p.id === id);
    assert.deepEqual([snapshot.hand, ...snapshot.pouch], [inventory.hand, ...inventory.pouch]);
    carrier.send({ t: 'state', p: CAULDRON });
    for (let remaining = 2; remaining >= 0; remaining--) {
      carrier.send({ t: 'pour' });
      await carrier.flush();
      const next = carrier.msgs.findLast((m) => m.t === 'inventory');
      assert.equal(Number(!!next.hand) + next.pouch.length, remaining);
    }
    assert.deepEqual(room.lab.cauldron, [inventory.hand, ...inventory.pouch]);
  } finally { room.close(); }
});
