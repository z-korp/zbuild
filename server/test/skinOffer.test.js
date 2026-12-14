// The skin offer after a won round (issue #44), and who may wear an NFT skin, against the real relay (server/index.js) on its own
// port, with ZF_DEV's simulated rewards: every winner is offered a skin, and a winner who reloads
// during the end screen gets the offer again (rejoin, issue #49); a newcomer to the room does not.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { PORTAL } from '../../shared/level.js';
import { grantTypedData, helloMessage, SESSION_TTL_S } from '../../shared/session.js';

const PORT = 20_000 + Math.floor(Math.random() * 2000);
const URL_ = `ws://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const relay = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings=ExperimentalWarning', 'index.js'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', GRIMOIRE_MODE: 'local', ZF_DEV: '1', SEAT_GRACE_MS: '5000' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
after(() => relay.kill());

const started = new Promise((resolve, reject) => {
  relay.stdout.on('data', (d) => String(d).includes('relay on') && resolve());
  relay.on('exit', (code) => reject(new Error(`relay exited ${code}`)));
});

async function listening() {
  await started;
  for (let i = 0; i < 50; i++) {
    const ok = await new Promise((r) => {
      const ws = new WebSocket(`${URL_}/party`);
      ws.on('open', () => r(ws.close() ?? true));
      ws.on('error', () => r(false));
    });
    if (ok) return;
    await sleep(100);
  }
  throw new Error('relay not listening');
}

/** A client of room `room` in seat `seat`: every message kept, `next(t)` waits for one of a kind. */
function join(room, seat) {
  const ws = new WebSocket(`${URL_}/room/${room}?seat=${seat}`);
  const seen = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    seen.push(msg);
    for (const w of [...waiters]) if (w.t === msg.t) waiters.splice(waiters.indexOf(w), 1) && w.resolve(msg);
  });
  const opened = new Promise((r) => ws.on('open', r));
  const closed = new Promise((r) => ws.on('close', r));
  return {
    seen,
    send: (msg) => opened.then(() => ws.send(JSON.stringify(msg))),
    next: (t, timeout = 4000) =>
      new Promise((resolve, reject) => {
        waiters.push({ t, resolve });
        setTimeout(() => reject(new Error(`no ${t} within ${timeout} ms`)), timeout);
      }),
    close: () => (ws.close(), closed),
  };
}

test('a winner who reloads during the end screen is offered their skin again', async () => {
  await listening();
  const room = `skins${Date.now()}`;
  const token = `seat-winner-${Math.random().toString(36).slice(2, 12)}`;
  const a = join(room, token);
  await a.next('welcome');
  a.send({ t: 'dev', openPortal: true });
  await sleep(100);
  const offered = a.next('skinOffer');
  a.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z] });
  const offer = await offered;
  assert.equal(offer.mode, 'mock');
  assert.match(offer.roomId, /^mock-/);

  await a.close();
  const back = join(room, token);
  const replayedOffer = back.next('skinOffer');
  const welcome = await back.next('welcome');
  assert.equal(welcome.resumed, true);
  const again = await replayedOffer;
  assert.equal(again.roomId, offer.roomId, 'the same won room');

  // Someone who was not in the round is not a winner of it
  const newcomer = join(room, `seat-late-${Math.random().toString(36).slice(2, 12)}`);
  await newcomer.next('welcome');
  await sleep(300);
  assert.ok(!newcomer.seen.some((m) => m.t === 'skinOffer'));
  assert.equal(newcomer.seen.find((m) => m.t === 'victory')?.skinReward, null, 'a late spectator is not promised a reward');
  await Promise.all([back.close(), newcomer.close()]);
});

test('the relay allows every valid skin for guests and rejects unknown skin ids', async () => {
  await listening();
  const { SKINS, isSkin } = await import('../../shared/skins.js');
  const pickedA = 'galaxy';
  const pickedB = SKINS.at(-1).id;
  // The lobby: any valid painted skin passes with no wallet; an unknown id is ignored
  const party = new WebSocket(`${URL_}/party`);
  const views = [];
  party.on('message', (raw) => views.push(JSON.parse(raw)));
  await new Promise((r) => party.on('open', r));
  const view = async (pred) => {
    for (let i = 0; i < 40; i++) {
      const v = views.findLast((m) => m.t === 'party');
      if (v && pred(v)) return v;
      await sleep(50);
    }
    throw new Error('no such party view');
  };
  party.send(JSON.stringify({ t: 'party', op: 'create', name: 'Ada', skin: pickedA }));
  const me = (v) => v.members.find((m) => m.id === v.you);
  const first = await view((v) => me(v));
  assert.equal(me(first).skin, pickedA, 'any valid skin is accepted at party create');
  party.send(JSON.stringify({ t: 'party', op: 'profile', skin: pickedB }));
  await view((v) => me(v).skin === pickedB);
  party.send(JSON.stringify({ t: 'party', op: 'profile', skin: 'not-a-skin' }));
  await sleep(250);
  assert.equal(me(views.findLast((m) => m.t === 'party')).skin, pickedB, 'unknown skin id is ignored, valid pick persists');
  party.close();

  // In game: hello accepts any valid skin immediately (broadcast in join and snapshots)
  const a = join('skin-all', 'a');
  const b = join('skin-all', 'b');
  await Promise.all([a.next('welcome'), b.next('welcome')]);
  const joined = b.next('join');
  a.send({ t: 'hello', name: 'Ada', hue: 1, skin: pickedB });
  const joinMsg = await joined;
  assert.equal(joinMsg.player.skin, pickedB, 'chosen skin is broadcast on join immediately');
  const snap = await a.next('snap');
  const mine = snap.players.find((p) => p.name === 'Ada');
  assert.equal(mine?.skin, pickedB, `in game wears ${mine?.skin}`);

  // Unknown skin id in hello is ignored cleanly (player keeps their assigned valid skin)
  b.send({ t: 'hello', name: 'Bea', hue: 2, skin: 'unknown-skin-id' });
  await sleep(200);
  const snap2 = await b.next('snap');
  const bea = snap2.players.find((p) => p.name === 'Bea');
  assert.ok(bea && isSkin(bea.skin) && bea.skin !== 'unknown-skin-id', `invalid skin rejected, wears ${bea?.skin}`);
  await Promise.all([a.close(), b.close()]);
});

test('the end screen stays until a player asks to play again (issue #78)', async () => {
  await listening();
  const room = `again${Date.now()}`;
  const a = join(room, `seat-again-${Math.random().toString(36).slice(2, 12)}`);
  await a.next('welcome');
  a.send({ t: 'dev', openPortal: true });
  await sleep(100);
  const won = a.next('victory');
  const offered = a.next('skinOffer');
  a.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z] });
  const victory = await won;
  assert.equal(victory.restartIn, undefined, 'no restart countdown');
  assert.deepEqual(victory.skinReward, { mode: 'mock', stage: 'confirming' }, 'the victory announces the reward before the offer');
  await offered;
  // The skin offer follows the end screen, never ahead of it
  assert.ok(a.seen.findIndex((m) => m.t === 'skinOffer') > a.seen.findIndex((m) => m.t === 'victory'));
  await sleep(600);
  assert.ok(!a.seen.some((m) => m.t === 'restart'), 'no next night on its own');
  const restarted = a.next('restart');
  a.send({ t: 'again' });
  await restarted;
  // A second ask in the new night changes nothing
  a.send({ t: 'again' });
  await sleep(300);
  assert.equal(a.seen.filter((m) => m.t === 'restart').length, 1);
  await a.close();
});

async function makeSession(room, { withWallet = false } = {}) {
  const sessionKey = privateKeyToAccount(generatePrivateKey());
  const issued = Math.floor(Date.now() / 1000);
  const sig = await sessionKey.signMessage({ message: helloMessage({ room, address: sessionKey.address, issued }) });
  const session = { address: sessionKey.address, issued, sig };
  if (withWallet) {
    const owner = privateKeyToAccount(generatePrivateKey());
    const expires = issued + SESSION_TTL_S;
    const grant = await owner.signTypedData(grantTypedData({ session: sessionKey.address, expires }));
    Object.assign(session, { owner: owner.address, expires, grant });
  }
  return session;
}

test('claimSkin supports signed wallets, manual 0x fallback, rejects invalid/burner/zero addresses, and survives reconnect', async () => {
  await listening();
  const room = `claim${Date.now()}`;
  const seatA = `seat-wallet-${Math.random().toString(36).slice(2, 12)}`;
  const seatB = `seat-manual-${Math.random().toString(36).slice(2, 12)}`;
  const a = join(room, seatA);
  const b = join(room, seatB);
  await Promise.all([a.next('welcome'), b.next('welcome')]);
  a.send({ t: 'dev', openPortal: true });
  await sleep(100);
  const offerA = a.next('skinOffer');
  const offerB = b.next('skinOffer');
  a.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z] });
  b.send({ t: 'state', p: [PORTAL.x, 0, PORTAL.z] });
  await Promise.all([offerA, offerB]);

  // 1. Player B (no browser wallet): rejects invalid, zero, and burner addresses, then succeeds with a valid 0x address
  const guestSession = await makeSession(room, { withWallet: false });
  for (const badTo of ['not-an-address', '0x0000000000000000000000000000000000000000', guestSession.address]) {
    const failed = b.next('skin');
    b.send({ t: 'claimSkin', session: guestSession, to: badTo });
    const res = await failed;
    assert.equal(res.stage, 'failed', `should reject ${badTo}`);
  }
  const manualRecipient = privateKeyToAccount(generatePrivateKey()).address;
  const manualStages = [];
  const manualDone = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('manual claim did not reveal')), 10000);
    const poll = setInterval(() => {
      for (const m of b.seen) if (m.t === 'skin' && m.stage === 'revealed') { clearTimeout(t); clearInterval(poll); resolve(m); }
    }, 50);
  });
  b.send({ t: 'claimSkin', session: guestSession, to: manualRecipient.toLowerCase() });
  const revealedManual = await manualDone;
  for (const m of b.seen) if (m.t === 'skin' && m.stage !== 'failed') manualStages.push(m.stage);
  assert.equal(revealedManual.owner, manualRecipient, 'normalized checksummed recipient receives the NFT');
  assert.ok(manualStages.includes('minting') && manualStages.includes('revealed'));

  // 2. Player A (signed wallet) claims and immediately reconnects mid-mint: new socket receives revealed stage
  const walletSession = await makeSession(room, { withWallet: true });
  const mintStarted = a.next('skin');
  a.send({ t: 'claimSkin', session: walletSession });
  const firstStage = await mintStarted;
  assert.equal(firstStage.stage, 'minting');
  await a.close();
  const aBack = join(room, seatA);
  const backWelcome = aBack.next('welcome');
  const backOffer = aBack.next('skinOffer');
  await Promise.all([backWelcome, backOffer]);
  const revealedAfterReconnect = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('reconnected socket never got revealed stage')), 10000);
    const poll = setInterval(() => {
      const hit = aBack.seen.find((m) => m.t === 'skin' && m.stage === 'revealed');
      if (hit) { clearTimeout(t); clearInterval(poll); resolve(hit); }
    }, 50);
  });
  assert.equal(revealedAfterReconnect.owner, walletSession.owner);
  assert.ok(revealedAfterReconnect.skin);

  await Promise.all([aBack.close(), b.close()]);
});
