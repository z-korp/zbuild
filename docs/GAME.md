# Blind Brew

The game's name is provisional and lives in one constant, `GAME_NAME` in `shared/game.js`.

A co-op 3D party game (2 to 8 players) for the "Confidential Gaming" bounty of the Zama
Developer Program, season 5. Current phase: web2 only, no contract and no FHE, with the
secret isolated in a single server module so it can move to FHEVM later.

## Play

```sh
npm install && (cd server && npm install)
(cd server && npm start)          # WebSocket relay, ws://127.0.0.1:8790
npm run dev                        # http://localhost:5173/?room=<room>
```

Every player opens the same URL with the same `?room=`. Keys: WASD, Shift, Space,
E take / pour / pick up / carry a portal stone / set it in the portal, R brew, X empty the cauldron, 1-3 pick a potion, click drink,
G throw at a teammate, Q put down, N grimoire (click turns the page), K back to the clearing,
Enter chat.

Add `&bots=2` to the URL to fill the forest with two demo Mushies (two at most; bots driven by your
page) that wander, forage, brew, pick up potions and drink them.

## Rules

- At the start the server draws a secret grimoire: 8 ingredients, each with Size, Gravity,
  Speed and Instability between -3 and +3. It only publishes a seal (SHA-256 of the salted
  grimoire).
- 2 or 3 ingredients in the cauldron make a potion. The client only gets a potion object,
  never values. Only the brewer knows which recipe it holds.
- Drinking a potion (or being hit by a thrown one) reveals its effect: scale `2^(S/3)`,
  gravity `×(1 + 0.2 G)`, speed `×(1 + 0.25 V)` for 30 s; instability ≥ 3: explosion.
- Level: the Night Forest, a clearing around the cauldron with four zones where the
  ingredients grow back after being picked. The draw guarantees recipes for a long leap, a
  high reach and a tiny form, and no single potion does all three.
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
- Which potion opens which stone is secret: `STONE_LOCKS` in `server/grimoire.js`. The server
  only answers "this stone will not budge" or lets it come away (`unlocks(spot, fx)`), and the
  table is part of the sealed grimoire and of the end-of-game reveal.
- End (either way): the grimoire is revealed, and the client checks that its SHA-256 equals the
  seal from the start.

## Where the secret lives

| File | Role |
|---|---|
| `server/grimoire.js` | All hidden state: draw, `mix(ingredients) -> handle`, `drink(handle) -> effect`, `unlocks(spot, fx) -> yes/no`, `reveal()`, seal. Pure, randomness injected. |
| `server/lab.js` | A room's game (hands, foraging, cauldron, potions, effects, portal stones and sockets, night clock, end of game). No secret: goes through the grimoire. |
| `src/portalQuest.js` | Portal, challenge spots, stones and the midnight monster, from the models in `public/models/portal-quest/` (`QUEST_MODELS`; credits and numbers in that folder). Colliders are in `shared/level.js`, written from the models' numbers. |
| `server/index.js` | WebSocket relay and messages. |
| `shared/physics.js`, `shared/level.js` | Effect on the body, forest layout and colliders, potion goals for the fair draw. |
| `server/test/*.test.js` | `node --test` (grimoire and lab). |

Test automation: `ZF_DEV=1` on the relay accepts `dev` messages (set a potion effect, shorten
the night) for `tools/portal-quest-captures.mjs`. Never set it in production.

Planned FHEVM port: the table as encrypted `euint8`, `mix` = `FHE.add` stored as a ciphertext
handle, `drink` = decrypting the effect alone, `unlocks` = an encrypted goal index per stone
compared with the drinker's reach, decrypting only the boolean, the seal becomes the on-chain ciphertexts. The
"fair" draw (rejection until every potion goal has a solution, at most 25 % of recipes per
goal) still has to be rethought on chain.
