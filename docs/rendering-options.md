# Rendering options for Zbuild

Document status: **10 November 2026**. MVP exploration; no migration or spending commitment has been made. Priorities and effort estimates reflect our assessment of this project, not benchmark results. All client-facing content uses English.

**Visual overview:** [four rendering diagrams, including editable Excalidraw files](rendering/boards.md).

## Need and starting point

The aim is to shorten iterations on high-end spaces: change a material, colour or furniture item, keep a consistent perspective, then produce a presentable image. Architects should be able to work without mastering a full 3D application. Geometry, dimensions and design choices must remain editable; local operation is a priority.

**Already available in Zbuild:** a 2D plan, 3D walls and openings, a Three.js / WebGL viewport, shadows, textured ABO furniture, per-wall and per-room finishes with colour, normal and roughness maps, selection, movement, rotation and PNG export. An experimental 67.js preview provides another view of the scene. The current result is a working model. Global illumination, path tracing, Blender export and AI generation are not integrated yet.

**Proposed starting point:** retain Three.js for drawing and navigation, improve its lighting, test progressive rendering in the browser, then prepare a local Blender/Cycles connection for final images. Add AI retouching once cameras and geometry are stable.

## Rendering families

| Family | Output | Role in Zbuild |
| --- | --- | --- |
| Real-time rasterisation | An immediately interactive view, with some lighting approximations | Drawing, placement, materials and navigation |
| Ray tracing / path tracing | Calculated reflections, light bounces and transparency; progressive images may initially be noisy | Presentations and final images |
| Baked lighting | Lighting stored in textures or probes | Smooth walkthroughs of a settled design |
| Stylised / sketch rendering | Lines, flat colours and readable volumes | Early design and intent reviews |
| Generative retouching | A new image guided by a render, mask or instruction | Mood variants and targeted changes |
| Reconstruction / radiance fields | A representation of a photographed space that supports new viewpoints | Existing-site references and visual surveys |

