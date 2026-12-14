# Blind Brew: rules and internals

The game's rules, its two grimoire modes and where each piece of code lives. For the FHEVM design,
the fairness checks and how to run and test the project, read the root [`README.md`](../README.md);
for the contract, [`contracts/README.md`](../contracts/README.md).

Blind Brew is a co-op 3D party game for 1 to 8 players, built for the "Confidential Gaming" bounty
of the Zama Developer Program, season 5. The secret grimoire runs in one of two modes, chosen by
the relay's `GRIMOIRE_MODE`: `local` keeps it sealed in the relay (`shared/grimoire.js`, SHA-256
seal), and `fhevm` keeps it encrypted on Sepolia in `BlindBrewGrimoire.sol` (Zama FHEVM), where
nobody, the relay included, can read it before the end of the round. The name shown in the game
comes from one constant, `GAME_NAME` in `shared/game.js`.

## Play

```sh
npm install && (cd server && npm install)
(cd server && npm start)          # WebSocket relay, ws://127.0.0.1:8790
npm run dev                        # http://localhost:5173/ (or /?offline=1 for offline solo)
```

The live demo at <https://zbuild-ten.vercel.app/> (and `http://localhost:5173/` locally) opens directly
on the **party lobby** (`?web3=1` remains an alias; add `?offline=1` or `?web3=0` for browser-only
offline play): your apprentice stands in the clearing. **Create party**
gives a 5-character code (and an invite link `?party=<code>`); friends type it under **Join**,
their apprentices line up next to yours, they click **Ready!**, and the host clicks **Launch
game**: everyone lands in the same fresh room. A code keeps working for 2 hours after the launch,
so a late friend still gets in. `?room=<name>` skips the lobby (dev and test tools). Keys: WASD, Shift, Space,
E take / pour / pick up / carry a portal stone / set it in the portal, R brew, X empty the cauldron, 1-3 pick a potion, click drink,
G throw at a teammate, Q put down, N grimoire (click turns the page), I encrypted-state
inspector, K back to the clearing, Enter chat.
While a potion brews (and, on chain, until it is sealed and any drink of it decrypted) the cauldron
takes no ingredient: the relay refuses the pour and the player keeps it. A player carries up to 3
ingredients (`CARRY_SIZE`: one in hand, the rest in the pouch behind it), so a recipe is one
foraging trip; pouring or putting down the one in hand brings the next one out. An ingredient put down
(E away from the cauldron) stays on the ground for anyone to pick up again.

**Leaving and coming back.** A reload, a dropped network or a closed tab reopened from the same
link (the address bar keeps the game room, `?room=<name>`, beside the party code) puts you back in your seat: same
apprentice, where you stood, with your held item, potions, portal stone and notebook. The relay
keeps a seat 2 minutes (`SEAT_GRACE_MS`), then what you carried falls where you stood; a room
everyone left keeps its round as long. A relay restart forgets every round: the players reconnect
into a new one, and a reload finds that room even though the party code is gone (an old invite
link says the party no longer exists and leaves a lobby that can create one). The session key and the wallet's grant survive a reload, not a closed tab.

## Wallet without pop-ups

Every tab makes an ephemeral **session key** (viem, kept in `sessionStorage`, no funds: the room
relayer pays the gas) and signs the lobby and the game room with it, silently. **Connect wallet**
in the lobby is optional: the wallet signs one EIP-712 `SessionGrant` that vouches for the session
key for 12 hours. Nothing after the lobby ever asks the wallet anything: the inspector counts
wallet prompts during play, and the capture tests check it stays at 0 over 5 brews and drinks.
The relay checks both signatures (`server/session.js`) before showing a member's address.

## FHE HUD

- Top pill: the grimoire is sealed, the chain mode (`FHEVM · Sepolia`, `Sealed in relay`, or
  `Simulated chain`), and how many encrypted operations are waiting on the chain.
- Over the cauldron while a brew is sealed: *Sealing encrypted brew on FHEVM…* (the cauldron keeps
  pulsing meanwhile); at the bottom while a decryption runs: *Decrypting effect via Zama KMS…*.
- `I`: the inspector, with the contract, the room's ciphertext handle and `createRoom` tx, the
  session wallet, and every private clue (`sealClue`), brew, drink, stone opened (`openStone`) and reveal with its ciphertext handle, tx and
  KMS proof (Sepolia Etherscan links once the room is on chain).

