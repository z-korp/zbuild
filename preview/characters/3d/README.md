# Apprenti alchimiste (3D, low-poly)

Original stylised apprentice for *Alchimie aveugle*, modelled in Blender 5.1 through the Blender MCP.

| File | Content |
| --- | --- |
| `apprenti.glb` | glTF binary for three.js: +Y up, modifiers applied, 7,006 triangles, 21 meshes + `ApprentiRig` armature, no textures |
| `apprenti.blend` | Blender source scene (character, preview camera, sun) |
| `apprenti-viewport.png` | Front render (EEVEE, 1024 px) |
| `apprenti-3q.png` | Three-quarter front render (EEVEE, 1024 px) |
| `build_apprenti.py` | Script that rebuilds the whole character from an empty scene |

- Scale: 1 unit = 1 m, origin at the feet, height 1.19 m with the hat (head + body ~0.97 m).
- Orientation: faces -Y in Blender, so +Z in three.js.
- Objects: `Body`, `Apron`, `Belt`, `Satchel`, `Vials`, `Scarf`, `Head`, `Hair`, `Hat`, `Eyes`, `Brows`, `Mouth`, `Cheeks`, `Arm_L/R`, `Mitten_L/R`, `Leg_L/R`, `Boot_L/R`.
- Rig: bones `Root`, `Hips`, `Spine`, `Head`, `Arm.L/R`, `Hand.L/R`, `Leg.L/R`. Each mesh is rigidly parented to one bone (no skinning), so rotating a bone in three.js moves its parts for soft wobble animations.
- Materials: Principled BSDF, flat colours, roughness 0.85 (brass: metallic 1, roughness 0.45; potions 0.3).
- Palette: cream `#F3E4D2`, rose `#D992A5`, sage `#9AB9AB`, lavender `#8F86B5`, honey `#EAC36D`, leather `#7A4A32` / `#553222`, brass `#C9A04A`, skin `#EFC4A6`, hair `#6B4632`, cheeks `#E79BB0`.