These families can complement one another. **WebGPU is a graphics and compute API: adopting it alone does not make a model photorealistic.** Three.js provides a WebGPU renderer with a WebGL 2 fallback; a lighting algorithm still needs to be chosen. [Three.js documentation](https://threejs.org/manual/pages/webgpurenderer)

## 1. Rendering directly in the browser

Here, “local” means that computation and scene data can remain on the workstation once the necessary files are available.

| Solution | Benefit | Integration and limits | Proposed priority |
| --- | --- | --- | --- |
| **Three.js / WebGLRenderer** | Interactive PBR viewport, shadows and post-processing | Already used. Improve materials, lighting, exposure and performance before changing engines. [Documentation](https://threejs.org/docs/pages/WebGLRenderer) | **Immediate** |
| **Three.js / WebGPURenderer + TSL** | Modern renderer, node materials and GPU computation | Test effects, texture loading and exports; a WebGL fallback does not make all WebGPU computation portable. [Guide](https://threejs.org/manual/pages/webgpurenderer) | Targeted prototype |
| **three-gpu-pathtracer** | Progressive path tracing for Three.js | Candidate for a Render button. Test our Three.js version, ABO materials and scene updates; interactive performance in interiors is not guaranteed. [Project and examples](https://github.com/gkjohnson/three-gpu-pathtracer) | **First web photorealism experiment** |
| **Custom WebGPU path tracer** | Control over the engine and potential proprietary technology | Requires spatial acceleration, integrators, accumulation and denoising. WebGPU provides computation, not a complete renderer. [Specification](https://www.w3.org/TR/webgpu/) | R&D after confirming the need |
| **Babylon.js** | Alternative web engine with WebGPU support | A migration needs a measurable benefit for our scenes and interactions. [Documentation](https://doc.babylonjs.com/setup/support/webGPU) | Monitor / compare |
| **PlayCanvas** | Web engine with rendering tools and an editor ecosystem | Compare a specific use case; distinguish the embedded engine, editor and hosted services. [Graphics documentation](https://developer.playcanvas.com/user-manual/graphics/) | Monitor / compare |
| **Baked lightmaps and probes** | Rich lighting displayed quickly in Three.js | Requires UV preparation and an external bake. Moving a partition or substantially changing a material may require rebaking. [Blender baking](https://docs.blender.org/manual/en/latest/render/cycles/baking.html), [Three.js material](https://threejs.org/docs/pages/MeshStandardMaterial) | After a design variant stabilises |

### 67.js: an additional candidate with an integrated preview

[67.js](https://github.com/codepawl/67.js) is a WebGL2 engine independent of Three.js, distributed under the [MIT licence](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/LICENSE). Zbuild pins npm version **0.18.0**; the reviewed source revision is `140fcda38139278d945a1e140b5f04e2fa250275`.

| Component | Potential benefit | State in Zbuild |
| --- | --- | --- |
| Renderer67: PBR, shadows and memory budget | Compare another renderer using our actual geometry | **Preview integrated**, loaded when Preview 67.js is clicked |
| glTF, Meshopt and KTX2 import with a supplied decoder | Reuse ABO objects, textures and real scale | Integrated with the existing files and cache |
| CPU/GPU path tracer and progressive module | Another candidate for final images in the browser | Available in the package; **not enabled in our preview** |
| HDRI environment lighting, baking and line rendering | Interior rendering and sketch options | To compare on the pilot scene |
| Data-driven scenes and MCP server | Agent-controlled scene operations | Not connected in Zbuild; separate from rendering quality |

Sources: [renderer contract](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/docs/learn/renderer-reference.md), [glTF import](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/docs/gltf.md), [published modules](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/package.json), [progressive tracer](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/src/path-tracer-progressive.js).

The preview takes a snapshot of the scene when opened: actual wall openings, furniture, cutaway height and framing. Users can orbit, zoom, compare two lighting presets and export an attributed PNG. It does not change the project. The module loads on demand; editing remains in Three.js. Its separate lighting makes this a qualitative comparison, not a controlled benchmark.

**Import considerations:** the API is not directly compatible with Three.js, so an adapter is required. GPU-compressed textures cannot be read by the 67.js path tracer: an RGBA8 decode would increase memory usage. The documented raster renderer imports glTF transmission as a parameter without rendering transmission; architectural glass needs a dedicated check. Import warnings are available in the preview.

**Proposed decision:** compare the preview with the Three.js viewport, then test the progressive module separately on a small room. Do not generalise performance or promise Cycles-equivalent quality before that experiment.

Eight surface texture sets are now supplied locally, with per-wall and per-room choices, physical pattern sizes from source metadata, rotation and JSON persistence. The 67.js adapter retains images and UVs and shares textures across materials to avoid duplicate allocations. These materials improve surface appearance; they do not add light bounces by themselves. See [texture sources](../public/textures/ATTRIBUTION.md).

### Improvements to the current viewport

- HDRI environment lighting, consistent exposure and contact shadows appropriate to the scene scale.
- Correct interpretation of colour, roughness, normal and metalness maps, with stable texture scale between variants.
- Saved cameras, including an interior perspective; the current axonometric view does not cover all presentation needs.
- Geometry and texture budgets, shared resources and adjustable display quality.
- Separate sketch and material views alongside a future final-image mode.

These are proposed improvements. Changing engines alone does not fix poor lighting, incorrect UVs or overlapping wall geometry.

## 2. Local engines for final images

These engines run in a native application or a separate process. Zbuild needs an exporter and/or local companion service that receives a scene, starts rendering and returns the image. An ordinary browser cannot directly launch Blender on the workstation.

| Solution | Main benefit | Constraints and potential role |
| --- | --- | --- |
| **Blender / Cycles** | Production rendering on CPU and GPU, including Apple Metal | First local candidate: Python automation and command-line rendering. Camera, lighting and material transfer must be validated. [Cycles](https://www.blender.org/features/rendering/), [command line](https://docs.blender.org/manual/en/latest/advanced/command_line/render.html) |
| **Blender / EEVEE** | Fast rendering in the same Blender ecosystem | Useful for previews and animation; test its approximations on interiors, glass and reflections. [Introduction](https://docs.blender.org/manual/en/latest/render/eevee/introduction.html) |
| **Chaos V-Ray** | Architectural rendering ecosystem and many host applications | Relevant when a client already owns V-Ray scenes and materials. Choose the host, CPU/GPU mode and integration licence. V-Ray 7 adds Metal RT on macOS. [Product](https://www.chaos.com/vray), [Mac / GPU](https://support.chaos.com/hc/en-us/articles/4412218197265-Can-I-use-V-Ray-GPU-on-macOS) |
| **Chaos Corona** | Established architectural visualisation workflow | Primarily CPU rendering; commercial plugins for 3ds Max and Cinema 4D. Consider it as a connection to an existing workflow. [Requirements](https://support.chaos.com/hc/en-us/articles/4665349542417-What-are-the-system-requirements-of-Corona) |
| **FStormRender** | GPU renderer mentioned by Joe | Depends on 3ds Max and NVIDIA; cannot be embedded directly in the browser or our Mac workstation. Evaluate on compatible hardware if the pilot justifies it. [Product](https://fstormrender.com/), [hardware](https://fstormrender.com/manual/hardware-requirements/) |
| **Autodesk Arnold** | Production CPU/GPU renderer with 3D application integrations | Relevant if the client already uses Maya or another supported host; GPU rendering requires NVIDIA. [Requirements](https://help.autodesk.com/cloudhelp/ENU/AR-Core/files/arnold_user_guide_ac_system_requirements_html.html) |
| **Maxon Redshift** | Production GPU rendering with Apple Silicon support | Candidate for an existing Cinema 4D workflow; check the exact host / OS / GPU combination. [Product](https://www.maxon.net/en/redshift), [compatibility](https://www.maxon.net/en/requirements/redshift-requirements) |
| **OTOY OctaneRender / Octane X** | GPU rendering with a Metal edition for Mac | Compare editions and plugins on the actual hardware. Another native engine requires material conversion and a suitable licence. [Editions and requirements](https://www.otoy.com/render/octane-render/demo/) |
| **LuxCoreRender** | Another open-source physically based engine | Technical candidate for a specialised rendering service; validate integration and scene compatibility. [Project](https://luxcorerender.org/) |
| **Mitsuba 3** | Research rendering, including inverse and differentiable rendering | Potential future material or lighting estimation research; significant integration effort for an architect-facing tool. [EPFL project](https://www.mitsuba-renderer.org/) |

**Proposed choice: Blender/Cycles first.** It matches the workflow described in the meeting and supports code-driven automation. Other engines gain priority if a client brings existing scenes, licences and workflows. A user licence alone does not establish redistribution or hosted-service rights; check those when choosing a commercial integration.

## 3. Visualisation applications and native real-time engines

| Solution | Use | Implication for Zbuild |
| --- | --- | --- |
| **Unreal Engine / Lumen** | Dynamic global illumination and interactive walkthroughs | Strong immersive-scene option; requires a content pipeline, native application and synchronisation. [Lumen](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-global-illumination-and-reflections-in-unreal-engine) |
| **Unreal Engine / Path Tracer** | Final images in the Unreal environment | Compare with Cycles if Unreal is already chosen for walkthroughs; check supported platforms and features. [Documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/path-tracer-in-unreal-engine) |
| **Twinmotion** | Architectural presentations and quick scene staging | Workflow reference or export destination. Its path tracer is not supported on macOS in the reviewed documentation. [Compatibility](https://dev.epicgames.com/documentation/twinmotion/hardware-and-software-specifications-for-twinmotion) |
| **Enscape** | Immediate visualisation from a design application | Useful for architects with supported host software; not a JavaScript library. [Official comparison](https://support.chaos.com/hc/en-us/articles/12796428292753-Enscape-V-Ray-or-Vantage) |
| **Chaos Vantage** | Ray-traced exploration of V-Ray scenes | Consider for an existing V-Ray pipeline; expected inputs and supported features should guide exports. [Product](https://support.chaos.com/hc/en-us/articles/4403291085969-What-is-Chaos-Vantage) |
| **D5 Render** | GPU architectural visualisation application | External workflow candidate on Windows with compatible hardware; not a browser-native dependency. [Requirements](https://www.d5render.com/specs) |
| **Lumion** | Architectural presentation and detailed environments | External application; the documented Lumion 2026 version requires Windows. [Requirements](https://lumion.com/product/system-requirements) |

For a lightweight local MVP, these tools are primarily export destinations, quality references or alternative workflows. Replacing the entire Three.js editor would be a separate product decision and estimate.

## 4. Remote computation and cloud rendering

The cloud is an **execution location**, not another rendering engine. It can host Cycles, a suitably licensed commercial engine, an interactive application or an AI workflow.

| Option | Benefit | Constraints |
| --- | --- | --- |
| **Blender worker on an agency server** | Shared compute within the agency infrastructure | Installation, job queue, progress tracking, versions and maintenance. The browser sends the scene to the server. |
| **Blender worker on a rented GPU machine** | Temporary capacity for heavy rendering | Data leaves the workstation; account for compute and storage costs and shut down unused instances. Uses the same Blender pipeline as local rendering. |
| **Managed farm, such as Chaos Cloud** | Ready-made service for supported engines and formats | Check engine, plugins, pilot-scene cost, retention and file access. [Chaos Cloud](https://www.chaos.com/cloud) |
| **Unreal Pixel Streaming** | Browser interaction with a remote Unreal application | The browser receives interactive video; rendering runs natively elsewhere. Measure latency, bandwidth and per-session capacity. Can also run on an agency PC. [Documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/pixel-streaming-in-unreal-engine) |
| **Managed image / rendering API** | Quick integration with a specialist service | Provider-specific quality, pricing, usage rights, data policies and availability. Avoid coupling the project model to one provider. |

Remote processing would be an explicit option. Viewing and editing must continue to work locally. Cloud hosting and agency confidentiality are different concerns; the deployment and pilot agreement determine suitability.

## 5. AI, illustration and reconstruction

| Option | Capability | Product limitation |
| --- | --- | --- |
| **Local ComfyUI + image models** | Image-to-image, masked retouching and reusable workflows | Installation and memory requirements; select models for the hardware and licences. Local operation also requires nodes that execute locally. [Inpainting](https://docs.comfy.org/tutorials/basic/inpaint) |
| **ControlNet: depth, edges or normals, depending on the model** | Guide generation with information from our scene | Improves control without guaranteeing exact geometric correspondence; test each model / conditioning combination. [Documentation](https://docs.comfy.org/tutorials/controlnet/controlnet) |
| **Image editing API** | Variants and corrections without installing a local model | Sends an image to a third party; per-job cost, data constraints and variable results. Select a provider after comparing the pilot scene. |
| **Chaos AI Enhancer** | Image enhancement in the Chaos ecosystem | Processing through Chaos Cloud; relevant if that ecosystem is selected. Does not solve parametric modelling. [Official introduction](https://blog.chaos.com/introducing-chaos-ai-enhancer) |
| **Three.js outlines / toon** | Quick sketches from the existing scene | Develop an appropriate visual style; retain useful architectural lines rather than every triangle edge. [MeshToonMaterial](https://threejs.org/docs/pages/MeshToonMaterial) |
| **Blender Freestyle / Line Art** | Line drawings and illustrations from 3D | Stylised output with an external pipeline and line rules to configure. [Freestyle](https://docs.blender.org/manual/en/latest/render/freestyle/introduction.html), [Line Art](https://docs.blender.org/manual/en/latest/grease_pencil/modifiers/generate/line_art.html) |
| **3D Gaussian Splatting** | Photorealistic navigation around a captured space | Strong existing-site reference. A typical capture does not directly provide dimensioned walls, independent materials or editable parametric objects; consider a hybrid scene. [Original paper](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/) |
| **NeRF and other radiance fields** | Novel viewpoints from observations | Distinguish visual reconstruction from an editable design model; evaluate capture, training and navigation separately. [NeRF paper](https://www.matthewtancik.com/nerf) |

For a precise sofa, partition or material change, modify the **reference 3D scene** and render again. An AI variant should remain a derived image with its camera, mask and source version; it does not automatically replace the plan or furniture specification.

## 6. ABO object compatibility

The [CodePawl / ABO GLB](https://huggingface.co/datasets/codepawl/abo-glb) catalogue provides several versions of each object. Zbuild uses **LOD1** models, **KTX2** textures and **Meshopt** compression to limit transfer and memory. Dimensions are in metres; loading centres objects and places them on the floor.

| Destination | Required handling |
| --- | --- |
| Current Three.js view | Loading and decoding are integrated; textures are retained and resources are shared across instances. |
| Browser path tracer | Test decoded materials, textures, lighting, transparency and memory; successful GLB loading does not establish rendering compatibility. |
| Blender or another native engine | Check supported glTF extensions. Prepare an uncompressed GLB and suitable textures, or a direct conversion; do not assume the LOD1 file imports unchanged. |
| Close-up final image | Compare LOD1 with a more detailed version before promising shape and texture fidelity; downloads and memory will increase. |
| AI retouching | Export the image, object mask and optionally depth / normals; retain the product reference in the scene. |

Furniture licensing is separate from engine licensing. Preserve Amazon.com / ABO, CodePawl and CC BY 4.0 credits through exports. See [project attribution](../public/abo/ATTRIBUTION.md).

## 7. Proposed architecture

```text
Editable project: walls, openings, objects, materials, lighting, cameras
  ├── Interactive Three.js view
  ├── Progressive browser rendering — to prototype
  └── Scene export + manifest
        ├── Local Blender / Cycles companion
        ├── Agency worker or cloud, explicitly selected
        └── Images and passes → optional AI retouching
```

The manifest should identify objects and versions, transformations in metres, materials, lights, camera and output settings. A change creates a new render version and must remain undoable in the project.

Validate coordinate axes, field of view, framing, units, colour and exposure, UVs, transparent materials, object fidelity, attribution and local file availability at each boundary. glTF helps transport a scene but does not guarantee identical output between engines.

A local service needs job progress, cancellation and result recovery, with operations and file access limited to the project’s needs.

## 8. Proposed experiment order

| Stage | Expected result | Condition to proceed |
| --- | --- | --- |
| **1. Improve Three.js** | A pilot interior with presentable lighting, materials and camera | Navigation and furniture changes remain smooth on target machines |
| **2. Test web path tracing** | The same scene and camera rendered progressively | Acceptable quality, convergence and memory without blocking editing |
| **3. Prove local Cycles export** | A reproducible image from a Zbuild export | Correct dimensions, framing, furniture and material transfer |
| **4. Test masked AI retouching** | A variant tied to the exact scene version | The requested area changes while protected elements retain fidelity |
| **5. Add integrations required by the pilot** | A commercial engine or remote execution, if needed | Confirmed budget, practical need and integration conditions |

### Measurements on a common scene

- Use the same geometry, objects, materials, camera and resolution; document lighting differences that cannot be reproduced exactly.
- Measure opening time, first usable image, final image time, frame rate during navigation and material-change latency.
- Measure memory, file sizes, stability over repeated iterations and offline behaviour after local preparation.
- Review shadows, wood, fabrics, glass, mirrors, metals, windows and consistency between variants.
- Measure per-image or per-session remote costs and record the workstation and GPU used.

The development workstation is a Mac; the architects’ hardware still needs to be recorded. Benchmark on those machines before promising render times or choosing an engine tied to Windows/NVIDIA. V-Ray, Redshift and Octane have Mac GPU options with edition-specific requirements; FStorm depends on its 3ds Max/NVIDIA environment, and Twinmotion’s path tracer has a separate platform restriction.

## 9. Pilot decisions

1. Is the priority a final still image, rapid meeting-time variants or an immersive walkthrough?
2. What fidelity is required for exact furniture and material references?
3. Which applications, formats, scenes and licences does the agency already have?
4. What hardware is available, and what local installation is acceptable?
5. Does the client permit remote processing, and for which data?
6. What budget and reference scenes define acceptable quality?

**RunChat** is a workflow and interface reference. **MCP** or an agent driving Blender concerns orchestration. Neither replaces the rendering-engine decision. Zama/FHE and payment topics remain separate.
