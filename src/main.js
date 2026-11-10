import { cameraFrames } from "./camera-model.js";
import {
  surfaceMaterials,
  floorFinish,
  wallFinish,
} from "./surface-materials.js";
import "./style.css";
import {
  catalog,
  distance,
  emptyProject,
  demoProject,
  findRooms,
  format,
  ProjectStore,
  projectExport,
  validateProject,
} from "./model.js";
import { icon } from "./icons.js";
import { PlanView } from "./plan-view.js";
import { SceneView } from "./scene-view.js";
import {
  ABO_SOURCE,
  aboCatalog,
  searchAssets,
  thumbnailURL,
} from "./abo-catalog.js";

const store = new ProjectStore();
const state = {
  tool: "select",
  view: "split",
  selected: null,
  grid: true,
  snap: true,
  dimensions: true,
  furniture: true,
  cutaway: false,
  thickness: 0.2,
  height: 2.7,
  space: false,
};
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const tools = [
  ["select", "cursor", "Select", "V"],
  ["wall", "wall", "Wall", "M"],
  ["room", "room", "Room", "P"],
  ["door", "door", "Door", "D"],
  ["window", "window", "Window", "F"],
  ["hand", "hand", "Pan", "H"],
  ["camera", "camera", "Camera", "C"],
];
const toolHints = {
  select: "Select an element to edit it",
  wall: "Click to draw · Shift for right angles · Esc to finish",
  room: "Click two opposite corners to draw a room",
  door: "Click a wall to add a door",
  window: "Click a wall to add a window",
  hand: "Drag to pan · Scroll to zoom",
  camera: "Click to place the camera, then click where it should look",
};
document.querySelector("#app").innerHTML = `
  <header class="topbar">
    <a class="brand" href="#" aria-label="Zbuild studio home"><span class="brand-mark"><svg viewBox="0 0 32 32" fill="none"><path d="M7 22V10l9-5 9 5v12l-9 5-9-5Z" stroke="currentColor" stroke-width="1.6"/><path d="m7 10 9 5 9-5m-9 5v12M11 12l10 8m0-8-10 8" stroke="currentColor" stroke-width="1.6"/></svg></span><span>zbuild<span class="brand-dot">.</span></span><span class="beta">STUDIO</span></a>
    <div class="project-breadcrumb"><span class="breadcrumb-home">My projects</span>${icon("chevron", 12)}<input id="project-name" aria-label="Project name" maxlength="100" spellcheck="false"/><span class="save-state" id="save-state" title="Saved in this browser"><span></span>Saved</span></div>
    <div class="top-actions"><button class="icon-button mobile-project" id="toggle-project" title="Show project" aria-label="Show project">${icon("layers")}</button><button class="text-button" id="new-project">${icon("plus", 16)}<span>New</span></button><button class="icon-button" id="import-project" title="Open a JSON project" aria-label="Open a JSON project">${icon("import")}</button><div class="export-wrap"><button class="primary-button" id="export-menu-button" aria-expanded="false">${icon("export", 16)}<span>Export</span>${icon("down", 13)}</button><div id="export-menu" class="popover" hidden><button data-export="json">${icon("folder")}Editable project <small>.json</small></button><button data-export="svg">${icon("plan")}Vector plan <small>.svg</small></button><button data-export="png">${icon("cube")}3D model image <small>.png</small></button></div></div><button class="avatar" id="help-button" aria-label="Help and shortcuts" title="Help and shortcuts">${icon("help", 19)}</button></div>
  </header>
  <div class="app-body">
    <aside class="sidebar" id="sidebar">
      <div class="sidebar-tabs"><button class="active" data-sidebar="project">Project</button><button data-sidebar="library">Library</button></div>
      <div id="project-panel" class="sidebar-panel">
        <div class="section-eyebrow">PROJECT EXPLORER</div>
        <div class="project-root">${icon("folder", 17)}<span id="sidebar-name"></span></div>
        <button class="floor-item active" id="floor-select"><span class="floor-icon">${icon("layers", 17)}</span><span>Ground floor<small>Level 0 · ± 0.00 m</small></span><span class="floor-dot"></span></button>
        <div class="sidebar-section"><div class="section-heading"><span>LAYERS</span><span class="tiny-count">03</span></div>
          <label class="layer"><span class="layer-dot walls-dot"></span><span>Walls & openings</span><span id="wall-count" class="layer-count">7</span>${icon("eye", 15)}</label>
          <button class="layer" data-toggle="dimensions" aria-pressed="true"><span class="layer-dot dimensions-dot"></span><span>Dimensions</span>${icon("eye", 15)}</button>
          <button class="layer" data-toggle="furniture" aria-pressed="true"><span class="layer-dot furniture-dot"></span><span>Furniture</span>${icon("eye", 15)}</button>
        </div>
        <div class="sidebar-section"><div class="section-heading"><span>ELEMENTS</span><span id="element-count" class="tiny-count"></span></div><div id="element-list" class="element-list"></div></div>
        <div class="sidebar-bottom"><div class="studio-illustration"><svg viewBox="0 0 160 72" fill="none"><path d="m24 53 52-28 60 24-53 22-59-18Z" fill="#e4e8dc"/><path d="M37 46V24l39-20 46 20v24L83 65 37 46Z" stroke="#91a18c"/><path d="m37 24 46 18 39-18M83 42v23M76 4v25l46 19M60 34V20l12-6v25M92 38V25l14-7v26" stroke="#91a18c"/><path d="m37 46 39-17 46 19" stroke="#91a18c" stroke-dasharray="3 3"/></svg></div><strong>Every space starts with a line.</strong><p>Draw your plan.<br>See it in 3D.</p><button id="load-demo" class="demo-button">Open the sample project ${icon("arrow", 14)}</button></div>
      </div>
      <div id="library-panel" class="sidebar-panel" hidden>
        <div class="section-eyebrow">AMAZON BERKELEY OBJECTS</div>
        <p class="library-intro">${format(Object.keys(aboCatalog).length, 0)} objects at real scale. Choose a model, then place it on the plan.</p>
        <div class="library-filters"><input id="library-search" type="search" placeholder="Sofa, Rivet, lamp…" aria-label="Search objects"/><select id="library-category" aria-label="Object category"><option value="featured">Featured · available locally</option><option value="all">All objects</option>${[
          ...new Map(
            Object.values(aboCatalog).map((item) => [
              item.group,
              item.groupName,
            ]),
          ),
        ]
          .sort((a, b) => a[1].localeCompare(b[1]))
          .map(([key, name]) => `<option value="${key}">${name}</option>`)
          .join(
            "",
          )}<option value="basics">Starter objects</option></select></div>
        <div class="catalog-summary"><span id="library-count"></span><span id="library-load-status" role="status" aria-live="polite"></span></div>
        <div id="asset-catalog" class="catalog"></div><button id="library-more" class="secondary-button" hidden>Show more</button>
        <p class="library-note">Models download on demand and are cached in this browser when storage is available.</p>
        <p class="asset-credits">Models & images: Amazon.com · ABO<br>GLB adaptation: CodePawl<br><a href="${ABO_SOURCE}" target="_blank" rel="noreferrer">Source</a> · <a href="/abo/LICENSE-CC-BY-4.0.txt" target="_blank">CC BY 4.0</a></p>
      </div>
      <div class="sidebar-footer"><span class="local-dot"></span>Local workspace<span>v0.1</span></div>
    </aside>
    <main class="editor">
      <div class="editor-toolbar"><div class="drawing-tools" role="toolbar" aria-label="Drawing tools">${tools.map(([key, glyph, label, shortcut], i) => `${i === 3 || i === 5 ? '<span class="tool-separator"></span>' : ""}<button class="tool ${key === "select" ? "active" : ""}" data-tool="${key}" title="${label} (${shortcut})" aria-label="${label}" aria-pressed="${key === "select"}">${icon(glyph, 19)}<span>${label}</span><kbd>${shortcut}</kbd></button>`).join("")}</div><div class="history-tools"><button id="undo" class="icon-button" title="Undo (⌘/Ctrl Z)" aria-label="Undo" disabled>${icon("undo")}</button><button id="redo" class="icon-button" title="Redo (⌘/Ctrl Shift Z)" aria-label="Redo" disabled>${icon("redo")}</button><span class="tool-separator"></span><button id="toggle-inspector" class="icon-button" title="Properties" aria-label="Show properties">${icon("ruler")}</button></div></div>
      <div class="workspace-toolbar"><div class="level-label"><span class="level-marker"></span>Ground floor <span class="level-label-detail">/ Design</span></div><div class="view-switch" role="group" aria-label="View mode"><button data-view="plan" aria-pressed="false">${icon("plan", 15)}<span>2D plan</span></button><button data-view="3d" aria-pressed="false">${icon("cube", 15)}<span>3D view</span></button><button data-view="split" class="active" aria-pressed="true">${icon("split", 15)}<span>Split view</span></button></div></div>
      <div class="viewport-area" data-view="split">
        <section class="plan-pane"><div class="pane-label"><span>01</span> FLOOR PLAN</div><div id="plan-view"></div><div class="north-arrow"><span>N</span><svg width="20" height="38" viewBox="0 0 20 38"><path d="M10 3 4 24l6-4 6 4Z" fill="#75816f"/><path d="M10 3v31" stroke="#75816f"/></svg></div><div class="plan-bottom"><div class="scale-indicator"><span>0</span><span>1 m</span><div></div></div><div class="zoom-controls"><button id="zoom-out" aria-label="Zoom out">${icon("minus", 14)}</button><span id="zoom-level">100 %</span><button id="zoom-in" aria-label="Zoom in">${icon("plus", 14)}</button><span class="zoom-separator"></span><button id="fit-plan" aria-label="Fit plan" title="Fit plan">${icon("fit", 15)}</button></div></div><div class="empty-plan" hidden><span>${icon("room", 35)}</span><h2>Your next space starts here.</h2><p>Choose the Wall or Room tool<br>and draw your first space.</p><button class="primary-button" id="start-drawing">${icon("wall", 16)}Draw a wall</button></div></section>
        <section class="scene-pane"><div class="pane-label"><span>02</span> 3D MODEL <i class="live-indicator"></i></div><div id="scene-view"></div><div class="scene-top-actions"><button class="cutaway-button" id="render-test" title="Render with WebGPU path tracing">${icon("cube", 15)}WebGPU render</button><button class="cutaway-button" data-toggle="cutaway" aria-pressed="false">${icon("layers", 15)}Cutaway</button><button class="icon-button" id="fit-scene" title="Fit model" aria-label="Fit model">${icon("fit", 16)}</button></div><div class="scene-bottom"><span>${icon("rotate", 13)}Drag to explore</span><span class="scene-orientation">AXONOMETRIC</span></div></section>
      </div>
      <div class="editor-status"><span id="tool-hint"><span class="status-dot"></span>Select an element to edit it</span><span id="coordinates">X 0.00 · Y 0.00</span><div class="status-toggles"><button data-toggle="snap" class="active" aria-pressed="true" title="Snap to grid (G)">${icon("magnet", 14)}<span>Snapping</span></button><button data-toggle="grid" class="active" aria-pressed="true" title="Show grid">${icon("grid", 14)}<span>Grid</span></button><span class="unit-badge">METRES</span></div></div>
    </main>
    <aside class="inspector" id="inspector"><div class="inspector-heading"><span>Properties</span><button class="icon-button" id="close-inspector" aria-label="Close properties">${icon("close", 15)}</button></div><div id="inspector-content"></div><div class="inspector-footer">${icon("check", 14)}Views update together in real time</div></aside>
  </div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>
  <input type="file" id="file-input" accept=".json,application/json" hidden/>
  <dialog id="dialog"><div id="dialog-content"></div></dialog>
`;

