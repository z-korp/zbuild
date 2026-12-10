# Portal quest models

glTF 2.0 binary, Y-up, metres, front = +Z, transforms applied (anchors and stone spots keep a
translation, which is their pivot). Renders: `docs/portal-quest-renders/` (Blender renders of
the exported GLBs placed in the forest layout of `shared/level.js`, plus `game/` screenshots
from `tools/portal-quest-captures.mjs`).

Node `extras` (Blender custom properties) tag what the game needs:
`pq_kind` = `portal_frame | portal_active | carry_stone | stone_spot | stone_anchor | hazard_surface`.

## Portal

`portal.glb` (5.8k tris): the first arch (KayKit Halloween Bits arch × 1.7, Kenney stone ring
crown, rocks at its feet, flat Night Forest stone colours), without the three standing stones
that held the sockets. The three sockets are holes carved in the arch, each with the outline of
its stone (convex outline swept out of the face, 7 % clearance, glowing faintly in the stone's
colour), all facing +Z:

| Socket | Where | Anchor = stone centre once set (x, y, z) | Facing |
|---|---|---|---|
| `portal_socket_1_anchor` (stone_1) | left pillar | (-2.975, 1.35, 0.235) | +Z |
| `portal_socket_2_anchor` (stone_2) | keystone | (0, 6.862, 0.462) | +Z |
| `portal_socket_3_anchor` (stone_3) | right pillar | (2.975, 1.35, 0.185) | +Z |

A set stone sits upright with no turn (the hole is cut with the stone as exported), about 90 %
inside the hole. `portal_active` (gate veil and crown hole) has `pq_hidden_by_default: true`.
Gate 5.3 m wide, arch 7.2 m wide and 9.4 m high with its crown.

## Stones

`stone_1/2/3.glb` (0.9k / 1.0k / 0.9k tris): 0.56 m hexagonal prism (blue, triangle rune),
0.42 m diamond (green, arrow rune), 0.54 m octahedron (pink, zigzag rune). Pivot at the centre.

## Challenge pieces (forest kit)

Built from the forest's own models (`public/models/forest`): Quaternius mossy boulders
(material `Rocks`, its painted texture), Kenney stumps, logs, mushrooms and flat stone, and the
Quaternius dead tree. Material names are kept so `src/portalQuest.js` gives them the forest's
own materials. Dimensions are those of `shared/level.js` (from `shared/physics.js`).

| File | Tris | Notes |
|---|---:|---|
| `acid_island.glb` | 9.6k | Mossy bank (uneven, top about 0.5 m from r = 6.0 to 7.0 m, down to the ground at about 8.1 to 9 m), boulders half sunk at the waterline (never out in the acid), boulders, stumps, logs and mushrooms outside. Acid surface `acid_island_acid_surface` at 0.32 m. Island: mossy boulders, flat top at 0.85 m, radius about 1.3 m. Gap from the rim: 4.7 m (a normal running jump clears about 3 m). |
| `high_ledge.glb` | 4.2k | One big mossy boulder shaved into a 1.6 m shelf (4.6 × 4.4 m), tall crags and a dead tree behind (up to 4.6 m), pebbles and a log at the foot (all under step height). |
| `narrow_tunnel.glb` | 4.2k | Ridge of boulders (about 9 × 4.4 × 3.5 m) with a 1.06 m high passage under a roof boulder, flared mouths, to a chamber closed by boulders; the stone spot is in the chamber (z = -3.7). |
| `monster_placeholder.glb` | 3.1k | Unmodified Quaternius Skull Devourer. |
