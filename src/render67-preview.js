import { Renderer67, VERSION, createEnvironmentMap } from "@codepawlhq/67js";
import { parseGltf, ktx2WorkerConfigFor } from "@codepawlhq/67js/addons/gltf";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { assetURL } from "./abo-catalog.js";
import { fetchAsset } from "./furniture-assets.js";
import { collect67Scene, place67Asset, camera67 } from "./render67-scene.js";

const lighting = {
  soft: {
    lightDirection: [-0.4, 0.85, 0.35],
    keyColor: [3, 2.9, 2.7],
    keyIntensity: 0.8,
    fillIntensity: 0,
    ambientIntensity: 0.8,
  },
  sun: {
    lightDirection: [-0.6, 0.7, 0.35],
    keyColor: [3, 2.9, 2.7],
    keyIntensity: 1.8,
    fillIntensity: 0,
    ambientIntensity: 0.5,
  },
};

export async function open67Preview(scene) {
  if (document.querySelector("#render67-dialog")) return;
  if (scene.failed) throw new Error("The 3D view is unavailable.");
  await scene.surfaces?.settled();
  if (scene.surfaces?.summary().error)
    throw new Error(
      "Some textures are unavailable. Reload the page before opening this preview.",
    );
  const snapshot = collect67Scene([scene.model, scene.furnitureLayer]);
  if (!snapshot.parts.length && !snapshot.assets.length)
    throw new Error("Add walls or furniture to create a preview.");
  const dialog = document.createElement("dialog");
  dialog.id = "render67-dialog";
  dialog.className = "render67-dialog";
  dialog.setAttribute("aria-labelledby", "render67-title");
  dialog.innerHTML = `<header class="render67-header"><div><span class="dialog-eyebrow">LOCAL RENDER · EXPERIMENTAL</span><h2 id="render67-title">A different view of your space.</h2></div><button class="icon-button" data-close aria-label="Close preview">✕</button></header><div class="render67-toolbar"><span>67.js <small data-version></small></span><label>Lighting <select data-light aria-label="Lighting preset"><option value="soft">Soft</option><option value="sun">Sunny</option></select></label><button class="text-button" data-reset disabled>Reset view</button><button class="primary-button" data-export disabled>Export PNG</button></div><div class="render67-stage"><canvas aria-label="67.js preview: drag to orbit, scroll to zoom" tabindex="0"></canvas><div class="render67-message" role="status" aria-live="polite">Preparing the scene…</div></div><footer><span data-stats></span><span>Drag to explore · Esc to close</span></footer><p class="render67-note">Snapshot of the project when opened. This preview uses its own lighting; edit the project in the studio. <a href="https://github.com/codepawl/67.js" target="_blank" rel="noreferrer">67.js</a> · <a href="/renderers/67js-LICENSE.txt" target="_blank">MIT</a> · Objects : Amazon.com / ABO, CodePawl, CC BY 4.0.</p>`;
  document.body.append(dialog);
  const canvas = dialog.querySelector("canvas"),
    message = dialog.querySelector(".render67-message");
  const select = dialog.querySelector("[data-light]"),
    reset = dialog.querySelector("[data-reset]"),
    save = dialog.querySelector("[data-export]");
  dialog.querySelector("[data-version]").textContent = VERSION;
  const abort = new AbortController(),
    imported = new Map();
  let renderer,
    controls,
    observer,
    ktx2,
    closed = false;
  function dispose() {
    closed = true;
    abort.abort();
    observer?.disconnect();
    controls?.dispose();
    renderer?.dispose();
    renderer = null;
    imported.forEach((asset) => asset.dispose());
    imported.clear();
    canvas
      .getContext("webgl2")
      ?.getExtension("WEBGL_lose_context")
      ?.loseContext();
    dialog.remove();
  }
  dialog.addEventListener("close", dispose, { once: true });
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.showModal();
  try {
    const context = canvas.getContext("webgl2", {
      antialias: true,
      alpha: true,
      premultipliedAlpha: true,
      powerPreference: "high-performance",
    });
    if (!context) throw new Error("This preview requires WebGL2.");
    ktx2 = new KTX2Loader()
      .setTranscoderPath("/decoders/basis/")
      .setWorkerLimit(2);
    ktx2.workerConfig = ktx2WorkerConfigFor(context);
    const queue = [...new Set(snapshot.assets.map((asset) => asset.id))];
    const total = queue.length;
    const tasks = await Promise.allSettled(
      Array.from({ length: Math.min(3, total) }, async () => {
        while (queue.length && !closed) {
          const id = queue.shift();
          const { data } = await fetchAsset(assetURL(id));
          if (closed) return;
          const asset = await parseGltf(data, {
            decoders: { ktx2 },
            signal: abort.signal,
          });
          if (closed) {
            asset.dispose();
            return;
          }
          imported.set(id, asset);
          message.textContent = `Preparing objects · ${imported.size} / ${total}`;
        }
      }),
    );
    ktx2.dispose();
    ktx2 = null;
    if (closed) return;
    const failure = tasks.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    const parts = [...snapshot.parts];
    for (const asset of snapshot.assets)
      parts.push(...place67Asset(imported.get(asset.id).parts, asset.matrix));
    const radiance = new Float32Array(32 * 16 * 3);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 32; x++)
        radiance.fill(
          0.45 + 0.35 * (1 - y / 15),
          (y * 32 + x) * 3,
          (y * 32 + x + 1) * 3,
        );
    }
    const map = createEnvironmentMap({ width: 32, height: 16, data: radiance });
    renderer = new Renderer67(canvas, parts, {
      ground: false,
      hdr: true,
      transparent: true,
      samples: 4,
      pixelRatio: Math.min(devicePixelRatio, 1.5),
      memoryBudgetMiB: 256,
      environment: { ...lighting.soft, map },
    });
    const camera = scene.camera.clone();
    controls = new OrbitControls(camera, canvas);
    controls.target.copy(scene.controls.target);
    controls.minZoom = 0.25;
    controls.maxZoom = 7;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.update();
    controls.saveState();
    function draw() {
      if (closed || !renderer) return;
      renderer.render({
        ...camera67(camera, controls.target),
        environment: { ...lighting[select.value], map },
        exposure: 1,
      });
    }
    controls.addEventListener("change", draw);
    select.onchange = draw;
    reset.disabled = false;
    reset.onclick = () => {
      controls.reset();
      draw();
    };
    observer = new ResizeObserver(() => {
      if (closed) return;
      const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
      camera.left = -camera.top * aspect;
      camera.right = camera.top * aspect;
      camera.updateProjectionMatrix();
      renderer.resize();
      draw();
    });
    observer.observe(canvas);
    renderer.resize();
    draw();
    message.hidden = true;
    const warnings = [...imported.values()].flatMap(
      (asset) => asset.warnings || [],
    );
    dialog.querySelector("[data-stats]").textContent =
      `${renderer.triangles.toLocaleString("en-GB")} triangles · ${Math.round(renderer.memoryPlan.estimatedBytes / 1048576)} MiB estimated${warnings.length ? ` · ${warnings.length} material adaptation(s)` : ""}`;
    if (warnings.length) {
      const detail = document.createElement("details");
      detail.className = "render67-warnings";
      const summary = document.createElement("summary");
      summary.textContent = "Adaptation details";
      detail.append(summary);
      const text = document.createElement("p");
      text.textContent = warnings
        .map((w) => (typeof w === "string" ? w : JSON.stringify(w)))
        .join("\n");
      detail.append(text);
      dialog.append(detail);
    }
    save.disabled = false;
    save.onclick = () => {
      draw();
      const output = document.createElement("canvas");
      output.width = canvas.width;
      output.height = canvas.height;
      const ctx = output.getContext("2d");
      ctx.fillStyle = "#f0f2eb";
      ctx.fillRect(0, 0, output.width, output.height);
      ctx.drawImage(canvas, 0, 0);
      const size = Math.max(10, Math.round(output.width / 110));
      ctx.fillStyle = "#fcfdf9ed";
      ctx.fillRect(0, output.height - size * 3, output.width, size * 3);
      ctx.font = `${size}px sans-serif`;
      ctx.fillStyle = "#52634a";
      ctx.fillText(
        "67.js · 3D : Amazon.com / ABO · GLB : CodePawl · CC BY 4.0",
        size,
        output.height - size,
      );
      const link = document.createElement("a");
      link.download = "zbuild-render-67js.png";
      link.href = output.toDataURL("image/png");
      link.click();
    };
  } catch (error) {
    if (closed) return;
    renderer?.dispose();
    renderer = null;
    ktx2?.dispose();
    ktx2 = null;
    imported.forEach((asset) => asset.dispose());
    imported.clear();
    message.textContent = `Preview unavailable : ${error.message}`;
    message.classList.add("asset-error");
  }
}
