# CC0 1.0 Cauldron Ingredients — Licenses & Provenance

All **16 candidate 3D models** in `assets-incoming/cc0-ingredients/glb/` (4 existing CC0 comparisons + 12 new artist-made candidates) are **strictly verified CC0 1.0 Universal (Public Domain)** artist-created models. **Zero AI-generated or procedural Blender-scripted meshes** are included.

- **License**: Creative Commons Zero 1.0 Universal (`CC0-1.0`) — https://creativecommons.org/publicdomain/zero/1.0/
- **Verification**:
  - Every Poly Pizza model's SSR metadata (`Licence: "CC0 1.0"`) was verified directly on its official `https://poly.pizza/m/<id>` page.
  - Every Kenney pack model is officially published as CC0 1.0 on `https://kenney.nl` (`nature-kit`, `food-kit`, `survival-kit`), matching the verified mirror `https://github.com/shorepine/kenney` used in `assets-incoming/forest-cc0/LICENSES.md`.
- **Technical Normalization & Quality Gates**:
  - Every GLB was verified with Three.js `GLTFLoader` (0 load errors, 0 `SkinnedMesh`es — 100% static meshes compatible out-of-the-box with `scene.clone()`, `toPeakToon()`, and POV hand `fitted()` in `src/assets.js`).
  - Centered around `x = 0, z = 0`, foot grounded at exact `y = 0.000`, largest dimension normalized to `0.34–0.40 m`.
  - Compact web-ready file sizes (`8.7 KB – 55.9 KB` per GLB, total 386 KB across all 16 candidates).

## Full Candidate Manifest (16 Verified CC0-1.0 Models)