let toastTimer;
function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 3800);
}
function select(selection) {
  state.selected = selection;
  renderInspector();
  renderElements();
  plan.render();
  scene.rebuild();
}
function setTool(tool) {
  state.tool = tool;
  plan.cancel();
  if (!["select", "hand"].includes(tool) && state.view === "3d")
    setView("split");
  $$(".tool").forEach((button) => {
    const active = button.dataset.tool === tool;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active);
  });
  $$("[data-furniture]").forEach((button) =>
    button.classList.toggle(
      "active",
      tool === `furniture:${button.dataset.furniture}`,
    ),
  );
  $("#tool-hint").innerHTML =
    `<span class="status-dot"></span>${toolHints[tool] || "Click the plan to place the furniture"}`;
  $(".empty-plan").hidden = !!store.project.walls.length || tool !== "select";
  plan.render();
  renderInspector();
}
function setView(view) {
  state.view = view;
  $(".viewport-area").dataset.view = view;
  $$("[data-view]")
    .filter((el) => el.tagName === "BUTTON")
    .forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active);
    });
  requestAnimationFrame(() => {
    if (view !== "3d") plan.fit();
    if (view !== "plan") scene.fit();
  });
}
const plan = new PlanView($("#plan-view"), store, state, {
  select,
  tool: setTool,
  message: toast,
  camera: (shot) => {
    scene.setShot(shot);
    $(".scene-orientation").textContent = shot ? `CAMERA · ${shot.frame}` : "AXONOMETRIC";
    $(".scene-bottom > span:first-child").innerHTML = shot ? "Camera preview · edit on the plan" : `${icon("rotate", 13)}Drag to explore`;
  },
  zoom: (n) => {
    $("#zoom-level").textContent = `${n} %`;
    $(".scale-indicator").style.width = `${plan.scale}px`;
  },
  coordinates: (p) => {
    $("#coordinates").textContent = `X ${format(p.x)} · Y ${format(p.y)}`;
  },
});
const scene = new SceneView($("#scene-view"), store, state, {
  select,
  assets: () => queueMicrotask(updateAssetStatus),
  surfaces: () => queueMicrotask(updateSurfaceStatus),
});

