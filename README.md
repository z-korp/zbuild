# Blind Brew

**A co-op 3D party game whose recipe book is encrypted on chain.** Two to eight apprentices brew
potions from 8 forest ingredients whose properties nobody knows, drink them to grow, shrink, leap
or sprint, and use those powers to bring 3 portal stones home before midnight. The recipe book,
the grimoire, is drawn and kept encrypted on Sepolia with Zama FHEVM: nobody, the game server
included, can read it before the end of the round.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

**Play it:** <https://zbuild-ten.vercel.app/?web3=1> (party lobby; open the page without
`?web3=1` for a solo game in your browser). Built for the Zama Developer Program, season 5,
"Confidential Gaming".

![Brewing at the cauldron in the night forest](docs/readme/brewing.jpg)

| | |
| --- | --- |
| Contract | `BlindBrewGrimoire` at [`0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D`](https://sepolia.etherscan.io/address/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D#code) on Ethereum Sepolia (chain 11155111), verified on Etherscan and [Sourcify](https://repo.sourcify.dev/11155111/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D) |
| Zama stack | FHEVM v0.14: `@fhevm/solidity` 0.14.9, `@zama-fhe/sdk` 4.0.0-alpha.15 (relay and Sepolia scripts) |
| Rules | [`docs/GAME.md`](docs/GAME.md) |
| Contract details | [`contracts/README.md`](contracts/README.md): gas, HCU, coverage, deployment |
| Licence | MIT ([`LICENSE`](LICENSE)); assets: see [Credits](#credits-and-licences) |

## Contents

- [How to play](#how-to-play)
- [Why it needs FHE](#why-it-needs-fhe)
- [Fairness: what you can check](#fairness-what-you-can-check)
- [Architecture](#architecture)
- [Run it locally](#run-it-locally)
- [Tests](#tests)
- [Deploy the contract](#deploy-the-contract)
- [Repository map](#repository-map)
- [Credits and licences](#credits-and-licences)

## How to play

1. Open the [live demo](https://zbuild-ten.vercel.app/?web3=1). **Create party** gives a
   5-character code and an invite link (`?party=<code>`); friends type the code under **Join**,
   click **Ready!**, and the host clicks **Launch game**. **Connect wallet** is optional: it signs
   one message in the lobby and never asks anything during play.
2. Forage ingredients in the clearing and pour 2 or 3 into the cauldron to brew a potion.
3. Drink it (or throw it at a teammate) to learn its effect for 30 s: bigger or smaller, lighter
   or heavier, faster or slower; too unstable and it explodes.
4. Each portal stone sits where an ordinary apprentice cannot go: an island across an acid pool
   (needs a long leap), a high ledge (needs a high reach) and a narrow burrow (needs a tiny
   form). Find the recipes, fetch the stones, set them in the portal arch, and walk through
   together.
5. The night runs from 22:00 to midnight in 11 minutes. At midnight the giant spectre takes
   everyone still in the forest. Win or lose, the grimoire is then revealed and checked.

![Carrying a portal stone back as midnight nears](docs/readme/stone.jpg)

| Key | Action |
| --- | --- |
| WASD, Shift, Space | Move, sprint, jump |
| Mouse | Look; click drinks the selected potion |
| E | Take, pour into the cauldron, pick up or carry a stone, set it in the portal |
| R / X | Brew / empty the cauldron |
| 1-3 | Pick a potion |
| G / Q | Throw at a teammate / put down |
| N | Grimoire: your private notebook of recipes and effects |
| I | Encrypted-state inspector (online mode) |
| K | Back to the clearing |
| Enter | Chat |

Add `&bots=2` to the URL for two demo apprentices that forage, brew and drink on their own.

## Why it needs FHE

Blind Brew is a deduction game: the whole puzzle is the hidden ingredient table. Players learn it
only by brewing and drinking.

- **On a transparent chain the game is over before it starts.** Any player could read the table
  from contract storage and know every recipe.
- **With a game server holding the table in clear, the server is the problem.** It could leak the
  table to a friend, or pick effects to steer the round.
- **With FHE, nobody holds it.** The table is drawn inside the contract as ciphertexts. The
  contract computes on them (brewing is an encrypted sum, the drink check an encrypted compare and
  select) and releases only what the game needs, when it needs it.

| Secret | Stored as | Revealed during the round | Revealed at the end |
| --- | --- | --- | --- |
| Ingredient table: 8 ingredients x size, gravity, speed, instability, each in [-3, 3] | 8 `euint32`, drawn on chain | Never | `revealGrimoire`, then anyone can decrypt it |
| A brewed potion's property sums | 1 `euint32` per potion (`FHE.add`) | Never | Derivable from the table |
| A drunk potion's effect | 1 `euint32` (`FHE.select`): the size, gravity and speed sums, or only "backfire" | When drunk; never the instability sum | Derivable |

Not secret: the recipes (the cauldron is in the middle of the clearing) and the stone rule (which
kind of effect opens which stone is fixed by the level). What a drink reveals is what every player
sees on screen anyway; which ingredient carries which value stays for players to deduce.

**Access control.** The contract never calls `FHE.allow` for an address: no player, relay or
deployer can decrypt a handle on their own. The table and potion sums are readable by the contract
only (`FHE.allowThis`). Values leave only through Zama public decryption, on handles the contract
marks with `FHE.makePubliclyDecryptable`: one effect per drink, and the whole table at the reveal.

**Entropy, honestly.** The table is one of 32 fair profile sets times 8! ways to assign profiles to
ingredients: 1,290,240 tables, about 20.3 bits. That keeps every draw solvable and `createRoom`
within Zama's HCU limits, and it is not meant to resist brute force: each drink publishes three
exact sums, so a script that enumerates the 1,290,240 tables against the published effects can
narrow them down after a handful of drinks. The point of FHE here is that nobody knows the table before play,
and that every effect is proven when it is drunk.

## Fairness: what you can check

**Encrypted on-chain randomness.** `createRoom` draws the table from Zama's encrypted randomness:
`FHE.randEuint8` picks one of 32 fair profile sets, then an encrypted Fisher-Yates shuffle
(`FHE.randEuint16`) assigns profiles to ingredients. Every set guarantees recipes for the leap, the
reach and the tiny form, so every draw can be won. Nobody chooses or sees the table, the relay that
sends the transaction included.

**Verifiable decryption.** Every value that leaves the ciphertexts goes the same way: the contract
marks the handle public, the Zama relayer returns the cleartext with a KMS signature, and a
permissionless `finalizeDrink` / `finalizeReveal` checks that proof with `FHE.checkSignatures`
before it stores and emits the value. A forged effect reverts.

**The outcome is on chain.** The relay records each stone with `openStone(roomId, potionId,
stone)`: the contract checks the public stone rule against the effect it stored for that potion,
emits `StoneOpened`, and emits `RoomWon` at the third stone. Draw, drinks, stones and win are all
on Etherscan.

**What the browser checks.** At the end of an on-chain round the browser reads Sepolia itself,
without trusting the relay (`src/web3/verifyReveal.js`), and shows a verdict:

- the room is the one whose `createRoom` it saw at the start, on the deployed contract, and still
  holds the ciphertexts sealed then;
- the room was created at most 180 s before the round (`FRESH_ROOM_S`), with no potion drunk
  before the first drink this browser saw;
- every effect the game applied is the `PotionDrunk` effect the contract proved;
- the stones and the win shown match `StoneOpened` and `RoomWon`;
- the table shown at the end is the one `finalizeReveal` decrypted.

In local mode (no chain) the relay publishes a SHA-256 seal of the salted grimoire at the start,
and the browser checks the revealed grimoire against it.

![The unsealed grimoire at the end of a round, with the seal check](docs/readme/reveal.jpg)

**What the relay can still do.** Every transaction comes from the relay's wallet, so players never
sign or pay. It can therefore stall (no gas, relayer down), or act for a player (brew or drink
something they did not ask for); each action is a public transaction anyone can compare with what
they did. It cannot read, choose or swap the table, forge an effect or a stone, pass off a room it played
earlier as fresh (the browser check above), or hide a round: anyone may call `revealGrimoire` once `REVEAL_TIMEOUT` (1 hour)
has passed. To protect its wallet the relay puts at most `MAX_CHAIN_ROOMS` rooms on chain at once
and caps rounds per hour; a party over the cap plays the local grimoire, and the lobby says so.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (three.js, src/)"]
    G[Game and HUD]
    I[Inspector: handles, txs, KMS proofs]
    V[End-of-round check, viem]
  end
  subgraph Relay["Relay (Node, server/)"]
    R[Rooms, party lobby, game rules shared/lab.js]
    A[FHEVM adapter server/fhevmGrimoire.js, sepoliaChain.js]
  end
  subgraph Sepolia
    C[BlindBrewGrimoire.sol: encrypted table, potions, effects, stones, win]
  end
  subgraph Zama
    K[Coprocessor: FHE ops]
    D[Relayer and KMS: public decryption with proof]
  end
  G <-- WebSocket --> R
  R --> A
  A -- createRoom, brew, drink, openStone, revealGrimoire, finalize --> C
  C -- FHE ops --> K
  A -- publicDecrypt handle --> D
  D -- cleartext + KMS signature --> A
  V -- reads room, events, table --> C
```

- **Browser** (`src/`): the 3D game. Each tab signs in with an ephemeral session key, so play never
  opens a wallet pop-up. It never holds a ciphertext's key or an ingredient's values. In online
  mode the top pill shows where the grimoire lives (`FHEVM · Sepolia` or `Sealed in relay`), and
  `I` lists every ciphertext handle, transaction and KMS proof of the round with Etherscan links.
- **Relay** (`server/`): the multiplayer server. It runs the game rules and, in FHEVM mode, hosts
  one on-chain room per launched party with its own wallet, which pays the gas. It holds no secret:
  it has no ACL right on the table and learns an effect only once the contract made it public.
- **Contract** (`contracts/contracts/BlindBrewGrimoire.sol`): draws the table, brews, releases one
  effect per drink, records stones and the win, and releases the table at the end.
- **Zama**: the coprocessor runs the FHE operations; the relayer and KMS decrypt only handles the
  contract made public, and sign the result.

## Run it locally

Requirements: Node 22.18 or newer, and a recent Chrome or Edge (three.js WebGPU renderer).

**Local mode** (no chain; the relay seals the grimoire with SHA-256):

```sh
npm install
npm --prefix server install
npm --prefix server start          # relay on ws://127.0.0.1:8790
npm run dev                        # game on http://localhost:5173/
```

Open <http://localhost:5173/?web3=1> for the party lobby, or <http://localhost:5173/> for a solo
game that runs entirely in the browser (`src/localRoom.js`).

**FHEVM mode** (the grimoire on Sepolia):

```sh
cp server/.env.example server/.env
# then set in server/.env:
#   GRIMOIRE_MODE=fhevm
#   SEPOLIA_RPC_URL=...          any Sepolia RPC
#   GRIMOIRE_PRIVATE_KEY=...     a funded Sepolia wallet: it hosts the rooms and pays their gas
#   RELAYER_API_KEY=...          only if your Zama relayer needs one
npm --prefix server start
npm run dev
```

Create a party and launch it: the top pill says `FHEVM · Sepolia`. A direct `?room=<name>` link
always plays the local grimoire. The contract address comes from `shared/contract.js`.

The live demo is the Vite build on Vercel (`.env.production` points it at the relay), and
`deploy-server.sh` deploys the relay to its server.

## Tests

```sh
npm test                           # game rules, relay, party, session keys, FHEVM adapter on a mock chain, reveal check
cd contracts && npm ci && npm test # contract on the FHEVM mock, cross-checked with the game's JS
npm run coverage                   # in contracts/: solidity-coverage over the same suite
```

The contract suite covers confidentiality (no ACL grant), forged KMS proofs, the shuffle and set
draw over 30 rooms, every event, gas and HCU, and compares the on-chain goal check with the game's
JS for all 6,859 stable sums. Coverage is 100 % of lines, branches and functions. CI runs both
suites, the contract lint and the game build (`.github/workflows/`).

## Deploy the contract

```sh
cd contracts
cp .env.example .env     # SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY (funded), ETHERSCAN_API_KEY, RELAYER_API_KEY (optional)
npm ci
npm run deploy:sepolia   # deploy, verify on Etherscan and Sourcify, write deployments/sepolia.json and ../shared/contract.js
npm run smoke:sepolia    # play a full round through the Zama relayer, write deployments/sepolia-smoke.json
```

The deployed contract was created at block 12,311,075. Its smoke round, room 3, brewed and drank
six potions, opened the three stones, emitted `RoomWon` and was revealed
([`contracts/deployments/sepolia-smoke.json`](contracts/deployments/sepolia-smoke.json)). Gas per
call on Sepolia and HCU per call are in [`contracts/README.md`](contracts/README.md).

## Repository map

| Path | What it holds |
| --- | --- |
| `src/` | Browser game: rendering, player, cauldron, HUD, lobby (`src/lobby/`), session wallet, FHE HUD and reveal check (`src/web3/`) |
| `server/` | WebSocket relay, party lobby, session checks, FHEVM adapter (`fhevmGrimoire.js`, `sepoliaChain.js`), chain budget |
| `shared/` | Code both sides run: game rules (`lab.js`), local grimoire (`grimoire.js`), level and physics, deployed address (`contract.js`) |
| `contracts/` | `BlindBrewGrimoire.sol`, tests, deploy and smoke scripts, ABI |
| `public/` | Models, textures, fonts and UI images the game loads |
| `assets/`, `assets-incoming/` | Blender sources and the original CC0 downloads with their licence records |
| `tools/` | Unit tests (`*.test.mjs`) and Playwright capture scripts |
| `docs/` | Rules (`GAME.md`) and screenshots of each feature |

## Credits and licences

- **Code:** MIT ([`LICENSE`](LICENSE)). The contract's Hardhat setup comes from Zama's
  [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template), BSD 3-Clause Clear
  ([`contracts/LICENSE.fhevm-hardhat-template`](contracts/LICENSE.fhevm-hardhat-template)).
- **3D models:** CC0 1.0 artist-made kits by Quaternius, Kenney, Kay Lousberg (KayKit),
  MilkAndBanana and AssetQuest, some kitbashed in Blender. File-by-file sources:
  [`public/models/lab/CREDITS.md`](public/models/lab/CREDITS.md),
  [`public/models/portal-quest/CREDITS.md`](public/models/portal-quest/CREDITS.md),
  [`assets-incoming/forest-cc0/LICENSES.md`](assets-incoming/forest-cc0/LICENSES.md),
  [`assets-incoming/cc0-ingredients/LICENSES.md`](assets-incoming/cc0-ingredients/LICENSES.md),
  [`assets/cc0/portal-quest/LICENSES.md`](assets/cc0/portal-quest/LICENSES.md).
- **Characters:** Mushy, the first-person hands and grimoire (`apprenti_fp.glb`) and the giant
  spectre are the team's own Blender models, animated on Mixamo rigs.
- **Fonts:** Cinzel, Cinzel Decorative, EB Garamond, Alegreya Sans, Courier Prime and Kalam, all
  under the SIL Open Font License 1.1 ([`public/fonts/OFL.txt`](public/fonts/OFL.txt),
  [`public/fonts/CREDITS.md`](public/fonts/CREDITS.md)).
- **Sound:** no audio files. All music and every sound effect are synthesized at run time with
  the Web Audio API ([`src/audio.js`](src/audio.js)), original to this repository (MIT), so there
  is nothing third-party to license. The music is a night-forest bed (wind, crickets, a distant
  owl, a low drone, a music-box theme in A minor), a tension layer over the last 30% of the night,
  and win and lose stings. Music / effects volumes and mute are in the title and pause menus; `M`
  mutes everything.
- **Libraries:** [three.js](https://threejs.org) (MIT), [viem](https://viem.sh) (MIT),
  [Vite](https://vite.dev) (MIT), and Zama's FHEVM libraries (`@fhevm/solidity`, `@zama-fhe/sdk`)
  under their own licences.
