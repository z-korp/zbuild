# Apprenti alchimiste (3D, rigged and animated)

Stylised apprentice for *Alchimie aveugle*: a Tripo-generated model, auto-rigged on a Mixamo skeleton, with a 12-clip locomotion pack. It replaces the earlier hand-built low-poly apprentice.

| File | Content |
| --- | --- |
| `apprenti.glb` | glTF binary for three.js: +Y up, 10 skinned meshes sharing one skeleton (9,823 triangles in total), 70 joints (the 65 `mixamorig:*` bones and 5 sockets), 24 animation clips (12 locomotion + 12 upper-body `tp_*` actions), one plain-colour material per mesh, no texture (about 1.9 MB). See "Colourable parts" and "Upper-body action clips" below |
| `apprenti.blend` | Blender 5.1 working file: `Apprenti_Rig` armature with the 10 `Apprenti_*` part meshes parented to it, one NLA track per clip, preview camera and sun, plus the first-person rig `Apprenti_FP` (see "First-person arms"). It now opens on the third-person review: `TPCam` (three-quarter view) active, the review track `REVIEW_tp` (the 12 `tp_*` clips end to end, frames 0-620, with stand-in props) in solo and looping, `Apprenti_Rig` in Pose Position, POV objects hidden. For the POV review, solo `REVIEW_all` on `Apprenti_FP`, look through `POVCam` and set `Apprenti_Rig` to Rest Position (back to Pose Position before re-exporting `apprenti.glb`) |
| `apprenti_fp.glb` | First-person arms for three.js: 1 skinned mesh (both hands and bare arms up to the shoulder, `Mat_Peau`) plus the grimoire meshes, 62 joints, 17 clips, sockets `hand_R_socket` / `hand_L_socket` (about 0.5 MB). See "First-person arms" |
| `apprenti_fp_anim.py` | Script that rebuilds the 13 `fp_*` actions and NLA tracks of `Apprenti_FP` (run it inside Blender) |
| `apprenti_tp_anim.py` | Script that rebuilds the 12 upper-body `tp_*` actions of `Apprenti_Rig`, the review track `REVIEW_tp` with its stand-in props, and exports `apprenti.glb` (run it inside Blender) |
| `apprenti-tp-sheet.jpg` | Three-quarter captures of the `tp_*` clips from `REVIEW_tp` |
| `fp/fp-*.png` | One POV capture per first-person clip, seen through `POVCam` (960x540) |
| `apprenti-fp-sheet.jpg` | The 13 POV captures on one sheet |
| `apprenti-textured.glb`, `apprenti-textured.blend` | The previous single-mesh version with the Tripo texture (1 mesh `Apprenti_Mesh`, 12 clips, 38° arms), kept as a reference before the split |
| `apprenti-parts.png` | Viewport capture (material preview, walk frame 0), three-quarter view of the split model in its default plain colours |
| `apprenti-parts-colors.png` | Same view, four player variants: only `Mat_Chapeau` and `Mat_Cape` change (red, blue, green, default purple) |
| `apprenti-outliner.png` | Blender Outliner: the 10 part objects under `Apprenti_Rig` |
| `apprenti-viewport.png` | Blender viewport capture, idle pose (textured version, before the split) |
| `apprenti-3q.png` | Three-quarter front render (EEVEE, 1200 px, textured version) |
| `apprenti-nla.png` | Blender NLA editor with the 12 tracks on the single armature |
| `front-{walk,run,idle}-before.png`, `front-{walk,run,idle}-after.png` | Front orthographic viewport captures before and after the elbow fix (`walk` frame 30, `run` frame 0, `idle` frame 165) |
| `back-walk-before.png`, `back-walk-after.png` | Same `walk` frame seen from the back |

Sources live in `../source/`: `tripo-model/` (model FBX + texture) and `locomotion/` (rigged model + 12 animation FBX files).

## Animations

30 fps. Each clip is a separate glTF animation (exported with `export_animation_mode='NLA_TRACKS'`), starting at t = 0.

| Clip | Frames | Duration (s) | Loop | Root motion |
| --- | --- | --- | --- | --- |
| `idle` | 250 | 8.30 | yes | none |
| `walk` | 32 | 1.03 | yes | forward, about 0.90 m per cycle |
| `run` | 22 | 0.70 | yes | forward, about 1.60 m per cycle |
| `jump` | 66 | 2.17 | no | vertical only, returns to start |
| `strafe_left` | 21 | 0.67 | yes | sideways, about 1.58 m per cycle |
| `strafe_right` | 21 | 0.67 | yes | sideways, about 1.51 m per cycle |
| `strafe_walk_left` | 32 | 1.03 | yes | sideways, about 0.94 m per cycle |
| `strafe_walk_right` | 32 | 1.03 | yes | sideways, about 0.94 m per cycle |
| `turn_left` | 49 | 1.60 | no | in place |
| `turn_right` | 49 | 1.60 | no | in place |
| `turn_left_90` | 22 | 0.70 | no | in place, small drift |
| `turn_right_90` | 29 | 0.93 | no | in place |

Root motion is kept on the `mixamorig:Hips` bone. For a character driven by game code, either let the clip move the body and teleport the object back at each loop, or strip the Hips position track (`clip.tracks = clip.tracks.filter(t => t.name !== 'mixamorigHips.position')`) and move the object yourself.

### Upper-body action clips (tp_*)

Other players and bots see the full body, so the first-person actions also exist as third-person clips on `Apprenti_Rig`, in the same soft style (small wind-ups, elastic returns, elbows out as in the locomotion). They key only the upper body: `Spine`, `Spine1`, `Spine2`, `Neck`, `Head`, both shoulders, arms, forearms, hands and fingers (plus `book_socket` in the book clips). In the glb each `tp_*` animation keeps only those bones' channels, so in three.js play the locomotion clip on the whole body and the action clip on top: the legs keep walking. `tp_pickup_ground` is the exception: it crouches (hips down, knees bent, feet planted) and keys the hips and legs too, so play it alone (or stop the character).

