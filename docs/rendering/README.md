# Zbuild — rendering maps

**Direction update:** final rendering now uses [native WebGPU path tracing](webgpu.md). Boards 1–4 retain earlier research options; board 5 studies Utsubo-style neural rendering within the WebGPU direction.

Five diagrams to discuss MVP choices. **10 November 2026.** These are proposed experiments, not commitments on delivery dates, budget or quality. All client-facing labels use English.

[View the five Excalidraw-style boards](boards.md).

In Orca, open this file in **Markdown preview** to display the diagrams. The `.excalidraw` files are editable in Excalidraw; `.svg` files can be viewed without that editor.

| Map | Visual version | Editable version |
| --- | --- | --- |
| 1 · Technologies | [SVG](01-technologies.svg) | [Excalidraw](01-technologies.excalidraw) |
| 2 · From scene to image | [SVG](02-pipeline.svg) | [Excalidraw](02-pipeline.excalidraw) |
| 3 · Ingredients of realism | [SVG](03-realism.svg) | [Excalidraw](03-realism.excalidraw) |
| 4 · MVP experiments | [SVG](04-mvp.svg) | [Excalidraw](04-mvp.excalidraw) |
| 5 · Utsubo neural rendering | [SVG](05-neural-rendering.svg) | [Excalidraw](05-neural-rendering.excalidraw) |

**Key:** green = already available; blue = proposed next experiment; purple = option to explore; orange = constraint or verification point. Status is also written on the cards.

## 1 · Technologies and their roles

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Arial","primaryColor":"#edf2ff","primaryTextColor":"#1e293b","primaryBorderColor":"#4263eb","lineColor":"#64748b"},"flowchart":{"htmlLabels":false}}}%%
flowchart TB
    ROOT["What output do we want?"]
    ROOT --> WEB["Edit and navigate in the browser"]
    ROOT --> FINAL["Render an image with a native engine"]
    ROOT --> IMAGE["Retouch an image or capture an existing space"]

    WEB --> THREE["AVAILABLE · Three.js / WebGL\nPlan, walls, furniture, textures, shadows"]
    WEB --> SIX["AVAILABLE · 67.js preview\nAlternative WebGL2 engine · scene conversion"]
    WEB --> PT["TO TEST · Web path tracing\nthree-gpu-pathtracer or 67.js module\nProgressive light accumulation"]
    WEB --> WEBGPU["OPTION · WebGPU / TSL\nGraphics and compute API\nA rendering engine is still needed"]

    FINAL --> CYCLES["PROPOSED · Blender / Cycles\nLocal rendering via a companion service"]
    FINAL --> COMMERCIAL["OPTIONS · V-Ray / Corona\nArnold / Redshift / Octane / FStorm\nCheck host, hardware and licence"]
    FINAL --> VISIT["OPTIONS · Native walkthroughs and rendering\nUnreal / Twinmotion / Enscape\nD5 / Lumion / Vantage"]

    IMAGE --> AI["OPTION · AI / ComfyUI / API\nMood variants and masked retouching\nGeometric fidelity needs checking"]
    IMAGE --> CAPTURE["OPTION · Gaussian Splatting / NeRF\nCapture and explore an existing space\nDoes not directly produce a parametric plan"]

    classDef present fill:#ebfbee,stroke:#2b8a3e,color:#173c23;
    classDef next fill:#edf2ff,stroke:#4263eb,color:#1e293b;
    classDef option fill:#f3f0ff,stroke:#7950f2,color:#35245c;
    classDef caution fill:#fff4e6,stroke:#d97706,color:#713f12;
    class THREE,SIX present;
    class PT,CYCLES next;
    class COMMERCIAL,VISIT,AI,CAPTURE option;
    class WEBGPU caution;
```

The **cloud** describes where computation runs. **MCP / an agent** describes how it is controlled. **RunChat** is an interface reference. These are separate from the engine that calculates lighting. Babylon.js and PlayCanvas remain alternative web engines; a migration would need a measurable benefit.

## 2 · From editable scene to final image

```mermaid
%%{init: {"theme":"base","flowchart":{"htmlLabels":false}}}%%
flowchart LR
    SCENE["AVAILABLE · Zbuild project\nWalls, openings, objects, finishes\nCameras and lighting to be extended"]
    SCENE --> VIEW["AVAILABLE · Three.js view\nEdit and see changes immediately"]
    SCENE --> WEB["TO TEST · Web path tracer\nRendering in the browser"]
    SCENE --> EXPORT["TO BUILD · Export + manifest\nGeometry, materials, camera, lighting\nUnits, versions, textures and credits"]

    EXPORT --> LOCAL["PROPOSED · Local companion\nLaunch Blender / Cycles\nTrack, cancel and retrieve renders"]
    EXPORT -. "explicit option" .-> REMOTE["OPTION · Agency server / cloud\nSame job-based workflow\nEngine and infrastructure to select"]
    LOCAL --> RESULT["TO BUILD · Image and passes\nDisplay in Zbuild\nLinked to the scene version"]
    REMOTE --> RESULT
    WEB --> RESULT
    RESULT -. "optional" .-> AI["OPTION · Masked AI retouching\nImage + mask + depth / normals\nReview the derived variant"]

    classDef present fill:#ebfbee,stroke:#2b8a3e,color:#173c23;
    classDef next fill:#edf2ff,stroke:#4263eb,color:#1e293b;
    classDef option fill:#f3f0ff,stroke:#7950f2,color:#35245c;
    class SCENE,VIEW present;
    class WEB,EXPORT,LOCAL,RESULT next;
    class REMOTE,AI option;
