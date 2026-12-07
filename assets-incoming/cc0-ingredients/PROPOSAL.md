# Cauldron Ingredients — CC0 1.0 Artist Curation & Top 8 Proposal

> **Visual Reference**: Open [`board-cc0-ingredients.png`](./board-cc0-ingredients.png) for the full 16-asset side-by-side comparison board, or browse individual 256×256 studio thumbnails in [`thumbs/`](./thumbs/).

## Guiding Principles

1. **100% Artist-Made CC0 1.0**: Replaces all 4 scripted Blender meshes (`ing_mandrake`, `ing_newt_eye`, `ing_phoenix_feather`, `ing_toad_slime`) and upgrades our two weaker existing CC0 props (`ex_blacksalt`, `ex_moondust`) with iconic, expressive artist models from **Quaternius, Kenney, Kay Lousberg (KayKit), AssetQuest, CreativeTrio, and iPoly3D**.
2. **Peak Stylized Visual Cohesion**: Every candidate is flat/low-poly stylized (`90–914 tris`, `8.7–55.9 KB`, 0 `SkinnedMesh`es) so it matches our Kenney Nature Kit Night Forest and Quaternius cauldron seamlessly under `toPeakToon()`.
3. **Zero Confusion in the Dark or in POV Hand**: The Recommended Top 8 uses **8 completely distinct silhouettes** and **8 distinct primary colors** (Sky Blue, Magenta-Pink, Emerald Green, Lotus Pink/Jade, Amethyst Violet, Bone Ivory, Honey Gold, Harvest Orange) — 2 ingredients per Night Forest zone.

---

## Audit of the 4 Existing CC0 Ingredients