| Clip | Frames | Loop | Content | Timing / props |
| --- | --- | --- | --- | --- |
| `tp_grab` | 30 | no | reach forward at chest height, palm to the object, close, elastic return to the `tp_hold` pose | hand closes at frame 13; ingredient on `hand_R_socket` |
| `tp_pickup_ground` | 44 | no | crouch, right hand to the ground in front, close, back up to the `tp_hold` pose (legs keyed) | hand closes at frame 18 |
| `tp_hold` | 60 | yes | right hand forward, palm up, breathing | ingredient on `hand_R_socket` |
| `tp_hold_potion` | 60 | yes | right fist holding a vial upright in front of the chest | vial on `hand_R_socket` |
| `tp_drink` | 48 | no | vial to the mouth, head tipped back, back to `tp_hold_potion` | tilted frames 16-30 |
| `tp_throw` | 34 | no | wind-up above the right shoulder with a torso twist, throw, follow-through, back to rest | release at frame 14 |
| `tp_stir` | 44 | yes | hammer grip drawing a small horizontal circle over a cauldron in front, slight lean | ladle on `grip_R` |
| `tp_punch` | 20 | no | right jab from a guard, torso turn, elastic return | impact frames 6-8 |
| `tp_punch_left` | 20 | no | same with the left hand | impact frames 6-8 |
| `tp_book_open` | 46 | no | the closed book comes up from the right hip to the chest and opens, the head bends to read | grimoire on `book_socket`, open from frame 24 |
| `tp_book_idle` | 60 | yes | open book held by its edges at chest height, head bent, breathing | |
| `tp_book_close` | 44 | no | the book closes and goes back down to the hip | closed from frame 16 |

**Sockets** (same names and axes as the POV rig): `hand_R_socket` / `hand_L_socket` in the palm (+Y along the fingers, +Z out of the palm), `grip_R` / `grip_L` in the crease of the fingers (+Y along a handle held in a hammer grip), `book_socket` under `Spine2` (X to the reader's right, Y up the page, Z towards the reader; origin on the book's spine at mid-height, as on `Apprenti_FP`). The body's hands are smaller than the POV ones: attach the vial and ingredient at about 0.8, the ladle at 1, the grimoire at about 0.8.

**How they are made** (`apprenti_tp_anim.py`). Each hand is posed with a temporary IK set-up (`tp_IK_Hand_*`, `tp_Pole_*`, and `tp_IK_Foot_*` / `tp_Pole_Knee_*` for the crouch; these control bones do not deform and are not exported), from a position, a finger direction and a palm direction in the character's frame like the POV clips; the spine and head get small bends and the fingers a curl. `build()` bakes the arms frame by frame into plain FK rotation keys, drops the control keys and mutes the IK constraints, then moves half of the forearm-to-hand twist onto the forearm, so a supinated hand (palm up, book held from behind) shares its twist between elbow and wrist. `build_review()` aligns the quaternion hemispheres from one clip to the next and lays out `REVIEW_tp`: the 12 clips end to end with 10-frame transitions, one marker per clip with a French description, and the stand-ins `TP_Prop_*` (collection `TP_Preview_Props`, never exported) shown only while their clip needs them: ingredient, vial, ladle and cauldron, closed and open grimoire. `export_glb(path)` exports the body without `REVIEW_tp` (deformation bones only, so the sockets stay and the controls go) and rewrites each `tp_*` animation down to the bones it keys.

![tp clips](apprenti-tp-sheet.jpg)


### Elbow offset

The Mixamo clips were made for a slimmer body, so on this chunky apprentice the elbows and sleeves sank into the torso, belt and apron. All 12 actions were edited in place (no additive NLA track, since glTF does not export NLA blending).

**Correction applied.** `mixamorig:LeftArm` / `mixamorig:RightArm` only: a 38° abduction on every rotation key, about the bone's local X axis (in rest pose that axis is world -Y, the character's forward axis), pre-multiplied in the bone's rest frame: `q_new = Quaternion(X, +38°) @ q` on the left, `Quaternion(X, -38°) @ q` on the right. Forearms and hands are not touched, so the whole arm swings out from the shoulder and the hands move outward with it. It was first set to 18° (commit 1bcc248), then raised to 28° (commit 21580bb) and to 38°, each time by another 10° on request, applied the same way on top of the previous keys. The re-exported GLB carries exactly 38.0° between the original Mixamo keys and the new `LeftArm` / `RightArm` keys in all 12 clips, and exactly 10.0° against the 28° export; forearm and hand keys differ from the original by under 0.06° (float rounding).

**Why the previous fix (commits 695f2f0 / 9f8f19f) looked worse.** Its axis, sign and multiplication order were right: in tests, X local with +left / -right pushes both elbows out, pre- or post-multiplied, and the other axes and signs do not. The problem was the forearm compensation. It swung each forearm back by 37° on average so the wrist landed on its original spot. The parts that actually sank into the body, the forearm, wrist and sleeve at belt level, therefore stayed where they were or angled further in, while the elbow joint that moved out is hidden under the cape. On screen the forearm ran diagonally from the elbow back into the apron, and nothing visible came out of the body. The +4.8 cm figure was measured on the elbow bone position, not on the mesh, so it could not show this. A second trap: setting `is_solo = False` on an NLA track toggles solo in Blender, so a loop that sets solo on one track and clears it on the others leaves no solo track. Every clip is then evaluated blended, and measurements no longer show the clip you think.

**How it was measured.** On the evaluated (deformed) mesh, minimum distance between the sleeve vertices within 7 cm of the elbow and the torso vertices (`Spine`, `Spine1`, `Spine2`, `Hips` groups, weight > 0.3), with each clip played in NLA solo, 10 frames per clip. Arm vertices with any weight on the shoulder or spine were left out: they are cape flaps that the auto-rig bound to the arm, and they always touch the torso.

