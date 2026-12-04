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
E take / pour / pick up, R brew, X empty the cauldron, 1-3 pick a potion, click drink,
G throw at a teammate, Q put down, N grimoire (click turns the page), K back to the lab,
Enter chat.

Add `&bots=2` to the URL to fill the lab with two demo apprentices (two at most; bots driven by your
page) that wander, brew, pick up potions and drink them. They are not needed to win.

Automatic two-client game (bots that discover recipes, then cross the level with the real
physics), captures in `docs/captures/`:

```sh
npm run playtest   # with the relay and `npm run dev` running
```

## Rules

- At the start the server draws a secret grimoire: 8 ingredients, each with Size, Gravity,
  Speed and Instability between -3 and +3. It only publishes a seal (SHA-256 of the salted
  grimoire).
- 2 or 3 ingredients in the cauldron make a potion. The client only gets a potion object,
  never values. Only the brewer knows which recipe it holds.
- Drinking a potion (or being hit by a thrown one) reveals its effect: scale `2^(S/3)`,
  gravity `×(1 + 0.2 G)`, speed `×(1 + 0.25 V)` for 30 s; instability ≥ 3: explosion.
- Level: an acid pit (long jump), a high ledge (high jump), a low tunnel (be small). No
  potion clears everything: the team needs several recipes, and everyone must reach the exit.
- A private notebook per player, handwritten in the grimoire the apprentice takes out with N:
  their recipes and the effects they saw.
- End: the grimoire is revealed, and the client checks that its SHA-256 equals the seal from
  the start.

## Where the secret lives

| File | Role |
|---|---|
| `server/grimoire.js` | All hidden state: draw, `mix(ingredients) -> handle`, `drink(handle) -> effect`, `reveal()`, seal. Pure, randomness injected. |
| `server/lab.js` | A room's game (hands, cauldron, potions, effects, exit). No secret: goes through the grimoire. |
| `server/index.js` | WebSocket relay and messages. |
| `shared/physics.js`, `shared/level.js` | Effect on the body, obstacles, colliders; also used for the fair draw. |
| `server/test/*.test.js` | `node --test` (grimoire and lab). |

Planned FHEVM port: the table as encrypted `euint8`, `mix` = `FHE.add` stored as a ciphertext
handle, `drink` = decrypting the effect alone, the seal becomes the on-chain ciphertexts. The
"fair" draw (rejection until every obstacle has a solution, at most 25 % of recipes per
obstacle) still has to be rethought on chain.
