// Session wallet handshake: what a player signs in the lobby, and nothing after it.
//
// Each tab makes an ephemeral session key (no funds: the room relayer pays the gas). It signs
// the `hello` handshake below with EIP-191 personal_sign, silently. A player who connects a
// wallet (MetaMask) signs one EIP-712 `SessionGrant` once in the lobby, which binds the session
// key to their address until `expires`. During play no wallet is ever asked again:
// brew and drink go through the relay, which acts for the session (issue #4).
//
// The client sends, in its first `hello`:
//   session: { address, issued, sig, owner?, expires?, grant? }
// A relay that acts on chain for a player checks, with viem:
//   verifyMessage({ address, message: helloMessage({ room, address, issued }), signature: sig })
//   and, when owner is set, verifyTypedData({ address: owner, ...grantTypedData({ session: address, expires }), signature: grant })
// and rejects an `issued` older than SESSION_TTL_S or an `expires` in the past
// (server/session.js does exactly this). `room` is the game room, or 'party' in the lobby.

export const SESSION_TTL_S = 12 * 60 * 60;

/** EIP-191 text the session key signs when it joins a room. */
export const helloMessage = ({ room, address, issued }) =>
  `Blind Brew session\nroom: ${room}\nsession: ${address.toLowerCase()}\nissued: ${issued}`;

/** EIP-712 grant a wallet signs once to vouch for its session key. */
export function grantTypedData({ session, expires }) {
  return {
    // No chainId: the grant authorizes no transfer, and a wallet on another network can sign it
    // without first being asked to switch to Sepolia (a second pop-up).
    domain: { name: 'Blind Brew', version: '1' },
    types: {
      SessionGrant: [
        { name: 'session', type: 'address' },
        { name: 'expires', type: 'uint64' },
      ],
    },
    primaryType: 'SessionGrant',
    message: { session, expires: BigInt(expires) },
  };
}
