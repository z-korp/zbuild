# Blind Brew contracts

`BlindBrewGrimoire.sol` is the sealed grimoire of Blind Brew, on Zama FHEVM. It replaces the game server's secret
(`server/grimoire.js`) with ciphertexts that nobody can read during a round, the game server included.

Built from Zama's [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template), on the FHEVM v0.14 stack
that Sepolia runs: `@fhevm/solidity` 0.14.9 (`ZamaEthereumConfig`) and `@zama-fhe/sdk` 4.0.0-alpha.15 (`node()` relayer)
for the live Sepolia scripts, as Zama's changelog recommends for v0.14 testnet work. No Hardhat plugin release supports
v0.14 yet: the mock runs `@fhevm/hardhat-plugin` 0.13.0-1 (newest release) with its host contracts overridden to
`@fhevm/host-contracts-cleartext` 0.14.0 and `@fhevm/sdk` 0.14.9 (`overrides` in `package.json`). Sepolia stays the
source of truth. No `@zama-fhe/relayer-sdk` (deprecated).

## What stays secret, what is released

| Secret                                                              | Stored as                         | Released during play                                                                 | Released at the end      |
| ------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------ | ------------------------ |
| Ingredient table (8 x size, gravity, speed, instability in [-3, 3]) | 8 `euint32`, drawn on-chain       | Never                                                                                | `revealGrimoire`         |
| Stone locks (which goal opens which stone)                          | 3 `euint8`, encrypted by the host | Never                                                                                | `revealGrimoire`         |
| A potion's property sums                                            | 1 `euint32` per potion            | On `drink`: size, gravity, speed sums, or only "backfire". Never the instability sum | Derivable from the table |
| "Does this potion open this stone?"                                 | `ebool` per question              | Yes/no only, on `askStone`                                                           | Derivable from the locks |

- **Draw.** `createRoom` picks one of 4 fair profile sets with encrypted randomness (`FHE.randEuint8`), then runs an
  encrypted Fisher-Yates shuffle (`FHE.randEuint16`, `FHE.rem`, `FHE.eq`, `FHE.select`) over which ingredient gets which
  profile. Fairness (`isFair` in `server/grimoire.js`) does not depend on the assignment, so every draw is fair and
  solvable. The sets come from the server's own `drawTable()` (`npm run gen-profiles`).
- **Packing.** One `euint32` per ingredient, 5 bits per property, value + 3: brewing 2-3 ingredients is 1-2 `FHE.add`.
  The instability check is one `FHE.and` + `FHE.ge`, and the released effect is one `FHE.select`.
- **Decryption.** Zama public decryption: the contract marks a handle with `FHE.makePubliclyDecryptable`, the relayer
  returns the cleartext and a KMS proof, and a permissionless `finalize*` call checks it with `FHE.checkSignatures`
  before publishing the plaintext in an event.
- **Access.** Only the room host (the game server's wallet) can brew, drink, discard and ask. Nobody has ACL rights on
  the table, the locks or potion sums: the contract only. Anyone may trigger the reveal after `REVEAL_TIMEOUT` (1 day),
  so a host cannot withhold the proof of a fair round.
- **Goal check.** `goalMask(effect)` is an integer transcription of `effectOf` -> `reach` -> `POTION_GOALS`; the tests
  compare it with the game's JS for all 6 859 stable sums.

## Licence

MIT, like the rest of the repository (`../LICENSE`). The Hardhat setup comes from Zama's
fhevm-hardhat-template, whose BSD 3-Clause Clear licence is kept in
[`LICENSE.fhevm-hardhat-template`](LICENSE.fhevm-hardhat-template).

## Interface

- ABI: [`abi/BlindBrewGrimoire.json`](abi/BlindBrewGrimoire.json) (`npm run export-abi`; a test fails if it drifts).
- TypeScript: [`src/blindBrewGrimoire.ts`](src/blindBrewGrimoire.ts): index orders, rules, decode helpers, and the
  call/event flow mapped onto `server/grimoire.js`.

## Commands

```sh
npm ci
npm run compile
npm test               # FHEVM mock: unit, confidentiality, cross-check with the game JS, gas + HCU
npm run lint
```

Gas and HCU (FHEVM mock, `npm test`). HCU is what the coprocessor charges and matches Sepolia. Mock gas includes the
cleartext mock's on-chain FHE executors, so it overstates Sepolia gas; `npm run smoke:sepolia` records the real gas per
call in `deployments/sepolia-smoke.json`.

| Call                 |   Mock gas |    HCU global / depth |
| -------------------- | ---------: | --------------------: |
| createRoom           | 10 883 980 | 8 610 024 / 1 813 000 |
| brew (2 ingredients) |    259 026 |     125 000 / 125 000 |
| brew (3 ingredients) |    317 598 |     250 000 / 250 000 |
| drink                |    477 910 |     203 032 / 171 000 |
| finalizeDrink        |    285 199 |                     0 |
| askStone             |    248 404 |       55 000 / 55 000 |
| finalizeStone        |    261 806 |                     0 |
| revealGrimoire       |    425 899 |                     0 |
| finalizeReveal       |    360 241 |                     0 |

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
  [`0x994E931E592e6f0460d9e846ebB27249cE7Df74d`](https://sepolia.etherscan.io/address/0x994E931E592e6f0460d9e846ebB27249cE7Df74d#code),
  verified, block 12309407 (`deployments/sepolia.json`, `../shared/contract.js`).
- Live round (`deployments/sepolia-smoke.json`): createRoom with encrypted locks, brew, drink, relayer `publicDecrypt` +
  `finalizeDrink`, `askStone` + `publicDecrypt` + `finalizeStone` (answer "yes" for the ledge), reveal +
  `finalizeReveal`; the drunk effect matches the revealed table.

| Call (Sepolia)                               |   Gas used |
| -------------------------------------------- | ---------: |
| deploy                                       | 22 796 139 |
| createRoom                                   |  5 523 665 |
| brew (2 ingredients)                         |    544 081 |
| drink                                        |    507 096 |
| finalizeDrink                                |    494 075 |
| askStone (encrypted check)                   |    563 502 |
| askStone (no goal reached, answered at once) |    151 951 |
| finalizeStone                                |    382 686 |
| revealGrimoire                               |  1 399 757 |
| finalizeReveal                               |    657 225 |