| Clip | Left elbow min (cm) before / after | Left mean before / after | Right elbow min (cm) before / after | Right mean before / after | Elbow outward L / R (cm) |
| --- | --- | --- | --- | --- | --- |
| idle | 2.49 / 2.65 | 2.59 / 2.85 | 3.05 / 2.36 | 3.15 / 2.39 | +5.0 / +4.9 |
| walk | 1.26 / 3.17 | 2.28 / 4.69 | 1.44 / 2.50 | 2.54 / 4.48 | +4.7 / +4.6 |
| run | 2.61 / 4.68 | 5.13 / 8.05 | 0.35 / 4.65 | 5.02 / 8.35 | +4.1 / +3.6 |
| jump | 0.96 / 2.94 | 5.25 / 6.55 | 0.50 / 0.75 | 5.30 / 6.16 | +2.8 / +3.0 |
| strafe_left | 3.11 / 5.52 | 5.50 / 8.59 | 4.32 / 8.05 | 6.99 / 10.43 | +4.2 / +3.8 |
| strafe_right | 3.32 / 4.84 | 6.28 / 8.81 | 1.67 / 4.55 | 5.39 / 7.68 | +3.8 / +4.2 |
| strafe_walk_left | 1.54 / 3.95 | 3.12 / 5.44 | 1.25 / 3.16 | 2.27 / 4.69 | +4.6 / +5.0 |
| strafe_walk_right | 1.41 / 3.51 | 2.08 / 4.74 | 0.54 / 0.56 | 1.48 / 3.72 | +5.0 / +4.6 |
| turn_left | 1.16 / 2.55 | 2.44 / 4.17 | 1.36 / 1.48 | 2.52 / 2.53 | +4.9 / +5.0 |
| turn_right | 1.13 / 2.12 | 2.00 / 3.76 | 0.40 / 0.27 | 2.23 / 1.53 | +5.1 / +4.8 |
| turn_left_90 | 1.23 / 3.37 | 2.32 / 3.95 | 1.05 / 0.54 | 2.56 / 1.86 | +4.9 / +4.7 |
| turn_right_90 | 2.47 / 2.95 | 3.06 / 4.59 | 1.80 / 1.95 | 3.11 / 4.08 | +4.9 / +4.9 |

The table above compares the original Mixamo keys ("before") with the first 18° pass ("after"). At 18°, the left elbow moved away from the torso in all 12 clips and the right elbow in 8 clips. In `turn_right`, `turn_left_90` and `idle`, the nearest torso vertex is the satchel on the right hip (or the cape edge in `idle`), which sits outside the body, so the outward elbow comes closer to the bag while leaving the chest. In walk-type clips, the hand still passes close to the belly at the front of the arm swing: that is the Mixamo forward swing, not the elbow, and it is unchanged.

**18° to 28°.** Same measurement (re-run on the 18° file, so the 18° column can differ by a few millimetres from the table above), mesh distances in cm:

| Clip | Left min 18° / 28° | Left mean 18° / 28° | Right min 18° / 28° | Right mean 18° / 28° |
| --- | --- | --- | --- | --- |
| idle | 2.64 / 4.44 | 2.85 / 4.59 | 2.35 / 1.88 | 2.39 / 1.93 |
| walk | 3.17 / 5.22 | 4.71 / 6.26 | 2.50 / 4.67 | 4.39 / 6.26 |
| run | 4.29 / 4.64 | 7.92 / 9.31 | 0.70 / 2.87 | 4.00 / 5.59 |
| jump | 2.94 / 4.68 | 6.80 / 7.67 | 0.55 / 0.85 | 5.28 / 6.32 |
| strafe_left | 5.52 / 5.74 | 7.80 / 9.35 | 4.91 / 6.14 | 7.14 / 8.97 |
| strafe_right | 5.36 / 5.69 | 8.27 / 9.50 | 2.41 / 3.99 | 4.34 / 5.95 |
| strafe_walk_left | 4.17 / 4.45 | 5.34 / 6.31 | 3.04 / 5.35 | 4.68 / 6.67 |
| strafe_walk_right | 3.68 / 5.71 | 4.70 / 6.53 | 0.63 / 2.77 | 3.73 / 5.41 |
| turn_left | 2.55 / 4.09 | 4.10 / 5.83 | 1.58 / 1.88 | 2.70 / 3.80 |
| turn_right | 2.12 / 4.44 | 3.67 / 5.68 | 0.72 / 1.77 | 1.72 / 2.43 |
| turn_left_90 | 3.39 / 4.67 | 3.98 / 5.73 | 0.73 / 2.07 | 1.99 / 3.27 |
| turn_right_90 | 2.95 / 4.68 | 4.49 / 6.37 | 1.87 / 1.73 | 3.92 / 5.01 |

At 28°, the left side gains distance in all 12 clips (min and mean) and the right side gains mean distance in all 12 clips. The right minimum drops slightly in `idle` (2.35 to 1.88) and `turn_right_90` (1.87 to 1.73): in both, the nearest "torso" vertex is on the lower edge of the cape at the right hip (weights split between `Spine1`, `RightShoulder` and `RightUpLeg`), so the arm moving out comes closer to that flared hem, not to the body. The cape flaps bound to the upper arm also lift a little more with the arm, visible on the front captures. The arms stay well below a T-pose: the hands hang at hip height, about 5 cm further out than at 18°.

**28° to 38°.** Another 10° on request, same method on top of the 28° keys (`Quaternion(X, +10°) @ q` left, `Quaternion(X, -10°) @ q` right, every `LeftArm` / `RightArm` key of the 12 actions, forearms and hands untouched). Re-measured in this pass with a slightly tighter arm vertex set (arm + forearm weight > 0.3, no weight at all on the shoulder, spine or neck), so the 28° column differs a little from the table above. Mesh distances in cm, 10 frames per clip, clip in NLA solo:

