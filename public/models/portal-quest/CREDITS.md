# Portal quest models — credits

Every mesh here is kitbashed in Blender from CC0 1.0 artist-made models (no AI-generated
geometry). Sources come from the curated pack in `assets/cc0/portal-quest/` (its
`LICENSES.md` records author, source URL, licence evidence and SHA-256 per file).
Build script: `assets/blender/portal-quest/build_portal_quest.py`; working file:
`assets/blender/portal-quest/portal-quest.blend`.

Licence of every source: Creative Commons Zero 1.0 Universal (`CC0-1.0`),
https://creativecommons.org/publicdomain/zero/1.0/

| Output | Source models (pack path) | Author / kit | Source URL |
|---|---|---|---|
| `portal.glb` frame | `portal/portal_arch_halloween.glb` | Kay Lousberg, KayKit Halloween Bits | https://poly.pizza/m/uS8wgBVxOL |
| `portal.glb` crown | `portal/portal_stone_ring.glb` | Kenney, Nature Kit | https://kenney.nl/assets/nature-kit |
| `portal.glb` sockets 1-3 | `portal/standing_stone_shrine.glb` | Kay Lousberg, KayKit Halloween Bits | https://poly.pizza/m/tFxdxO5clk |
| `portal.glb` rocks | `setpieces/rock_tall_crag.glb`, `setpieces/pool_shore_rock.glb` | Kenney, Nature Kit | https://kenney.nl/assets/nature-kit |
| `stone_1.glb` | `stones/runestone_sapphire_gem.glb` | Quaternius, Pirate Kit | https://poly.pizza/m/QgQ4rESqNc |
| `stone_2.glb` | `stones/runestone_emerald_gem.glb` | Quaternius, Pirate Kit | https://poly.pizza/m/kbgiCMzdxg |
| `stone_3.glb` | `stones/runestone_amethyst_gem.glb` | Quaternius, Pirate Kit | https://poly.pizza/m/PJnKvWluqs |
| `acid_island.glb` island | `setpieces/island_rocky_hex.glb` | Kenney, Platformer Kit | https://kenney.nl/assets/platformer-kit |
| `acid_island.glb` shore | `setpieces/pool_shore_rock.glb`, `setpieces/rock_tall_crag.glb` | Kenney, Nature Kit | https://kenney.nl/assets/nature-kit |
| `high_ledge.glb` ledge | `setpieces/cliff_tall_ledge.glb` | Kenney, Platformer Kit | https://kenney.nl/assets/platformer-kit |
| `high_ledge.glb` back cliff | `setpieces/rock_tall_crag.glb` (Kenney Nature Kit), `setpieces/rock_boulder_large.glb` | Kenney; Quaternius, Ultimate Nature | https://kenney.nl/assets/nature-kit, https://poly.pizza/m/li0YBlBEMz |
| `narrow_tunnel.glb` ridge | `setpieces/cliff_tall_ledge.glb` (Platformer Kit), `setpieces/tunnel_cave_entrance.glb`, `setpieces/cliff_rock_wall.glb` (Nature Kit) | Kenney | https://kenney.nl/assets/platformer-kit, https://kenney.nl/assets/nature-kit |
| `narrow_tunnel.glb` boulders | `setpieces/rock_boulder_large.glb` | Quaternius, Ultimate Nature | https://poly.pizza/m/li0YBlBEMz |
| all `*_stone_spot` markers | `setpieces/island_stone_platform.glb` | Kenney, Nature Kit | https://kenney.nl/assets/nature-kit |
| `monster_placeholder.glb` | `monster/monster_skull_devourer.glb` (unmodified copy, rigged, 8 clips) | Quaternius, Ultimate Monsters | https://poly.pizza/m/TX8r9WBXpe |

Simple modelling added in Blender to join the kit pieces: the acid pool basin (a lathed
ring), the acid and portal surfaces, the socket cups (a box with a stone-shaped cavity cut
by boolean), the tunnel bore (boolean with the Kenney arch profile) and the flat rune strokes.
Kit textures were replaced by flat matte colours from the Night Forest palette (per-face
colour sampled from the kit texture, then mapped to the palette).
