# Blind Brew contracts

`BlindBrewGrimoire.sol` is the sealed grimoire of Blind Brew, on Zama FHEVM. It replaces the game's secret ingredient
table (`shared/grimoire.js`) with ciphertexts drawn on chain that nobody can read during a round, the game server
included. The root [`README.md`](../README.md) explains the design for judges: architecture, ACL, threat model.

Built from Zama's [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template), on the FHEVM v0.14 stack
that Sepolia runs: `@fhevm/solidity` 0.14.9 (`ZamaEthereumConfig`) and `@zama-fhe/sdk` 4.0.0-alpha.15 (`node()` relayer)
for the live Sepolia scripts, as Zama's changelog recommends for v0.14 testnet work. No Hardhat plugin release supports
v0.14 yet: the mock runs `@fhevm/hardhat-plugin` 0.13.0-1 (newest release) with its host contracts overridden to
`@fhevm/host-contracts-cleartext` 0.14.0 and `@fhevm/sdk` 0.14.9 (`overrides` in `package.json`). Sepolia stays the
source of truth. No `@zama-fhe/relayer-sdk` (deprecated).

## What stays secret, what is released

| Secret                                                              | Stored as                   | Released during play                                                                 | Released at the end      |
| ------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------ | ------------------------ |
| Ingredient table (8 x size, gravity, speed, instability in [-3, 3]) | 8 `euint32`, drawn on chain | Never                                                                                | `revealGrimoire`         |
| A potion's property sums                                            | 1 `euint32` per potion      | On `drink`: size, gravity, speed sums, or only "backfire". Never the instability sum | Derivable from the table |

Which goal opens which portal stone is not a secret: it is a public rule fixed by the level's geometry (the island needs
a long leap, the ledge a high reach, the burrow a tiny form). The round's outcome is on chain: the host records each
taken stone with `openStone(roomId, potionId, stone)`, which checks that rule on the effect `finalizeDrink` stored for
that potion (`StoneOpened`), and the third stone emits `RoomWon`. Nothing else is decrypted during play.

- **Draw.** `createRoom` picks one of 32 fair profile sets with encrypted randomness (`FHE.randEuint8(32)`, read bit by
  bit down a binary tree of `FHE.select` over the sets packed as `euint256`), then runs an encrypted Fisher-Yates
  shuffle (`FHE.randEuint16`, `FHE.rem`, `FHE.eq`, `FHE.select`) over which ingredient gets which profile. Fairness
  (`isFair` in `shared/grimoire.js`) does not depend on the assignment, so every draw is fair and solvable. The sets
  come from the game's own `drawTable()`, each a different multiset of profiles (`npm run gen-profiles`).
- **Entropy, honestly.** 32 sets x 8! assignments = 1 290 240 possible tables, about 20.3 bits. The game is a deduction
  game: every drink publishes three exact sums. A script that enumerates the tables against the published effects can
  narrow them down after a handful of drinks, faster with chosen drinks (`[i, i]` gives twice an ingredient's size,
  gravity and speed). The point of FHE here is that nobody, the game server included, knows it before, and that each
  effect is proven when it is drunk. More sets would not change that picture.
- **Packing.** One `euint32` per ingredient, 5 bits per property, value + 3: brewing 2-3 ingredients is 1-2 `FHE.add`.
  The instability check is one `FHE.and` + `FHE.ge`, and the released effect is one `FHE.select`.
- **Decryption.** Zama public decryption: the contract marks a handle with `FHE.makePubliclyDecryptable`, the relayer
  returns the cleartext and a KMS proof, and a permissionless `finalize*` call checks it with `FHE.checkSignatures`
  before publishing the plaintext in an event.