The relay sends this telemetry as `{ t: 'fhe' }` messages, specified in `shared/fheTelemetry.js`
(the interface the FHEVM adapter, `server/fhevmGrimoire.js`, emits). Until the relay sends any, the client runs
`src/web3/mockChain.js`, which derives the same events from the game messages with fake handles
and chain-like delays, and the HUD says "Simulated chain" with no explorer links. The HUD only
renders the fields `normalize()` lets through: never an ingredient's properties or a potion's
sums.

Add `&bots=2` to the URL to fill the forest with two demo Mushies (two at most; bots driven by your
page) that wander, forage, brew, pick up potions and drink them.

## Rules

- At the start the server draws a secret grimoire: 8 ingredients, each with Size, Gravity,
  Speed and Instability between -3 and +3. It only publishes a seal (SHA-256 of the salted
  grimoire).
- 2 or 3 ingredients in the cauldron make a potion. The client only gets a potion object,
  never values. The recipe is not secret: everyone sees what goes into the cauldron, and it is
  written in the brewer's notebook.
- The drinker is told the effect in whole steps per property (`small −3 · light −2 · fast +1`,
  the sums of the ingredients' values, `shared/effectRead.js`), which stone it opens, and a gauge
  per stone: leap, reach and height against what the stone needs. The notebook keeps the steps,
  the stone opened and the three stone gauges. All of it comes from the effect the drink revealed
  and the public stone rule.
- Drinking a potion (or being hit by a thrown one) reveals its effect: scale `2^(S/3)`,
  gravity `×(1 + 0.2 G)`, speed `×(1 + 0.25 V)` for 30 s; instability ≥ 3: explosion.
- Level: the Night Forest, a clearing around the cauldron with four zones where the
  ingredients grow back after being picked. The draw guarantees recipes for a long leap, a
  high reach and a tiny form, none of them too common, and that 10 % to 45 % of recipes explode
  (`isFair` in `shared/grimoire.js`).
- A private clue per player: when they join a round, each player learns one property of one
  ingredient ("Marsh Frog · Size −3"), shown padlocked at the top left of their screen and to
  nobody else. Clue `k` of a round is about ingredient `(seed + 3k) % 8` and property
  `(seed + k) % 4` (`clueSubject` in `shared/grimoire.js`), so up to 8 players hold facts about 8
  different ingredients: the team gets them only by talking. Local mode: the relay (or the offline
  room) sends the clue in clear to its player (`{ t: 'clue' }`). FHEVM mode: the contract seals it
  for the player's session address (`sealClue`, seed = room id), the relay only forwards where it
  is, and the browser reads `clueOf` and decrypts it with Zama user decryption
  (`src/web3/privateClue.js`). A player with no verified session key gets none on chain; bots get
  none; a rejoin shows the same clue.
- A private notebook per player, handwritten in the grimoire the apprentice takes out with N:
  their recipes and the effects they saw.
- Goal: the stone portal behind the cauldron is missing 3 stones. Each is hidden in a
  challenge spot an unaided apprentice cannot reach:
  - **Acid island** (west): a 4.7 m jump from the bank of an acid pool sunk in the forest floor (a plain running jump clears ~3 m).
    Touching the acid sends you back to the clearing, and a carried stone floats back to the island.
  - **Sheer ledge** (east): a 1.6 m ledge (a plain jump climbs ~1.07 m).
  - **Narrow tunnel** (south): a 1.06 m high tunnel to a closed chamber (a plain apprentice is 1.6 m tall).
  Carry a stone (E) to the portal and, aiming at the hole in the arch shaped like it, set it there (E). 3/3 opens the portal; once the
  whole team has walked through, the game is won.
- Night clock: the night runs from 22:00 to midnight in 11 minutes (`NIGHT_MS` on the relay).
  In the last minute the ground shakes as something huge walks in from the north. At midnight,
  if the team has not gone through, the monster grabs every player: game over.
- Which potion opens which stone is a public rule, fixed by the level: the island needs a long
  leap, the ledge a high reach, the burrow a tiny form (`STONE_RULE` in `shared/grimoire.js`). The
  secret is which ingredients brew that effect. The server checks the rule on the taker's current
  effect (`unlocks(spot, fx)`) and either lets the stone come away or answers "this stone will
  not budge". In FHEVM mode it checks it on the effect proven on chain, and records the stone with
  `openStone`, which applies the same rule in the contract.
- End (either way): the grimoire is revealed. Local mode: the client checks that its SHA-256
  equals the seal from the start. FHEVM mode: the browser reads Sepolia itself and checks the
  room sealed at the start, every effect it applied, the stones and the win shown, and the table
  against the proven reveal (`src/web3/verifyReveal.js`).

## Where the secret lives

| File | Role |
|---|---|
| `shared/grimoire.js` | Local mode, all hidden state: draw, `mix(ingredients) -> handle`, `drink(handle) -> effect`, `unlocks(spot, fx) -> yes/no`, `reveal()`, seal. Pure, randomness injected. Shared by the relay and the offline room (`src/localRoom.js`); `server/grimoire.js` re-exports it. |
| `server/fhevmGrimoire.js`, `server/sepoliaChain.js` | FHEVM mode: the same interface against `BlindBrewGrimoire.sol` on Sepolia (brew, drink, `openStone`, reveal, each public decryption proven by the Zama KMS and checked on chain). |
| `contracts/` | `BlindBrewGrimoire.sol`, its tests, deploy and smoke scripts; `shared/contract.js` holds the deployed address. |
| `shared/lab.js` | A room's game (hands, foraging, cauldron, potions, effects, portal stones and sockets, night clock, end of game). No secret: goes through the grimoire. `server/lab.js` re-exports it. |
| `src/portalQuest.js` | Portal, challenge spots, stones and the midnight monster, from the models in `public/models/portal-quest/` (`QUEST_MODELS`; credits and numbers in that folder). Colliders are in `shared/level.js`, written from the models' numbers. |
| `server/index.js` | WebSocket relay and messages: game rooms on `/room/<name>`, party lobby on `/party`. |
| `server/party.js`, `shared/party.js` | Parties: codes, join, ready, host launch. Pure. |
| `server/session.js`, `shared/session.js` | Session key handshake and wallet grant, signed by the client, checked by the relay. |
| `shared/fheTelemetry.js` | FHE telemetry protocol (`{ t: 'fhe' }`), its field filter and reducer. |
| `src/lobby/` | Party lobby: the lineup in the clearing (`partyScene.js`) and its relay connection. |
| `src/web3/` | Session wallet, FHE HUD and inspector, mock chain, user decryption (`privateClue.js`, `tastingNote.js`), end-of-round Sepolia check (`verifyReveal.js`), and skin reward UI (`skins.js`). |
| `shared/physics.js`, `shared/level.js` | Effect on the body, forest layout and colliders, potion goals for the fair draw. |
| `server/test/*.test.js`, `tools/*.test.mjs` | `npm test` (grimoire, lab, party, session, FHEVM adapter with a mock chain, reveal check); CI runs them (`.github/workflows/game.yml`). |

## QA tools

`tools/*.test.mjs` are the unit tests `npm test` runs. `tools/qa/` holds end-to-end runs that drive
a real browser with Playwright against a relay, plus headless benches; they write screenshots and
logs to `qa-out/` (git-ignored). Each script's header gives its command line.

| Script | What it checks |
|---|---|
| `solo-chain-round.mjs` | One player wins a full FHEVM round on the live site; logs every transaction (the README's example round). |
| `online-e2e.mjs` | Two browsers in one room on a hosted build: pour, brew, drink. |
| `rejoin-e2e.mjs`, `party-restart-e2e.mjs` | A closed tab, a reload and a relay restart put the player back in their seat. |
| `party-lobby-captures.mjs` | Two browsers join by code, ready up and launch; no wallet prompt during play. |
| `fhe-hud-captures.mjs` | 5 brews and drinks with the FHE HUD and inspector; counts wallet prompts (must stay 0). |
| `portal-quest-captures.mjs` | The three stones, the portal, the win and the midnight spectre. |
| `skin-nft-captures.mjs`, `painted-skin-captures.mjs` | The skin reward after a win; each Mushy wears its own painted skin. |
| `frame-pacing-bench.mjs` | Frame time distribution while walking the clearing. |
| `pacing-bench.mjs` | Plays scripted solo rounds on the real rules with a virtual clock and prints seconds per try, drinks per round and win rate before midnight (`--before`, `--chain`). |
| `pacing-captures.mjs` | Verifies the 3-ingredient pouch HUD, step readout, three stone gauges and grimoire Your Brews in a headless browser. |

`ZF_DEV=1` on the relay accepts `dev` messages (set a potion effect, shorten the night) for these
scripts. Never set it in production. `party-lobby-captures.mjs` and `fhe-hud-captures.mjs` need
`--headed` on macOS: headless Chromium loses its WebGPU device there.

`tools/assets/` holds the scripts that made committed assets (the boot key visual, the skin
thumbnails and NFT images, the repainted Moonfin Fish). `docs/design/` keeps the art direction
boards and Blender renders the UI, the grimoire and the portal quest were built from.
