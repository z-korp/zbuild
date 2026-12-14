# Burrow stone pickup, 2026-12-14

The recent live round's final two drinks were **small −2**, not a stone-eligible Tiny potion. Their scale was 0.63 and standing height 1.008 m: they fit through the old 1.06 m tunnel but failed the stone's 0.95 m height limit. This reproduces the reported experience of reaching the last stone while visibly small and being refused.

## Live evidence (read-only)

First checked `ssh herdr-vps "journalctl -u zfusion-ws --since '45 min ago' --no-pager"`. Then decoded existing public event logs from Sepolia blocks 12335037–12335090 using `eth_getLogs`; no transactions were sent and no private environment values were inspected.

The journal identifies contract `0xB86CE16D938CD04c979E38c34630595A034dAC15`; its public events identify this round as room 2. Times below are UTC from the journal, at transaction mining (effects can apply earlier after the KMS result).

| Time | Journal operation / public event | Result |
| --- | --- | --- |
| 09:26:25 | createRoom / RoomCreated | Room 2 |
| 09:28:25 | finalizeDrink / PotionDrunk 1 | size +2, gravity +3, speed −4 |
| 09:29:25 | finalizeDrink / PotionDrunk 2 | Backfire |
| 09:30:14 | finalizeDrink / PotionDrunk 3 | size 0, gravity −3, speed +4 |
| 09:30:28 | openStone / StoneOpened | Island (0), potion 3 |
| 09:30:40 | openStone / StoneOpened | Ledge (1), potion 3 |
| 09:31:53 | finalizeDrink / PotionDrunk 4 | Backfire |
| 09:32:51 | finalizeDrink / PotionDrunk 5 | size −1, gravity −1, speed −5 |
| 09:34:02 | finalizeDrink / PotionDrunk 6 | size 0, gravity +4, speed −6 |
| 09:35:15 | finalizeDrink / PotionDrunk 7 | size +1, gravity 0, speed −4 |
| 09:36:15 | finalizeDrink / PotionDrunk 8 | **size −2, gravity −6, speed −4** |
| 09:37:26 | finalizeDrink / PotionDrunk 9 | **size −2, gravity −6, speed −4** |
| 09:37:39 | finalizeReveal / GrimoireRevealed | End; no burrow opening or RoomWon |

Relevant transactions:

- Island: `0x31cc753e3b09dcbb34eaf1d6d5dc50bf851fb2b27ef3dd44251ea8ebcc7c81c5`
- Ledge: `0xcdb7bdae0caac5bae7c223a32290f66d86d04368af09a580e4c5871576c7b283`
- Potion 8: `0x4b66d261cff4d50d7de5ab7167ab961df5d48c1ea934062be4666515cf546e0d`
- Potion 9: `0xe9597eb316eb18c6b663d744d42c759a362ce957e83a8cd619649eb5f5d2348a`

The deployed relay did **not** journal gameplay `takeStone`, `moved`, inventory, or expiry events. Thus the exact E presses, positions, and inventory cannot be reconstructed, nor can the journal independently identify the player's name. There was no eligible Tiny drink in this on-chain round, so expiry of a previously eligible drink does not explain this round; the tunnel/rule mismatch does. The additional interaction failures below are reproducible code paths, not claims about Noé's unlogged inputs.

## Audit and fixes

- **Clearance/rule:** `BASE.height` is 1.6 m, not 1.65 m; `POTION_GOALS.tiny` checks height ≤0.95 m, not scale ≤0.55. The precise scale boundary is 0.59375, which admits size −3 (scale 0.5) and rejects size −2 (scale 0.63). A shared height constant now sizes the tunnel model, all its colliders, and the public goal. MovementGuard's 10% vertical slack no longer admits an over-height standing body. The entrance explains the required potion.
- **Expiry / PR #97:** `stepBurrowBody` retains a small escape body without granting an active potion. Both local and FHEVM pickup use the active `pl.fx`; FHEVM additionally requires its drunk potion handle. An earlier proved drink does not replace a missing active effect. Expiry now has a persistent HUD hint and explicit rejection banner; escape remains possible.
- **Inventory:** E formerly discarded the current ingredient before considering a stone, and `Lab.takeStone` silently rejected a non-empty hand. Stone interaction now takes priority, with an explicit HUD prompt. A successful pickup sets the hand and entire pouch down at the feet in the same action (on the island pedestal if picking up mid-jump over acid); failed pickup preserves everything.
- **Aim/range:** a bobbing crystal can pass above/below a tiny eye, outside the fixed aim cone, especially when standing on it or against a wall. Stones at arm's length inside the burrow now have a close-up targeting fallback. Client and server share the same 1.5 m horizontal / 1.2 m vertical reach. The current position is sent immediately before E's pickup request and still validated by MovementGuard; rejected reach gets a visible response.
- **Final stone / FHEVM:** `openStone` records asynchronously and waits for drink finalization in the background. Its third-stone win does not block physical pickup or socketing. A mock-chain regression holds the third opening pending and verifies this behavior; no adapter or contract change was necessary.
- **Throw / PR #104:** flying stones remain untakeable, landed ground stones require no new potion, and acid recovery resets the stone's home lock. Regression tests cover final-stone throw, recovery, pickup, and socketing.
- **Diagnostics:** future relay journals include public gameplay drink effects, expiry, movement corrections, and pickup outcomes with positions, ingredient counts, and socket counts. No keys, mnemonics, environment values, or hidden ingredient properties are logged.

## Verification

**Passed:** all 280 tests (116 browser/shared + 164 server), the production build, and both headless browser scenarios.

`npm test` covers shared physics/aim/HUD hints, Lab inventory and expiry, MovementGuard, both room protocols, mock FHEVM finalization, and stone throwing. `npm run build` checks the client bundle. `tools/qa/burrow-pickup-e2e.mjs` runs bundled Chromium headlessly against both offline and local-relay modes: real E key input, two already-socketed stones, size −2 blocked, a full recipe, expiration while crouched, renewed Tiny, final pickup, and portal opening. Existing relay tests keep movement validation enabled for entering/exiting the burrow and throwing/recovering a stone.
