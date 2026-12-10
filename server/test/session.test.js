import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { verifySession } from '../session.js';
import { helloMessage, grantTypedData, SESSION_TTL_S } from '../../shared/session.js';

const now = 1_800_000_000;
const sessionKey = privateKeyToAccount(generatePrivateKey());
const wallet = privateKeyToAccount(generatePrivateKey());
const hello = async (room, issued = now, account = sessionKey) => ({
  address: account.address,
  issued,
  sig: await account.signMessage({ message: helloMessage({ room, address: account.address, issued }) }),
});

test('guest session: the session key signed this room', async () => {
  assert.deepEqual(await verifySession(await hello('party'), 'party', now), { address: sessionKey.address, owner: null });
});

test('a session signed for another room, stale or forged is refused', async () => {
  assert.equal(await verifySession(await hello('party'), 'room-a', now), null);
  assert.equal(await verifySession(await hello('party', now - SESSION_TTL_S - 1), 'party', now), null);
  const forged = { ...(await hello('party')), address: wallet.address };
  assert.equal(await verifySession(forged, 'party', now), null);
  assert.equal(await verifySession({ address: 'nope' }, 'party', now), null);
  assert.equal(await verifySession(null, 'party', now), null);
});

test('wallet session: the owner signed the EIP-712 grant for this session key', async () => {
  const expires = now + 3600;
  const grant = await wallet.signTypedData(grantTypedData({ session: sessionKey.address, expires }));
  const session = { ...(await hello('party')), owner: wallet.address, expires, grant };
  assert.deepEqual(await verifySession(session, 'party', now), { address: sessionKey.address, owner: wallet.address });
  assert.equal(await verifySession({ ...session, expires: now - 1 }, 'party', now), null, 'expired grant');
  const other = privateKeyToAccount(generatePrivateKey());
  assert.equal(await verifySession({ ...session, owner: other.address }, 'party', now), null, 'grant from another wallet');
});
