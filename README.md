# Blind Brew

**A co-op 3D party game whose recipe book is encrypted on chain.** One to eight apprentices brew
potions from 8 forest ingredients whose properties nobody knows, drink them to grow, shrink, leap
or sprint, and use those powers to bring 3 portal stones home before midnight. The recipe book,
the grimoire, is drawn and kept encrypted on Sepolia with Zama FHEVM: nobody, the game server
included, can read it before the end of the round.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

**Play it:** <https://zbuild-ten.vercel.app/> (on-chain party lobby; add `?offline=1` for an
offline game in your browser). Built for the Zama Developer Program, season 5,
"Confidential Gaming". Judges: [verify a round in 2 minutes](#for-the-judges-verify-in-2-minutes).

![Brewing at the cauldron in the night forest](docs/readme/brewing.jpg)

## Contents

- [For the judges: verify in 2 minutes](#for-the-judges-verify-in-2-minutes)
- [Why it needs FHE](#why-it-needs-fhe)
- [How to play](#how-to-play)
- [Fairness: what you can check](#fairness-what-you-can-check)
- [Architecture](#architecture)
- [Contracts](#contracts)
- [Run it locally](#run-it-locally)
- [Tests](#tests)
- [Repository map](#repository-map)
- [Credits and licences](#credits-and-licences)

## For the judges: verify in 2 minutes

**1. Play a round alone.** Open <https://zbuild-ten.vercel.app/> in a recent Chrome or
Edge, click **Create party**, then **Launch game** ("Share the code, or launch alone": nobody else
is needed, and no wallet). The relay creates your on-chain room and pays every transaction from its
own wallet. Forage (E), pour 2 or 3 ingredients into the cauldron (E) and brew (R); pick up the
potion (E) and drink it (click). The effect lands ~10 to 25 s later, once the Zama KMS proved it on chain. Each
stone needs one kind of effect: a long leap (acid island), a high reach (ledge) or a tiny form
(burrow). Set the 3 stones in the portal arch and walk through; a round lasts at most 11 minutes,
and at midnight the grimoire is revealed anyway. Press `I` at any time for every ciphertext handle,
transaction and KMS proof of your round, with Etherscan links.

**2. Read the verdict.** The end screen shows the unsealed grimoire and a line written by your own
browser after it read Sepolia, not the relay: for the example round below, *"Checked on Sepolia by
this browser: the room sealed at the start, 7 effect(s) you saw, each proven by the Zama KMS, 3
stone(s) opened by the contract and its RoomWon, and a grimoire revealed after the contract
verified its KMS proof, exactly this one."* A winner is then offered a Mushy skin NFT (connect a
wallet to claim it; the relay pays the mint). All 38 painted Mushy skins are free to wear in the
lobby from the start, with an owned badge marking any skin NFT held by your connected wallet.

**3. Check it on Etherscan.**

| Contract (Sepolia, chain 11155111) | Address |
| --- | --- |
| `BlindBrewGrimoire` (encrypted table, brews, drinks, stones, win, reveal, private tasting notes, private clues) | [`0xB86CE16D938CD04c979E38c34630595A034dAC15`](https://sepolia.etherscan.io/address/0xB86CE16D938CD04c979E38c34630595A034dAC15#events) |
| `MushySkins` (skin NFT for the winners of a room won on chain) | [`0x4252Bf4A82d29374Bc00D1fBa193d0AfF9B602c3`](https://sepolia.etherscan.io/address/0x4252Bf4A82d29374Bc00D1fBa193d0AfF9B602c3) |
| Relay wallet (sends and pays every game transaction) | [`0xB14B608641dA8b58b0c41dA421185EC1c135BAe2`](https://sepolia.etherscan.io/address/0xB14B608641dA8b58b0c41dA421185EC1c135BAe2) |

Example round: room 20, played by one player alone on the live site on 12 December 2026 (7 drinks,
3 stones, won in 5 min 27 s; every transaction below is the relay wallet's), on the previous
deployment [`0xd4f3eAac…`](https://sepolia.etherscan.io/address/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D#events), the same contract
before private tasting notes and private clues were added.

| Step | Transaction | What it shows |
| --- | --- | --- |
| `createRoom` | [`0xcf2b6e34…`](https://sepolia.etherscan.io/tx/0xcf2b6e34b05c1005896e29c72d9928450dad7d28ea91726f4ded25147784f238) | `RoomCreated`: 8 ciphertext handles, the table drawn from encrypted randomness |
| `brew` (pumpkin + pumpkin) | [`0x3574e8d6…`](https://sepolia.etherscan.io/tx/0x3574e8d66c269d2b13b80f9a6a4a5f3be30d6011a1343fbc70eec7ba5262afde) | `PotionBrewed`: the recipe in clear, its sums as one more handle |
| `drink` (potion 4) | [`0xf250c27a…`](https://sepolia.etherscan.io/tx/0xf250c27a6caeab57fd766f608120fdcd172b2fdc72eef04f7fbef47fd94393c6) | `DrinkRequested`: the effect handle made publicly decryptable |
| `finalizeDrink` (potion 4) | [`0x4db5cb0c…`](https://sepolia.etherscan.io/tx/0x4db5cb0c779eb605322a7debe2dedcfbf2dc82e9f30902574a813646f1e44f8f) | `PublicDecryptionVerified`, then `PotionDrunk`: size -3, gravity -9, speed -6, checked against the KMS signatures |
| `openStone` burrow (potion 4) | [`0x2e533dca…`](https://sepolia.etherscan.io/tx/0x2e533dca98373c1bba99a4a06708d0ac36f510279492c1eb6dc0520310036448) | `StoneOpened` stone 2: the contract re-checked the stone rule on the stored effect |
| `openStone` ledge (potion 5) | [`0x2a5e0688…`](https://sepolia.etherscan.io/tx/0x2a5e0688df1b21e46ce2a7bedca3e3074c25c3183626e1b6c98a3a5917b98f2b) | `StoneOpened` stone 1 |
| `openStone` island (potion 7) | [`0x45079937…`](https://sepolia.etherscan.io/tx/0x4507993783b681dcd88000100ae09c9ed7c78f63af69817b8438af6c4d09e10a) | `StoneOpened` stone 0 and `RoomWon` |
| `revealGrimoire` | [`0xc547f660…`](https://sepolia.etherscan.io/tx/0xc547f66006d57ac2a505345d2512e4ee4483270129b1664cc4337b48bce375f7) | `RevealRequested`: the 8 table handles made publicly decryptable |
| `finalizeReveal` | [`0xb69c5755…`](https://sepolia.etherscan.io/tx/0xb69c57553617f20ff78ef3ca9218f7221bc14ad867d2d22b3bc1713d6e17b447) | `GrimoireRevealed`: the table in clear, after `FHE.checkSignatures` |

The skin side of a won room (room 19, the same day, on the previous `MushySkins`): [`mintSkin`](https://sepolia.etherscan.io/tx/0xd37cf346f07b54fdb126a7c4c8f786909092488ff9df2f8a78cce34c744dcf1d)
and [`revealSkin`](https://sepolia.etherscan.io/tx/0x2fa049eebb0028ee7621f4b0a7bb1913065c5d431a4ee682616b500060981c4c).

**4. Check a reveal yourself.** On the grimoire's
[Read Contract](https://sepolia.etherscan.io/address/0xd4f3eAacf629D3Eab04479325C92bd01A723CC9D#readContract)
tab, call `revealedGrimoire(20)`: 8 numbers, one per ingredient in catalogue order (Bluecap,
Crimson Root, Marsh Frog, Moonfin Fish, Amethyst Shard, Skull Candle, Grove Honey, Forest
Pumpkin). Each packs 4 properties, 5 bits each, stored as value + 3: size is `(v & 31) - 3`,
gravity `((v >> 5) & 31) - 3`, speed `((v >> 10) & 31) - 3`, instability `((v >> 15) & 31) - 3`.
Bluecap's `136194` reads size -1, gravity -3, speed +2, instability +1, the first row of the end
screen. Then check one drink against it: potion 4 was Skull Candle x3, and 3 x (-1, -3, -2) is the
(-3, -9, -6) that `PotionDrunk` published before anyone could read the table.

**5. Check the randomness.** Nobody picks the table, the relay included: `createRoom` draws it
inside the contract with `FHE.randEuint8` (one of 32 public fair profile sets) and an encrypted
Fisher-Yates shuffle with `FHE.randEuint16`
([`_drawTable`](contracts/contracts/BlindBrewGrimoire.sol)); the contract never grants any address
the right to decrypt it (its only `FHE.allow`s are a brewer's own tasting note and a player's one-field clue). Its source is verified on
[Etherscan](https://sepolia.etherscan.io/address/0xB86CE16D938CD04c979E38c34630595A034dAC15#code)
and [Sourcify](https://repo.sourcify.dev/11155111/0xB86CE16D938CD04c979E38c34630595A034dAC15). The
browser also refuses a room created more than 180 s before the round, or one with a potion drunk
before its first drink, so a relay cannot replay a room whose table it already learned. Details:
[Fairness: what you can check](#fairness-what-you-can-check).

The example round was played headless by [`tools/qa/solo-chain-round.mjs`](tools/qa/solo-chain-round.mjs),
which runs the same solo flow on the live site and logs every transaction.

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
| A potion's tasting note: will it explode? | 1 `ebool` per potion (`FHE.ge`), granted to its brewer alone | To its brewer only, by user decryption | Never published (derivable from the table) |
| A player's clue: one property of one ingredient | 1 `euint32` per player (`FHE.shr`, `FHE.and`), granted to that player alone | To that player only, by user decryption | Never published (it is in the table) |

Not secret: the recipes (the cauldron is in the middle of the clearing) and the stone rule (which
kind of effect opens which stone is fixed by the level). What a drink reveals is what every player
sees on screen anyway; which ingredient carries which value stays for players to deduce.

**Access control.** The table and potion sums are readable by the contract only
(`FHE.allowThis`): no player, relay or deployer can decrypt them. Shared values leave through Zama
public decryption, on handles the contract marks with `FHE.makePubliclyDecryptable`: one effect
per drink, and the whole table at the reveal.

**Private decryption: the brewer's tasting note.** One secret is for the brewer alone. When the
relay brews for a player, it passes that player's session address (the key their tab generated
and signed the room with). The contract derives from the encrypted sums whether the potion is
unstable and grants that `ebool` to that address alone, `FHE.allow(note, brewer)` (`TastingNoteSealed`,
`tastingNote(roomId, potionId)`).
The brewer's browser decrypts it with Zama user decryption
([`src/web3/tastingNote.js`](src/web3/tastingNote.js)): the session key signs the EIP-712 request
locally, so no wallet pops up, and the KMS re-encrypts the value for that browser. Nobody else is on
the handle's ACL: not the other players, not the relay that paid for the brew, and neither drinking
nor the end-of-round reveal makes it public. The contract tests check this for the host, another
player and public decryption. Why: the brewer knows something the others do not, and can drink the
potion, hand it to a friend, or bluff. Bots brew with no note.

**Private decryption: one clue per player, the co-op mechanic.** With only public effects, one
player can solve a round alone. So `sealClue(roomId, player)` grants each player one field of the
table, one property of one ingredient, by the same `FHE.allow` and user decryption as the tasting
note ([`src/web3/privateClue.js`](src/web3/privateClue.js)). The contract, not the relay, picks the
subject: clue `k` of room `r` is about ingredient `(r + 3k) % 8` and property `(r + k) % 4`
(`clueSubject`), so the players of a room hold facts about different ingredients, and the browser
reads `clueOf(roomId, itself)` from Sepolia, so the relay cannot pass one clue off as another. Only
FHE makes this work: on a transparent chain everyone reads every clue, and a server that deals the
clues knows them all. Here each player is the only one who can read theirs, and the team gets it
only by talking. The cost in secrecy is bounded and public: one clue per address, `MAX_CLUES` = 8
per room, each grant a `ClueSealed` event. A relay that named keys of its own as players would
learn at most 8 of the table's 32 values, and anyone can count the grants against the players.

**Entropy, honestly.** The table is one of 32 fair profile sets times 8! ways to assign profiles to
ingredients: 1,290,240 tables, about 20.3 bits. That keeps every draw solvable and `createRoom`
within Zama's HCU limits, and it is not meant to resist brute force: each drink publishes three
exact sums, so a script that enumerates the 1,290,240 tables against the published effects can
narrow them down after a handful of drinks. The point of FHE here is that nobody knows the table before play,
and that every effect is proven when it is drunk.

## How to play

1. Open the [live demo](https://zbuild-ten.vercel.app/). **Create party** gives a
   5-character code and an invite link (`?party=<code>`); friends type the code under **Join**,
   click **Ready!**, and the host clicks **Launch game** (alone works too: one player can win a
   round). **Connect wallet** is optional: it signs
   one message in the lobby and never asks anything during play.
2. When the night begins, each player gets **one private clue**: one true property of one
   ingredient ("Marsh Frog · Size −3: makes a potion smaller"), padlocked at the top left, and a
   different one for each player. Only you can read yours, so tell your team (chat or voice): four
   players start with four facts.
3. Forage ingredients in the clearing (you carry up to 3, a whole recipe) and pour 2 or 3 into the
   cauldron to brew a potion.
4. Drink it (or throw it at a teammate) to learn its effect for 30 s: bigger or smaller, lighter
   or heavier, faster or slower; too unstable and it explodes. The effect is told in steps
   (`small −3 · fast +1`, the sum of what each ingredient is worth) with the stone it opens, so
   recipes can be added and subtracted to deduce the table. In an on-chain round your satchel
   also shows a padlocked **private note** on each potion you brewed: whether it will explode.
   Only you can read it, so you can drink it, hand it to a friend, or bluff.
5. Each portal stone sits where an ordinary apprentice cannot go: an island across an acid pool
   (needs a long leap), a high ledge (needs a high reach) and a narrow burrow (needs a tiny
   form). Find the recipes, fetch the stones, set them in the portal arch, and walk through
   together.
6. The night runs from 22:00 to midnight in 11 minutes. At midnight the giant spectre takes
   everyone still in the forest. Win or lose, the grimoire is then revealed and checked.

![Carrying a portal stone back as midnight nears](docs/readme/stone.jpg)

| Key | Action |
| --- | --- |
| WASD, Shift, Space | Move, sprint, jump |
| Mouse | Look; click drinks the selected potion, or punches with empty hands |
| E | Take, pour into the cauldron, pick up or carry a stone, set it in the portal |
| R / X | Brew / empty the cauldron |
| 1-3 | Pick a potion |
| G / Q | Throw at a teammate / put down |
| N | Grimoire: your private notebook of recipes and effects |
| I | Encrypted-state inspector (online mode) |
| K | Back to the clearing |
| Enter | Chat |

Add `&bots=2` to the URL for two demo apprentices that forage, brew and drink on their own.
The full rules, the reconnection behaviour and the HUD are in [`docs/GAME.md`](docs/GAME.md).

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
and the browser checks the revealed grimoire against it. The private clues exist there too, by the
same rule: the relay (or the offline room) sends each player theirs, in clear and to them alone.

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
  A -- createRoom, sealClue, brew, drink, openStone, revealGrimoire, finalize --> C
  C -- FHE ops --> K
  A -- publicDecrypt handle --> D
  D -- cleartext + KMS signature --> A
  G -- userDecrypt clue & note --> D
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

## Contracts

Both contracts are on Ethereum Sepolia (chain 11155111), verified on Etherscan and Sourcify; their
addresses are in [the table above](#for-the-judges-verify-in-2-minutes) and in
`shared/contract.js` and `shared/skinsContract.js`, which the browser and the relay both read.

| Contract | Call | What it does |
| --- | --- | --- |
| [`BlindBrewGrimoire.sol`](contracts/contracts/BlindBrewGrimoire.sol) | `createRoom` | Draws the encrypted ingredient table (`FHE.randEuint8`, encrypted shuffle) |
| | `sealClue` | Grants each player one field of the encrypted table to their session address alone (`FHE.allow`) |
| | `brew` | Adds the ingredients' encrypted properties into one potion handle (`FHE.add`) and seals the brewer's private tasting note (`FHE.ge`, `FHE.allow`) |
| | `drink`, `finalizeDrink` | Selects the effect or "backfire" (`FHE.select`), marks it publicly decryptable, then checks the KMS proof and stores it |
| | `openStone` | Checks the public stone rule on a stored effect; the third stone emits `RoomWon` |
| | `revealGrimoire`, `finalizeReveal` | Releases the whole table at the end, checked against the KMS proof |
| [`MushySkins.sol`](contracts/contracts/MushySkins.sol) | `mintSkin`, `revealSkin` | Mints a skin NFT to a winner of a room won on chain, then reveals which skin was drawn |

Zama stack: FHEVM v0.14, `@fhevm/solidity` 0.14.9, `@zama-fhe/sdk` 4.0.0-alpha.15 (relay and
Sepolia scripts). Gas and HCU per call, coverage and the deployment record are in
[`contracts/README.md`](contracts/README.md).

**Deploy your own:**

```sh
cd contracts
cp .env.example .env     # SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY (funded), ETHERSCAN_API_KEY, RELAYER_API_KEY (optional)
npm ci
npm run deploy:sepolia   # deploy, verify on Etherscan and Sourcify, write deployments/sepolia.json and ../shared/contract.js
npm run smoke:sepolia    # play a full round through the Zama relayer, write deployments/sepolia-smoke.json
```

The deployed contract was created at block 12,329,235. Its smoke round, room 1, sealed a private
clue, brewed and drank two potions (with private tasting notes), opened the three stones, emitted
`RoomWon` and was revealed
([`contracts/deployments/sepolia-smoke.json`](contracts/deployments/sepolia-smoke.json)). Gas per
call on Sepolia and HCU per call are in [`contracts/README.md`](contracts/README.md).

## Run it locally

Requirements: Node 22.18 or newer, and a recent Chrome or Edge (three.js WebGPU renderer).

**Local mode** (no chain; the relay seals the grimoire with SHA-256):

```sh
npm install
npm --prefix server install
npm --prefix server start          # relay on ws://127.0.0.1:8790
npm run dev                        # game on http://localhost:5173/
```

Open <http://localhost:5173/> for the party lobby, or <http://localhost:5173/?offline=1> for a solo
game that runs entirely in the browser (`src/localRoom.js`).

The in-game FPS/performance overlay is visible by default in development and omitted by default
in production. Add `?fps=1` (or `&fps=1` alongside other parameters) to enable it for QA;
`?fps=0` hides it in development too.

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

**Relay activity:** connections, party/room joins and departures, and round starts/ends appear as
single-line `[visit]` entries in `journalctl -u zfusion-ws -f`. To keep a structured history, set
`VISIT_LOG_PATH=/opt/zfusion-ws/visits.jsonl` in `server/.env` and restart the service. Parent
directories are created automatically; the `zfusion` service user needs write access. File writes
are asynchronous and best-effort: write failures are ignored and an overloaded queue drops file
records while stdout continues. Rotate or remove the file as needed; each append reopens it.

```sh
node /opt/zfusion-ws/server/visit-summary.mjs /opt/zfusion-ws/visits.jsonl
```

The recap counts WebSocket connections (lobby and game connections separately, including reloads),
unique reported IPs, parties created, rounds started/won, and the last ten events. Records include
connection IDs, origin, room/party, player name when known, actual round mode, online socket count,
and disconnect duration/code. Room joins wait up to one second for the browser's named hello;
round events identify the connection that started the round, with `win`, `midnight`, or `abandoned`
as the outcome and the number of socketed stones. IPs use the first `X-Forwarded-For` hop, then
`X-Real-IP`, then the socket address; these are observational headers, separate from the trusted
proxy address used by the chain budget. Sessions, seat tokens, signatures, and keys are excluded.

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

## Repository map

| Path | What it holds |
| --- | --- |
| `src/` | Browser game: rendering, player, cauldron, HUD, lobby (`src/lobby/`), session wallet, FHE HUD and reveal check (`src/web3/`) |
| `server/` | WebSocket relay, party lobby, session checks, FHEVM adapter (`fhevmGrimoire.js`, `sepoliaChain.js`), chain budget |
| `shared/` | Code both sides run: game rules (`lab.js`), local grimoire (`grimoire.js`), level and physics, deployed address (`contract.js`) |
| `contracts/` | `BlindBrewGrimoire.sol`, `MushySkins.sol`, tests, deploy and smoke scripts, ABI |
| `public/` | Models, textures, fonts and UI images the game loads |
| `assets/`, `assets-incoming/` | Blender sources and the original CC0 downloads with their licence records |
| `tools/` | Unit tests of the browser's pure modules (`*.test.mjs`, run by `npm test`), end-to-end browser runs (`tools/qa/`), asset generators (`tools/assets/`) |
| `docs/` | Rules and internals (`GAME.md`), README pictures (`readme/`), art direction boards and renders (`design/`) |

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
- **Environment decor textures:** 6 seamless 512×512 hand-painted WebP textures generated with
  Gemini / Nano Banana 3 for Blind Brew ([`public/textures/decor/CREDITS.md`](public/textures/decor/CREDITS.md)).
- **Tutorial illustrations:** 11 WebP illustrations generated with Gemini / Nano Banana 3 from
  the game's 3D renders ([`public/ui/tutorial/`](public/ui/tutorial/)).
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