| Existing Model | Verdict | Reasoning |
|---|---|---|
| `ex_bluecap.glb` (**Bluecap**, Quaternius, 138t) | **KEEP (Top 8 #1)** | Crisp sky-blue mushroom silhouette, tiny polycount, iconic foraging read in mossy undergrowth. |
| `ex_emberroot.glb` (**Ember Root / Crimson Root**, Kenney Beet, 100t) | **KEEP (Top 8 #2 — move to NW)** | Punchy magenta bulb + tall green leaves; reads great in POV hand. Naturally replaces scripted Mandrake in the **NW Mossy Undergrowth** so SE Grove gets warm golden/orange harvest props. |
| `ex_moondust.glb` (**Moon Dust Jar**, CreativeTrio, 736t) | **RETIRE → Reserve** | Clean frosted jar, but visually plain next to KayKit's **Skull Candle** (way more iconic witchy silhouette in hand and on moonlit granite). Easy to keep if Noé prefers a powder jar. |
| `ex_blacksalt.glb` (**Black Salt**, Quaternius, 590t) | **REPLACE → Amethyst Shard** | Dark charcoal rock blends into dark basalt outcrops at night. Quaternius's **Amethyst Shard** (`amethyst_crystal.glb`, 264t) gives the exact same crystal energy in vivid glowing violet! |

---

## Recommended Top 8 — Balanced Across the 4 Night Forest Zones

### 1. NW — Mossy Undergrowth (`undergrowth`: stumps, fallen log, ferns)

| # | Standard English Name | Zamagi / FHE Variant | Model File | Color & Silhouette | Source |
|---|---|---|---|---|---|
| **1** | **Bluecap** | **Ciphercap** | `glb/ex_bluecap.glb` *(kept)* | **Sky Blue** · Classic umbrella mushroom | Quaternius (`CC0-1.0`, 138t) |
| **2** | **Crimson Root** *(or Ember Root)* | **Hashroot** | `glb/ex_emberroot.glb` *(kept)* | **Magenta & Leaf** · Spiky upright leafy root | Kenney Food Kit (`CC0-1.0`, 100t) |

*Why NW works*: Classic woodland foraging duo (mushroom + pulled root). One wide horizontal cap (blue), one tall vertical frond bulb (magenta) — impossible to mix up.

---

### 2. SW — Moonlit Pond & Marsh (`marsh`: shallow pond, reeds, wet shore stones)

| # | Standard English Name | Zamagi / FHE Variant | Model File | Color & Silhouette | Source |
|---|---|---|---|---|---|
| **3** | **Marsh Frog** | **Oracle Toad** | `glb/marsh_frog.glb` *(new)* | **Emerald Green** · Crouched frog with expressive eyes | AssetQuest (`CC0-1.0`, 904t) |
| **4** | **Moon Lotus** | **Null Lotus** | `glb/moon_lotus.glb` *(new)* | **Lotus Pink & Jade** · Twin lilypad with pink lotus bloom | Quaternius (`CC0-1.0`, 372t) |

*Why SW works*: Replaces both scripted pond assets (`toad_slime`, `newt_eye`) with genuine witch-cauldron icons. Holding a stylized green frog in first-person POV and tossing it into a bubbling cauldron is pure Peak comedy & charm!
*(Note on Moon Lotus vs decorative pond lily pads: the bright pink lotus flower + subtle moonlight emissive glow separates it cleanly from plain green Kenney pads; if Noé wants zero lilypad overlap, **Moonfin Fish** `pond_fish.glb` or **River Pearl** `pearl_shell.glb` are instant 1-click swaps below!)*

---

### 3. NE — Moonlit Crag & Menhirs (`crag`: granite shelves, basalt spires, obelisk)

| # | Standard English Name | Zamagi / FHE Variant | Model File | Color & Silhouette | Source |
|---|---|---|---|---|---|
| **5** | **Amethyst Shard** | **Cipher Crystal** | `glb/amethyst_crystal.glb` *(new)* | **Amethyst Violet** · Faceted multi-spire crystal cluster | Quaternius (`CC0-1.0`, 264t) |
| **6** | **Skull Candle** | **Proof Skull** | `glb/skull_candle.glb` *(new)* | **Bone Ivory** · Stylized crag skull crowned with melted candles | Kay Lousberg (`CC0-1.0`, 542t) |

*Why NE works*: Huge night-readability upgrade over dark `ex_blacksalt` and plain `ex_moondust`. Vivid purple amethyst + bone-white candle skull look magical on granite shelves and immediately signal "arcane ritual site."

---

### 4. SE — Ancient Oak & Clearing (`grove`: ancient gnarled oak, warm stones)

| # | Standard English Name | Zamagi / FHE Variant | Model File | Color & Silhouette | Source |
|---|---|---|---|---|---|
| **7** | **Grove Honey** | **Golden Entropy** | `glb/golden_honey.glb` *(new)* | **Honey Gold** · Chunky golden honey pot jar | Kenney Food Kit (`CC0-1.0`, 140t) |
| **8** | **Forest Pumpkin** | **Hex Pumpkin** | `glb/forest_pumpkin.glb` *(new)* | **Harvest Orange** · Ribbed autumn pumpkin gourd | Kay Lousberg (`CC0-1.0`, 306t) |

*Why SE works*: Warm amber/gold and bright orange harvest palette echoes the warm glow of the Ancient Oak clearing, contrasting sharply with the cool blues, greens, and violets of NW/SW/NE.

---

## Bonus Reserve & Easy Swaps (8 Alternates Included on the Board)

All 8 reserve models are already normalized (`y = 0`, `0.34–0.40 m`), verified CC0-1.0, and rendered on the lower half of [`board-cc0-ingredients.png`](./board-cc0-ingredients.png) in case Noé wants to swap any slot:

| Model File | Proposed Name (FHE Variant) | Target Zone | Best Swap For | Why Consider It |
|---|---|---|---|---|
| `glb/pond_fish.glb` | **Moonfin Fish** *(Silver Bitfish)* | SW Pond | Moon Lotus | Sleek moonlight-silver static Kenney fish (233t); zero visual overlap with decorative lily pads, hilarious to slap into the cauldron! |
| `glb/pearl_shell.glb` | **River Pearl** *(Sealed Pearl)* | SW Pond | Moon Lotus | Open dark mussel revealing a gleaming white pearl (90t); super clean compact silhouette on shore rocks. |
| `glb/grove_bee.glb` | **Grove Bee** *(Zama Bee)* | SE Grove | Grove Honey or Pumpkin | Adorable chunky striped Quaternius bumblebee (914t) — huge personality in POV hand and a natural mascot nod if Zamagi/Zama lore is chosen! |
| `glb/witch_apple.glb` | **Witch's Apple** *(Crimson Seed)* | SE Grove | Forest Pumpkin | Classic fairy-tale crimson red apple (136t, Kenney); punchy scarlet red if we want true primary red in the palette. |
| `glb/sapphire_crystal.glb` | **Sapphire Spire** *(Cobalt Shard)* | NE Crag | Amethyst Shard | Electric cobalt-blue iPoly3D crystal spires (378t); swap in if Bluecap is swapped to Red Toadstool! |
| `glb/red_toadstool.glb` | **Red Toadstool** *(Coral Cap)* | NW Undergrowth | Bluecap | Iconic 3-cap Kenney Nature Kit mushroom cluster (144t); pairs amazingly with **Sapphire Spire** in NE! |
| `glb/ex_moondust.glb` | **Moon Dust Jar** *(Noise Jar)* | NE Crag | Skull Candle | Existing CreativeTrio frosted jar (736t) if Noé prefers keeping the original Moon Dust identity. |
| `glb/ex_blacksalt.glb` | **Black Salt** *(Dark Salt)* | NE Crag | Amethyst Shard | Existing Quaternius crystal (590t) kept for direct before/after comparison. |

---

## Next Step (Pending Noé's Sign-Off)

Once Noé confirms his final 8 picks (and whether he prefers standard English names or the Zamagi/FHE lore variants), we will copy the chosen 8 GLBs into `public/models/lab/`, update `public/models/lab/CREDITS.md`, and wire their IDs/names/colors/toPeakToon accents in `src/assets.js`, `shared/level.js`, and `server/grimoire.js`.
