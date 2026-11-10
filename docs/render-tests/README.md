# Native WebGPU path-tracing test

**10 November 2026 · Orca embedded browser on the development Mac · Apple / metal-3.** This is an actual render of the Pine House sample, using a camera placed on the plan. The final-render pipeline is WebGPU only.

| View | Resolution | Samples | Time to image | Report |
| --- | --- | --- | --- | --- |
| Plan camera · daylight · +1 EV | 960 × 540 | 32 | 115.5 s | [JSON](pine-house-plan-camera.json) |

![Native WebGPU render from the saved plan camera](pine-house-plan-camera-webgpu.png)

The camera position is (5.1, 6.6), target (2, 1.6), eye and target height 1.55 m, vertical field of view 52°, frame 16:9. A render-only ceiling blocks the sky above the room. The camera is preserved in the JSON project and report. The image retains the current sample's dark concrete and wooden furniture; it is not a fully styled client interior.

Time includes path-tracer setup, geometry preparation, scene upload, tracing, GPU denoising and PNG capture. It excludes module/asset loading and compressed texture conversion. This is one observation, not a GPU-only benchmark or a promise for other devices. The 32-sample image is a preview; denoising can soften detail.

## Verification

- 52 automated tests pass, including resource ownership, camera framing, WebGPU availability, render-only ceilings/glass, plan camera validation, projection, export/persistence and Undo/Redo.
- Browser checks cover two-click camera placement, target dragging, undo/redo, deletion/restore, rejected invalid height and matching 16:9 / 3:4 preview aspects. The saved plan camera was used for the final image above.
- Final rendering requested only WebGPU and 2D canvas contexts; no WebGL context was requested by the render path. The saved camera was unchanged.
- A completed interior was also checked from the production build, including local HDRI, bundled denoiser weights and shader assets.
- Missing WebGPU and an actual HTTP LAN origin block rendering explicitly, with no image or fallback.
- Stop during preparation and during active tracing, close during preparation and reopen completed without uncaught errors.
- A browser GPU regression test checks compressed texture orientation, UV transforms, sRGB/data colour spaces and both flipY states against the original rendered texture. All four cases match within one byte per channel.

No rendering errors or OIDN fallback warnings were reported. The upstream serializer emits a Three.js material-property deprecation warning with r187; it did not prevent rendering.

To rerun the GPU texture check with Vite serving this repository, evaluate in the browser console:

```js
await (await import('/tests/browser/render-textures.browser.js')).verifyTextureDecode()
```

Open **WebGPU render**, choose **Plan camera** and settings, and click **Render image**. See [implementation and quality limits](../rendering/webgpu.md).

## Interior exposure correction

The renderer's automatic meter limits exposure to protect the brightest image regions. For interior views this produced dark rooms, even with several windows. Interior cameras now start at +3 EV; overview cameras keep 0 EV. The control supports −3 to +5 EV in 0.5-stop increments.

A completed room render was checked at 0, +2 and +3 EV using the same GPU accumulation. Updating to +2 EV took 917 ms, preserved the render ID, sample count and original render time, updated the PNG and JSON exposure together, and did not modify the saved project. Returning to 0 EV reproduced the original PNG exactly. Closing during another exposure adjustment released the retained GPU device without uncaught errors. Brighter exposure can reduce detail in very bright windows; lower the control to balance the image.