| File (`glb/`) | Proposed Name | Status | Author | Source Pack | Official Source URL | License | Tris | Normalized Size (W×H×D) | File Size | SHA-256 (16) |
|---|---|---|---|---|---|---|---:|---|---:|---|
| `ex_bluecap.glb` | Bluecap | Existing (Top 8 #1) | Quaternius | Ultimate Nature Pack (Poly Pizza) | https://poly.pizza/m/db1tjMhmiA | `CC0-1.0` | 138 | 0.36×0.36×0.35 m | 9.3 KB | `3d3ee51b8d43c78b` |
| `ex_emberroot.glb` | Crimson Root *(ex. Ember Root)* | Existing (Top 8 #2) | Kenney | Kenney Food Kit (`beet.glb`) | https://kenney.nl/assets/food-kit | `CC0-1.0` | 100 | 0.14×0.38×0.14 m | 17.9 KB | `7f2f89b21f8def0b` |
| `marsh_frog.glb` | Marsh Frog | New (Top 8 #3) | AssetQuest | Poly Pizza (`Green Frog`) | https://poly.pizza/m/yK6MyLkuob | `CC0-1.0` | 904 | 0.36×0.21×0.38 m | 37.7 KB | `7cc508440a22fc0a` |
| `moon_lotus.glb` | Moon Lotus | New (Top 8 #4) | Quaternius | Ultimate Nature Pack (Poly Pizza) | https://poly.pizza/m/TI6ukUlsLh | `CC0-1.0` | 372 | 0.40×0.07×0.40 m | 22.9 KB | `262fa8c9158c2f29` |
| `amethyst_crystal.glb` | Amethyst Shard | New (Top 8 #5) | Quaternius | Ultimate RPG / Nature (Poly Pizza) | https://poly.pizza/m/nBlnK8G6xw | `CC0-1.0` | 264 | 0.37×0.40×0.38 m | 17.4 KB | `1496ee64824337f4` |
| `skull_candle.glb` | Skull Candle | New (Top 8 #6) | Kay Lousberg | KayKit Halloween Bits (Poly Pizza) | https://poly.pizza/m/94tuTO5eJv | `CC0-1.0` | 542 | 0.29×0.38×0.30 m | 39.6 KB | `298b345501ce66bf` |
| `golden_honey.glb` | Grove Honey | New (Top 8 #7) | Kenney | Kenney Food Kit (Poly Pizza) | https://poly.pizza/m/p92t5dG8Zd | `CC0-1.0` | 140 | 0.36×0.35×0.36 m | 12.7 KB | `71d8d48401ff3987` |
| `forest_pumpkin.glb` | Forest Pumpkin | New (Top 8 #8) | Kay Lousberg | KayKit Halloween Bits (Poly Pizza) | https://poly.pizza/m/LkZRzB1CXf | `CC0-1.0` | 306 | 0.38×0.27×0.38 m | 25.0 KB | `f651693df4481d2d` |
| `ex_moondust.glb` | Moon Dust Jar | Existing (Compare) | CreativeTrio | Poly Pizza (`Jar`) | https://poly.pizza/m/XGe3q5zQ5s | `CC0-1.0` | 736 | 0.24×0.34×0.24 m | 37.5 KB | `a1480f7851b23879` |
| `ex_blacksalt.glb` | Black Salt | Existing (Compare) | Quaternius | Ultimate Nature / Rocks (Poly Pizza) | https://poly.pizza/m/pf5lzmgr2J | `CC0-1.0` | 590 | 0.32×0.36×0.32 m | 22.6 KB | `317dc64ef168750e` |
| `red_toadstool.glb` | Red Toadstool | New (Bonus Alt) | Kenney | Kenney Nature Kit (`mushroom_redGroup.glb`) | https://kenney.nl/assets/nature-kit | `CC0-1.0` | 144 | 0.38×0.35×0.36 m | 14.7 KB | `2ef1813d9bf08878` |
| `pond_fish.glb` | Moonfin Fish | New (Bonus Alt) | Kenney | Kenney Survival Kit (`fish.glb`) | https://kenney.nl/assets/survival-kit | `CC0-1.0` | 233 | 0.40×0.21×0.13 m | 31.0 KB | `d15ac3d73a7bef6f` |
| `pearl_shell.glb` | River Pearl | New (Bonus Alt) | Kenney | Kenney Food Kit (Poly Pizza) | https://poly.pizza/m/eWHAc3Pq8z | `CC0-1.0` | 90 | 0.22×0.19×0.36 m | 8.7 KB | `0d09629caeaea6b6` |
| `sapphire_crystal.glb` | Sapphire Spire | New (Bonus Alt) | iPoly3D | Poly Pizza (`Crystal`) | https://poly.pizza/m/WzWPKHFMkL | `CC0-1.0` | 378 | 0.36×0.37×0.40 m | 34.6 KB | `3b17ae4f1664c44a` |
| `witch_apple.glb` | Witch's Apple | New (Bonus Alt) | Kenney | Kenney Food Kit (Poly Pizza) | https://poly.pizza/m/o4Of5itnxB | `CC0-1.0` | 136 | 0.34×0.33×0.34 m | 12.6 KB | `56e2eaf8d017c546` |
| `grove_bee.glb` | Grove Bee | New (Bonus Alt) | Quaternius | Ultimate Stylized Animals (Poly Pizza) | https://poly.pizza/m/HvfIku26CK | `CC0-1.0` | 914 | 0.36×0.28×0.20 m | 55.9 KB | `8223ac5b9805c84f` |

## Direct Download Mirrors Used

- `ex_bluecap.glb`, `ex_emberroot.glb`, `ex_moondust.glb`, `ex_blacksalt.glb`: normalized copies of `public/models/lab/ing_*.glb` (already verified CC0-1.0 in `public/models/lab/CREDITS.md`).
- Poly Pizza assets (`marsh_frog`, `moon_lotus`, `amethyst_crystal`, `skull_candle`, `golden_honey`, `forest_pumpkin`, `pearl_shell`, `sapphire_crystal`, `witch_apple`, `grove_bee`): downloaded directly from official `https://static.poly.pizza/<ResourceID>.glb` endpoints resolved from each `https://poly.pizza/m/<PublicID>` page.
- Kenney pack GLBs (`red_toadstool`, `pond_fish`): downloaded from the verified CC0 mirror `https://raw.githubusercontent.com/shorepine/kenney/main/3d/nature/mushroom_redGroup.glb` and `https://raw.githubusercontent.com/shorepine/kenney/main/3d/survival/fish.glb`.
