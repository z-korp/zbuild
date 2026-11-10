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
  ["select", "cursor", "Sélection", "V"],
  ["wall", "wall", "Mur", "M"],
  ["room", "room", "Pièce", "P"],
  ["door", "door", "Porte", "D"],
  ["window", "window", "Fenêtre", "F"],
  ["hand", "hand", "Déplacer", "H"],
];
const toolHints = {
  select: "Sélectionnez un élément pour le modifier",
  wall: "Cliquez pour tracer · Maj pour un angle droit · Échap pour terminer",
  room: "Cliquez deux coins opposés pour dessiner une pièce",
  door: "Cliquez sur un mur pour ajouter une porte",
  window: "Cliquez sur un mur pour ajouter une fenêtre",
  hand: "Glissez pour déplacer le plan · Molette pour zoomer",
};
document.querySelector("#app").innerHTML = `
  <header class="topbar">
    <a class="brand" href="#" aria-label="Zbuild, accueil de l’atelier"><span class="brand-mark"><svg viewBox="0 0 32 32" fill="none"><path d="M7 22V10l9-5 9 5v12l-9 5-9-5Z" stroke="currentColor" stroke-width="1.6"/><path d="m7 10 9 5 9-5m-9 5v12M11 12l10 8m0-8-10 8" stroke="currentColor" stroke-width="1.6"/></svg></span><span>zbuild<span class="brand-dot">.</span></span><span class="beta">ATELIER</span></a>
    <div class="project-breadcrumb"><span class="breadcrumb-home">Mes projets</span>${icon("chevron", 12)}<input id="project-name" aria-label="Nom du projet" maxlength="100" spellcheck="false"/><span class="save-state" id="save-state" title="Sauvegarde dans ce navigateur"><span></span>Enregistré</span></div>
    <div class="top-actions"><button class="icon-button mobile-project" id="toggle-project" title="Afficher le projet" aria-label="Afficher le projet">${icon("layers")}</button><button class="text-button" id="new-project">${icon("plus", 16)}<span>Nouveau</span></button><button class="icon-button" id="import-project" title="Ouvrir un projet JSON" aria-label="Ouvrir un projet JSON">${icon("import")}</button><div class="export-wrap"><button class="primary-button" id="export-menu-button" aria-expanded="false">${icon("export", 16)}<span>Exporter</span>${icon("down", 13)}</button><div id="export-menu" class="popover" hidden><button data-export="json">${icon("folder")}Projet modifiable <small>.json</small></button><button data-export="svg">${icon("plan")}Plan vectoriel <small>.svg</small></button><button data-export="png">${icon("cube")}Image de la maquette <small>.png</small></button></div></div><button class="avatar" id="help-button" aria-label="Aide et raccourcis" title="Aide et raccourcis">${icon("help", 19)}</button></div>
  </header>
  <div class="app-body">
    <aside class="sidebar" id="sidebar">
      <div class="sidebar-tabs"><button class="active" data-sidebar="project">Projet</button><button data-sidebar="library">Bibliothèque</button></div>
      <div id="project-panel" class="sidebar-panel">
        <div class="section-eyebrow">EXPLORATEUR DU PROJET</div>
        <div class="project-root">${icon("folder", 17)}<span id="sidebar-name"></span></div>
        <button class="floor-item active" id="floor-select"><span class="floor-icon">${icon("layers", 17)}</span><span>Rez-de-chaussée<small>Niveau 0 · ± 0,00 m</small></span><span class="floor-dot"></span></button>
        <div class="sidebar-section"><div class="section-heading"><span>CALQUES</span><span class="tiny-count">03</span></div>
          <label class="layer"><span class="layer-dot walls-dot"></span><span>Murs & ouvertures</span><span id="wall-count" class="layer-count">7</span>${icon("eye", 15)}</label>
          <button class="layer" data-toggle="dimensions" aria-pressed="true"><span class="layer-dot dimensions-dot"></span><span>Cotations</span>${icon("eye", 15)}</button>
          <button class="layer" data-toggle="furniture" aria-pressed="true"><span class="layer-dot furniture-dot"></span><span>Mobilier</span>${icon("eye", 15)}</button>
        </div>
        <div class="sidebar-section"><div class="section-heading"><span>ÉLÉMENTS</span><span id="element-count" class="tiny-count"></span></div><div id="element-list" class="element-list"></div></div>
        <div class="sidebar-bottom"><div class="studio-illustration"><svg viewBox="0 0 160 72" fill="none"><path d="m24 53 52-28 60 24-53 22-59-18Z" fill="#e4e8dc"/><path d="M37 46V24l39-20 46 20v24L83 65 37 46Z" stroke="#91a18c"/><path d="m37 24 46 18 39-18M83 42v23M76 4v25l46 19M60 34V20l12-6v25M92 38V25l14-7v26" stroke="#91a18c"/><path d="m37 46 39-17 46 19" stroke="#91a18c" stroke-dasharray="3 3"/></svg></div><strong>L’espace commence par un trait.</strong><p>Dessinez en plan.<br>Imaginez en volume.</p><button id="load-demo" class="demo-button">Ouvrir le projet d’exemple ${icon("arrow", 14)}</button></div>
      </div>
      <div id="library-panel" class="sidebar-panel" hidden>
        <div class="section-eyebrow">AMAZON BERKELEY OBJECTS</div>
        <p class="library-intro">${format(Object.keys(aboCatalog).length, 0)} objets à taille réelle. Choisissez un modèle, puis placez-le sur le plan.</p>
        <div class="library-filters"><input id="library-search" type="search" placeholder="Canapé, Rivet, lampe…" aria-label="Rechercher un objet"/><select id="library-category" aria-label="Catégorie d’objets"><option value="featured">Notre sélection · disponible localement</option><option value="all">Tous les objets</option>${[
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
          )}<option value="basics">Éléments de départ</option></select></div>
        <div class="catalog-summary"><span id="library-count"></span><span id="library-load-status" role="status" aria-live="polite"></span></div>
        <div id="asset-catalog" class="catalog"></div><button id="library-more" class="secondary-button" hidden>Afficher davantage</button>
        <p class="library-note">Modèles téléchargés à la demande et conservés dans ce navigateur lorsque le stockage est disponible.</p>
        <p class="asset-credits">Modèles & images : Amazon.com · ABO<br>Adaptation GLB : CodePawl<br><a href="${ABO_SOURCE}" target="_blank" rel="noreferrer">Source</a> · <a href="/abo/LICENSE-CC-BY-4.0.txt" target="_blank">CC BY 4.0</a></p>
      </div>
      <div class="sidebar-footer"><span class="local-dot"></span>Espace de travail local<span>v0.1</span></div>
    </aside>
    <main class="editor">
      <div class="editor-toolbar"><div class="drawing-tools" role="toolbar" aria-label="Outils de dessin">${tools.map(([key, glyph, label, shortcut], i) => `${i === 3 || i === 5 ? '<span class="tool-separator"></span>' : ""}<button class="tool ${key === "select" ? "active" : ""}" data-tool="${key}" title="${label} (${shortcut})" aria-label="${label}" aria-pressed="${key === "select"}">${icon(glyph, 19)}<span>${label}</span><kbd>${shortcut}</kbd></button>`).join("")}</div><div class="history-tools"><button id="undo" class="icon-button" title="Annuler (⌘/Ctrl Z)" aria-label="Annuler" disabled>${icon("undo")}</button><button id="redo" class="icon-button" title="Rétablir (⌘/Ctrl Maj Z)" aria-label="Rétablir" disabled>${icon("redo")}</button><span class="tool-separator"></span><button id="toggle-inspector" class="icon-button" title="Propriétés" aria-label="Afficher les propriétés">${icon("ruler")}</button></div></div>
      <div class="workspace-toolbar"><div class="level-label"><span class="level-marker"></span>Rez-de-chaussée <span class="level-label-detail">/ Conception</span></div><div class="view-switch" role="group" aria-label="Mode d’affichage"><button data-view="plan" aria-pressed="false">${icon("plan", 15)}<span>Plan 2D</span></button><button data-view="3d" aria-pressed="false">${icon("cube", 15)}<span>Vue 3D</span></button><button data-view="split" class="active" aria-pressed="true">${icon("split", 15)}<span>Double vue</span></button></div></div>
      <div class="viewport-area" data-view="split">
        <section class="plan-pane"><div class="pane-label"><span>01</span> PLAN DU NIVEAU</div><div id="plan-view"></div><div class="north-arrow"><span>N</span><svg width="20" height="38" viewBox="0 0 20 38"><path d="M10 3 4 24l6-4 6 4Z" fill="#75816f"/><path d="M10 3v31" stroke="#75816f"/></svg></div><div class="plan-bottom"><div class="scale-indicator"><span>0</span><span>1 m</span><div></div></div><div class="zoom-controls"><button id="zoom-out" aria-label="Dézoomer">${icon("minus", 14)}</button><span id="zoom-level">100 %</span><button id="zoom-in" aria-label="Zoomer">${icon("plus", 14)}</button><span class="zoom-separator"></span><button id="fit-plan" aria-label="Centrer le plan" title="Centrer le plan">${icon("fit", 15)}</button></div></div><div class="empty-plan" hidden><span>${icon("room", 35)}</span><h2>Et si tout commençait ici ?</h2><p>Choisissez l’outil Mur ou Pièce<br>et dessinez votre premier espace.</p><button class="primary-button" id="start-drawing">${icon("wall", 16)}Tracer un mur</button></div></section>
        <section class="scene-pane"><div class="pane-label"><span>02</span> MAQUETTE 3D <i class="live-indicator"></i></div><div id="scene-view"></div><div class="scene-top-actions"><button class="cutaway-button" id="preview-render67" title="Comparer le rendu local avec 67.js">${icon("cube", 15)}Aperçu 67.js</button><button class="cutaway-button" data-toggle="cutaway" aria-pressed="false">${icon("layers", 15)}Coupe</button><button class="icon-button" id="fit-scene" title="Recentrer la maquette" aria-label="Recentrer la maquette">${icon("fit", 16)}</button></div><div class="scene-bottom"><span>${icon("rotate", 13)}Glissez pour explorer</span><span class="scene-orientation">AXONOMÉTRIE</span></div></section>
      </div>
      <div class="editor-status"><span id="tool-hint"><span class="status-dot"></span>Sélectionnez un élément pour le modifier</span><span id="coordinates">X 0,00 · Y 0,00</span><div class="status-toggles"><button data-toggle="snap" class="active" aria-pressed="true" title="Accrochage à la grille (G)">${icon("magnet", 14)}<span>Magnétisme</span></button><button data-toggle="grid" class="active" aria-pressed="true" title="Afficher la grille">${icon("grid", 14)}<span>Grille</span></button><span class="unit-badge">MÈTRES</span></div></div>
    </main>
    <aside class="inspector" id="inspector"><div class="inspector-heading"><span>Propriétés</span><button class="icon-button" id="close-inspector" aria-label="Fermer les propriétés">${icon("close", 15)}</button></div><div id="inspector-content"></div><div class="inspector-footer">${icon("check", 14)}Les vues se synchronisent en direct</div></aside>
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
    `<span class="status-dot"></span>${toolHints[tool] || "Cliquez sur le plan pour placer le meuble"}`;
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
    `${format(results.length, 0)} objet${results.length === 1 ? "" : "s"}`;
  $("#asset-catalog").innerHTML =
    results
      .slice(0, libraryLimit)
      .map(
        ([key, item]) =>
          `<button data-furniture="${key}" class="${state.tool === `furniture:${key}` ? "active" : ""}" title="${escape(item.name)}" aria-label="Placer ${escape(item.name)}">${item.assetId ? `<span class="asset-thumbnail"><img src="${thumbnailURL(item.assetId)}" alt="" loading="lazy"/><span class="asset-local">${item.bundled ? "LOCAL" : "3D"}</span></span>` : `<span class="catalog-icon">${icon(item.glyph || key, 30)}</span>`}<strong>${escape(item.name)}</strong><small>${format(item.w, 2)} × ${format(item.d, 2)} m</small></button>`,
      )
      .join("") ||
    '<p class="library-empty">Aucun objet ne correspond à cette recherche.</p>';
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
    ? `${counts.loading} en chargement…`
    : counts.error
      ? `${counts.error} indisponible(s)`
      : counts.ready
        ? `${counts.ready} chargé(s)`
        : "";
  const status =
    state.selected?.kind === "furniture"
      ? scene.furnitureStatus(state.selected.id)
      : null;
  const element = $("#selected-asset-status");
  if (element) {
    element.textContent =
      status?.assetStatus === "loading"
        ? "Chargement du modèle 3D…"
        : status?.assetStatus === "error"
          ? "Modèle indisponible. Vérifiez la connexion puis réessayez."
          : status?.assetStatus === "ready"
            ? status.cached
              ? "Modèle 3D chargé · copie locale disponible"
              : "Modèle 3D chargé · cache indisponible"
            : "Modèle schématique";
    element.classList.toggle("asset-error", status?.assetStatus === "error");
  }
  const retry = $("#retry-asset");
  if (retry) retry.hidden = status?.assetStatus !== "error";
}

function selectedObject() {
  if (!state.selected) return null;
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
function renderInspector() {
  const selected = selectedObject(),
    rooms = findRooms(store.project.walls);
  const area = rooms.reduce((sum, room) => sum + room.area, 0);
  if (state.selected && !selected) state.selected = null;
  let content = "";
  if (selected && state.selected.kind === "wall") {
    const index = store.project.walls.indexOf(selected) + 1;
    content = `<div class="selection-card"><span class="selection-symbol">${icon("wall", 24)}</span><span class="eyebrow">ÉLÉMENT SÉLECTIONNÉ</span><h2>Mur ${String(index).padStart(2, "0")}</h2><p>Rez-de-chaussée · Structure</p></div><div class="inspector-section"><h3>Dimensions</h3>${field("Longueur", "wall-length", distance(selected.a, selected.b).toFixed(2), "m", 0.1, 100, 0.01)}<div class="field-row">${field("Épaisseur", "wall-thickness", Math.round(selected.thickness * 100), "cm", 5, 100, 1)}${field("Hauteur", "wall-height", selected.height, "m", 0.5, 10, 0.05)}</div><p class="field-help">Déplacez les poignées du mur sur le plan pour ajuster ses extrémités.</p></div><div class="inspector-section"><h3>Matériau</h3><div class="material-options">${[
      ["plaster", "Enduit"],
      ["concrete", "Béton"],
      ["brick", "Brique"],
    ]
      .map(
        ([key, label]) =>
          `<button data-material="${key}" class="${selected.material === key ? "active" : ""}" aria-pressed="${selected.material === key}"><span class="material-swatch ${key}"></span>${label}</button>`,
      )
      .join(
        "",
      )}</div></div><div class="inspector-section"><h3>Ouvertures <span>${selected.openings.length}</span></h3><div class="opening-actions"><button data-add-opening="door">${icon("door", 16)}Porte</button><button data-add-opening="window">${icon("window", 16)}Fenêtre</button></div></div>`;
  } else if (selected && state.selected.kind === "opening") {
    const wall = store.project.walls.find(
      (w) => w.id === state.selected.wallId,
    );
    content = `<div class="selection-card"><span class="selection-symbol">${icon(selected.type, 24)}</span><span class="eyebrow">ÉLÉMENT SÉLECTIONNÉ</span><h2>${selected.type === "door" ? "Porte" : "Fenêtre"}</h2><p>Ouverture dans le mur</p></div><div class="inspector-section"><h3>Dimensions & position</h3>${field("Largeur", "opening-width", selected.width, "m", 0.4, Math.min(5, distance(wall.a, wall.b)), 0.05)}${field("Position depuis le début du mur", "opening-position", (selected.at * distance(wall.a, wall.b)).toFixed(2), "m", 0, distance(wall.a, wall.b), 0.1)}<p class="field-help">L’ouverture est visible dans les deux vues. Les chevauchements sont automatiquement refusés.</p></div>`;
  } else if (selected && state.selected.kind === "furniture") {
    const item = catalog[selected.type];
    content = `<div class="selection-card asset-selection"><span class="selection-symbol">${icon(item.glyph || selected.type, 24)}</span><span class="eyebrow">${item.assetId ? "OBJET AMAZON BERKELEY" : "ÉLÉMENT SÉLECTIONNÉ"}</span><h2>${escape(item.name)}</h2><p>${format(item.w, 2)} × ${format(item.d, 2)} × ${format(item.h, 2)} m</p>${item.assetId ? `<p class="asset-id">${item.assetId} · Taille réelle</p><p id="selected-asset-status" role="status"></p><button id="retry-asset" class="secondary-button" hidden>Réessayer le chargement</button>` : ""}</div><div class="inspector-section"><h3>Position</h3><div class="field-row">${field("Axe X", "furniture-x", selected.x.toFixed(2), "m", -500, 500, 0.1)}${field("Axe Y", "furniture-y", selected.y.toFixed(2), "m", -500, 500, 0.1)}</div>${field("Élévation depuis le sol", "furniture-elevation", selected.elevation || 0, "m", 0, 10, 0.05)}${field("Rotation", "furniture-rotation", selected.rotation, "°", 0, 360, 15)}<button id="rotate-furniture" class="secondary-button">${icon("rotate", 16)}Tourner de 90°</button><p class="field-help">Glissez le meuble sur le plan pour le déplacer. R pour le faire pivoter.</p></div>`;
  } else {
    content = `<div class="project-overview"><div class="eyebrow">VOTRE ESPACE, EN CHIFFRES</div><div class="surface-number">${format(area, 1)}<span>m²</span></div><p>Surface des espaces fermés <span class="info-tip" title="Surface indicative calculée aux axes des murs, sans déduction de leur épaisseur.">ⓘ</span></p><div class="overview-counts"><div><strong>${rooms.length.toString().padStart(2, "0")}</strong><span>pièces</span></div><div><strong>${store.project.walls.length.toString().padStart(2, "0")}</strong><span>murs</span></div><div><strong>${store.project.walls
      .reduce((n, w) => n + w.openings.length, 0)
      .toString()
      .padStart(
        2,
        "0",
      )}</strong><span>ouvertures</span></div></div></div><div class="inspector-section"><h3>Paramètres de dessin</h3><p class="section-description">Dimensions des prochains murs</p><div class="field-row">${field("Épaisseur", "default-thickness", Math.round(state.thickness * 100), "cm", 5, 100, 1)}${field("Hauteur", "default-height", state.height, "m", 0.5, 10, 0.05)}</div><div class="default-material"><span class="material-swatch plaster"></span><span>Enduit clair<small>Matériau par défaut</small></span></div></div><div class="inspector-section tips-section"><h3>À vous de tracer</h3><div class="tip-row"><span>01</span><p>Choisissez <strong>Mur</strong>, puis cliquez pour placer ses extrémités.</p></div><div class="tip-row"><span>02</span><p>Fermez le contour : votre pièce prend forme.</p></div><div class="tip-row"><span>03</span><p>Ajoutez des ouvertures et explorez en <strong>3D</strong>.</p></div><button id="inspector-help" class="shortcut-link">Voir les raccourcis ${icon("arrow", 14)}</button></div>`;
  }
  if (selected)
    content += `<div class="inspector-section"><button id="delete-selection" class="delete-button">${icon("trash", 15)}Supprimer cet élément <kbd>⌫</kbd></button></div>`;
  content += `<div class="inspector-section view-settings"><h3>Affichage 3D</h3><label class="switch-row"><span>Vue en coupe<small>Murs abaissés à 1,20 m</small></span><input id="cutaway-switch" type="checkbox" ${state.cutaway ? "checked" : ""}/><span class="switch-track"></span></label></div>`;
  $("#inspector-content").innerHTML = content;
  bindInspector();
  updateAssetStatus();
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
      toast("Saisissez une valeur dans les limites indiquées.");
      renderInspector();
      return;
    }
    callback(input.valueAsNumber);
  });
}
function bindInspector() {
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
  $$("[data-material]").forEach(
    (button) =>
      (button.onclick = () =>
        wallChange((w) => {
          w.material = button.dataset.material;
        })),
  );
  $$("[data-add-opening]").forEach(
    (button) =>
      (button.onclick = () => {
        setTool(button.dataset.addOpening);
        toast("Cliquez sur le mur à l’emplacement souhaité.");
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
    store.project.walls.length + store.project.furniture.length;
  $("#element-list").innerHTML =
    store.project.walls
      .map(
        (w, i) =>
          `<button class="element-row ${state.selected?.id === w.id ? "selected" : ""}" data-wall-id="${escape(w.id)}">${icon("wall", 14)}<span>Mur ${String(i + 1).padStart(2, "0")}</span><small>${format(distance(w.a, w.b))} m</small></button>`,
      )
      .join("") ||
    '<p class="no-elements">Votre premier trait vous attend.</p>';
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
    `<span></span>${store.saveFailed ? "Non enregistré" : "Enregistré"}`;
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
  if (!state.selected) return;
  const selection = { ...state.selected };
  state.selected = null;
  store.update((p) => {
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
    `<button class="dialog-close icon-button" aria-label="Fermer">${icon("close")}</button>${content}`;
  $(".dialog-close").onclick = () => $("#dialog").close();
  $("#dialog").showModal();
}
function showHelp() {
  showDialog(
    `<span class="dialog-eyebrow">VOTRE ATELIER, À PORTÉE DE MAIN</span><h2>Le geste juste.</h2><p>Dessinez en 2D, explorez en 3D. Toutes vos modifications sont enregistrées dans ce navigateur.</p><div class="shortcut-grid">${[
      ["V", "Sélectionner"],
      ["M", "Tracer des murs"],
      ["P", "Dessiner une pièce"],
      ["D / F", "Porte / fenêtre"],
      ["H / Espace", "Déplacer le plan"],
      ["G", "Activer le magnétisme"],
      ["R", "Tourner un meuble"],
      ["Suppr / ⌫", "Supprimer la sélection"],
      ["Échap", "Terminer le tracé"],
      ["⌘ / Ctrl Z", "Annuler"],
      ["⌘ / Ctrl Maj Z", "Rétablir"],
      ["Molette", "Zoomer"],
    ]
      .map(
        ([key, description]) =>
          `<div><kbd>${key}</kbd><span>${description}</span></div>`,
      )
      .join(
        "",
      )}</div><div class="dialog-note">Maintenez <strong>Maj</strong> pendant le tracé pour contraindre un mur à l’horizontale ou à la verticale. Les poignées d’un mur sélectionné permettent de déplacer ses extrémités.<br><br>Les surfaces sont indicatives, calculées aux axes des murs. Exportez votre projet en JSON pour le conserver ou l’ouvrir dans un autre navigateur.</div>`,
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
$("#fit-scene").onclick = () => scene.fit();
$("#preview-render67").onclick = async () => {
  const button = $("#preview-render67");
  button.disabled = true;
  try {
    const { open67Preview } = await import("./render67-preview.js");
    await open67Preview(scene);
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
        "projet";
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
        toast("Votre export est prêt.");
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
      throw new Error("Le projet dépasse la limite de 2 Mo.");
    const project = validateProject(JSON.parse(await file.text()));
    resetProject(project);
    toast("Projet ouvert. Vous pouvez continuer à dessiner.");
  } catch (error) {
    toast(
      error instanceof SyntaxError
        ? "Ce fichier ne contient pas un projet JSON valide."
        : error.message,
    );
  }
  e.target.value = "";
});
$("#new-project").onclick = () => {
  showDialog(
    `<span class="dialog-eyebrow">UNE NOUVELLE PAGE</span><h2>Faites place à vos idées.</h2><p>Un plan vierge, toutes les possibilités.</p><form id="new-project-form"><label class="dialog-label" for="new-project-name">Nom du projet</label><input id="new-project-name" class="dialog-input" placeholder="La maison de demain" required maxlength="100" value="Mon nouveau projet"/><p class="dialog-note">Le nouveau plan remplacera le projet local. Pensez à exporter votre projet actuel pour le conserver.</p><button type="submit" class="primary-button">Créer mon plan ${icon("arrow", 16)}</button></form>`,
  );
  $("#new-project-name").select();
  $("#new-project-form").onsubmit = (e) => {
    e.preventDefault();
    const name = $("#new-project-name").value.trim();
    if (!name) return;
    resetProject({ ...emptyProject(), name });
    $("#dialog").close();
    toast("Votre atelier est prêt.");
  };
};
$("#load-demo").onclick = () => {
  showDialog(
    `<span class="dialog-eyebrow">UN POINT DE DÉPART</span><h2>Maison des Pins.</h2><p>Explorez un exemple de 80 m², avec ses pièces, ses ouvertures et son mobilier.</p><p class="dialog-note">Cet exemple remplacera le projet local. Exportez votre projet actuel pour le conserver, ou utilisez Annuler après l’ouverture.</p><button id="confirm-demo" class="primary-button">Ouvrir l’exemple ${icon("arrow", 16)}</button>`,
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
        ? "Sauvegarde impossible. Exportez votre projet en JSON."
        : "Projet enregistré dans ce navigateur.",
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
  toast("Le projet local n’a pas pu être lu. L’exemple a été ouvert.");
