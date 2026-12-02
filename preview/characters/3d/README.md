# Apprenti alchimiste (3D, rigged and animated)

Stylised apprentice for *Alchimie aveugle*: a Tripo-generated model, auto-rigged on a Mixamo skeleton, with a 12-clip locomotion pack. It replaces the earlier hand-built low-poly apprentice.

| File | Content |
| --- | --- |
| `apprenti.glb` | glTF binary for three.js: +Y up, 1 skinned mesh (9,823 triangles), 65-bone `mixamorig:*` skeleton, 12 animation clips, 1024 px base-colour texture embedded (about 2.6 MB) |
| `apprenti.blend` | Blender 5.1 working file: `Apprenti_Rig` armature + `Apprenti_Mesh`, one NLA track per clip (opens with `walk` in solo and a 0-31 preview range; clear the solo before exporting), preview camera and sun |
| `apprenti-viewport.png` | Blender viewport capture, idle pose |
| `apprenti-3q.png` | Three-quarter front render (EEVEE, 1200 px) |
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

### Elbow offset

The Mixamo clips were made for a slimmer body, so on this chunky apprentice the elbows and sleeves sank into the torso, belt and apron. All 12 actions were edited in place (no additive NLA track, since glTF does not export NLA blending).

**Correction applied.** `mixamorig:LeftArm` / `mixamorig:RightArm` only: a 28° abduction on every rotation key, about the bone's local X axis (in rest pose that axis is world -Y, the character's forward axis), pre-multiplied in the bone's rest frame: `q_new = Quaternion(X, +28°) @ q` on the left, `Quaternion(X, -28°) @ q` on the right. Forearms and hands are not touched, so the whole arm swings out from the shoulder and the hands move outward with it. It was first set to 18° (commit 1bcc248), then raised by another 10° on request, applied the same way on top of the 18° keys. The re-exported GLB carries exactly 28.0° between the original Mixamo keys and the new `LeftArm` / `RightArm` keys in all 12 clips, and exactly 10.0° against the 18° export.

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

Front captures (orthographic viewport, clip in NLA solo; "before" is the original Mixamo pose, "after" is 28°): `front-walk-before.png` / `front-walk-after.png` (walk frame 30), `front-run-before.png` / `front-run-after.png` (run frame 0), `front-idle-before.png` / `front-idle-after.png` (idle frame 165), plus `back-walk-before.png` / `back-walk-after.png` (walk frame 30).

## Scale and orientation

- 1 unit = 1 m, feet at the origin, height about 1.49 m. The source was 1.0 m tall in a Mixamo 0.01 rig; the armature object now has scale 0.015, which the glTF keeps on the `Apprenti_Rig` node.
- The source FBX imported lying on its back (an extra +90° X rotation on the armature); it was reset to 0° so the character stands up.
- Faces -Y in Blender, so +Z in three.js.
- The source material had metallic 1 and an unused alpha and normal-map link; it is now metallic 0, roughness 0.8, opaque.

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