| Clip | Left min 28° / 38° | Left mean 28° / 38° | Right min 28° / 38° | Right mean 28° / 38° |
| --- | --- | --- | --- | --- |
| idle | 4.43 / 6.52 | 4.59 / 6.63 | 1.87 / 3.66 | 1.93 / 3.72 |
| walk | 3.94 / 5.23 | 5.91 / 7.11 | 4.67 / 6.81 | 6.21 / 8.06 |
| run | 3.84 / 3.32 | 7.59 / 8.88 | 2.87 / 4.22 | 5.97 / 7.41 |
| jump | 4.10 / 3.53 | 7.44 / 7.91 | 0.85 / 2.47 | 6.54 / 7.96 |
| strafe_left | 4.71 / 5.16 | 8.10 / 9.01 | 5.83 / 7.03 | 8.69 / 10.46 |
| strafe_right | 4.15 / 4.34 | 8.38 / 9.43 | 5.33 / 6.81 | 6.27 / 8.20 |
| strafe_walk_left | 4.46 / 5.35 | 6.32 / 6.77 | 5.65 / 6.81 | 6.65 / 8.47 |
| strafe_walk_right | 5.73 / 6.13 | 6.48 / 7.80 | 2.37 / 4.15 | 5.40 / 6.78 |
| turn_left | 4.21 / 6.16 | 5.81 / 7.27 | 1.89 / 3.82 | 3.90 / 5.85 |
| turn_right | 4.69 / 6.84 | 5.70 / 7.34 | 1.74 / 3.52 | 2.48 / 4.48 |
| turn_left_90 | 4.84 / 6.55 | 5.69 / 7.20 | 2.22 / 4.00 | 3.31 / 5.36 |
| turn_right_90 | 4.82 / 6.86 | 6.37 / 7.97 | 1.73 / 3.82 | 5.02 / 7.04 |

At 38°, mean distance rises on both sides in all 12 clips, and the right minimum rises in all 12 (the `idle` and `turn_right_90` dips seen at 28° are gone). The left minimum drops slightly in `run` (3.84 to 3.32) and `jump` (4.10 to 3.53), at frames where the arm swings across the front of the body. The upper arm now sits about 42 to 44° from vertical in walk (a T-pose is 90°), the hands still hang at hip height (about 0.53 m from the floor in walk frame 30), and the cape flaps bound to the upper arm lift a little more without visible tearing. The dark patch on the back of the cape and the stray vertex spikes on the fingers were already there at 28°.

Front captures (orthographic viewport, clip in NLA solo; "before" is the original Mixamo pose, "after" is 38°): `front-walk-before.png` / `front-walk-after.png` (walk frame 30), `front-run-before.png` / `front-run-after.png` (run frame 0), `front-idle-before.png` / `front-idle-after.png` (idle frame 165), plus `back-walk-before.png` / `back-walk-after.png` (walk frame 30). `apprenti-viewport.png` (perspective viewport) and `apprenti-3q.png` (PreviewCam render) show idle frame 0.

### Wrist twist