```

**Cycles, V-Ray and Corona run in a native process, not directly inside Three.js.** The browser can request rendering from a service and display the result. The adapter must transfer materials, textures, units and camera settings; a GLB export alone does not guarantee identical output. ABO’s KTX2 / Meshopt extensions need checking against each importer.

## 3 · Where does realism come from?

```mermaid
%%{init: {"theme":"base","flowchart":{"htmlLabels":false}}}%%
flowchart TB
    GEO["GEOMETRY\nCorrect dimensions, thickness and details\nNo overlapping faces"]
    MATERIAL["MATERIALS\nColour + roughness + normals\nUVs and physical pattern scale"]
    LIGHT["LIGHTING\nHDRI environment, windows and fixtures\nShadows and light bounces"]
    CAMERA["CAMERA\nPerspective, height and framing\nExposure and colour management"]
    OBJECT["OBJECTS\nAccurate furniture with enough detail\nTextures, transparency and fabric"]
    ENGINE["RENDERING\nAn engine suited to the scene\nQuality, noise, denoising and memory"]
    GEO --> IMAGE["A COHERENT IMAGE\nCompare using the same scene and camera"]
    MATERIAL --> IMAGE
    LIGHT --> IMAGE
    CAMERA --> IMAGE
    OBJECT --> IMAGE
    ENGINE --> IMAGE
    IMAGE --> STYLE["Output matched to the task\nMaterial view / sketch / final image"]
    IMAGE -. "settled design" .-> BAKE["OPTION · Baked lighting\nLightmaps / probes for smooth walkthroughs\nChanges may require a new bake"]
```

PBR textures and ABO furniture are already available. Interior lighting, presentation cameras and rendering modes still need improvement or prototyping. Changing engines cannot fix poorly prepared geometry, materials or lighting by itself. Sketch options include Three.js outlines / toon or Blender Freestyle / Line Art.

## 4 · What should we test first?

```mermaid
%%{init: {"theme":"base","flowchart":{"htmlLabels":false}}}%%
flowchart TB
    PILOT["START · One shared pilot room\nSame camera, objects, materials and resolution"]
    PILOT --> ONE["1 · Improve Three.js\nLighting, camera, materials and responsiveness"]
    ONE --> TWO["2 · Test web path tracing\nFirst useful image, convergence and memory"]
    TWO --> THREE["3 · Prove local Cycles export\nPreserve dimensions, framing and materials"]
    THREE --> FOUR["4 · Test masked AI retouching\nRequested changes and fidelity outside the mask"]
    FOUR --> FIVE["5 · Integrations required by the pilot\nV-Ray / Corona / agency server / cloud\nBased on need, hardware and budget"]
    PILOT -. "measure at every stage" .-> SCORE["Quality and consistency across variants\nOpening and rendering times\nResponsiveness, memory and stability\nCost and local operation"]
    SCORE --> DECIDE["Decide after comparison\nKeep, improve or drop the approach"]
```

**Client decisions:** still image or walkthrough; available hardware; existing software; required furniture fidelity; permitted remote processing; budget and reference scene. No render times are promised before this comparison.

## Sources and details

The [Utsubo feasibility study](utsubo-neural.md) records the live-demo inspection, the proposed WebGPU training/reference workflow, editing limitations and acceptance criteria. It is a research addition, not an implemented rendering mode.

These maps summarise the [sourced rendering comparison](../rendering-options.md), including engine capabilities, compatibility and limitations. Main references: [Three.js](https://threejs.org/docs/pages/WebGLRenderer), [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer), [67.js](https://github.com/codepawl/67.js), [Cycles](https://www.blender.org/features/rendering/), [V-Ray SDK](https://docs.chaos.com/vray_app_sdk/), [Corona](https://support.chaos.com/hc/en-us/articles/4665349542417-What-are-the-system-requirements-of-Corona), [ComfyUI](https://docs.comfy.org/tutorials/basic/inpaint), [3D Gaussian Splatting](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/).

SVGs embed Excalifont for offline viewing. Its [OFL licence](EXCALIFONT-LICENSE.txt) accompanies the files and is included in their metadata.
