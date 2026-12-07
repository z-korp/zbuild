# CC0 animation sources: POV arms `apprenti_fp_cc0_pro`

## KayKit Character Animations (used)

- Author: Kay Lousberg (www.kaylousberg.com), KayKit Character Animations
  (https://kaylousberg.itch.io/kaykit-character-animations).
- Copy used: https://github.com/sketchpunklabs/kaykit_char, pinned at commit
  `de0d7e8749bfbe2dd175d4184d77bc89d752cd51`, files
  `res/anim/Med_MovementBasic.glb`, `Med_General.glb`, `Med_CombatMelee.glb`, `Med_Tools.glb`
  (animations) and `res/models/mannequin_v2/manny_med_mod.gltf` (+ `.bin`, `.png`) (mesh and
  `Rig_Medium` skeleton).
- License: **CC0-1.0** (the repository's LICENSE is the CC0 1.0 Universal text, and so is the
  KayKit `License.txt` shipped next to the models).
  You may use, modify and redistribute the assets, commercially or not, and no attribution is required (it is given here as a courtesy).

`tools/build_cc0_pro_viewmodel.py` downloads these files from the pinned commit; the raw files
are not committed. Only the result is: `preview/characters/3d/apprenti_fp_cc0_pro.glb` and
`.blend`.

## Quaternius Universal Animation Library (compared, not used)

- https://github.com/J-Ponzo/gltf-universal-animation-library (`glTF/AnimationLibrary_Godot_Standard.gltf`),
  CC0-1.0, author Quaternius (free "Standard" edition, 45 clips).
- Not used. It has walk, sprint, jump and jab/cross punches, but no throw, drink/use-item, holding,
  pick-up from the ground or tool/work clip. KayKit covers 13 of the 13 non-grimoire `fp_*` clips
  with a native clip, and its stylised proportions are closer to the Peak look.

## Inventory (KayKit `Rig_Medium`, seconds)

- MovementBasic: Jump_Full_Long 2.37, Jump_Full_Short 1.20, Jump_Idle 1.10, Jump_Land 0.70,
  Jump_Start 0.63, Running_A 0.83, Running_B 0.83, Walking_A 1.10, Walking_B 1.10, Walking_C 1.63
- General: Death_A/B, Hit_A 0.70, Hit_B 0.90, Idle_A 1.10, Idle_B 2.17, Interact 1.33,
  PickUp 1.33, Spawn_Air/Ground 1.33, Throw 1.40, Use_Item 1.63
- CombatMelee: Melee_1H/2H/Dualwield attacks, blocks, Melee_Unarmed_Attack_Kick 0.97,
  Melee_Unarmed_Attack_Punch_A 1.20, Melee_Unarmed_Idle 1.10
- Tools: Chop/Chopping, Dig/Digging, Fishing_*, Hammer/Hammering, Holding_A/B/C 1.03,
  Lockpick/Lockpicking, Pickaxe/Pickaxing, Saw/Sawing, Work_A/B/C, Working_A 1.53, Working_B 2.57,
  Working_C 2.03
- Not downloaded by the build: MovementAdvanced, Simulation, Special, CombatRanged.

## The 17 clips

| clip | KayKit source | timing |
|---|---|---|
| fp_idle | Idle_A | original keys, loop |
| fp_walk | Walking_A | original keys, loop |
| fp_run | Running_A | original keys, loop |
| fp_jump | Jump_Full_Short | original |
| fp_hold | Holding_A | original keys, loop |
| fp_hold_potion | Holding_B | original keys, loop |
| fp_stir | Working_A | original keys, loop |
| fp_grab | Interact | reach 0.47 s, moved to 0.43 s |
| fp_pickup_ground | PickUp | lowest hand 0.57 s, moved to 0.53 s |
| fp_throw | Throw | fastest hand 0.62 s, moved to 0.47 s |
| fp_drink | Use_Item | hand at the mouth 0.80 s, moved to 1.10 s |
| fp_punch | Melee_Unarmed_Attack_Punch_A | reach 0.63 s, moved to 0.20 s |
| fp_punch_left | Melee_Unarmed_Attack_Punch_A, mirrored left/right | reach 0.63 s, moved to 0.20 s |
| fp_book_open / idle / flip / close | grimoire animation of `public/models/apprenti_fp.glb`, KayKit Idle_A body, arms IK-baked onto the shipped grips | original |

On the one-shot clips, only the part before the key moment is retimed; after it, the clip plays at its original speed.