In `jump`, `strafe_left` and `strafe_right` the Mixamo hand keys turned the hand up to 60-70° around the forearm axis, which pinches the wrist. Every `LeftHand` / `RightHand` key whose twist (swing-twist decomposition about the hand's own Y axis, relative to the rest pose) went over 35° was cut back to 35°, and the excess moved onto the `LeftForeArm` / `RightForeArm` key at the same frame, so the hand keeps its orientation in the world: 32 keys in `jump`, 19 in `strafe_left`, 20 in `strafe_right`, 1 in `turn_right_90`, none in the other clips. Measured on every frame afterwards, the forearm-to-hand twist stays under 40° in all 12 clips.

## Scale and orientation

- 1 unit = 1 m, feet at the origin, height about 1.49 m. The source was 1.0 m tall in a Mixamo 0.01 rig; the armature object now has scale 0.015, which the glTF keeps on the `Apprenti_Rig` node.
- The source FBX imported lying on its back (an extra +90° X rotation on the armature); it was reset to 0° so the character stands up.
- Faces -Y in Blender, so +Z in three.js.
- The source material had metallic 1 and an unused alpha and normal-map link. The textured copy (`apprenti-textured.*`) uses metallic 0, roughness 0.8, opaque; the split model uses the plain materials listed below.

## Colourable parts

The single textured mesh was split into 10 objects so each part can take its own colour, for example one hat and cape colour per player. Every object keeps the original vertices, UVs, the 51 vertex groups and an Armature modifier on `Apprenti_Rig`, and is parented to the rig, so all 12 clips drive every part. The texture is gone: each part has one material named after it (`Mat_<Part>`), a Principled BSDF with a plain base colour, roughness 0.85, metallic 0.

| Object (glTF node and mesh) | Material | Default colour (sRGB) | Triangles | Content |
| --- | --- | --- | --- | --- |
| `Apprenti_Peau` | `Mat_Peau` | `#ec8e35` | 2,538 | Head (faceless), hands, bare legs |
| `Apprenti_Chapeau` | `Mat_Chapeau` | `#8c3886` | 1,696 | Hat cone and brim, without its band and star |
| `Apprenti_Bottes` | `Mat_Bottes` | `#7c432c` | 1,518 | Both boots |
| `Apprenti_Cape` | `Mat_Cape` | `#793171` | 972 | Cape and collar, without the gold trim |
| `Apprenti_Accessoires` | `Mat_Accessoires` | `#f4ae40` | 804 | Gold accents: hat band, hat star, cape trim |
| `Apprenti_Manches` | `Mat_Manches` | `#d7a07d` | 572 | Cream sleeves |
| `Apprenti_Tunique` | `Mat_Tunique` | `#6b2a67` | 489 | Purple tunic (skirt and body) |
| `Apprenti_Broche` | `Mat_Broche` | `#a0483f` | 458 | Star brooch at the collar |
| `Apprenti_Ceinture` | `Mat_Ceinture` | `#95513f` | 425 | Belt and buckle |
| `Apprenti_Sac` | `Mat_Sac` | `#9b5232` | 351 | Satchel and its clasp |

The model has no apron and no hair (the head is a bare, faceless dome under the hat), so there is no `Apprenti_Tablier` or `Apprenti_Cheveux`. Sleeves and the brooch got their own objects (`Apprenti_Manches`, `Apprenti_Broche`) because their colours differ clearly from the tunic and from the gold accents.

**How it was split.** The mesh had 16 loose parts. Most parts are one loose piece (head, hands, legs, boots, sleeves, satchel, buckle, brooch, hat star) and were assigned directly. The hat, cape and tunic each contained a second colour, so their faces were classified by the texture colour under each face (UV to pixel, median of 5 samples per face): a face counts as purple when blue exceeds green by more than 0.08, otherwise it goes to the gold accents (hat band, cape trim) or to the belt (tunic). Two neighbour-majority passes cleaned up isolated faces. Each default colour is the median texture colour of the part's faces. The triangle total (9,823) matches the original mesh.

**Animation check.** With each of the 12 NLA tracks in solo (one at a time), at the middle frame of the clip, every vertex of every part was compared with the deformed original mesh: maximum distance 0.000 mm for all parts in all clips, and every part moves away from its rest position (no piece left in T-pose). The re-exported GLB was re-imported into an empty scene: 10 meshes with the names above, 10 untextured materials `Mat_*`, one skin, 12 animations.

### Per-player colours in three.js

Materials are shared between clones made with `SkeletonUtils.clone`, so clone the material before changing its colour:

```js
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const PLAYER_COLOURS = [
  { hat: '#c8323c', cape: '#9e2630' }, // red
  { hat: '#2f6fd6', cape: '#24539e' }, // blue
  { hat: '#2f9e48', cape: '#22763a' }, // green
  { hat: '#8c3886', cape: '#793171' }, // purple (default)
];

function makeApprentice(gltf, playerIndex) {
  const model = cloneSkinned(gltf.scene);
  const colours = PLAYER_COLOURS[playerIndex];
  for (const [name, colour] of [['Apprenti_Chapeau', colours.hat], ['Apprenti_Cape', colours.cape]]) {
    const mesh = model.getObjectByName(name);
    mesh.material = mesh.material.clone();
    mesh.material.color.set(colour);
  }
  return model;
}
```

For a single model, `gltf.scene.getObjectByName('Apprenti_Cape').material.color.set('#2f6fd6')` is enough. The colours are sRGB hex values; with three.js colour management on (the default), `color.set('#...')` converts them correctly. Each clone needs its own `AnimationMixer`.

## three.js usage

```js
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const gltf = await new GLTFLoader().loadAsync('apprenti.glb');
scene.add(gltf.scene);

const mixer = new THREE.AnimationMixer(gltf.scene);
const actions = Object.fromEntries(
  gltf.animations.map((clip) => [clip.name, mixer.clipAction(clip)])
);
actions.idle.play();

// Cross-fade to walking:
function play(name, fade = 0.25) {
  const next = actions[name];
  next.reset().play();
  for (const a of Object.values(actions)) if (a !== next) a.fadeOut(fade);
  next.fadeIn(fade);
}

// One-shots: actions.jump.setLoop(THREE.LoopOnce).clampWhenFinished = true;

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  mixer.update(clock.getDelta());
  renderer.render(scene, camera);
});
```

## First-person arms

The game is played in first person: the local player only sees their own arms, the other players see the full `apprenti.glb`. `apprenti_fp.glb` holds just the arms, built from the apprentice's own hands, with bare forearms and no sleeves.

![POV captures](apprenti-fp-sheet.jpg)

**Model.** One skinned mesh on one skeleton, with the same plain skin material as the full body (so the per-player colour applies unchanged):

| Mesh | Material | Vertices | Taken from |
| --- | --- | --- | --- |
| `Apprenti_FP_Mains` | `Mat_Peau` (`Mat_Peau_Toon` in Blender) | 2,272 triangles for both hands and forearms | Box-modelled cartoon hands, thumb + 3 fingers, with the bare forearm up to the elbow. Built by `apprenti_fp_hands.py` |

**Arms, elbows and shoulders.** One continuous skin from the wrist to the shoulder (`apprenti_fp_hands.py`): `weld_upper_arms()` removes the forearm's closed elbow end and grows the upper arm out of the forearm's own edge ring, with four edge loops round the elbow and the forearm's last 9 cm rounded to the upper arm's section, so there is no stump, no overlapping tube and no waist. The upper arm is 0.385 m long and, in the rest pose, nearly continues the forearm (8 degrees of bend so the IK knows which way to fold); in the clips `key_hand()` moves the shoulder joint back beside and under the eye (`SHOULDER_POSE_R` = 22 cm to the side, level with the eye, 40 cm down), out of the picture, so the upper arm comes forward from under the camera like a first-person arm and the elbows stay open: over the 17 clips the elbow angle is 92-158 degrees (mean 116-153 per clip, it was folded to 30-90), the elbow pole points out, back and down, and the elbow stays below the picture except a few frames of `fp_stir` and `fp_punch` (2 of 23 and 2 of 11 sampled). Eight helper joints per arm keep the arm round (all exported, their motion is baked into the clips): `Elbow` swings half-way towards the forearm, `ForeArmBase` carries the forearm's direction, and the forearm's twist against the upper arm (120 degrees at rest, up to 224 holding the vial) is spread by arc length over the whole arm, 0 at the shoulder and all of it at the wrist, through `UpperArmTwist1/2`, `Elbow`, `ForeArmBase` and `ForeArmTwist1/2` (keyed by `bake_arm_twist()`): the skin goes `UpperArm` → `UpperArmTwist1` → `UpperArmTwist2` → `Elbow` → `ForeArmBase` → `ForeArmTwist1` → `ForeArmTwist2` → `ForeArm` (+ `Hand` on the wrist rings, whose forearm share now also goes through the chain), with at most 50 degrees of twist between two neighbours. The forearm got three more edge loops (one ring per twist helper) and is inflated to a round section from the elbow to the wrist, so it stays a smooth cylinder: measured on the re-imported glb, no forearm ring keeps less than 0.93 of its width in any clip (it fell to 0.82 mid-forearm in `fp_hold` / `fp_grab` when the twist was spread over the forearm alone and the wrist rings were left out). No arm joint turns more than 43 degrees between two frames over `REVIEW_all` (the throw release). `fp_stir` was re-tuned for the new shoulders (fist circle lower, ladle leaning a little more, pole out-back-down): forearm to handle 92-109 degrees over the turn. Boards: `docs/blender-polish-previews/pov_coudes_planche.jpg`, `pov_poignets_planche.jpg` (POV) and `pov_coudes_detail.jpg`, `pov_poignets_detail.jpg` (elbow and forearm close-ups). The `fp_book_*` closed-book pose out of frame sits 50 cm forward and 55 cm down, which removed the 170-180 degree elbow flips the IK made out of frame on `fp_book_open` frames 2-4 and `fp_book_close` frames 40-41.

No body, no head, no hat and no sleeves: the bell sleeves looked wrong in first person and hid the hands, so the FP copy shows bare skin forearms instead (the full body keeps its sleeves). The arm copy is scaled x1.5. Only the FP copy is changed; `apprenti.glb` and the `Apprenti_*` meshes are untouched.

**Skeleton (62 joints: 53 for the arms, 9 for the grimoire).** `FP_Root` → `Shoulder_L/R` → `UpperArm_L/R` → `ForeArm_L/R` (plus the helpers `UpperArmTwist1/2`, `Elbow`, `ForeArmBase`, `ForeArmTwist1/2` under `UpperArm`) → `Hand_L/R` → `Thumb1-3`, `Index1-3`, `Middle1-3`, `Ring1-3`, `Pinky1-3` (`_L/_R`), plus `hand_R_socket` and `hand_L_socket` under the hands. Names use `_L/_R` without dots, so three.js keeps them as they are. The IK targets and elbow poles used for animating (`IK_Hand_*`, `Pole_*`) stay in the .blend and are not exported; the clips are baked on the joints.

**Hands.** Clean polygonal modelling, no remesh or sculpt (`apprenti_fp_hands.py`): each hand is a low cage built vertex by vertex, a rounded-box palm (width 1, length 0.92, thickness 0.46) with a nearly flat back and a light pad on the thumb side, three fingers extruded from the knuckle faces with an edge loop at every joint, a 0.85 taper and rounded tips (lengths middle 1.0, index 0.9, last finger 0.75), a thumb set low on the side of the palm and turned into opposition, and the wrist (0.7 x the palm width) extruded into a bare forearm that runs to the elbow, out of the picture. The cage is weighted bone by bone (joint loops split 50/50 between the two phalanges) and one Subdivision Surface level is applied: about 570 vertices and 1,140 triangles per hand and forearm. The finger, thumb and socket bones were moved onto the new joints (sockets now 1.2 cm off the palm surface); the `Pinky` bones carry no weight. In Blender the hands use `Mat_Peau_Toon`, a flat toon shader (Diffuse -> Shader to RGB -> 3-step constant ramp, multiplied by one skin colour node); `export_glb()` swaps it for the plain `Mat_Peau` during the export. `hands-review/` holds the review renders (6 views and the POV view, open hand and fist) made by `hands-review/render_hands_review.py`.

**Space.** The model is authored in camera space: origin at the eye, looking down -Z, +Y up (Blender: +Y forward, +Z up). Add it to the camera with no offset. The shoulders sit 29 cm in front of the eye and 50 cm below it, outside the picture, so the hands can stay in the lower corners without masking the centre.

**Sockets.** `hand_R_socket` and `hand_L_socket` sit in the palm, about 4.5 cm out of the hand's centre. Local +Y runs along the fingers and +Z points out of the palm; +X is across the palm (towards the thumb on the right hand, towards the little finger on the left). Held objects are not in the file: attach your own mesh to a socket.

**Clips (30 fps).** One NLA track per clip in Blender, one animation per clip in the glb:

| Clip | Frames | Loop | Content | Timing for game events |
| --- | --- | --- | --- | --- |
| `fp_idle` | 60 | yes | slow breathing, hands low in both corners | |
| `fp_walk` | 32 | yes | arms swing in opposition, small bob | same length as body `walk` |
| `fp_run` | 20 | yes | loose fists, bigger swing and bob | |
| `fp_jump` | 32 | no | crouch, arms lift a little up and out (hands rising in the bottom corners, fingers open and relaxed), soft float, hands drop on landing with a small soft bounce | take-off frame 9, landing frame 23 |
| `fp_grab` | 30 | no | small wind-up, the arm stretches to the front centre with the open palm facing the object, fingers close on contact, then an elastic return that turns the palm up through the inside, overshoots and settles on the `fp_hold` pose; the left hand follows two frames late | hand closes at frame 13 (0.43 s) |
| `fp_pickup_ground` | 44 | no | the arm stretches down to the lower centre of the frame, palm to the ground, closes, springs back up palm up and settles on the `fp_hold` pose; the left hand moves aside | hand closes at frame 16 (0.53 s); pitch the game camera down about 25° over frames 6-20 so that point lands on the ground |
| `fp_hold` | 60 | yes | right hand forward, palm up, breathing | object on `hand_R_socket` |
| `fp_hold_potion` | 60 | yes | right fist holding a vial upright by its lower half, thumb relaxed, breathing | vial on `hand_R_socket` |
| `fp_drink` | 48 | no | vial raised to the mouth, its top tipped about 55 degrees towards the eye and the middle of the face, kept to the right and low so the centre stays clear, back to `fp_hold_potion` | tilted frames 18-30 |
| `fp_throw` | 34 | no | wind-up above the right shoulder, kept inside the frame, throw, follow-through, back to idle | release at frame 14 (0.47 s): hide the held vial and spawn the projectile |
| `fp_stir` | 44 | yes | hammer grip on a ladle tilted about 20 degrees, bowl fixed at the bottom of the cauldron as the pivot, the fist drawing a 7 cm horizontal circle above it (one turn, keys at 0/11/22/33/44); left hand resting apart | ladle on `grip_R` (handle along the bone Y axis) |
| `fp_punch` | 20 | no | right jab with an elastic return | impact frames 6-8 (0.2 s) |
| `fp_punch_left` | 20 | no | same with the left hand, to alternate | impact frames 6-8 |
| `fp_book_open` | 46 | no | both hands bring the closed grimoire up from below the frame, the clasp flicks open, the front cover swings open to the left while the left hand moves from the spine to its edge, small settle | book in view from frame 8, open from frame 33; ends on the `fp_book_idle` pose |
| `fp_book_idle` | 60 | yes | open grimoire held by its edges with both hands, breathing; pages centred, about 61 % x 69 % of the picture, each page within 14° of facing the eye | |
| `fp_book_flip` | 32 | no | the right thumb lifts the corner of the right page and turns it over to the left (the page bends as it turns) | turning page shown frames 2-29: swap the page textures on frames 2 and 30 (see below) |
| `fp_book_close` | 44 | no | the left hand flicks the front cover over, it falls shut, the strap folds over the front, both hands lower the closed book out of the frame | out of frame from frame 40; ends on the first frame of `fp_book_open` |

The looping clips end on a copy of their first frame. `fp_grab` and `fp_pickup_ground` end on the `fp_hold` pose (palm up), so they chain into it; `fp_drink` and `fp_throw` start from the `fp_hold_potion` pose.

**Checking in Blender.** `POVCam` is parented to the `mixamorig:Head` bone of the full body (eye height, 78° horizontal field of view, 16:9) and `Apprenti_FP` is parented to `POVCam`. The file opens on the review track `REVIEW_all`, in solo through the camera, looping on the four grimoire clips (frames 634-846; widen the preview range to see all 17 clips end to end in the order of the table above), with a 10-frame NLA transition between two clips and a timeline marker at the start of each one with its number, name and a short French description (for example `07 fp_hold : tenir un ingrédient`). Stand-in props on `hand_R_socket` (collection `FP_Preview_Props`) appear only while the clip needs them: the ingredient in `fp_grab` (once the hand closes), `fp_pickup_ground` (once it closes on the ground) and `fp_hold`, the vial in `fp_hold_potion`, `fp_drink` and `fp_throw` (until the release), the ladle in `fp_stir`. Their visibility is keyed on the `REVIEW_all` timeline, so they do not follow a single soloed `fp_*` track. To check one clip alone, solo its own `fp_*` track instead and look through the camera (Numpad 0). The props are for previews only and are never exported. `Apprenti_Rig` is left in Rest Position so the camera stays still; set it back to Pose Position before re-exporting `apprenti.glb`.

**Rebuilding the clips.** Open `apprenti_fp_anim.py` in Blender's Text editor, then run `build()` (all clips) or `build({'fp_punch'})`, then `build_review()` to lay out `REVIEW_all` again. Each hand pose is a position, a finger direction and a palm direction in camera space, plus finger curl.

**Wrist twist.** The IK gives each forearm the roll of its elbow plane, while the hand copies the rotation of `IK_Hand`; in most poses the two disagreed by 130-180° around the forearm axis and the wrist was wrung like a sweet wrapper. `build()` now ends with `bake_forearm_roll()`, which measures that twist on every frame and keys it on the helper bones `ForeArmRoll_L/R` (not exported). A "Forearm roll" Copy Rotation (local Y, mixed after the IK) passes it to the forearm, a round tube where the roll does not show, so the forearm-to-hand twist stays under 14° on every frame of the 13 clips (checked on the exported glb). The elbow end of `Apprenti_FP_AvantBras` is weighted to the forearm only, so the roll does not pinch it against the upper arm.

**Wrist bend.** With bare forearms, a wrist bent much past 40° opens a visible ring between the forearm tube and the hand. `build()` therefore also runs `clamp_wrists()`, which limits each hand to 40° of bend against its forearm on every frame (10° on the impact frames of `fp_punch` / `fp_punch_left`, so the fist lines up with the arm), alternating with `bake_forearm_roll()` until both settle. Measured on every frame afterwards: bend at most 45°, wrist twist at most 9°. The wrist end of each forearm tube is also closed with a cap that sits inside the hand.

**Hand rotation direction.** Blender interpolates quaternion keys channel by channel, so two consecutive `IK_Hand` keys in opposite hemispheres (q and -q describe the same rotation) make the hand turn the long way round; that is what swung the right wrist of `fp_grab` over the outside. `key_hand()` now flips each new key into the same hemisphere as the previous one, and `fp_grab` / `fp_pickup_ground` have a key with the palm facing the centre halfway through the turn, so the hand turns palm up through the inside (supination, thumb outwards). The palm stays on the inner side through the whole turn in both clips.

**Continuity between clips.** NLA transitions blend channels linearly, so two clips whose `IK_Hand` keys sit in opposite quaternion hemispheres, or whose forearm roll differs by a whole turn, make the wrist spin in `REVIEW_all` even when the poses match (this hit `fp_pickup_ground` -> `fp_hold` and `fp_throw` -> `fp_stir`). `build_review()` first runs `align_clip_continuity()`, which, in the order of the clips, flips each clip's hand quaternion keys into the hemisphere of the previous clip's last key and shifts its roll keys by whole turns; the poses do not change. `fp_stir` now grips a vertical handle: fingers forward, palm facing left, thumb side up, so the socket X axis stays vertical through the stirring; the review ladle runs along that axis, through the fist next to the knuckles.

**Stirring grip.** `grip_R` / `grip_L` sit in the crease between the palm and the curled fingers, Y along a handle held in a hammer grip (thumb side up), so a handle attached there runs through the fist. They were moved 2 cm towards the wrist and 1 cm into the palm (in `Hand_R` space `grip_R` is now at y 0.080, z 0.046; three.js gets it from the glb as before), so the handle lies in the palm-finger crease with the fingers wrapped over it instead of across the phalanges. In `fp_stir` the hand orientation is computed per key from the handle axis (bowl to fist), with the hand aligned on the forearm coming in from the right; the elbow pole sits behind the wrist so the elbow rides above it and the forearm meets the handle at 103-110 degrees (natural hammer grip, measured on every key; it was 79-92), for a wrist bend of 38-42 degrees. The fist circles 8 cm closer to the eye than before (`STIR_CENTRE` y 0.52), so the hand reads bigger in the picture. The bowl stays within 2.5 cm of the same point and the handle sweeps a cone; `fp_stir` is left out of the wrist clamp so the handle keeps its axis. The review cauldron (`Prop_Chaudron`, re-placed so the bowl touches its bottom) and ladle are not exported; `stir-review/` holds the 4-view x 3-frame review of the grip, and `docs/blender-polish-previews/pov_fp_stir_avant_apres.jpg` the before/after.

**Feel.** The arms aim for a soft physical-arm feel: hands rest in the bottom corners and only come up to the centre to take something; the hand goes to the target with the arm stretched, palm towards the object on the approach, fingers close on contact, and the return overshoots the end pose a little before settling.

**Export.** Run `export_glb(path)` from `apprenti_fp_anim.py`. It removes `REVIEW_all` for the export (the glTF exporter writes every NLA track as a clip, muted or not), unparents `Apprenti_FP` from `POVCam` to the origin, exports the armature, the hands and the grimoire meshes (not the preview props) with animation mode "NLA Tracks", "Deformation bones only" (keeps the sockets and drops the IK controls) and "Always sample animations", then restores the parent and rebuilds `REVIEW_all`.

### Grimoire (player notebook)

The notebook is no longer a screen UI: it is a grimoire the POV hands take out and open in front of the camera. It lives in `apprenti_fp.glb`, skinned on the same skeleton as the arms, so it plays in the same `fp_book_*` clips with no extra loading or syncing.

![Grimoire clips through POVCam](grimoire/fp-book-sheet.jpg)

**Model** (`apprenti_fp_grimoire.py`, `build()`). Simple low-poly shapes and matte colours: covers 25 x 18 cm (36 cm open) in oxblood leather, brass corners and a brass diamond on the front cover, cream page blocks, a leather strap with a brass clasp on the back cover. Meshes (children of `Apprenti_FP`, Armature modifier):

| Mesh | Material (glb) | Use |
| --- | --- | --- |
| `Grimoire` | `Mat_Grimoire_Cuir`, `Mat_Grimoire_Tranche`, `Mat_Grimoire_Laiton` | covers, spine, page blocks, corners, emblem, strap and clasp |
| `Grimoire_PageL`, `Grimoire_PageR` | `Mat_Grimoire_Page` | the two open pages: one flat quad each, UVs over the full 0-1 square (u left to right as read, v bottom to top), 16.4 x 23.4 cm (ratio 0.70, e.g. a 560 x 800 canvas) |
| `Grimoire_PageFlip`, `Grimoire_PageFlipBack` | `Mat_Grimoire_Page` | front and back of the page being turned (same 0-1 UVs, each reads the right way round from its own side) |

**Bones** (book space: u right, v up, w towards the reader; every hinge turns about its bone's local Y). `book_socket` (under `FP_Root`) carries the whole book; `Grimoire_CoverL` / `Grimoire_CoverR` are the cover hinges on the spine (CoverL at 180° = closed), `Grimoire_Spine` follows at half the opening, `Grimoire_Flip1/2` turn and bend the page (scaled to 0 when not turning), `Grimoire_Clasp1/2` fold the strap. The rest pose puts the closed book out of frame below the camera.

**Hands.** In the `fp_book_*` clips the book's parameters (position, tilt, hinge angles) are eased between keys and baked on every frame, and on every frame each hand is placed on a grip fixed to a book bone (palm and fingers flat behind the cover), so the hands stay on the edges whatever the book does. The edge grips sit 4.3 cm inside the cover edge and 1.8 cm closer to the cover than before, and `key_book_thumb()` then aims Thumb1-3 at three way-points (`BOOK_THUMB`: round the cover edge, up past the page, down on the margin), so each thumb wraps the edge and rests about 1 cm onto the page margin instead of stopping outside the edge; the wrap fades with the thumb curl when the thumb lets go (page flip). In `fp_book_open` the left hand now stays behind the spine while the front cover swings over (frames 18-31) and only then slides out behind the landed cover to its edge (frames 28-37): it used to cut across in front of the cover on frames 22-26. Pages: `Grimoire_PageL/R` are single quads with UVs exactly on the 0-1 square (u left to right, v bottom to top), facing the eye within 14 degrees in `fp_book_idle`. These clips are left out of the wrist clamp; their hand quaternions follow the same hemisphere continuity as the other clips. Before/after: `docs/blender-polish-previews/pov_fp_book_avant_apres.jpg`.

**In the game.**
- Show the grimoire meshes only while an `fp_book_*` clip plays (other clips do not animate its bones, so it would keep its last pose); it is out of frame at the start of `fp_book_open` and the end of `fp_book_close`.
- Page content: draw each page into a `CanvasTexture` (or any texture, `flipY` as for glTF textures) and put it in the `map` of the page meshes' material. Give `Grimoire_PageL`, `Grimoire_PageR`, `Grimoire_PageFlip` and `Grimoire_PageFlipBack` their own material clones.
- Turning a page: at the start of `fp_book_flip`, `Grimoire_PageFlip` shows the current right page and `Grimoire_PageFlipBack` the new left page; `Grimoire_PageR` already shows the new right page (hidden under the turning page). On frame 30 (turning page gone) set `Grimoire_PageL` to the new left page.
- The toon look is rebuilt as for the hands: `MeshToonMaterial` with the exported base colours (in Blender the `*_Toon` materials and review pages with placeholder text, `grimoire/page_test_L/R.png`, are swapped back by `export_glb()`).

### three.js

```js
const fp = await new GLTFLoader().loadAsync('apprenti_fp.glb');
const arms = fp.scene;
camera.add(arms);                  // camera-space model: no offset needed
scene.add(camera);                 // the camera must be in the scene for its children to render
camera.near = 0.01;                // the arms are close to the eye
camera.updateProjectionMatrix();
arms.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });

const fpMixer = new THREE.AnimationMixer(arms);
const fpActions = Object.fromEntries(fp.animations.map((c) => [c.name, fpMixer.clipAction(c)]));
fpActions.fp_idle.play();

// Holding a vial:
const socket = arms.getObjectByName('hand_R_socket');
socket.add(vialMesh);

// One-shots:
const punch = fpActions.fp_punch;
punch.setLoop(THREE.LoopOnce).clampWhenFinished = true;

// Hide the local player's full body (other players still see theirs).
localPlayerBody.visible = false;
```

Apply the player's skin colour to `Mat_Peau` exactly as for the full body (see "Per-player colours in three.js"). For the flat toon look of the hands, swap it for a `MeshToonMaterial` with a 3-step gradient:

```js
const steps = new Uint8Array([140, 200, 255]);           // 3 constant light levels
const gradientMap = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
gradientMap.needsUpdate = true;
arms.traverse((o) => {
  if (o.isMesh && o.material.name === 'Mat_Peau') {
    o.material = new THREE.MeshToonMaterial({ color: playerSkinColour, gradientMap });
  }
});
```
