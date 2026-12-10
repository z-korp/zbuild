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
a long leap, the ledge a high reach, the burrow a tiny form), `opensStone(stone, effect)`. Whether a drunk potion opens
a stone follows from its proven effect, so nothing else is decrypted during play.

- **Draw.** `createRoom` picks one of 32 fair profile sets with encrypted randomness (`FHE.randEuint8(32)`, read bit by
  bit down a binary tree of `FHE.select` over the sets packed as `euint256`), then runs an encrypted Fisher-Yates
  shuffle (`FHE.randEuint16`, `FHE.rem`, `FHE.eq`, `FHE.select`) over which ingredient gets which profile. Fairness
  (`isFair` in `shared/grimoire.js`) does not depend on the assignment, so every draw is fair and solvable. The sets
  come from the game's own `drawTable()`, each a different multiset of profiles (`npm run gen-profiles`).
- **Entropy, honestly.** 32 sets x 8! assignments = 1 290 240 possible tables, about 20.3 bits. The game is a deduction
  game: every drink publishes three exact sums, so a player who records the public `PotionDrunk` events can narrow the
  candidates offline after a few drinks. That is the intended play; the ciphertexts themselves stay closed until the
  reveal.
- **Packing.** One `euint32` per ingredient, 5 bits per property, value + 3: brewing 2-3 ingredients is 1-2 `FHE.add`.
  The instability check is one `FHE.and` + `FHE.ge`, and the released effect is one `FHE.select`.
- **Decryption.** Zama public decryption: the contract marks a handle with `FHE.makePubliclyDecryptable`, the relayer
  returns the cleartext and a KMS proof, and a permissionless `finalize*` call checks it with `FHE.checkSignatures`
  before publishing the plaintext in an event.
- **Access.** Only the room host (the game server's wallet) can brew, drink and discard. Nobody has ACL rights on the
  table or potion sums: the contract only. Anyone may trigger the reveal after `REVEAL_TIMEOUT` (1 day after
  `createRoom`, far longer than an 11-minute round), so a host cannot withhold the proof of a round.
- **Goal check.** `goalMask(effect)` is an integer transcription of `effectOf` -> `reach` -> `POTION_GOALS`; the tests
  compare it with the game's JS for all 6 859 stable sums, and `opensStone` with the game's stone rule.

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

Coverage (`npm run coverage`, CI prints it): 100 % of lines (153/153), branches (60/60) and functions (20/20) of
`BlindBrewGrimoire.sol`.

Gas and HCU (FHEVM mock, `npm test`). HCU is what the coprocessor charges and matches Sepolia. Mock gas includes the
cleartext mock's on-chain FHE executors, so it overstates Sepolia gas; `npm run smoke:sepolia` records the real gas per
call in `deployments/sepolia-smoke.json`.

| Call                 |   Mock gas |     HCU global / depth |
| -------------------- | ---------: | ---------------------: |
| createRoom           | 12 085 691 | 11 169 280 / 2 227 032 |
| brew (2 ingredients) |    259 192 |      125 000 / 125 000 |
| brew (3 ingredients) |    317 753 |      250 000 / 250 000 |
| drink                |    477 956 |      203 032 / 171 000 |
| finalizeDrink        |    285 255 |                      0 |
| revealGrimoire       |    323 426 |                      0 |
| finalizeReveal       |    314 267 |                      0 |

Per-transaction limits are 20 000 000 HCU global and 5 000 000 depth.

## Deploy to Sepolia (issue #3)

```sh
cp .env.example .env     # SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY (funded), ETHERSCAN_API_KEY, RELAYER_API_KEY (optional)
npm run deploy:sepolia   # deploy, wait 5 blocks, verify, write deployments/sepolia.json and ../shared/contract.js
npm run smoke:sepolia    # live round through the Zama relayer, writes deployments/sepolia-smoke.json
```

The deployer wallet is also the room host the smoke test uses. The game server's adapter needs its own funded host key.

## Live on Sepolia

- `BlindBrewGrimoire`:
  [`0xDBD1974C17Fb35303F0e324C4748E2B0acbd342F`](https://sepolia.etherscan.io/address/0xDBD1974C17Fb35303F0e324C4748E2B0acbd342F#code),
  block 12310817 (`deployments/sepolia.json`, `../shared/contract.js`). Verified on Etherscan and on
  [Sourcify](https://repo.sourcify.dev/11155111/0xDBD1974C17Fb35303F0e324C4748E2B0acbd342F) (`npm run deploy:sepolia`
  does both; `scripts/verify-sourcify.ts` uses Sourcify's API v2, which hardhat-verify 2.x does not yet).
- Live round (`deployments/sepolia-smoke.json`): createRoom, brew, drink, relayer `publicDecrypt` + `finalizeDrink`
  until a potion opens a stone under the public rule (the ledge here), reveal + `finalizeReveal`; every drunk effect
  matches the revealed table.

| Call (Sepolia)       |   Gas used |
| -------------------- | ---------: |
| deploy               | 21 088 890 |
| createRoom           |  5 198 605 |
| brew (2 ingredients) |    544 247 |
| drink                |    507 146 |
| finalizeDrink        |    494 132 |
| revealGrimoire       |  1 032 450 |
| finalizeReveal       |    523 165 |

The deploy's gas is mostly not the code deposit (13.3 KB, about 2.7 M): the rest is spent in the constructor of Zama's
`ZamaEthereumConfig`, which the public RPCs we tried cannot trace (no `debug_traceTransaction`).