let libraryLimit = 24;
function renderLibrary(reset = true) {
  if (reset) libraryLimit = 24;
  const query = $("#library-search").value,
    category = $("#library-category").value;
  const results =
    category === "basics"
      ? Object.entries(catalog).filter(
          ([key, item]) =>
            !key.startsWith("abo_") &&
            item.name.toLowerCase().includes(query.toLowerCase()),
        )
      : searchAssets(
          query,
          query.trim() && category === "featured" ? "all" : category,
        );
  $("#library-count").textContent =
    `${format(results.length, 0)} object${results.length === 1 ? "" : "s"}`;
  $("#asset-catalog").innerHTML =
    results
      .slice(0, libraryLimit)
      .map(
        ([key, item]) =>
          `<button data-furniture="${key}" class="${state.tool === `furniture:${key}` ? "active" : ""}" title="${escape(item.name)}" aria-label="Place ${escape(item.name)}">${item.assetId ? `<span class="asset-thumbnail"><img src="${thumbnailURL(item.assetId)}" alt="" loading="lazy"/><span class="asset-local">${item.bundled ? "LOCAL" : "3D"}</span></span>` : `<span class="catalog-icon">${icon(item.glyph || key, 30)}</span>`}<strong>${escape(item.name)}</strong><small>${format(item.w, 2)} × ${format(item.d, 2)} m</small></button>`,
      )
      .join("") ||
    '<p class="library-empty">No objects match your search.</p>';
  $("#library-more").hidden = results.length <= libraryLimit;
  $("#asset-catalog")
    .querySelectorAll("img")
    .forEach((img) =>
      img.addEventListener("error", () => {
        img.hidden = true;
        img.parentElement.classList.add("thumbnail-missing");
      }),
    );
}
function updateAssetStatus() {
  const counts = scene.assetSummary();
  $("#library-load-status").textContent = counts.loading
    ? `${counts.loading} loading…`
    : counts.error
      ? `${counts.error} unavailable`
      : counts.ready
        ? `${counts.ready} loaded`
        : "";
  const status =
    state.selected?.kind === "furniture"
      ? scene.furnitureStatus(state.selected.id)
      : null;
  const element = $("#selected-asset-status");
  if (element) {
    element.textContent =
      status?.assetStatus === "loading"
        ? "Loading 3D model…"
        : status?.assetStatus === "error"
          ? "Model unavailable. Check your connection and try again."
          : status?.assetStatus === "ready"
            ? status.cached
              ? "3D model loaded · local copy available"
              : "3D model loaded · cache unavailable"
            : "Placeholder model";
    element.classList.toggle("asset-error", status?.assetStatus === "error");
  }
  const retry = $("#retry-asset");
  if (retry) retry.hidden = status?.assetStatus !== "error";
}

