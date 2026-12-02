# Apprenti alchimiste (3D, rigged and animated)

Stylised apprentice for *Alchimie aveugle*: a Tripo-generated model, auto-rigged on a Mixamo skeleton, with a 12-clip locomotion pack. It replaces the earlier hand-built low-poly apprentice.

| File | Content |
| --- | --- |
| `apprenti.glb` | glTF binary for three.js: +Y up, 1 skinned mesh (9,823 triangles), 65-bone `mixamorig:*` skeleton, 12 animation clips, 1024 px base-colour texture embedded (about 2.6 MB) |
| `apprenti.blend` | Blender 5.1 working file: `Apprenti_Rig` armature + `Apprenti_Mesh`, one NLA track per clip, preview camera and sun |
| `apprenti-viewport.png` | Blender viewport capture, idle pose |
| `apprenti-3q.png` | Three-quarter front render (EEVEE, 1200 px) |
| `apprenti-nla.png` | Blender NLA editor with the 12 tracks on the single armature |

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