- **Private decryption.** `brew(roomId, ingredientIds, brewer)` with a non-zero `brewer` (the player's session address)
  derives the potion's tasting note, `FHE.ge` on the instability field (the same check `drink` makes), and grants that
  `ebool` to `brewer` alone (`FHE.allowThis` + `FHE.allow(note, brewer)`, event `TastingNoteSealed`, view
  `tastingNote`). The brewer reads it with Zama user decryption. The tests check that the host, another player and
  public decryption are refused, before and after the drink and the reveal, and that the grant never covers the sums.
- **Private clue.** `sealClue(roomId, player)` grants one player one field of the table: one property of one ingredient
  (`FHE.shr` + `FHE.and` on the packed row, then `FHE.allowThis` + `FHE.allow(value, player)`; event `ClueSealed`, views
  `clueOf`, `clueCount`). One clue per address and `MAX_CLUES` = 8 per room. The contract, not the host, picks the
  subject: clue `k` of room `r` is about ingredient `(r + 3k) % 8` and property `(r + k) % 4` (`clueSubject`, the same
  function as the game's `clueSubject` in `shared/grimoire.js`), so the clues of a room name 8 different ingredients.
  The tests check that each player decrypts their own clue and that it equals that field of the revealed table, and that
  the host, another player and public decryption are refused, before and after the reveal.
- **Access.** Only the room host (the game server's wallet) can brew, drink, discard and open stones. Nobody has ACL
  rights on the table or potion sums: the contract only. The address grants are a tasting note to its brewer and a clue
  to its player: a host that named keys of its own as players would learn at most 8 of the table's 32 values, each grant
  a public `ClueSealed` event. Anyone may trigger the reveal after `REVEAL_TIMEOUT` (1 hour after `createRoom`, well
  over an 11-minute round), so a host cannot withhold the proof of a round.
- **Goal check.** `goalMask(effect)` is an integer transcription of `effectOf` -> `reach` -> `POTION_GOALS`; the tests
  compare it with the game's JS for all 6 859 stable sums, and `opensStone` / `openStone` with the game's stone rule on
  stored effects.
- **Tests that bite.** Over 30 rooms the shuffle must move rows and every set-index bit must vary (a no-op shuffle or a
  partial index fails), every event's arguments are asserted, and forged proofs must fail with the KMS verifier's
  `KMSInvalidSigner` / `EmptyDecryptionProof`.

## Threat Model & Post-Hackathon Roadmap

The v1 hackathon build intentionally uses a **trusted host / relayer** model so players need zero gas, zero wallet
popups during gameplay, and brewing never waits for a block (while `drink` and `reveal` still wait for mined
transactions and KMS decryption), with no ACL grant on the table or potion sums and every drink and reveal KMS-proven
on chain. Two trust boundaries remain explicit in v1:

- **Host-chosen roster and private grants.** `BlindBrewGrimoire` restricts `brew`, `sealClue`, `drink`, `discard` and
  `openStone` to the room host. A malicious host cannot read the table or potion sums directly, but it chooses which
  session addresses receive `sealClue` grants (up to `MAX_CLUES` = 8 fields, each publicly logged via `ClueSealed`) and
  unbounded per-potion `TastingNoteSealed` grants via `brew(..., brewer)` (each publicly logged).
- **Trusted minter relayer for `MushySkins`.** Because the server wallet is every room's host,
  `MushySkins.mintSkin(roomId, to)` trusts the host to designate winner recipient addresses for a won room (`RoomWon`),
  bounded by `MAX_WINNERS_PER_ROOM`.

Planned post-hackathon evolutions (without changing the core FHE gameplay model):

- **Committed roster & extended client verification.** Commit a sorted player session roster at `createRoom` so
  `sealClue` and `brew` grants are bound on chain to verified room participants, and extend the client-side verifier
  (`src/web3/verifyReveal.js`) to audit `ClueSealed` and `TastingNoteSealed` events alongside drinks and the final
  table.
- **Winner-session-signed NFT claims.** Replace host-directed `mintSkin` with an EIP-712 claim signed by a committed
  winner's session key (binding `roomId` and recipient wallet), eliminating open minter trust and preventing
  retroactive claims for non-participants.
- **ABI-stable HCU & gas optimizations (already identified):**
  - Reuse the already-computed `potion.note` (`ebool`) in `drink()` when a tasting note was sealed during `brew()`
    (**−116k HCU** per drunk player potion).
  - Remove the redundant `FHE.and` mask in `_unstable()` since the instability field occupies the top populated bits of
    the packed `euint32` (**−32k HCU** per instability check in `brew()` or a bot `drink()` — not additive with the
    `−116k HCU` saving above on the same `drink()` call).
  - Flatten `Effect` fields directly into `Potion` slot 0 to shrink the `Potion` struct from **5 → 4 storage slots**,
    saving a cold `SSTORE` on every `finalizeDrink`.

## Licence

MIT, like the rest of the repository (`../LICENSE`). The Hardhat setup comes from Zama's fhevm-hardhat-template, whose
BSD 3-Clause Clear licence is kept in [`LICENSE.fhevm-hardhat-template`](LICENSE.fhevm-hardhat-template).

## Interface

- ABI: [`abi/BlindBrewGrimoire.json`](abi/BlindBrewGrimoire.json) (`npm run export-abi`; a test fails if it drifts).
- TypeScript: [`src/blindBrewGrimoire.ts`](src/blindBrewGrimoire.ts): index orders, rules, decode helpers, and the
  call/event flow mapped onto `server/grimoire.js`.

## Commands

```sh
npm ci
npm run compile
npm test               # FHEVM mock: unit, confidentiality, cross-check with the game JS, gas + HCU
npm run coverage       # solidity-coverage over the same suite
npm run lint
```

Coverage (`npm run coverage`, CI prints it): 100 % across both contracts — statements (169/169), lines (247/247),
branches (118/118) and functions (39/39): `BlindBrewGrimoire.sol` (129/129, 195/195, 86/86, 28/28) and `MushySkins.sol`
(40/40, 52/52, 32/32, 11/11).

Gas and HCU as measured on the FHEVM mock (`npm test`): the HCU figures come from the Hardhat plugin's accounting with
the v0.14 host contracts, not from Sepolia. Mock gas includes the cleartext mock's on-chain FHE executors, so it
overstates Sepolia gas; `npm run smoke:sepolia` records the real gas per call in `deployments/sepolia-smoke.json`.

| Call                    |   Mock gas |     HCU global / depth |
| ----------------------- | ---------: | ---------------------: |
| createRoom              | 12 165 798 | 11 169 280 / 2 227 032 |
| brew (2 ingredients)    |    240 427 |      125 000 / 125 000 |
| brew (3 ingredients)    |    316 107 |      250 000 / 250 000 |
| brew (3 + tasting note) |    509 851 |      366 000 / 366 000 |
| sealClue                |    324 846 |        64 000 / 64 000 |
| drink                   |    450 109 |      203 032 / 171 000 |
| finalizeDrink           |    285 279 |                      0 |
| revealGrimoire          |    323 496 |                      0 |
| finalizeReveal          |    314 233 |                      0 |

The per-transaction limits Zama documents are 20 000 000 HCU global and 5 000 000 depth (configurable in its `HCULimit`
contract); the tests hold every call under them, and `createRoom` (56 % of the global figure) succeeds on Sepolia.

## Deploy to Sepolia (issue #3)

```sh
cp .env.example .env     # SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY (funded), ETHERSCAN_API_KEY, RELAYER_API_KEY (optional)
npm run deploy:sepolia   # deploy, wait 5 blocks, verify, write deployments/sepolia.json and ../shared/contract.js
npm run smoke:sepolia    # live round through the Zama relayer, writes deployments/sepolia-smoke.json
```

The deployer wallet is also the room host the smoke test uses. The game server's adapter needs its own funded host key.

## Live on Sepolia

- `BlindBrewGrimoire`:
  [`0xB86CE16D938CD04c979E38c34630595A034dAC15`](https://sepolia.etherscan.io/address/0xB86CE16D938CD04c979E38c34630595A034dAC15#code),
  block 12329235 (`deployments/sepolia.json`, `../shared/contract.js`). Verified on Etherscan and on
  [Sourcify](https://repo.sourcify.dev/11155111/0xB86CE16D938CD04c979E38c34630595A034dAC15) (`npm run deploy:sepolia`
  does both; `scripts/verify-sourcify.ts` uses Sourcify's API v2, which hardhat-verify 2.x does not yet). Earlier
  deployments:
  [`0x77690ed6949B1fc79084fE243B746e05D5D860b7`](https://sepolia.etherscan.io/address/0x77690ed6949B1fc79084fE243B746e05D5D860b7#code)
  (before private clues) and
  [`0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D`](https://sepolia.etherscan.io/address/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D#code)
  (before private tasting notes).
- `MushySkins`:
  [`0x4252Bf4A82d29374Bc00D1fBa193d0AfF9B602c3`](https://sepolia.etherscan.io/address/0x4252Bf4A82d29374Bc00D1fBa193d0AfF9B602c3#code),
  block 12329258 (`deployments/sepolia-skins.json`, `../shared/skinsContract.js`), wired to the `BlindBrewGrimoire`
  above with 38 skins and verified on Etherscan and
  [Sourcify](https://repo.sourcify.dev/11155111/0x4252Bf4A82d29374Bc00D1fBa193d0AfF9B602c3).
- A winning round (`deployments/sepolia-smoke.json`, room 1): `createRoom`, `sealClue` for a throwaway session key with
  user decryption of the private clue (and a check that the host is refused), then `brew` for that key, user decryption
  of the potion's tasting note (and a check that the host is refused), `drink`, relayer `publicDecrypt` +
  `finalizeDrink`, choosing each recipe by deduction from the public effects like a player would, and `openStone` for
  each stone a stored effect opens. Two potions opened the island, the ledge and the burrow; the third `openStone`
  emitted `RoomWon`. Every private note matched its proven effect. Then `revealGrimoire` + `finalizeReveal`; every drunk
  effect and the private clue match the revealed table.

| Call (Sepolia)                      |   Gas used |
| ----------------------------------- | ---------: |
| deploy                              | 25 241 620 |
| createRoom                          |  5 199 098 |
| sealClue                            |    569 511 |
| brew (2 ingredients + tasting note) |    818 120 |
| drink                               |    391 021 |
| finalizeDrink                       |    494 168 |
| openStone                           |     37 725 |
| revealGrimoire                      |  1 032 520 |
| finalizeReveal                      |    523 191 |

The deploy's gas is almost all code deposit: the runtime code is 15 971 bytes, and `eth_estimateGas` on Sepolia for a
creation that returns 4 096 or 8 192 bytes of code gives 6 528 306 and 12 846 181 gas, about 1 542 gas per byte of
deployed code. 15 971 bytes at that price are about 24.6 M of the 25.2 M used; the rest is the init code's calldata and
the constructor, which only stores Zama's coprocessor addresses.
