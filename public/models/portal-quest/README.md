# Portal quest models

glTF 2.0 binary, Y-up, metres, transforms applied (only the sockets, anchors and stone spots
keep a translation, which is their pivot). Matte materials (metallic 0, roughness 0.9),
plain colours, no textures; glowing parts use `emissiveFactor` plus
`KHR_materials_emissive_strength`. Previews: one PNG per GLB, `portal_active.png`, and
`lineup.png` (yellow capsule = 1.6 m player).

Node `extras` (from Blender custom properties) tag the parts the game needs:
`pq_kind` = `portal_frame | socket | portal_active | carry_stone | stone_spot | stone_anchor | hazard_surface`.

| File | Tris | Nodes | Notes |
|---|---:|---|---|
| `portal.glb` | 6.4k | `portal_frame`, `portal_deco_crown`, `portal_deco_rocks`, `portal_socket_1..3`, `portal_socket_1..3_anchor` (empties), `portal_active` | Pivot at ground centre, front faces +Z. Arch about 7.2 m wide, 9.4 m tall with the crown; opening about 5.3 m wide. Each socket is a standing stone with a niche and a cup whose cavity is the shape of its stone; its anchor empty is where the stone centre goes when slotted (about 1.3 m high). `portal_active` (emissive surface in the gate and crown) has `pq_hidden_by_default: true`: hide it on load, show it when the three stones are in. |
| `stone_1.glb`, `stone_2.glb`, `stone_3.glb` | 0.9k, 1.0k, 0.9k | `stone_N` (body) with child `stone_N_rune` | Pivot at the stone centre. 0.56 m hexagonal prism (blue, triangle rune), 0.42 m diamond (green, arrow rune), 0.54 m octahedron (pink, zigzag rune). `pq_socket` names the socket it fits; the socket glyph repeats the rune. |
| `acid_island.glb` | 1.5k | `acid_island_basin`, `acid_island_acid_surface`, `acid_island_rock`, `acid_island_stone_spot`, `acid_island_stone_anchor`, `acid_island_shore_rocks` | Sits on flat ground (no terrain cut). Walkable rim top at 0.5 m, inner radius 6.0 m; acid surface at 0.32 m; island radius 1.3 m, top at 0.85 m. Gap rim to island: 4.7 m (a normal running jump clears about 3 m). |
| `high_ledge.glb` | 1.0k | `high_ledge_rock`, `high_ledge_cliff_back`, `high_ledge_stone_spot`, `high_ledge_stone_anchor` | Ledge top 1.6 m (a normal jump climbs about 1.07 m), 4.2 × 4.2 m; taller crags behind (up to 4.4 m). |
| `narrow_tunnel.glb` | 3.3k | `narrow_tunnel_rock`, `narrow_tunnel_side_rocks`, `narrow_tunnel_chamber_rocks`, `narrow_tunnel_stone_spot`, `narrow_tunnel_stone_anchor` | Ridge 7 × 4 × 3.4 m; tunnel opening 1.15 m wide at the floor and 1.06 m high (player is 1.6 m), 4 m long; the stone spot sits in a closed chamber behind, at z = -3.7, visible through the tunnel. |
| `monster_placeholder.glb` | 3.2k | rigged, 8 clips | Unmodified Quaternius Skull Devourer, 4.25 m tall: scale it up in game. |

Gameplay colliders are not baked in: build them from these numbers (or from the meshes).
Shape names only describe the place, not how it is solved.
