# Native WebGPU rendering

The render studio uses **@tinypoly/gpu-renderer 0.4.0** with a native WebGPU compute path tracer. The version is pinned because the integration is new and needs validation on each target device. The interactive modelling viewport still uses Three.js WebGL. No WebGL or CPU fallback is selected for final images.

```mermaid
flowchart LR
  A[Editable project] --> B[Isolated scene and camera]
  B --> C[WebGPU texture decoding]
  C --> D[WebGPU path tracing]
  E[Local HDRI lighting] --> D
  D --> F[Progressive accumulation]
  F --> G[GPU denoising]
  G --> H[AgX and exposure]
  H --> I[PNG and settings JSON]
```

## Compose a view on the plan

Choose **Camera** or press **C**, click the camera position, then click the target. The cone shows the horizontal frame at the target. Drag either handle with Select to move or aim the camera. The inspector sets eye height, target height, vertical field of view, frame and whether the render includes room ceilings. **Render camera** in the project explorer selects it again; **Fit model** returns the viewport to its overview.

The 3D modelling viewport becomes a letterboxed camera preview while the camera is selected. It uses the same perspective projection as **Plan camera** in Render studio. The preview remains the editor's quick raster view; the render studio computes the final lighting. **Render this view** opens the studio with the saved shot selected. The single render camera is stored with the project, validated on import, and included in Undo/Redo. Repeating camera placement replaces that camera with an undoable edit.

## What is implemented

- Real light transport: up to 12 bounces, multiple importance sampling, Russian roulette and window portal sampling; shadows and reflections follow scene geometry.
- Locally bundled HDR environments for daylight and studio light, plus a warm directional sun preset.
- Existing metre-scaled colour, normal and roughness maps. Compressed ABO maps are decoded by a native Three.js WebGPU backend, preserving colour spaces and UV transforms, before the tracer reads them.
- Window panes become physical transmission materials (IOR 1.5) in the snapshot. Architectural surfaces receive 2 mm shading bevels. These do not change dimensions or editable geometry.
- A manually placed camera with saved position, target, eye/target heights, 20–100° vertical field of view and five image formats. Perspective and orthographic overview cameras; interior cameras at 1.55 m eye height, four positions and a 65° vertical field of view. Interior renders add ceilings using detected room polygons and holes at the lowest boundary wall height.
- 32 / 256 / 1,024 samples, 960 / 1280 / 1920 pixel long edges with the saved camera's frame, automatic exposure with −3 to +5 EV compensation in half-stop steps (interior views start at +3 EV; overview views at 0 EV), AgX and restrained bloom.
- OIDN GPU denoising with bundled weights. The engine's documented fallback is GPU SVGF if OIDN fails; reports record that policy rather than claiming which denoiser ran from settings alone.
- Exposure adjustments after completion reuse the GPU accumulation and apply before AgX, rather than brightening an already encoded PNG. The refreshed PNG and JSON share the updated exposure; the original sample count and render time remain recorded. Completed render resources stay available until the studio closes, another image starts, or scene/camera settings change.
- Progress, cancellation, repeat rendering, resource cleanup and attributed PNG/JSON exports. The project in localStorage is never written by rendering.

## What still limits photorealism

**Additional research:** [Utsubo-style neural shading](utsubo-neural.md) could accelerate a validated material or stable-room preview after training. The proposal uses this WebGPU tracer for reference images, with new capture, training and inference work still required. It is not integrated and does not replace this pipeline.

A path tracer alone cannot make a sparse model look like a finished interior. Walls and openings are simple, some furniture remains procedural, ABO objects use LOD1, and surface maps are 1K. Add architectural details, higher-detail furnishings and suitably resolved textures before close-up client delivery. Ceiling heights are inferred for rendering, not stored architectural ceiling geometry. Interior camera placement is automatic and can intersect tall furniture; choose another position if necessary.

This is an early integration of a new renderer, not a claim of parity with a validated production archviz workflow. Test multi-room scenes, glass, memory pressure, very large object libraries and other GPU/browser combinations before production use. Fine sampling reduces Monte Carlo noise but does not repair geometry or texture detail. Denoising can soften detail.

## Local execution and reproducibility

The browser must expose a WebGPU adapter in a secure context. Localhost works; another computer needs trusted HTTPS. An unavailable adapter blocks rendering with an explicit message. Geometry packing and image encoding use the CPU as preparation/output tasks; ray tracing and denoising run on the GPU. The shared `@tinypoly/cpu-renderer` dependency supplies scene serialization and settings, not a CPU image-rendering fallback.

HDRIs and denoiser weights are served locally. ABO downloads use the existing local files/cache. No render job or design is uploaded. Settings exports contain the full project, camera, environment, algorithm, sample count and a local elapsed-time observation. Timings exclude asset/module loading and compressed texture conversion, and are not GPU-only benchmarks. Sampling is stochastic.

Node.js 24.12+ is recommended for dependency engine compatibility. `npm run build` bundles the BVH worker, OIDN weights and optional shader translator WASM. Vite dependency optimisation excludes the renderer and `naga-wasm` to retain their relative asset/worker URLs in development.

## Sources and licences

- [Renderer source and API](https://github.com/tinypoly/gpu-renderer), MIT; [bundled licence](../../public/renderers/tinypoly-gpu-LICENSE.txt).
- [OIDN GPU implementation](https://github.com/pissang/oidn-webgpu); [bundled model licence](../../public/renderers/oidn-weights-LICENSE.txt).
- [HDRI attribution and checksums](../../public/environments/ATTRIBUTION.md), Poly Haven CC0.
- [Surface attribution](../../public/textures/ATTRIBUTION.md) and [ABO attribution](../../public/abo/ATTRIBUTION.md).
- [WebGPU secure context and adapter](https://developer.mozilla.org/en-US/docs/Web/API/GPU/requestAdapter).
