# Night Forest CC0 3D Assets — Licenses & Provenance

All **25 forest environment models** in `public/models/forest/` are strictly verified **CC0 1.0 Universal (Public Domain)** artist-made assets:
- **17 primary stylized vegetation & rock models** from **Quaternius — Ultimate Stylized Nature / Stylized Nature MegaKit** (`CC0-1.0`), providing hand-painted bark, alpha-cutout foliage cards, mossy painted boulders, lush ferns, bushes, and woodland wildflowers.
- **8 accent pond/stump/menhir models** retained from **Kenney Nature Kit** (`CC0-1.0`) for flat-topped foraging stumps, camp logs, pond lily pads, flat resting stones, and moonstone menhirs, harmonized via unified TSL painted shaders.

- **License**: Creative Commons Zero 1.0 Universal (`CC0-1.0`) — https://creativecommons.org/publicdomain/zero/1.0/
- **Optimization & Normalization Applied**:
  - Baked node transforms, centered XZ bounding box around `0`, grounded base at exact `y = 0.000`, normalized real-world meter heights/radii for GPU `InstancedMesh` rendering.
  - Stripped giant 20 MB 4K uncompressed normal PNGs; embedded crisp 512px JPEG (opaque bark/rocks) and 512px PNG (alpha-cutout foliage with 8-pass RGB edge dilation to prevent white halos, `alphaMode: "MASK"`, `alphaCutoff: 0.45`, `doubleSided: true`). Total directory footprint: ~3.1 MB.

## Asset Manifest

| Normalized File (`public/models/forest/`) | Category | Source Pack | Official Page / Source | Author | License |
|---|---|---|---|---|---|
| `q_pine_1.glb` | Stylized Pine A | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/Zt62gceKXZ | Quaternius | CC0-1.0 |
| `q_pine_3.glb` | Tall Stylized Spruce | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/79gmlLnweB | Quaternius | CC0-1.0 |
| `q_pine_4.glb` | Woodland Pine | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/igSu0cPoBz | Quaternius | CC0-1.0 |
| `q_pine_5.glb` | Classic Pine | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/rfnxJv0Rqa | Quaternius | CC0-1.0 |
| `q_common_tree.glb` | Woodland Broadleaf | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/t9KbsfYdXz | Quaternius | CC0-1.0 |
| `q_maple_1.glb` | Forest Maple | Quaternius Ultimate Stylized Nature (`MapleTree_1.gltf`) | https://quaternius.com/packs/ultimatestylizednature.html | Quaternius | CC0-1.0 |
| `q_birch_1.glb` | Silver Birch | Quaternius Ultimate Stylized Nature (`BirchTree_1.gltf`) | https://quaternius.com/packs/ultimatestylizednature.html | Quaternius | CC0-1.0 |
| `q_dead_tree.glb` | Gnarled Dead Tree | Quaternius Ultimate Stylized Nature (`DeadTree_5.gltf`) | https://quaternius.com/packs/ultimatestylizednature.html | Quaternius | CC0-1.0 |
| `q_twisted_oak.glb` | Ancient Elder Oak (SE Grove Hero) | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/8oraKn9m0x | Quaternius | CC0-1.0 |
| `q_rock_1.glb` | Painted Mossy Boulder A | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/s1OJ3bBzqc | Quaternius | CC0-1.0 |
| `q_rock_2.glb` | Painted Mossy Boulder B | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/KZdEP3uUpa | Quaternius | CC0-1.0 |
| `q_rock_3.glb` | Painted Mossy Boulder C | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/JQxF95498B | Quaternius | CC0-1.0 |
| `q_bush.glb` | Stylized Bush | Quaternius Ultimate Stylized Nature (`Bush.gltf`) | https://quaternius.com/packs/ultimatestylizednature.html | Quaternius | CC0-1.0 |
| `q_bush_flowers.glb` | Flowering Bush | Quaternius Ultimate Stylized Nature (`Bush_Flowers.gltf`) | https://quaternius.com/packs/ultimatestylizednature.html | Quaternius | CC0-1.0 |
| `q_fern.glb` | Painted Woodland Fern | Quaternius Stylized Nature MegaKit | https://poly.pizza/m/jqcanvH7D6 | Quaternius | CC0-1.0 |
| `q_grass.glb` | Stylized Grass Tuft | Quaternius Ultimate Stylized Nature (`Grass_Large.gltf`) | https://quaternius.com/packs/ultimatestylizednature.html | Quaternius | CC0-1.0 |
| `q_flower.glb` | Woodland Wildflowers | Quaternius Ultimate Stylized Nature (`Flower_1_Clump.gltf`) | https://quaternius.com/packs/ultimatestylizednature.html | Quaternius | CC0-1.0 |
| `statue_obelisk.glb` | Moonstone Menhir Obelisk | Kenney Nature Kit | https://kenney.nl/assets/nature-kit | Kenney | CC0-1.0 |
| `stone_smallFlatA.glb` | Flat Resting Stone | Kenney Nature Kit | https://kenney.nl/assets/nature-kit | Kenney | CC0-1.0 |
| `stump_roundDetailed.glb` | Detailed Tree Stump | Kenney Nature Kit | https://kenney.nl/assets/nature-kit | Kenney | CC0-1.0 |
| `stump_oldTall.glb` | Tall Gnarled Stump | Kenney Nature Kit | https://kenney.nl/assets/nature-kit | Kenney | CC0-1.0 |
| `log_large.glb` | Fallen Woodland Log | Kenney Nature Kit | https://kenney.nl/assets/nature-kit | Kenney | CC0-1.0 |
| `lily_large.glb` | Large Pond Lily Pad | Kenney Nature Kit | https://kenney.nl/assets/nature-kit | Kenney | CC0-1.0 |
| `lily_small.glb` | Small Pond Lily Pad | Kenney Nature Kit | https://kenney.nl/assets/nature-kit | Kenney | CC0-1.0 |
| `mushroom_tanGroup.glb` | Woodland Mushroom Cluster | Kenney Nature Kit | https://kenney.nl/assets/nature-kit | Kenney | CC0-1.0 |
