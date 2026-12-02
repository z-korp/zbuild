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

**Correction applied.** `mixamorig:LeftArm` / `mixamorig:RightArm` only: an 18° abduction on every rotation key, about the bone's local X axis (in rest pose that axis is world -Y, the character's forward axis), pre-multiplied in the bone's rest frame: `q_new = Quaternion(X, +18°) @ q` on the left, `Quaternion(X, -18°) @ q` on the right. Forearms and hands are not touched, so the whole arm swings out from the shoulder and the hands move outward with it (about 7 cm at the wrist). Elbow joints are 3 to 5 cm further from the body axis in every clip. The re-exported GLB carries exactly 18.0° between old and new `LeftArm` keys.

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

The left elbow moves away from the torso in all 12 clips. The right elbow does too in 8 clips. In `turn_right`, `turn_left_90` and `idle`, the nearest torso vertex is the satchel on the right hip (or the cape edge in `idle`), which sits outside the body, so the outward elbow comes closer to the bag while leaving the chest. In walk-type clips, the hand still passes close to the belly at the front of the arm swing: that is the Mixamo forward swing, not the elbow, and it is unchanged.

Front captures (orthographic viewport, clip in NLA solo): `front-walk-before.png` / `front-walk-after.png` (walk frame 30), `front-run-before.png` / `front-run-after.png` (run frame 0), `front-idle-before.png` / `front-idle-after.png` (idle frame 165), plus `back-walk-before.png` / `back-walk-after.png`.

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
