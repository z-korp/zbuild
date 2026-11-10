# Zbuild — rendering ideas

**Direction update:** final rendering now uses [native WebGPU path tracing](webgpu.md). Boards 1–4 retain earlier research options; board 5 studies Utsubo-style neural rendering within the WebGPU direction.

Five Excalidraw-style boards. **Green: available · Blue: proposed · Purple: optional · Orange: needs verification.**

## 1 · Technologies by use case

![Rendering technologies: browser, native engines, AI and reconstruction](01-technologies.svg)

[Edit in Excalidraw](01-technologies.excalidraw)

## 2 · From scene to image

![Workflow: Zbuild project, Three.js view, export, local Cycles, results and AI retouching](02-pipeline.svg)

[Edit in Excalidraw](02-pipeline.excalidraw)

## 3 · The ingredients of realism

![Realism ingredients: geometry, materials, lighting, camera, objects and rendering](03-realism.svg)

[Edit in Excalidraw](03-realism.excalidraw)

## 4 · MVP experiments

![Experiment sequence: Three.js, web path tracing, local Cycles, AI and pilot integrations](04-mvp.svg)

[Edit in Excalidraw](04-mvp.excalidraw)

## 5 · Utsubo neural rendering

![Neural rendering study: WebGPU reference images, training, inference and invalidation after design edits](05-neural-rendering.svg)

[Edit in Excalidraw](05-neural-rendering.excalidraw) · [Evidence, limitations and pilot criteria](utsubo-neural.md)

[Mermaid diagrams, explanations and sources](README.md) · [Detailed comparison](../rendering-options.md)
