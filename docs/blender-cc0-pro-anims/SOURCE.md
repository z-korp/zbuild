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

## The 17 clips (V2: KayKit motion on the Apprenti_FP Peak arms)

The KayKit mannequin mesh is not in the result. Each frame, the world rotations of KayKit upperarm, lowerarm and hand (relative to the KayKit rest pose) drive UpperArm, ForeArm and Hand of `Apprenti_FP` (relative to its own rest pose), in pure FK. The hand twist goes to the forearm, and 60 % of the chest motion goes to the shoulders.
POVCam is horizontal (0 degree pitch, 75 degrees vertical FOV), so the shoulders sit 26 cm under the eye. Each clip gets one constant raise of both arms (and, when needed, a small shoulder shift that keeps the elbow end out of frame), fitted per clip. The finger curl is also set per clip.

| clip | KayKit source | timing | shoulder raise | shoulder shift (m) |
|---|---|---|---|---|
| fp_idle | Idle_A | none (original keys, loop) | +87.5 deg | [0.0, -0.06, 0.0] |
| fp_walk | Walking_A | none (original keys, loop) | +67.5 deg | [0.0, 0.0, 0.0] |
| fp_run | Running_A | none (original keys, loop) | +87.5 deg | [0.0, -0.06, 0.0] |
| fp_jump | Jump_Full_Short | none | +110 deg | [0.0, -0.06, 0.0] |
| fp_hold | Holding_A | none (original keys, loop) | +55 deg | [0.0, -0.06, -0.08] |
| fp_hold_potion | Holding_B | none (original keys, loop) | +52.5 deg | [0.0, -0.06, 0.0] |
| fp_grab | Interact | 0.57s -> 0.43s before the key moment, original speed after | +95 deg | [0.0, -0.12, 0.0] |
| fp_pickup_ground | PickUp | 0.57s -> 0.53s before the key moment, original speed after | +102.5 deg | [0.0, 0.0, 0.0] |
| fp_throw | Throw | 0.62s -> 0.47s before the key moment, original speed after | +90 deg | [0.0, -0.12, 0.0] |
| fp_drink | Use_Item | 0.80s -> 1.10s before the key moment, original speed after | +110 deg | [0.0, -0.12, 0.0] |
| fp_stir | Working_A | none (original keys, loop) | +85 deg | [0.0, 0.0, -0.16] |
| fp_punch | Melee_Unarmed_Attack_Punch_A | 0.50s -> 0.20s before the key moment, original speed after | +95 deg | [0.0, -0.12, -0.08] |
| fp_punch_left | Melee_Unarmed_Attack_Punch_A (mirrored) | 0.50s -> 0.20s before the key moment, original speed after | +92.5 deg | [0.0, -0.12, -0.08] |
| fp_book_open / idle / close | shipped Apprenti_FP grimoire clips (Peak hands on the cover edges) | original | - | - |
| fp_book_flip | shipped clip, the right hand follows the turning page (IK, baked) | original | - | - |
