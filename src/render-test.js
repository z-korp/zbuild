import { cameraImageSize } from "./camera-model.js";
import { pointInRoom } from "./surface-materials.js";
import { projectExport, uid, findRooms } from "./model.js";
import { cloneRenderScene, renderCamera, interiorCamera, planRenderCamera, prepareArchitecture, applyRenderLighting, renderPresets, probeWebGPU } from "./render-test-scene.js";
import { prepareRenderTextures } from "./render-textures.js";

let cleanup = Promise.resolve();
const clock = () => performance.now();
const nextPaint = () => new Promise((resolve) => setTimeout(resolve, 0));

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function openRenderTest(view) {
  if (document.querySelector("#render-test-dialog")) return;
  if (view.failed) throw new Error("The 3D view is unavailable.");
  const rooms = findRooms(view.store.project.walls);
  const dialog = document.createElement("dialog");
  dialog.id = "render-test-dialog";
  dialog.className = "render67-dialog render-test-dialog";
  dialog.setAttribute("aria-labelledby", "render-test-title");
  dialog.innerHTML = `<header class="render67-header"><div><span class="dialog-eyebrow">WEBGPU · PATH TRACING</span><h2 id="render-test-title">Render studio</h2></div><button class="icon-button" data-close aria-label="Close render studio">✕</button></header>
    <p class="render-test-intro">Natural light, soft shadows and reflections. The image becomes cleaner as more samples are calculated.</p>
    <div class="render67-toolbar">
      <label>Lighting <select data-light>${Object.entries(renderPresets).map(([key, preset]) => `<option value="${key}">${preset.name}</option>`).join("")}</select></label>
      <label>Camera <select data-camera>${view.store.project.renderCamera ? '<option value="saved">Plan camera</option>' : ""}<option value="perspective">Perspective overview</option><option value="current">Current editor view</option>${rooms.map((_, index) => `<option value="${index}">Interior · Room ${String(index + 1).padStart(2, "0")}</option>`).join("")}</select></label>
      <label data-angle-label hidden>Position <select data-angle><option value="0.785398">South-east</option><option value="2.356194">South-west</option><option value="3.926991">North-west</option><option value="5.497787">North-east</option></select></label>
      <label>Quality <select data-quality><option value="32">Preview · 32 samples</option><option value="256">Presentation · 256 samples</option><option value="1024">Fine · 1,024 samples</option></select></label>
      <label>Image size <select data-size><option value="960">960 × 720</option><option value="1280">1280 × 960</option><option value="1920">1920 × 1440</option></select></label>
      <label>Exposure <select data-exposure>${Array.from({ length: 17 }, (_, index) => index / 2 - 3).map((ev) => `<option value="${ev}">${ev > 0 ? "+" : ""}${ev} EV</option>`).join("")}</select></label><small class="render-exposure-help">Adjust brightness after rendering without tracing again.</small>
    </div>
    <div class="render-test-actions"><button class="primary-button" data-run>Render image</button><button class="text-button" data-stop disabled>Stop</button><span class="render-test-status" role="status" aria-live="polite">Preparing the scene…</span></div>
    <progress data-progress max="100" value="0" aria-label="Render progress"></progress>
    <div class="render-test-results"><section class="render-test-card" data-backend="webgpu"><header><h3>WebGPU path tracing</h3><span data-time></span></header><div class="render-test-image"><canvas hidden aria-label="Progressive WebGPU render"></canvas><img alt="Path-traced render of the project" hidden/><p data-message>Preparing the scene…</p></div><div class="render-test-actions"><button class="secondary-button" data-save disabled>Download PNG</button><button class="text-button" data-report disabled>Download settings</button></div></section></div>
    <p class="render67-note">Enable room ceilings in the plan camera settings for interior renders. Automatic interior views also add ceilings at the lowest boundary wall height. Use full-height walls. Close this panel to edit your project or reposition the overview. More samples reduce noise; fine renders can take several minutes.</p>`;
  document.body.append(dialog);
  const $ = (selector) => dialog.querySelector(selector);
  const run = $("[data-run]"), stop = $("[data-stop]"), status = $(".render-test-status"), progress = $("[data-progress]");
  const card = $("[data-backend]"), message = $("[data-message]"), img = $("img"), save = $("[data-save]"), exportReport = $("[data-report]");
  const controls = [...dialog.querySelectorAll("select")];
  const exposure = $("[data-exposure]");
  let closed = false, running = false, grading = false, exposureEdited = false, abort, report, retained, cancelGrade;
  function releaseImage() {
    const previous = retained;
    retained = null;
    previous?.detach?.();
    previous?.renderer.dispose();
    previous?.snapshot.dispose();
  }
  function cancel() { abort?.abort(); }
  dialog.addEventListener("close", () => { closed = true; cancel(); cancelGrade?.(); releaseImage(); dialog.remove(); }, { once: true });
  $("[data-close]").onclick = () => dialog.close();
  stop.onclick = cancel;
  exportReport.onclick = () => download(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }), `zbuild-webgpu-${report.id}.json`);

  function displayImage(result) {
    const { width, height } = result;
    const output = document.createElement("canvas");
    output.width = width; output.height = height;
    const context = output.getContext("2d");
    context.putImageData(new ImageData(new Uint8ClampedArray(result.data), width, height), 0, 0);
    const fontSize = Math.max(10, Math.round(width / 110));
    context.fillStyle = "#fcfdf9ee";
    context.fillRect(0, height - fontSize * 2.8, width, fontSize * 2.8);
    context.font = `${fontSize}px sans-serif`; context.fillStyle = "#52634a";
    context.fillText("Zbuild · WebGPU path tracing · 3D: Amazon.com / ABO · GLB: CodePawl · CC BY 4.0", fontSize, height - fontSize);
    const image = output.toDataURL("image/png");
    img.src = image; img.hidden = false; $("canvas").hidden = true; message.hidden = true;
    save.onclick = () => { const link = document.createElement("a"); link.href = image; link.download = `zbuild-webgpu-${report.id}.png`; link.click(); };
  }

  async function adjustExposure() {
    if (!retained || running || grading || closed) return;
    const ev = Number(exposure.value);
    if (ev === report.settings.camera.exposureCompensation) return;
    const active = retained;
    grading = true;
    run.disabled = save.disabled = exportReport.disabled = true;
    controls.forEach((control) => { control.disabled = true; });
    status.textContent = "Adjusting exposure…";
    try {
      const result = await new Promise((resolve, reject) => {
        let offPixels, offError, timeout;
        const finish = (error, pixels) => {
          clearTimeout(timeout);
          offPixels?.(); offError?.(); cancelGrade = null;
          error ? reject(error) : resolve(pixels);
        };
        offPixels = active.renderer.on("pixels", (pixels) => finish(null, pixels));
        offError = active.renderer.on("error", (error) => finish(error));
        cancelGrade = () => finish(new DOMException("Render studio closed", "AbortError"));
        timeout = setTimeout(() => finish(new Error("The graphics device did not finish the exposure adjustment.")), 30000);
        try { active.renderer.setSettings({ camera: { exposureCompensation: ev } }); }
        catch (error) { finish(error); }
      });
      if (closed || retained !== active) return;
      report.settings.camera.exposureCompensation = ev;
      report.exposureAdjustedAt = new Date().toISOString();
      displayImage(result);
      status.textContent = `Exposure updated · ${ev > 0 ? "+" : ""}${ev} EV · No retracing needed`;
    } catch (error) {
      if (!closed) {
        exposure.value = String(report.settings.camera.exposureCompensation);
        releaseImage();
        status.textContent = `Exposure could not update. Render again to retry. ${error.message}`;
      }
    } finally {
      grading = false;
      if (!closed) {
        run.disabled = save.disabled = exportReport.disabled = false;
        controls.forEach((control) => { control.disabled = false; });
      }
    }
  }

  async function render() {
    if (closed || running || grading) return;
    releaseImage();
    running = true;
    abort = new AbortController();
    const { signal } = abort;
    run.disabled = save.disabled = exportReport.disabled = true;
    controls.forEach((control) => { control.disabled = true; });
    stop.disabled = false;
    img.hidden = true; img.removeAttribute("src");
    save.onclick = null;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "Progressive WebGPU render");
    canvas.hidden = true;
    $("canvas").replaceWith(canvas);
    message.hidden = false;
    message.textContent = status.textContent = "Checking WebGPU…";
    progress.value = 0;
    $("[data-time]").textContent = "";
    card.dataset.status = "preparing";
    let snapshot, renderer, detach, keepImage = false;
    const previous = cleanup;
    let release;
    cleanup = new Promise((resolve) => { release = resolve; });
    try {
      await previous;
      signal.throwIfAborted();
      const capability = await probeWebGPU();
      signal.throwIfAborted();
      if (!capability.available) throw new Error(capability.reason);
      const room = rooms[Number.parseInt($("[data-camera]").value, 10)];
      const shot = $("[data-camera]").value === "saved" ? view.store.project.renderCamera : null;
      const ceilings = !!room || !!shot?.ceiling;
      if (ceilings && view.state.cutaway) throw new Error("Turn off Cutaway in the editor before rendering an interior.");
      status.textContent = message.textContent = "Loading textures and furniture…";
      await Promise.all([view.surfaces?.settled(), ...[...view.assets.entries.values()].filter((entry) => entry.refs > 0).map((entry) => entry.promise)]);
      signal.throwIfAborted();
      if (view.surfaces?.summary().error || view.assetSummary().error)
        throw new Error("Some textures or furniture could not load. Retry them in the editor before rendering.");
      const project = projectExport(view.store.project);
      snapshot = cloneRenderScene(view.scene);
      const { width, height } = cameraImageSize(shot?.frame || "4:3", Number($("[data-size]").value));
      const camera = shot ? planRenderCamera(shot, width / height) : room ? interiorCamera(room, width, height, Number($("[data-angle]").value))
        : renderCamera(view.camera, width, height, { perspective: $("[data-camera]").value === "perspective", target: view.controls.target });
      prepareArchitecture(snapshot.scene, view.store.project, rooms, ceilings);
      const environment = applyRenderLighting(snapshot.scene, $("[data-light]").value, view.controls.target);
      status.textContent = message.textContent = "Preparing materials for path tracing…";
      await prepareRenderTextures(snapshot, signal);
      signal.throwIfAborted();
      const { GpuRenderer, attachCanvas } = await import("@tinypoly/gpu-renderer");
      signal.throwIfAborted();
      const settings = {
        samples: Number($("[data-quality]").value), renderScale: 1, toneMapping: "agx", exposure: 1,
        background: { mode: room || shot ? "environment" : "color", color: "#e9e9e6" },
        globalIllumination: { bounces: 12, clamp: 10, russianRoulette: true, rouletteStart: 3, portals: true, lightTree: true, denoise: true },
        shadows: { enabled: true, softness: 0.8 },
        camera: { autoExposure: true, exposureCompensation: Number($("[data-exposure]").value), whiteBalance: 6500, contrast: 0.65 },
        lens: { chromaticAberration: 0, distortion: 0 },
        bloom: { enabled: true, intensity: 0.015, radius: 0.3 }, glare: { enabled: false },
        atmosphere: { enabled: false }, fog: { enabled: false }, depthOfField: { enabled: false }, grain: 0, vignette: 0,
      };
      const denoiser = { algorithm: "oidn", strength: 1 };
      renderer = new GpuRenderer({ width, height, pixelRatio: 1, scene: snapshot.scene, camera, settings, environment, denoiser });
      signal.addEventListener("abort", () => renderer?.cancel(), { once: true });
      detach = attachCanvas(renderer, canvas);
      report = {
        id: uid(), createdAt: new Date().toISOString(), backend: "webgpu", algorithm: "path-tracing",
        renderer: "@tinypoly/gpu-renderer 0.4.0", settings: { width, height, ...settings }, environment,
        denoiser: { requested: "oidn", fallback: "svgf", execution: "webgpu" },
        project, camera: camera.toJSON(), webgpu: capability,
        view: { camera: $("[data-camera]").selectedOptions[0].textContent, position: room ? $("[data-angle]").selectedOptions[0].textContent : null, cutaway: view.state.cutaway, furniture: view.state.furniture, renderCeilings: ceilings },
        timing: "Elapsed path-tracer setup, scene upload, tracing, denoising and PNG capture. Excludes module loading, asset loading and texture conversion. Not GPU-only timing.", results: [],
      };
      const start = clock();
      let lastStatus = 0;
      renderer.on("start", () => {
        canvas.hidden = false; message.hidden = true;
        card.dataset.status = "rendering";
        status.textContent = "Tracing light paths…";
      });
      renderer.on("sample", ({ samples, target }) => {
        progress.value = samples / target * 100;
        if (clock() - lastStatus > 250 || samples === target) {
          lastStatus = clock();
          status.textContent = `${samples.toLocaleString("en-GB")} / ${target.toLocaleString("en-GB")} samples · ${Math.round((clock() - start) / 1000)} s${samples === target ? " · Denoising…" : ""}`;
        }
      });
      status.textContent = message.textContent = "Building the scene and compiling shaders…";
      await nextPaint();
      signal.throwIfAborted();
      const result = await renderer.render();
      signal.throwIfAborted();
      displayImage(result);
      const elapsed = Math.round(clock() - start);
      report.results.push({ backend: "webgpu", status: "rendered", timeToImageMs: elapsed, samples: settings.samples, width, height });
      card.dataset.status = "rendered";
      $("[data-time]").textContent = `${(elapsed / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })} s · ${width} × ${height}`;
      status.textContent = `Image ready · ${settings.samples.toLocaleString("en-GB")} samples · ${renderPresets[$("[data-light]").value].name}`;
      progress.value = 100;
      save.disabled = exportReport.disabled = false;
      retained = { renderer, snapshot, detach };
      keepImage = true;
    } catch (error) {
      if (!closed) {
        const cancelled = signal.aborted;
        card.dataset.status = cancelled ? "cancelled" : "unavailable";
        status.textContent = message.textContent = cancelled ? "Render stopped. Adjust the settings and render again." : error.message;
        canvas.hidden = true; message.hidden = false;
      }
    } finally {
      if (!keepImage) {
        detach?.();
        renderer?.dispose();
        snapshot?.dispose();
      }
      release();
      running = false;
      if (!closed) {
        run.disabled = false; stop.disabled = true;
        controls.forEach((control) => { control.disabled = false; });
      }
    }
  }
  run.onclick = render;
  function updateSizes() {
    const frame = $("[data-camera]").value === "saved" ? view.store.project.renderCamera.frame : "4:3";
    for (const option of $("[data-size]").options) {
      const { width, height } = cameraImageSize(frame, Number(option.value));
      option.textContent = `${width} × ${height}`;
    }
  }
  function updateSuggestedExposure() {
    if (exposureEdited) return;
    const cameraChoice = $("[data-camera]").value;
    const shot = cameraChoice === "saved" ? view.store.project.renderCamera : null;
    const interior = !!rooms[Number.parseInt(cameraChoice, 10)] || (shot && rooms.some((room) => pointInRoom(shot.position, room)));
    exposure.value = interior ? "3" : "0";
  }
  updateSizes();
  updateSuggestedExposure();
  for (const control of controls) control.onchange = () => {
    if (control === exposure) {
      exposureEdited = true;
      if (retained) return adjustExposure();
    } else {
      updateSizes();
      updateSuggestedExposure();
      // A different camera/light/sample selection needs a new image. Do not let
      // a brightness change relabel the old image with those pending settings.
      releaseImage();
    }
    $("[data-angle-label]").hidden = !rooms[Number.parseInt($("[data-camera]").value, 10)];
    status.textContent = "Settings changed. Render again to update the image.";
  };
  dialog.showModal();
  status.textContent = message.textContent = "Choose a camera and lighting, then render your image.";
  const capability = await probeWebGPU();
  if (!closed && !capability.available) {
    status.textContent = message.textContent = capability.reason;
    run.disabled = true;
    card.dataset.status = "unavailable";
  }
}