function selectedObject() {
  if (!state.selected) return null;
  if (state.selected.kind === "camera") return store.project.renderCamera;
  if (state.selected.kind === "room")
    return findRooms(store.project.walls).find(
      (room) => room.id === state.selected.id,
    );
  if (state.selected.kind === "wall")
    return store.project.walls.find((w) => w.id === state.selected.id);
  if (state.selected.kind === "furniture")
    return store.project.furniture.find((f) => f.id === state.selected.id);
  return store.project.walls
    .find((w) => w.id === state.selected.wallId)
    ?.openings.find((o) => o.id === state.selected.id);
}
const field = (label, id, value, unit, min, max, step = 0.1) =>
  `<label class="property-field"><span>${label}</span><div><input id="${id}" type="number" value="${value}" min="${min}" max="${max}" step="${step}"/><span>${unit}</span></div></label>`;
function surfacePicker(finish, usage, title) {
  return `<div class="inspector-section surface-editor"><h3>${title}</h3><div class="surface-options">${Object.entries(
    surfaceMaterials,
  )
    .filter(([, item]) => item.uses.includes(usage))
    .map(
      ([key, item]) =>
        `<button data-surface="${key}" aria-pressed="${finish.material === key}" class="${finish.material === key ? "active" : ""}"><img src="${item.maps.color.path}" alt="" loading="lazy"/><span>${escape(item.name)}</span></button>`,
    )
    .join(
      "",
    )}</div><div class="field-row">${field("Pattern scale", "surface-scale", finish.scale, "×", 0.25, 4, 0.25)}${field("Orientation", "surface-rotation", finish.rotation, "°", -360, 360, 15)}</div><p class="field-help">At 1×: pattern size ${format(surfaceMaterials[finish.material].size[0], 2)} × ${format(surfaceMaterials[finish.material].size[1], 2)} m. Surface detail and roughness follow the material.</p><button id="apply-surface-all" class="secondary-button">Apply to all ${usage === "wall" ? "walls" : "floors"}</button><p class="surface-status" role="status" aria-live="polite"></p><p class="surface-credit">Powered by <a href="https://polyhaven.com" target="_blank" rel="noreferrer">Poly Haven</a> · <a href="/textures/ATTRIBUTION.md" target="_blank">CC0 textures</a></p></div>`;
}
function updateSurfaceStatus() {
  const status = scene.surfaces?.summary();
  document.querySelectorAll(".surface-status").forEach((el) => {
    el.textContent = status?.loading
      ? "Loading textures…"
      : status?.error
        ? "Some textures are unavailable: showing a fallback colour."
        : "";
  });
}
function selectedFinish() {
  const object = selectedObject();
  return state.selected?.kind === "wall" && object
    ? wallFinish(object)
    : floorFinish(
        store.project,
        state.selected?.kind === "room" ? object : null,
      );
}
function changeFinish(change, all = false) {
  const finish = { ...selectedFinish(), ...change };
  safeChange((project) => {
    if (state.selected?.kind === "wall") {
      const walls = all
        ? project.walls
        : project.walls.filter((w) => w.id === state.selected.id);
      walls.forEach((w) => {
        w.material = finish.material;
        w.materialScale = finish.scale;
        w.materialRotation = finish.rotation;
      });
    } else if (state.selected?.kind === "room" && !all) {
      project.roomFinishes ||= {};
      project.roomFinishes[state.selected.id] = finish;
    } else {
      project.floorFinish = finish;
      if (all) project.roomFinishes = {};
    }
  });
}
function renderInspector() {
  const selected = selectedObject(),
    rooms = findRooms(store.project.walls);
  const area = rooms.reduce((sum, room) => sum + room.area, 0);
  if (state.selected && !selected) state.selected = null;
  let content = "";
  if (selected && state.selected.kind === "camera") {
    content = `<div class="inspector-section"><div class="eyebrow">RENDER CAMERA</div><h3>Compose your view</h3><p class="field-help">Drag the orange camera and its target on the plan. The 3D preview shows the exact frame.</p><div class="field-row">${field("Position X", "camera-x", selected.position.x, "m", -500, 500)}${field("Position Y", "camera-y", selected.position.y, "m", -500, 500)}</div><div class="field-row">${field("Eye height", "camera-height", selected.height, "m", .2, 10, .05)}${field("Target height", "camera-target-height", selected.targetHeight, "m", .2, 10, .05)}</div>${field("Field of view", "camera-fov", selected.fov, "°", 20, 100, 1)}<label class="property-field"><span>Image frame</span><select id="camera-frame">${Object.keys(cameraFrames).map((frame) => `<option ${selected.frame === frame ? "selected" : ""}>${frame}</option>`).join("")}</select></label><label class="camera-ceiling"><input type="checkbox" id="camera-ceiling" ${selected.ceiling ? "checked" : ""}/>Include room ceilings</label><button id="render-camera-image" class="primary-button">${icon("camera", 16)}Render this view</button><button id="reposition-camera" class="text-button">Place camera again</button></div>`;
  } else if (selected && state.selected.kind === "wall") {
    const index = store.project.walls.indexOf(selected) + 1;
    content = `<div class="selection-card"><span class="selection-symbol">${icon("wall", 24)}</span><span class="eyebrow">SELECTED ELEMENT</span><h2>Wall ${String(index).padStart(2, "0")}</h2><p>Ground floor · Structure</p></div><div class="inspector-section"><h3>Dimensions</h3>${field("Length", "wall-length", distance(selected.a, selected.b).toFixed(2), "m", 0.1, 100, 0.01)}<div class="field-row">${field("Thickness", "wall-thickness", Math.round(selected.thickness * 100), "cm", 5, 100, 1)}${field("Height", "wall-height", selected.height, "m", 0.5, 10, 0.05)}</div><p class="field-help">Drag the wall handles on the plan to adjust its endpoints.</p></div>${surfacePicker(wallFinish(selected), "wall", "Wall finish")}<div class="inspector-section"><h3>Openings <span>${selected.openings.length}</span></h3><div class="opening-actions"><button data-add-opening="door">${icon("door", 16)}Door</button><button data-add-opening="window">${icon("window", 16)}Window</button></div></div>`;
  } else if (selected && state.selected.kind === "room") {
    content = `<div class="selection-card"><span class="selection-symbol">${icon("room", 24)}</span><span class="eyebrow">SELECTED ROOM</span><h2>Room ${String(rooms.findIndex((room) => room.id === selected.id) + 1).padStart(2, "0")}</h2><p>${format(selected.area, 1)} m² · Floor finish</p></div>${surfacePicker(floorFinish(store.project, selected), "floor", "Room floor finish")}<div class="inspector-section"><p class="field-help">Click another room to change its floor finish. Move its walls to change the room shape.</p></div>`;
  } else if (selected && state.selected.kind === "opening") {
    const wall = store.project.walls.find(
      (w) => w.id === state.selected.wallId,
    );
    content = `<div class="selection-card"><span class="selection-symbol">${icon(selected.type, 24)}</span><span class="eyebrow">SELECTED ELEMENT</span><h2>${selected.type === "door" ? "Door" : "Window"}</h2><p>Wall opening</p></div><div class="inspector-section"><h3>Dimensions & position</h3>${field("Width", "opening-width", selected.width, "m", 0.4, Math.min(5, distance(wall.a, wall.b)), 0.05)}${field("Distance from wall start", "opening-position", (selected.at * distance(wall.a, wall.b)).toFixed(2), "m", 0, distance(wall.a, wall.b), 0.1)}<p class="field-help">The opening appears in both views. Overlapping openings are prevented.</p></div>`;
  } else if (selected && state.selected.kind === "furniture") {
    const item = catalog[selected.type];
    content = `<div class="selection-card asset-selection"><span class="selection-symbol">${icon(item.glyph || selected.type, 24)}</span><span class="eyebrow">${item.assetId ? "AMAZON BERKELEY OBJECT" : "SELECTED ELEMENT"}</span><h2>${escape(item.name)}</h2><p>${format(item.w, 2)} × ${format(item.d, 2)} × ${format(item.h, 2)} m</p>${item.assetId ? `<p class="asset-id">${item.assetId} · Real scale</p><p id="selected-asset-status" role="status"></p><button id="retry-asset" class="secondary-button" hidden>Retry loading</button>` : ""}</div><div class="inspector-section"><h3>Position</h3><div class="field-row">${field("X axis", "furniture-x", selected.x.toFixed(2), "m", -500, 500, 0.1)}${field("Y axis", "furniture-y", selected.y.toFixed(2), "m", -500, 500, 0.1)}</div>${field("Height above floor", "furniture-elevation", selected.elevation || 0, "m", 0, 10, 0.05)}${field("Rotation", "furniture-rotation", selected.rotation, "°", 0, 360, 15)}<button id="rotate-furniture" class="secondary-button">${icon("rotate", 16)}Rotate 90°</button><p class="field-help">Drag the furniture on the plan to move it. Press R to rotate.</p></div>`;
  } else {
    content = `<div class="project-overview"><div class="eyebrow">YOUR SPACE AT A GLANCE</div><div class="surface-number">${format(area, 1)}<span>m²</span></div><p>Enclosed floor area <span class="info-tip" title="Approximate area measured to wall centrelines, including wall thickness.">ⓘ</span></p><div class="overview-counts"><div><strong>${rooms.length.toString().padStart(2, "0")}</strong><span>rooms</span></div><div><strong>${store.project.walls.length.toString().padStart(2, "0")}</strong><span>walls</span></div><div><strong>${store.project.walls
      .reduce((n, w) => n + w.openings.length, 0)
      .toString()
      .padStart(
        2,
        "0",
      )}</strong><span>openings</span></div></div></div><div class="inspector-section"><h3>Drawing settings</h3><p class="section-description">Dimensions for new walls</p><div class="field-row">${field("Thickness", "default-thickness", Math.round(state.thickness * 100), "cm", 5, 100, 1)}${field("Height", "default-height", state.height, "m", 0.5, 10, 0.05)}</div><div class="default-material"><span class="material-swatch plaster"></span><span>Light plaster<small>Default material</small></span></div></div><div class="inspector-section tips-section"><h3>Start drawing</h3><div class="tip-row"><span>01</span><p>Choose <strong>Wall</strong>, then click to place its endpoints.</p></div><div class="tip-row"><span>02</span><p>Close the outline to form a room.</p></div><div class="tip-row"><span>03</span><p>Add openings and explore in <strong>3D</strong>.</p></div><button id="inspector-help" class="shortcut-link">View shortcuts ${icon("arrow", 14)}</button></div>`;
  }
  if (!selected)
    content += surfacePicker(
      floorFinish(store.project),
      "floor",
      "Default floor finish",
    );
  if (selected && state.selected.kind !== "room")
    content += `<div class="inspector-section"><button id="delete-selection" class="delete-button">${icon("trash", 15)}Delete this element <kbd>⌫</kbd></button></div>`;
  content += `<div class="inspector-section view-settings"><h3>3D display</h3><label class="switch-row"><span>Cutaway view<small>Walls lowered to 1.20 m</small></span><input id="cutaway-switch" type="checkbox" ${state.cutaway ? "checked" : ""}/><span class="switch-track"></span></label></div>`;
  $("#inspector-content").innerHTML = content;
  bindInspector();
  updateAssetStatus();
  updateSurfaceStatus();
}
function safeChange(fn) {
  const project = structuredClone(store.project);
  try {
    fn(project);
    validateProject(project);
    store.replace(project);
  } catch (error) {
    toast(error.message);
    renderInspector();
  }
}
function bindNumber(id, callback) {
  const input = $(`#${id}`);
  if (!input) return;
  input.addEventListener("change", () => {
    // The step controls arrow-key increments; typed dimensions may be more precise.
    if (
      !Number.isFinite(input.valueAsNumber) ||
      input.valueAsNumber < Number(input.min) ||
      input.valueAsNumber > Number(input.max)
    ) {
      toast("Enter a value within the indicated limits.");
      renderInspector();
      return;
    }
    callback(input.valueAsNumber);
  });
}
function bindInspector() {
  const cameraChange = (fn) => safeChange((project) => fn(project.renderCamera));
  bindNumber("camera-x", (value) => cameraChange((camera) => { camera.position.x = value; }));
  bindNumber("camera-y", (value) => cameraChange((camera) => { camera.position.y = value; }));
  bindNumber("camera-height", (value) => cameraChange((camera) => { camera.height = value; }));
  bindNumber("camera-target-height", (value) => cameraChange((camera) => { camera.targetHeight = value; }));
  bindNumber("camera-fov", (value) => cameraChange((camera) => { camera.fov = value; }));
  $("#camera-frame")?.addEventListener("change", (event) => cameraChange((camera) => { camera.frame = event.target.value; }));
  $("#camera-ceiling")?.addEventListener("change", (event) => cameraChange((camera) => { camera.ceiling = event.target.checked; }));
  $("#reposition-camera")?.addEventListener("click", () => setTool("camera"));
  $("#render-camera-image")?.addEventListener("click", () => $("#render-test").click());
  const wallChange = (fn) =>
    safeChange((p) => fn(p.walls.find((w) => w.id === state.selected.id)));
  bindNumber("wall-length", (value) =>
    safeChange((project) => {
      const wall = project.walls.find((w) => w.id === state.selected.id);
      const previous = { ...wall.b },
        length = distance(wall.a, wall.b);
      const next = {
        x: wall.a.x + ((wall.b.x - wall.a.x) / length) * value,
        y: wall.a.y + ((wall.b.y - wall.a.y) / length) * value,
      };
      project.walls.forEach((w) =>
        ["a", "b"].forEach((end) => {
          if (distance(w[end], previous) < 0.001) w[end] = { ...next };
        }),
      );
    }),
  );
  bindNumber("wall-thickness", (value) =>
    wallChange((w) => {
      w.thickness = value / 100;
    }),
  );
  bindNumber("wall-height", (value) =>
    wallChange((w) => {
      w.height = value;
    }),
  );
  $$("[data-surface]").forEach(
    (button) =>
      (button.onclick = () =>
        changeFinish({ material: button.dataset.surface })),
  );
  bindNumber("surface-scale", (value) => changeFinish({ scale: value }));
  bindNumber("surface-rotation", (value) => changeFinish({ rotation: value }));
  $("#apply-surface-all")?.addEventListener("click", () =>
    changeFinish({}, true),
  );
  $$("[data-add-opening]").forEach(
    (button) =>
      (button.onclick = () => {
        setTool(button.dataset.addOpening);
        toast("Click the wall where you want the opening.");
      }),
  );
  bindNumber("opening-width", (value) =>
    safeChange((p) => {
      p.walls
        .find((w) => w.id === state.selected.wallId)
        .openings.find((o) => o.id === state.selected.id).width = value;
    }),
  );
  bindNumber("opening-position", (value) =>
    safeChange((p) => {
      const wall = p.walls.find((w) => w.id === state.selected.wallId);
      wall.openings.find((o) => o.id === state.selected.id).at =
        value / distance(wall.a, wall.b);
    }),
  );
  for (const prop of ["x", "y", "rotation", "elevation"])
    bindNumber(`furniture-${prop}`, (value) =>
      safeChange((p) => {
        p.furniture.find((f) => f.id === state.selected.id)[prop] = value;
      }),
    );
  bindNumber("default-thickness", (value) => {
    state.thickness = value / 100;
  });
  bindNumber("default-height", (value) => {
    state.height = value;
  });
  $("#delete-selection")?.addEventListener("click", deleteSelection);
  $("#rotate-furniture")?.addEventListener("click", rotateFurniture);
  $("#retry-asset")?.addEventListener("click", () =>
    scene.retryFurniture(state.selected.id),
  );
  $("#inspector-help")?.addEventListener("click", showHelp);
  $("#cutaway-switch").addEventListener("change", () => toggle("cutaway"));
}
function renderElements() {
  $("#wall-count").textContent = store.project.walls.length;
  $("#element-count").textContent =
    store.project.walls.length + store.project.furniture.length + Number(!!store.project.renderCamera);
  $("#element-list").innerHTML =
    store.project.walls
      .map(
        (w, i) =>
          `<button class="element-row ${state.selected?.id === w.id ? "selected" : ""}" data-wall-id="${escape(w.id)}">${icon("wall", 14)}<span>Wall ${String(i + 1).padStart(2, "0")}</span><small>${format(distance(w.a, w.b))} m</small></button>`,
      )
      .join("") ||
    '<p class="no-elements">Draw your first wall.</p>';
  if (store.project.renderCamera) {
    $("#element-list").insertAdjacentHTML("beforeend", `<button class="element-row ${state.selected?.kind === "camera" ? "selected" : ""}" id="select-render-camera">${icon("camera", 14)}<span>Render camera</span><small>${store.project.renderCamera.frame}</small></button>`);
    $("#select-render-camera").onclick = () => { setTool("select"); select({ kind: "camera", id: "render-camera" }); };
  }
  $$("[data-wall-id]").forEach((button) =>
    button.addEventListener("click", () => {
      select({ kind: "wall", id: button.dataset.wallId });
      setTool("select");
    }),
  );
}
function refresh() {
  if (document.activeElement !== $("#project-name"))
    $("#project-name").value = store.project.name;
  $("#sidebar-name").textContent = store.project.name;
  $("#save-state").innerHTML =
    `<span></span>${store.saveFailed ? "Not saved" : "Saved"}`;
  $("#save-state").classList.toggle("save-failed", !!store.saveFailed);
  $("#undo").disabled = !store.undoStack.length;
  $("#redo").disabled = !store.redoStack.length;
  $(".empty-plan").hidden =
    !!store.project.walls.length || state.tool !== "select";
  document.title = `${store.project.name} — Zbuild`;
  renderInspector();
  renderElements();
  plan.render();
  scene.rebuild();
}
store.subscribe(refresh);
function toggle(key) {
  state[key] = !state[key];
  $$(`[data-toggle="${key}"]`).forEach((button) => {
    button.classList.toggle("active", state[key]);
    button.classList.toggle("muted", !state[key]);
    button.setAttribute("aria-pressed", state[key]);
  });
  if (key === "cutaway") $("#cutaway-switch").checked = state.cutaway;
  plan.render();
  scene.rebuild();
}
function deleteSelection() {
  if (!state.selected || state.selected.kind === "room") return;
  const selection = { ...state.selected };
  state.selected = null;
  store.update((p) => {
    if (selection.kind === "camera") delete p.renderCamera;
    if (selection.kind === "wall")
      p.walls = p.walls.filter((w) => w.id !== selection.id);
    if (selection.kind === "furniture")
      p.furniture = p.furniture.filter((f) => f.id !== selection.id);
    if (selection.kind === "opening") {
      const wall = p.walls.find((w) => w.id === selection.wallId);
      if (wall)
        wall.openings = wall.openings.filter((o) => o.id !== selection.id);
    }
  });
}
function rotateFurniture() {
  if (state.selected?.kind !== "furniture") return;
  store.update((p) => {
    const f = p.furniture.find((f) => f.id === state.selected.id);
    f.rotation = (f.rotation + 90) % 360;
  });
}
function resetProject(project) {
  plan.cancel();
  state.selected = null;
  store.replace(project);
  setTool("select");
  plan.fit();
  scene.fit();
}
function download(data, filename, type) {
  const url =
    typeof data === "string" && data.startsWith("data:image/")
      ? data
      : URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  if (url.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function showDialog(content) {
  $("#dialog-content").innerHTML =
    `<button class="dialog-close icon-button" aria-label="Close">${icon("close")}</button>${content}`;
  $(".dialog-close").onclick = () => $("#dialog").close();
  $("#dialog").showModal();
}
function showHelp() {
  showDialog(
    `<span class="dialog-eyebrow">YOUR STUDIO AT YOUR FINGERTIPS</span><h2>Make your next move.</h2><p>Draw in 2D and explore in 3D. Your changes are saved in this browser.</p><div class="shortcut-grid">${[
      ["V", "Select"],
      ["M", "Draw walls"],
      ["P", "Draw a room"],
      ["D / F", "Door / window"],
      ["C", "Place render camera"],
      ["H / Space", "Pan the plan"],
      ["G", "Toggle snapping"],
      ["R", "Rotate furniture"],
      ["Delete / ⌫", "Delete selection"],
      ["Esc", "Finish drawing"],
      ["⌘ / Ctrl Z", "Undo"],
      ["⌘ / Ctrl Shift Z", "Redo"],
      ["Scroll", "Zoom in"],
    ]
      .map(
        ([key, description]) =>
          `<div><kbd>${key}</kbd><span>${description}</span></div>`,
      )
      .join(
        "",
      )}</div><div class="dialog-note">Hold <strong>Shift</strong> while drawing to constrain a wall horizontally or vertically. Drag a selected wall’s handles to move its endpoints.<br><br>Areas are approximate, measured to wall centrelines. Export your project as JSON to keep a copy or open it in another browser.</div>`,
  );
}
$$("[data-tool]").forEach(
  (button) => (button.onclick = () => setTool(button.dataset.tool)),
);
$$("button[data-view]").forEach(
  (button) => (button.onclick = () => setView(button.dataset.view)),
);
$$("[data-toggle]").forEach(
  (button) => (button.onclick = () => toggle(button.dataset.toggle)),
);
$$("[data-sidebar]").forEach(
  (button) =>
    (button.onclick = () => {
      $$("[data-sidebar]").forEach((b) =>
        b.classList.toggle("active", b === button),
      );
      $("#project-panel").hidden = button.dataset.sidebar !== "project";
      $("#library-panel").hidden = button.dataset.sidebar !== "library";
      if (
        button.dataset.sidebar === "library" &&
        !$("#asset-catalog").children.length
      )
        renderLibrary();
    }),
);
$("#asset-catalog").addEventListener("click", (event) => {
  const button = event.target.closest("[data-furniture]");
  if (!button) return;
  setTool(`furniture:${button.dataset.furniture}`);
  $("#sidebar").classList.remove("mobile-open");
});
$("#library-search").addEventListener("input", () => renderLibrary());
$("#library-category").addEventListener("change", () => renderLibrary());
$("#library-more").addEventListener("click", () => {
  libraryLimit += 24;
  renderLibrary(false);
});
$("#undo").onclick = () => {
  plan.cancel();
  store.undo();
};
$("#redo").onclick = () => {
  plan.cancel();
  store.redo();
};
$("#zoom-in").onclick = () => plan.zoom(1.2);
$("#zoom-out").onclick = () => plan.zoom(1 / 1.2);
$("#fit-plan").onclick = () => plan.fit();
$("#fit-scene").onclick = () => { select(null); setTool("select"); scene.fit(); };
$("#render-test").onclick = async () => {
  const button = $("#render-test");
  button.disabled = true;
  try {
    const { openRenderTest } = await import("./render-test.js");
    await openRenderTest(scene);
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
};
$("#floor-select").onclick = () => {
  select(null);
  plan.fit();
  scene.fit();
};
$("#start-drawing").onclick = () => setTool("wall");
$("#help-button").onclick = showHelp;
$(".brand").onclick = (e) => {
  e.preventDefault();
  select(null);
  plan.fit();
  scene.fit();
};
$("#project-name").addEventListener("change", (e) => {
  const name = e.target.value.trim();
  if (name)
    store.update((p) => {
      p.name = name;
    });
  else e.target.value = store.project.name;
});
$("#project-name").addEventListener("keydown", (e) => {
  if (e.key === "Enter") e.target.blur();
});
$("#toggle-inspector").onclick = () =>
  $("#inspector").classList.toggle("mobile-open");
$("#close-inspector").onclick = () =>
  $("#inspector").classList.remove("mobile-open");
$("#toggle-project").onclick = () =>
  $("#sidebar").classList.toggle("mobile-open");
$("#export-menu-button").onclick = () => {
  $("#export-menu").hidden = !$("#export-menu").hidden;
  $("#export-menu-button").setAttribute(
    "aria-expanded",
    !$("#export-menu").hidden,
  );
};
document.addEventListener("click", (e) => {
  if (!e.target.closest(".export-wrap")) {
    $("#export-menu").hidden = true;
    $("#export-menu-button").setAttribute("aria-expanded", "false");
  }
});
$$("[data-export]").forEach(
  (button) =>
    (button.onclick = () => {
      const name =
        store.project.name.replace(/[^\p{L}\p{N}\-_ ]/gu, "").trim() ||
        "project";
      try {
        if (button.dataset.export === "json")
          download(
            JSON.stringify(projectExport(store.project), null, 2),
            `${name}.json`,
            "application/json",
          );
        if (button.dataset.export === "svg") {
          plan.cancel();
          download(plan.exportSVG(), `${name}.svg`, "image/svg+xml");
        }
        if (button.dataset.export === "png")
          download(scene.capture(), `${name}.png`, "image/png");
        toast("Your export is ready.");
      } catch (error) {
        toast(error.message);
      }
      $("#export-menu").hidden = true;
      $("#export-menu-button").setAttribute("aria-expanded", "false");
    }),
);
$("#import-project").onclick = () => $("#file-input").click();
$("#file-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 2_000_000)
      throw new Error("The project exceeds the 2 MB limit.");
    const project = validateProject(JSON.parse(await file.text()));
    resetProject(project);
    toast("Project opened. You can continue drawing.");
  } catch (error) {
    toast(
      error instanceof SyntaxError
        ? "This file does not contain a valid JSON project."
        : error.message,
    );
  }
  e.target.value = "";
});
$("#new-project").onclick = () => {
  showDialog(
    `<span class="dialog-eyebrow">A FRESH START</span><h2>Make room for your ideas.</h2><p>A blank plan, ready for your ideas.</p><form id="new-project-form"><label class="dialog-label" for="new-project-name">Project name</label><input id="new-project-name" class="dialog-input" placeholder="Tomorrow’s home" required maxlength="100" value="My new project"/><p class="dialog-note">The new plan will replace the local project. Export your current project first to keep a copy.</p><button type="submit" class="primary-button">Create my plan ${icon("arrow", 16)}</button></form>`,
  );
  $("#new-project-name").select();
  $("#new-project-form").onsubmit = (e) => {
    e.preventDefault();
    const name = $("#new-project-name").value.trim();
    if (!name) return;
    resetProject({ ...emptyProject(), name });
    $("#dialog").close();
    toast("Your studio is ready.");
  };
};
$("#load-demo").onclick = () => {
  showDialog(
    `<span class="dialog-eyebrow">A STARTING POINT</span><h2>Pine House.</h2><p>Explore an 80 m² sample with rooms, openings and furniture.</p><p class="dialog-note">This sample will replace the local project. Export your current project to keep a copy, or use Undo after opening it.</p><button id="confirm-demo" class="primary-button">Open sample ${icon("arrow", 16)}</button>`,
  );
  $("#confirm-demo").onclick = () => {
    resetProject(demoProject());
    $("#dialog").close();
  };
};
$("#dialog").addEventListener("click", (e) => {
  if (e.target === $("#dialog")) {
    const r = $("#dialog").getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      $("#dialog").close();
  }
});
document.addEventListener("keydown", (e) => {
  if (
    document.querySelector("dialog[open]") ||
    e.target.closest("input, textarea, select, [contenteditable]")
  )
    return;
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && key === "z") {
    e.preventDefault();
    plan.cancel();
    e.shiftKey ? store.redo() : store.undo();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && key === "s") {
    e.preventDefault();
    store.persist();
    toast(
      store.saveFailed
        ? "Unable to save. Export your project as JSON."
        : "Project saved in this browser.",
    );
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (key === "escape") {
    plan.cancel();
    setTool("select");
    select(null);
    $("#export-menu").hidden = true;
  }
  if (key === "delete" || key === "backspace") {
    e.preventDefault();
    deleteSelection();
  }
  if (key === "g") toggle("snap");
  if (key === "r") rotateFurniture();
  if (key === " ") {
    e.preventDefault();
    state.space = true;
    plan.render();
  }
  const shortcut = {
    v: "select",
    m: "wall",
    p: "room",
    d: "door",
    f: "window",
    h: "hand",
    c: "camera",
  }[key];
  if (shortcut) setTool(shortcut);
  if (key === "?") showHelp();
});
document.addEventListener("keyup", (e) => {
  if (e.key === " ") {
    state.space = false;
    plan.render();
  }
});
window.addEventListener("blur", () => {
  state.space = false;
});
refresh();
if (window.innerWidth < 900) setView("plan");
if (store.loadFailed)
  toast("The local project could not be read. The sample has been opened.");
