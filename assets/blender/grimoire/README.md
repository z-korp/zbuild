# POV grimoire (apprenti_fp.glb)

Source of `public/models/apprenti_fp.glb`: the first-person arms rig `Apprenti_FP` and the grimoire it
holds. `apprenti.blend` and the scripts come from commit 10f2fae (`preview/characters/3d/` on the
`carldouch/*` branches); the grimoire model and its four clips were rebuilt here.

Every part is modelled from scratch in `apprenti_fp_grimoire.py` (no external asset).

## Files

| File | Use |
| --- | --- |
| `apprenti.blend` | the rig, the grimoire, every `fp_*` action and NLA track, `REVIEW_all` (all clips end to end) |
| `apprenti_fp_anim.py` | every `fp_*` clip; the `fp_book_*` clips bake the book bones and put both hands on grips fixed to the covers |
| `apprenti_fp_grimoire.py` | grimoire bones, materials and meshes |
| `apprenti_fp_hands.py` | the POV hands mesh (unchanged) |
| `grimoire_review.py` | POV-camera renders of a clip and a turntable of the book alone |
| `grimoire_qa.py` | counts hand vertices inside a cover on every frame of the book clips |

## Rebuild and export (inside Blender, `apprenti.blend` open)

```python
D = r'<repo>/assets/blender/grimoire'
g = {}
exec(open(D + '/apprenti_fp_anim.py', encoding='utf8').read(), g)
exec(open(D + '/apprenti_fp_grimoire.py', encoding='utf8').read(), g)
g['build']()                                  # bones, materials, meshes
a = {}
exec(open(D + '/apprenti_fp_anim.py', encoding='utf8').read(), a)
a['build'](only=a['BOOK_CLIPS'])              # fp_book_open / idle / flip / close
a['build_review']()                           # REVIEW_all: every clip one after another
a['export_glb'](r'<repo>/public/models/apprenti_fp.glb')
```

(Two namespaces: both scripts define `build()`.)

## Model

Book space: u to the right, v up the page, w towards the reader; origin on the spine, mid-height, in
the page plane. Covers 18 x 25 cm (36 cm open), 7 mm boards, 14 mm page block per side. About 2,500
triangles for the whole book.

| Object | Material(s) | Notes |
| --- | --- | --- |
| `Grimoire` | `Mat_Grimoire_Cuir`, `Mat_Grimoire_CuirFonce` | rounded boards, rounded spine with three raised bands, raised dark border on both covers |
| `Grimoire_Corners` | `Mat_Grimoire_Laiton` | four brass caps wrapping the free corners, a rivet on each |
| `Grimoire_Emblem` | `Mat_Grimoire_Laiton` | eight-point star, bezel and claws on the front cover |
| `Grimoire_Gem` | `Mat_Grimoire_Gemme` (emissive, strength 2.1) | faceted cabochon in the bezel; the game keeps its emissive |
| `Grimoire_Clasp` | `Mat_Grimoire_CuirFonce`, `Mat_Grimoire_Laiton` | riveted strap in three pieces (root, fore edge, front) and a brass plate with a stud |
| `Grimoire_PageBlock` | `Mat_Grimoire_Tranche`, `Mat_Grimoire_TrancheOmbre` | five stacked slabs per side with rounded fore edge, head and tail; the grooves use the darker colour |
| `Grimoire_Ribbon` | `Mat_Grimoire_Ruban` | lies in the gutter, its tail hangs out of the bottom of the book and sways |
| `Grimoire_PageL`, `Grimoire_PageR` | `Mat_Grimoire_Page` | plain quads, UV 0-1 (u left to right as read, v bottom to top); the game draws the pages |
| `Grimoire_PageFlip`, `Grimoire_PageFlipBack` | `Mat_Grimoire_Page` | the turning page, 16 columns, UV 0-1 front and back |

All materials are matte (metallic 0, roughness 1); the game rebuilds them as toon materials from the
base colour, so recolouring a part is changing its material's base colour.

## Bones

`book_socket` carries the book; `Grimoire_CoverL` / `Grimoire_CoverR` are the hinges (CoverL at 180
degrees = closed); `Grimoire_Spine` follows at half the opening. The turning page is a chain
`Grimoire_Flip1 -> Flip2 -> Flip3` across the page width (joints at 1/3 and 2/3, weights blended over
2.2 cm around each joint): `fp_book_flip` keys the three hinges so the outer edge lifts first, then the
free part lags behind and the page bows as it turns. `Grimoire_Clasp1/2` fold the strap,
`Grimoire_RibbonTail` swings the ribbon tail (it follows the book's pitch and sways a whole number of
cycles per clip, so clips chain without a jump).

## Hands

The hands keep the grip system of 10f2fae (each hand placed on a grip fixed to a cover bone on every
frame); only the grips were adjusted for the thicker book:

- edge grips 6 mm further behind the boards (the left one 15 mm: its fingers curled into the board);
- the thumb wraps wide round the fore edge (u = 0.205) so it hugs the stacked page block instead of
  going through it, and only half-lets go when the clasp is flicked open in `fp_book_open`;
- in `fp_book_flip` the right hand rises with the page corner away from the eye instead of towards it
  (it pushed the fingertips through the back cover).

`grimoire_qa.check()` (hand vertices inside the cover volume, board border included): at most 9
vertices on a frame, 3.5 mm deep at worst, i.e. fingertips resting on the back of the boards and the
thumb tip brushing the fore edge. The game does not show these hands: it hides `Apprenti_FP_Mains` and
drives Mushy's arms with its own IK on the cover bones (`src/viewmodel.js`, `_evalBookHands`).
