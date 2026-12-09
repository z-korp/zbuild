# Blind Brew contracts

`BlindBrewGrimoire.sol` is the sealed grimoire of Blind Brew, on Zama FHEVM. It replaces the game server's secret
(`server/grimoire.js`) with ciphertexts that nobody can read during a round, the game server included.

Built from Zama's [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template): Hardhat 2,
`@fhevm/hardhat-plugin` 0.4.2, `@fhevm/solidity` 0.11.1 (the plugin's peer range; its Sepolia host addresses are the
same as in 0.13.x), `ZamaEthereumConfig`.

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

Gas and HCU (FHEVM mock, `npm test`):

| Call                 |       Gas |    HCU global / depth |
| -------------------- | --------: | --------------------: |
| createRoom           | 2 457 856 | 8 610 024 / 1 813 000 |
| brew (2 ingredients) |   157 673 |     125 000 / 125 000 |
| brew (3 ingredients) |   157 218 |     250 000 / 250 000 |
| drink                |   176 974 |     203 032 / 171 000 |
| finalizeDrink        |   118 330 |                     0 |
| askStone             |   189 260 |      134 000 / 79 000 |
| finalizeStone        |   117 033 |                     0 |
| revealGrimoire       |   390 091 |                     0 |
| finalizeReveal       |   193 324 |                     0 |

Per-transaction limits are 20 000 000 HCU global and 5 000 000 depth.

## Deploy to Sepolia (issue #3)

```sh
cp .env.example .env     # SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY (funded), ETHERSCAN_API_KEY
npm run deploy:sepolia   # deploy, wait 5 blocks, verify, write deployments/sepolia.json and ../shared/contract.js
npm run smoke:sepolia    # live round through the Zama relayer, writes deployments/sepolia-smoke.json
```

The deployer wallet is also the room host the smoke test uses. The game server's adapter needs its own funded host key.
