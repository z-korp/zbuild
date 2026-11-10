# Utsubo neural rendering: feasibility for Zbuild

Reviewed **10 November 2026**. Status: **priority research candidate; not integrated**. This review includes the live demo and its public browser assets. It does not include their training code or a controlled performance benchmark.

**Recommendation:** test learned shading on one difficult material or a bounded walkthrough of an approved room. Keep the existing WebGPU path tracer as the reference for design changes and final verification. The opportunity is faster interaction after preparation; the unresolved question is how much preparation must be repeated when a client edits the design.

[Visual study](05-neural-rendering.svg) · [Editable Excalidraw board](05-neural-rendering.excalidraw) · [Rendering comparison](../rendering-options.md)

## What the demo establishes

Utsubo's [live experiment](https://utsubo-neural.utsubo.io/) displays a cheetah using learned shading over rasterized geometry. The site's metadata says its training references came from Cycles. Its current lab describes a distilled model: a 72k-weight teacher supplies 840 training frames to a smaller student. The default student has two 16-unit layers, about 1.1k weights and a 2.5 MB learned texture.

The displayed input has 40 values per pixel: colour/part ID, normal/depth, UV, fur/light information, rasterized hair data, learned texture features and surrounding context. The lab also shows approximately 29k line strands, intermediate features, temporal smoothing and a conventional shading comparison. These are **publisher descriptions of this particular demo**, not specifications for an architectural SDK. The advertised 60 fps is not a Zbuild measurement. [Live demo and lab](https://utsubo-neural.utsubo.io/?lab)

The [public UI module](https://utsubo-neural.utsubo.io/_astro/Base.astro_astro_type_script_index_0_lang.DT7dz6Qi.js) offers network selectors labelled 16, 24 and 32; opening the lab forces the first setting. Its lab annotation is therefore not evidence that every selectable network has 1.1k weights. These hashed asset URLs identify the reviewed deployment and may change.

The public boot code uses a Gento runtime, WASM, binary scene assets, a worker and an OffscreenCanvas. The worker path uses SharedArrayBuffer and cross-origin isolation; the site's headers enable COOP/COEP. This is a deployed application, not an observed Three.js material that we can import unchanged. No reusable training repository, integration API or commercial reuse licence for this experiment was identified in the reviewed pages or the public repositories listed for [Renaud Rohlinger](https://github.com/RenaudRohlinger?tab=repositories) and [Utsubo](https://github.com/utsuboco). Availability remains an open question, not proof that access is impossible. [Demo boot source](https://utsubo-neural.utsubo.io/)

## What we checked locally

| Check | Observation | What it does not prove |
| --- | --- | --- |
| Open the live application in Orca | Ready state, available WebGPU adapter reporting Apple / metal-3, cross-origin isolation enabled | Support on the client's devices |
| Inspect the lab | Geometry buffers, network features and the neural/classic comparison were visible | Correct illumination in an arbitrary interior |
| Disable the learned skin texture | The UI changed from 40 to 34 inputs; visible surface detail degraded; the control was restored | Retraining speed or material-edit support |
| Read timing labels | The page counter showed roughly 9–12 fps during inspection | A controlled GPU benchmark: background scheduling, display size and lab overhead were not isolated |
| Inspect startup resources | Local GPU execution with network requests for assets and a reporting endpoint | An audited offline or no-telemetry distribution |

The canvas backing size observed was 2108 × 1281; the lab label said 1920 × 1080. We did not establish the internal shading resolution, so neither is used to derive a pixels-per-second claim. No Zbuild project or client assets were submitted. Screenshots and downloaded public code were used for inspection only and are not bundled in Zbuild.

## How this differs from our current rendering

Neural shading learns a function from reference input/output pairs, then evaluates that function inside a rendering pipeline. It can approximate an expensive appearance calculation; correctness outside its training coverage must be measured. NVIDIA's [technical introduction](https://developer.nvidia.com/blog/how-to-get-started-with-neural-shading-for-your-game-or-application/) describes this general approach. Its RTX SDK and hardware acceleration are separate from Utsubo's browser implementation; WebGPU does not imply access to Tensor Cores, DLSS or an NPU.

| Approach | Work performed when the camera moves | Effect of editing a wall, finish or light | Proposed role |
| --- | --- | --- | --- |
| Current WebGPU path tracing | Trace and accumulate light paths for the current scene | Build a new snapshot and recompute lighting | Reference images and arbitrary design variants |
| Utsubo-style learned appearance | Rasterize inputs and evaluate trained weights/features | Validity depends on what was represented during training; unsupported changes may require new data and training | Fast viewing inside a validated design/camera range |
| Learned material component | Evaluate a trained material response alongside conventional lighting | Potentially reusable if lighting, view and material parameters are properly conditioned | A first, narrower research experiment |

The last two Zbuild roles are **our hypotheses**, not capabilities already demonstrated by Utsubo. A learned appearance layer is also different from reconstructing a site with NeRF or Gaussian Splatting: the inspected demo retains a mesh and explicit rendering inputs. It is not a prompt-based image editor, and it does not create editable architectural geometry.

## A proposal that keeps rendering in WebGPU

```mermaid
flowchart TB
    SCENE["Versioned Zbuild scene"] --> REF["Existing WebGPU path tracer\nReference images"]
    SCENE --> BUFFERS["New WebGPU capture passes\nGeometry and material inputs"]
    REF --> DATA["Training pairs and held-out views"]
    BUFFERS --> DATA
    DATA --> TRAIN["Local training and validation\nTooling to select"]
    TRAIN --> PACKAGE["Weights, learned textures\nand validity manifest"]
    SCENE --> LIVE["New WebGPU raster inputs"]
    PACKAGE --> SHADER["New WebGPU neural shader"]
    LIVE --> SHADER
    SHADER --> VIEW["Validated interactive preview"]
    EDIT["Geometry, material or light edit"] --> INVALID["Invalidate affected learned result"]
    INVALID --> REF
```

**Cycles is part of Utsubo's published preparation, not a proposed dependency for Zbuild.** Our experiment would produce reference images with the existing WebGPU tracer. Training is a separate local computation; its implementation is not selected. If training must also run entirely in browser WebGPU, validate that explicitly before committing to the experiment.

Necessary work in this repository:

1. Add reference capture across multiple camera views and explicit scene variants. Our current studio exports a display image and settings JSON, not a training dataset.
2. Add aligned WebGPU buffers for normals, depth, UV, object/material IDs and whichever lighting/material parameters the experiment needs. The existing WebGL editor must not become the required rendering path for this feature.
3. Export linear reference radiance, or lock and document a single display transform. Training directly on our automatically exposed PNGs would mix appearance learning with changing exposure; applying AgX again could also distort colours.
4. Implement a small inference shader and a training/export process, or integrate an appropriately licensed Utsubo package if one becomes available. A normal GLB and PBR maps are not pretrained neural assets.
5. Version the weights and learned textures against geometry, UVs, materials, lighting and the supported camera range. An unsupported edit must visibly invalidate the preview and return to the current WebGPU render workflow; never silently show lighting from an earlier design.
6. Package all required assets locally and test with external requests blocked. If adopting the observed worker design, test COOP/COEP against ABO fetching, textures and LAN HTTPS before assuming it fits our deployment.

## Experiment and decision gates

These are **proposed acceptance criteria**, not measured results or a delivery estimate.

| Stage | Scope | Evidence required to continue |
| --- | --- | --- |
| 1. Confirm access | Determine whether Utsubo offers the runtime, training tools or a supported integration | Clear API scope, reuse rights, local distribution terms and training requirements; otherwise choose an independent implementation |
| 2. Bounded material pilot | One textile or rug, fixed geometry, sampled viewing/light directions | Compare with the same WebGPU reference and a conventional PBR baseline; demonstrate a visible benefit on held-out directions |
| 3. Fixed-room pilot | One furnished room, fixed materials/lighting, bounded camera path | Separate training and test camera regions; demonstrate useful speed and temporal stability on views not used for training |
| 4. Editing stress test | Change wall colour, roughness, sun direction, furniture position, then a wall opening | Measure each supported edit; unsupported edits must invalidate the learned result reliably |
| 5. Device and offline test | Client laptop plus an Apple Silicon device, specified browser and power mode | Repeat the same path/resolution, record loading, memory and frame-time distribution; prove local operation with network blocked |

Start the room experiment with, for example, 120 training viewpoints, 30 validation viewpoints and 30 held-out test viewpoints. Split by spatial regions and trajectories rather than neighbouring frames. Increase coverage only after identifying failure cases; those counts are a sampling proposal, not a claim that 120 images suffice. Keep a separate edit set so it cannot leak into the training set.

At 1280 × 720, use **p95 frame time ≤ 33 ms** as an initial interaction target, with 60 fps a stretch target. Record internal resolution and upscaling, warm-up, median/p95 frame times, first useful frame, payload, estimated GPU memory and total preparation time. Compare quality at matching output resolution and colour transform. Review window reveals, silhouettes, product markings, contact shadows, glass and reflections, including a fast camera turn for flicker or ghosting. Image metrics such as PSNR/SSIM can support that review but cannot establish architectural fidelity alone.

Count preparation in the economics: reference rendering + training + packaging + rebuilds after edits. If a client's revision requires a lengthy retrain, keep this mode for a stable presentation rather than meeting-time design changes. Neural materials may still be useful even if whole-room learned appearance fails this test.

## Questions to resolve with Utsubo

- Is this a scene-specific demonstration, a reusable renderer, or a service? What is actually available to integrate and redistribute?
- Which parameters were varied during training, and which can change at runtime without retraining?
- Can training targets come from our WebGPU renderer, and can the entire preparation process run locally?
- What are training time, hardware, dataset generation cost and rebuild cost after a material or geometry edit?
- How are disocclusion, mirrors, transparent surfaces, light transport changes and temporal history handled?
- What are the exact conditions behind the performance claims: GPU, resolution, network size, browser and frame-time distribution?

No outreach has been sent. The next concrete deliverable is a measured material or room pilot after the access/training path is established; this review does not replace the working WebGPU renderer.
