# Blind Brew

A co-op 3D party game (2 to 8 players) for Zama's Developer Program, season 5, "Confidential
Gaming". Apprentices brew potions from 8 forest ingredients whose properties nobody knows, drink
them to grow, shrink, float or sprint, and use those powers to fetch 3 portal stones before
midnight. The recipe book, the grimoire, is the secret: it is drawn and kept encrypted on Sepolia
with Zama FHEVM, and the game only ever learns what a drunk potion does.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

- Play: see [Run it](#run-it). Rules and controls: [`docs/GAME.md`](docs/GAME.md).
- Contract: [`contracts/`](contracts/README.md), `BlindBrewGrimoire` at
  [`0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D`](https://sepolia.etherscan.io/address/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D#code)
  on Sepolia (`shared/contract.js`).
- Licence: MIT ([`LICENSE`](LICENSE)).

## What is encrypted, and why

The game is a deduction game: players learn the grimoire by brewing and drinking. If the table
were public, one look at it would end the game; if the game server held it in clear, the server
could steer every round. So the grimoire lives as FHE ciphertexts in the contract, drawn there
from encrypted randomness, and nobody holds a key to it until the end of the round.

| Secret | Stored as | Released during the round | Released at the end |
| --- | --- | --- | --- |
| Ingredient table: 8 ingredients x size, gravity, speed, instability in [-3, 3] | 8 `euint32`, drawn on chain: an encrypted pick among 32 fair profile sets (`FHE.randEuint8`), then an encrypted Fisher-Yates shuffle (`FHE.randEuint16`) | Never | `revealGrimoire`, then anyone decrypts |
| A potion's property sums | 1 `euint32` per potion (`FHE.add` of its ingredients) | Never | Derivable from the table |
| A drunk potion's effect | 1 `euint32`, masked sums or "backfire" (`FHE.select`) | On `drink`: size, gravity, speed sums, or only "backfire"; never the instability sum | Derivable |

What is **not** secret: the recipes (brewed in the middle of the clearing) and the stone rule. Each
portal stone opens for one potion goal that matches its spot (the island needs a leap, the ledge a
giant, the burrow a tiny drinker). Only the table is secret; the puzzle is which ingredients brew
that goal.

**The round's outcome is on chain.** When a player takes a stone, the relay records it with
`openStone(roomId, potionId, stone)`: the contract checks the rule on the effect `finalizeDrink`
stored for that potion, emits `StoneOpened`, and emits `RoomWon` at the third stone. Draw, every
effect, every stone and the win are on Etherscan, each derived from a KMS-proven value.

What a player learns from a drink is the effect, which they see in the game anyway. What they never
learn is which ingredient carries which value: they deduce it, and their deductions are their own.

**Entropy, honestly.** The table is one of 32 public fair profile sets times 8! assignments of
profiles to ingredients: 1,290,240 possible tables, about 20.3 bits. Choosing among fair sets keeps
every draw solvable and `createRoom` within the HCU limits Zama documents (11.2 M of 20 M global,
2.2 M of 5 M depth, as measured on the FHEVM mock; it succeeds on Sepolia). It is not meant to
resist brute force. Measured over 40 random tables with random drinks, a script that enumerates the
tables keeps a median of 2,880 candidates after one drink, 24 after three, 4 after five and one
after nine; chosen drinks go faster. So after a handful of drinks a script knows the table. The
point of FHE here is that nobody, the relay included, knows it before, and that each effect is
proven when it is drunk: a server that knew the table could steer the round, and here none can.

## Architecture

```
 browser (three.js)            relay (Node, server/)               Sepolia                       Zama
 ------------------            ---------------------               -------                       ----
 movement, cauldron,   WS      rooms, game rules         tx        BlindBrewGrimoire.sol         coprocessor runs
 HUD, inspector,      <---->   shared/lab.js             ------>   encrypted table, potions,     the FHE ops
 session key,                  server/fhevmGrimoire.js   <------   effects; ACL; events
 reveal check (viem)           server/sepoliaChain.js    events    checkSignatures(KMS proof)    relayer + KMS:
        |                      host wallet pays gas                                              public decryption
        |                              |  publicDecrypt(handle) ---------------------------------> with a proof
        +--- reads Sepolia (public RPC) at the end: room, effects, stones, win, table -----------------+
```

- **Browser** (`src/`): the 3D game. It never sees an ingredient's values or a ciphertext's key. Each
  tab signs in with an ephemeral session key (no wallet pop-up during play). In FHEVM mode it shows
  every chain step in the HUD (`I` opens the inspector with handles, transactions and proofs), and at
  the end it reads Sepolia itself to check the whole round (`src/web3/verifyReveal.js`): the room is
  the one sealed at the start and was fresh, every effect it applied is the `PotionDrunk` the
  contract stored, the stones and the win shown are `StoneOpened` and `RoomWon`, and the table is the
  one `finalizeReveal` stored. The verdict says how many effects and stones it checked.
- **Relay** (`server/`): the multiplayer server. It runs the game rules (`shared/lab.js`) and, in
  FHEVM mode, hosts one on-chain room per party with its own wallet: it sends `createRoom`, `brew`,
  `drink`, `openStone` and `revealGrimoire`, fetches each public decryption and its KMS proof from
  the Zama relayer, and submits the matching `finalize*`. It holds no secret: it cannot decrypt the
  table (no ACL grant) and learns an effect only once the contract has made it public.
- **Contract** (`contracts/contracts/BlindBrewGrimoire.sol`): draws the table, brews, releases one
  effect per drink, records the stones and the win from the stored effects, and at the end the whole
  table. Every
  released value goes through Zama public decryption: `FHE.makePubliclyDecryptable`, then a
  permissionless `finalize*` that checks the KMS signatures with `FHE.checkSignatures` before it
  stores and emits the cleartext.
- **Zama relayer and KMS**: decrypt only handles the contract made public, and sign the result.

## ACL

The contract never calls `FHE.allow` for an address: no player, no relay and no deployer can
decrypt a handle on its own. Decryption is public decryption only, of the handles below, at the
moment shown.

| Handle | `allowThis` | `makePubliclyDecryptable` | Who can decrypt |
| --- | --- | --- | --- |
| Table rows (8 `euint32`) | `createRoom` | `revealGrimoire` (end of round; host any time, anyone after `REVEAL_TIMEOUT` = 1 hour) | Nobody before the reveal, then anyone |
| Potion sums (`euint32`) | `brew` | Never | Nobody |
| Potion effect (`euint32`) | Never (only an operand inside `drink`) | `drink` | Anyone, once drunk |
| Draw randomness (`FHE.rand*`, shuffle indexes) | Never (used inside `createRoom` only) | Never | Nobody |

## Threat model: what the relay can and cannot do

The relay is the room host: every transaction comes from its wallet, so that players never sign
or pay anything. That makes it trusted for liveness and for relaying actions faithfully, and
untrusted for the secret.

The relay **cannot**:

- read the table before the reveal: it has no ACL right, and the KMS decrypts only handles the
  contract marked public;
- choose or bias the table: it is drawn inside `createRoom` from FHE randomness;
- forge an effect or a stone: a `finalize*` stores only a value whose KMS proof the contract
  checked, `openStone` accepts a stone only by the public rule on that stored effect, and the
  browser checks at the end that every effect it applied and every stone it was shown are these;
- serve a room it played beforehand: the browser of a player there from the start checks that the
  room was created just before the round (`FRESH_ROOM_S`) and that no potion was drunk in it
  before the first drink it saw;
- swap the table during the round: the ciphertext handles are fixed by `createRoom`, and the browser
  checks at the end that the revealed room is the one whose `createRoom` it saw at the start;
- hide a round forever: anyone can call `revealGrimoire` after `REVEAL_TIMEOUT`, and the relay
  reveals abandoned rooms itself.

The relay **can**:

- act for players: it could brew or drink something a player did not ask for, or ignore an action.
  Every action it takes is a public transaction, so a player can compare the room's trail on
  Etherscan with what they did;
- show an effect during the round before the chain has it: the effect is applied once the KMS proof
  passed the contract's check in simulation, and taken back if the mined `finalize` disagrees; a
  lie there turns the end-of-round verdict red;
- stall: a round depends on its wallet having gas and on the Zama relayer;
- see the recipes: they are public anyway (the cauldron is in the middle of the clearing).

Anyone can finalize a decryption: if someone mines a `finalize*` before the relay, the relay takes
the result the contract stored, for a drink and for the reveal. To protect its wallet, the relay
creates on-chain rooms only for parties launched from the lobby, at most `MAX_CHAIN_ROOMS` at once,
`CHAIN_ROUNDS_PER_HOUR` rounds an hour, and `CHAIN_ROUNDS_PER_LAUNCHER_PER_HOUR` for one host
address, so a script cannot spend the hour for everyone; a party refused gets a notice at launch
and plays the local grimoire.

The host knows nothing secret about the stones: their rule is public, so there is nothing to leak
or to bias there.

## Run it

Node 22.18 or newer (or Node 22 with `--experimental-strip-types`, which the scripts pass).

Local mode (no chain, instant, the grimoire sealed in the relay with a SHA-256 commitment):

```sh
npm install && npm --prefix server install
npm --prefix server start          # relay on ws://127.0.0.1:8790
npm run dev                        # game on http://localhost:5173/
```

FHEVM mode (the grimoire on Sepolia):

```sh
cp server/.env.example server/.env
# GRIMOIRE_MODE=fhevm
# SEPOLIA_RPC_URL=...              any Sepolia RPC
# GRIMOIRE_PRIVATE_KEY=...         a funded Sepolia wallet: it hosts the rooms and pays their gas
# RELAYER_API_KEY=...              only if your Zama relayer needs one
npm --prefix server start
npm run dev
```

Open the game, create a party, launch it: the HUD's top pill says `FHEVM · Sepolia`, and `I` lists
every ciphertext handle, transaction and KMS proof of the round with Etherscan links. A direct
`?room=` link plays the local grimoire.

Contract (compile, test, deploy, smoke round): [`contracts/README.md`](contracts/README.md).

Tests: `npm test` (game, relay, FHEVM adapter against a mock chain, reveal check) and
`npm test --prefix contracts` (contract on the FHEVM mock, cross-checked with the game's JS). CI
runs both (`.github/workflows/`).

## Deployed

| | |
| --- | --- |
| Network | Ethereum Sepolia (chain 11155111), Zama FHEVM v0.14 |
| Contract | [`0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D`](https://sepolia.etherscan.io/address/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D#code) |
| Deployed at | block 12,311,075 |
| Verified | [Etherscan](https://sepolia.etherscan.io/address/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D#code) and [Sourcify](https://repo.sourcify.dev/11155111/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D) (partial match: the metadata hash is not embedded) |
| Coverage | 100 % of lines, branches and functions (`npm run coverage --prefix contracts`, in CI) |
| A winning round on chain | room 3: six potions, three `StoneOpened`, `RoomWon`, revealed ([`contracts/deployments/sepolia-smoke.json`](contracts/deployments/sepolia-smoke.json)) |
| Packages | `@fhevm/solidity` 0.14.9, `@zama-fhe/sdk` 4.0.0-alpha.15 |
