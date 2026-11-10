import { makeRenderCamera, cameraFootprint, validRenderCamera } from "./camera-model.js";
import {
  floorFinish,
  surfaceMaterials,
  pointInRoom,
} from "./surface-materials.js";
import {
  bounds,
  catalog,
  clone,
  distance,
  findRooms,
  format,
  makeWall,
  projectPoint,
  uid,
  validateProject,
} from "./model.js";

const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );
const line = (a, b, attrs = "") =>
  `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" ${attrs}/>`;
export class PlanView {
  constructor(element, store, state, events) {
    this.el = element;
    this.store = store;
    this.state = state;
    this.events = events;
    this.scale = 40;
    this.offset = { x: 70, y: 100 };
    this.start = null;
    this.hover = null;
    this.preview = null;
    this.el.innerHTML =
      '<svg class="plan-svg" role="img" aria-label="Interactive architectural plan. Wall tool: click to place each endpoint."></svg>';
    this.svg = this.el.firstElementChild;
    this.observer = new ResizeObserver(() => {
      if (!this.el.clientWidth) return;
      this.fit();
    });
    this.observer.observe(this.el);
    this.svg.addEventListener("pointerdown", (e) => this.pointerDown(e));
    this.svg.addEventListener("pointermove", (e) => this.pointerMove(e));
    this.svg.addEventListener("pointerup", (e) => this.pointerUp(e));
    this.svg.addEventListener("pointercancel", () => {
      this.drag = null;
      this.preview = null;
      this.render();
    });
    this.svg.addEventListener("pointerleave", () => {
      if (!this.drag) {
        this.hover = null;
        this.render();
      }
    });
    this.svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoom(e.deltaY > 0 ? 0.9 : 1.1, this.screenPoint(e));
      },
      { passive: false },
    );
    this.svg.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.cancel();
    });
  }
  screenPoint(e) {
    const rect = this.svg.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  worldPoint(e) {
    const p = this.screenPoint(e);
    return {
      x: (p.x - this.offset.x) / this.scale,
      y: (p.y - this.offset.y) / this.scale,
    };
  }
  snap(p, shift = false) {
    let result = { ...p };
    if (this.state.snap) {
      const near = this.store.project.walls
        .flatMap((w) => [w.a, w.b])
        .find((q) => distance(p, q) < 10 / this.scale);
      result = near
        ? { ...near }
        : { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
    }
    if (shift && this.start) {
      if (Math.abs(result.x - this.start.x) > Math.abs(result.y - this.start.y))
        result.y = this.start.y;
      else result.x = this.start.x;
    }
    return result;
  }
  fit() {
    const b = bounds(this.store.project),
      width = this.el.clientWidth,
      height = this.el.clientHeight;
    if (!width || !height) return;
    this.scale = Math.min(
      width / (b.maxX - b.minX + 3.4),
      (height - 90) / (b.maxY - b.minY + 3.4),
    );
    this.scale = Math.max(4, this.scale);
    this.baseScale = this.scale;
    this.offset = {
      x: width / 2 - ((b.minX + b.maxX) * this.scale) / 2,
      y: height / 2 - ((b.minY + b.maxY) * this.scale) / 2 + 8,
    };
    this.render();
    this.events.zoom?.(100);
  }
  zoom(
    factor,
    center = { x: this.el.clientWidth / 2, y: this.el.clientHeight / 2 },
  ) {
    const scale = Math.max(5, Math.min(250, this.scale * factor)),
      ratio = scale / this.scale;
    this.offset.x = center.x - (center.x - this.offset.x) * ratio;
    this.offset.y = center.y - (center.y - this.offset.y) * ratio;
    this.scale = scale;
    this.render();
    this.events.zoom?.(Math.round((scale / this.baseScale) * 100));
  }
  cancel() {
    this.start = null;
    this.hover = null;
    this.preview = null;
    this.drag = null;
    this.render();
  }
  nearestWall(point) {
    return this.store.project.walls
      .map((w) => ({ wall: w, ...projectPoint(point, w) }))
      .sort((a, b) => a.distance - b.distance)[0];
  }
  hit(point) {
    const camera = this.store.project.renderCamera;
    if (camera) {
      const handle = ["position", "target"].find((key) => distance(point, camera[key]) < 12 / this.scale);
      if (handle) return { kind: "camera", id: "render-camera", handle };
    }
    const nearest = this.nearestWall(point);
    if (
      nearest &&
      nearest.distance < Math.max(nearest.wall.thickness / 2, 8 / this.scale)
    ) {
      const opening = nearest.wall.openings.find(
        (o) =>
          Math.abs(o.at - nearest.t) *
            distance(nearest.wall.a, nearest.wall.b) <
          o.width / 2,
      );
      return opening
        ? { kind: "opening", id: opening.id, wallId: nearest.wall.id }
        : { kind: "wall", id: nearest.wall.id };
    }
    if (this.state.furniture)
      for (const f of [...this.store.project.furniture].reverse()) {
        const item = catalog[f.type],
          angle = (-f.rotation * Math.PI) / 180,
          dx = point.x - f.x,
          dy = point.y - f.y;
        const x = dx * Math.cos(angle) - dy * Math.sin(angle),
          y = dx * Math.sin(angle) + dy * Math.cos(angle);
        if (Math.abs(x) <= item.w / 2 && Math.abs(y) <= item.d / 2)
          return { kind: "furniture", id: f.id };
      }
    const room = findRooms(this.store.project.walls).find((room) =>
      pointInRoom(point, room),
    );
    return room ? { kind: "room", id: room.id } : null;
  }
  pointerDown(e) {
    if (e.button === 2) return;
    this.svg.setPointerCapture(e.pointerId);
    this.pointerOrigin = this.screenPoint(e);
    const p = this.worldPoint(e);
    if (e.button === 1 || this.state.tool === "hand" || this.state.space) {
      e.preventDefault();
      this.drag = {
        kind: "pan",
        offset: { ...this.offset },
        origin: this.screenPoint(e),
      };
      return;
    }
    if (this.state.tool !== "select") return;
    const selected = this.state.selected;
    if (selected?.kind === "camera" && this.store.project.renderCamera) {
      const camera = this.store.project.renderCamera;
      const handle = ["position", "target"].find((key) => distance(p, camera[key]) < 12 / this.scale);
      if (handle) {
        this.drag = { kind: "camera", handle, snapshot: clone(this.store.project) };
        return;
      }
    }
    if (selected?.kind === "wall") {
      const wall = this.store.project.walls.find((w) => w.id === selected.id);
      const end =
        wall &&
        ["a", "b"].find((key) => distance(p, wall[key]) < 10 / this.scale);
      if (end) {
        this.drag = {
          kind: "endpoint",
          original: { ...wall[end] },
          snapshot: clone(this.store.project),
        };
        return;
      }
    }
    const hit = this.hit(p);
    this.events.select(hit);
    if (hit?.kind === "camera") this.drag = { kind: "camera", handle: hit.handle, snapshot: clone(this.store.project) };
    if (hit?.kind === "furniture")
      this.drag = {
        kind: "furniture",
        id: hit.id,
        origin: p,
        snapshot: clone(this.store.project),
      };
  }
  pointerMove(e) {
    const p = this.snap(this.worldPoint(e), e.shiftKey);
    this.hover = p;
    this.events.coordinates?.(p);
    if (this.drag?.kind === "pan") {
      const screen = this.screenPoint(e);
      this.offset.x = this.drag.offset.x + screen.x - this.drag.origin.x;
      this.offset.y = this.drag.offset.y + screen.y - this.drag.origin.y;
    } else if (this.drag?.kind === "camera") {
      this.preview = clone(this.drag.snapshot);
      this.preview.renderCamera[this.drag.handle] = { ...p };
    } else if (this.drag?.kind === "endpoint") {
      this.preview = clone(this.drag.snapshot);
      this.preview.walls.forEach((w) =>
        ["a", "b"].forEach((key) => {
          if (distance(w[key], this.drag.original) < 0.001) w[key] = { ...p };
        }),
      );
    } else if (this.drag?.kind === "furniture") {
      this.preview = clone(this.drag.snapshot);
      const original = this.drag.snapshot.furniture.find(
          (f) => f.id === this.drag.id,
        ),
        f = this.preview.furniture.find((f) => f.id === this.drag.id);
      const next = this.snap({
        x: original.x + this.worldPoint(e).x - this.drag.origin.x,
        y: original.y + this.worldPoint(e).y - this.drag.origin.y,
      });
      f.x = next.x;
      f.y = next.y;
    }
    this.render();
  }
  pointerUp(e) {
    if (this.svg.hasPointerCapture(e.pointerId))
      this.svg.releasePointerCapture(e.pointerId);
    if (this.drag) {
      if (this.preview) {
        try {
          const project = validateProject(this.preview);
          this.store.replace(project);
        } catch {
          this.events.message(
            "Cannot move: the wall is too short or an opening is outside the wall.",
          );
        }
      }
      this.drag = null;
      this.preview = null;
      this.render();
      return;
    }
    if (
      !this.pointerOrigin ||
      distance(this.pointerOrigin, this.screenPoint(e)) > 7 ||
      e.button !== 0
    )
      return;
    const point = this.snap(this.worldPoint(e), e.shiftKey);
    if (Math.abs(point.x) > 500 || Math.abs(point.y) > 500) {
      this.events.message("The plan is limited to 500 m from the origin.");
      return;
    }
    if (this.state.tool === "camera") {
      if (!this.start) { this.start = point; this.render(); return; }
      if (distance(this.start, point) < 0.1) return;
      const camera = { ...makeRenderCamera(this.start, point), ...this.store.project.renderCamera, position: { ...this.start }, target: { ...point } };
      this.store.update((project) => { project.renderCamera = camera; });
      this.start = null;
      this.events.tool("select");
      this.events.select({ kind: "camera", id: "render-camera" });
    } else if (this.state.tool === "wall" || this.state.tool === "room") {
      if (!this.start) {
        this.start = point;
        this.render();
        return;
      }
      if (distance(this.start, point) < 0.1) return;
      const a = { ...this.start },
        defaults = {
          thickness: this.state.thickness,
          height: this.state.height,
        };
      if (this.state.tool === "room") {
        if (Math.abs(a.x - point.x) < 0.3 || Math.abs(a.y - point.y) < 0.3)
          return;
        const corners = [
          a,
          { x: point.x, y: a.y },
          point,
          { x: a.x, y: point.y },
        ];
        this.store.update((project) =>
          corners.forEach((c, i) =>
            project.walls.push(makeWall(c, corners[(i + 1) % 4], defaults)),
          ),
        );
        this.start = null;
      } else {
        const wall = makeWall(a, point, defaults);
        const duplicate = this.store.project.walls.some(
          (w) =>
            (distance(w.a, a) < 0.01 && distance(w.b, point) < 0.01) ||
            (distance(w.b, a) < 0.01 && distance(w.a, point) < 0.01),
        );
        if (duplicate) {
          this.events.message("This wall already exists.");
          return;
        }
        const closing = this.store.project.walls.some((w) =>
          [w.a, w.b].some((p) => distance(p, point) < 0.01),
        );
        this.store.update((project) => project.walls.push(wall));
        this.start = closing ? null : point;
      }
    } else if (["door", "window"].includes(this.state.tool)) {
      const hit = this.nearestWall(point);
      if (!hit || hit.distance > Math.max(0.3, 12 / this.scale)) {
        this.events.message("Click a wall to place the opening.");
        return;
      }
      const width = this.state.tool === "door" ? 0.9 : 1.2,
        length = distance(hit.wall.a, hit.wall.b),
        margin = width / 2 + 0.1;
      if (length < width + 0.2) {
        this.events.message("This wall is too short for the opening.");
        return;
      }
      const at = Math.max(
        margin / length,
        Math.min(1 - margin / length, hit.t),
      );
      if (
        hit.wall.openings.some(
          (o) => Math.abs(o.at - at) * length < (o.width + width) / 2 + 0.1,
        )
      ) {
        this.events.message("An opening already occupies this position.");
        return;
      }
      const opening = { id: uid(), type: this.state.tool, at, width };
      this.store.update((project) =>
        project.walls.find((w) => w.id === hit.wall.id).openings.push(opening),
      );
      this.events.select({
        kind: "opening",
        id: opening.id,
        wallId: hit.wall.id,
      });
    } else if (this.state.tool.startsWith("furniture:")) {
      const f = {
        id: uid(),
        type: this.state.tool.split(":")[1],
        x: point.x,
        y: point.y,
        rotation: 0,
        elevation: catalog[this.state.tool.split(":")[1]].elevation || 0,
      };
      this.store.update((project) => project.furniture.push(f));
      this.events.select({ kind: "furniture", id: f.id });
      this.events.tool("select");
    }
    this.render();
  }
  cameraMarkup(camera) {
    const points = cameraFootprint(camera), selected = this.state.selected?.kind === "camera" || this.state.tool === "camera";
    const radius = 7 / this.scale, stroke = 1.5 / this.scale;
    return `<g class="plan-camera" aria-label="Render camera and field of view"><path d="M${points.map((p) => `${p.x},${p.y}`).join("L")}Z" fill="#bc7950" fill-opacity="${selected ? .14 : .07}" stroke="#bc7950" stroke-width="${stroke}" stroke-dasharray="${4 / this.scale} ${3 / this.scale}"/>${line(camera.position, camera.target, `stroke="#bc7950" stroke-width="${stroke}"`)}<circle data-camera-handle="position" cx="${camera.position.x}" cy="${camera.position.y}" r="${radius}" fill="#bc7950" stroke="white" stroke-width="${stroke}"/><circle data-camera-handle="target" cx="${camera.target.x}" cy="${camera.target.y}" r="${radius * .7}" fill="white" stroke="#bc7950" stroke-width="${stroke}"/><text x="${camera.position.x}" y="${camera.position.y - 14 / this.scale}" fill="#8e522d" font-size="${11 / this.scale}" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="${3 / this.scale}">Camera · ${camera.frame}</text></g>`;
  }
  furnitureMarkup(f) {
    const item = catalog[f.type],
      w = item.w,
      d = item.d;
    const selected = this.state.selected?.id === f.id;
    let inside = "";
    if (f.type === "sofa")
      inside = `<path d="M${-w / 2 + 0.17} ${d / 2}v${-d + 0.2}h${w - 0.34}v${d - 0.2}M0 ${-d / 2 + 0.2}v${d - 0.2}"/>`;
    if (f.type === "bed")
      inside = `<path d="M${-w / 2} ${-d / 2 + 0.6}h${w}M${-w / 2} ${d / 2 - 0.3}h${w}"/><rect x="${-w / 2 + 0.12}" y="${-d / 2 + 0.1}" width="${w / 2 - 0.18}" height="0.35" rx="0.06"/><rect x="0.06" y="${-d / 2 + 0.1}" width="${w / 2 - 0.18}" height="0.35" rx="0.06"/>`;
    if (f.type === "kitchen")
      inside =
        '<rect x="-0.98" y="-0.22" width="0.5" height="0.44" rx="0.06"/><circle cx="0.65" cy="0" r="0.16"/><circle cx="0.95" cy="0" r="0.1"/><path d="M0.25 -0.325v0.65"/>';
    if (f.type === "bath")
      inside = `<rect x="${-w / 2 + 0.1}" y="${-d / 2 + 0.12}" width="${w - 0.2}" height="${d - 0.24}" rx="0.23"/><circle cx="0" cy="${-d / 2 + 0.25}" r="0.035"/>`;
    if (f.type === "table")
      inside = [-0.45, 0.45]
        .map(
          (x) =>
            `<rect x="${x - 0.16}" y="${-d / 2 - 0.28}" width="0.32" height="0.24" rx="0.06"/><rect x="${x - 0.16}" y="${d / 2 + 0.04}" width="0.32" height="0.24" rx="0.06"/>`,
        )
        .join("");
    if (f.type === "plant")
      inside =
        '<circle r="0.32" fill="#b6c5a9"/><path d="M-.2 -.2.2.2M-.2.2.2-.2M0-.3V.3M-.3 0H.3"/>';
    return `<g transform="translate(${f.x} ${f.y}) rotate(${f.rotation})" stroke="${selected ? "#c67746" : "#929b88"}" stroke-width="0.025" fill="none">${f.type !== "plant" ? `<rect x="${-w / 2}" y="${-d / 2}" width="${w}" height="${d}" rx="0.055" fill="${item.color}" fill-opacity=".22"/>` : ""}${inside}${selected ? `<rect x="${-w / 2 - 0.12}" y="${-d / 2 - 0.12}" width="${w + 0.24}" height="${d + 0.24}" stroke-dasharray=".09 .07"/>` : ""}</g>`;
  }
  wallMarkup(w) {
    const length = distance(w.a, w.b);
    if (length < 0.01) return "";
    const angle = (Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x) * 180) / Math.PI;
    const selected = this.state.selected?.id === w.id;
    const color = selected ? "#bc7950" : "#46564d";
    let markup = `<g transform="translate(${w.a.x} ${w.a.y}) rotate(${angle})"><rect x="${-w.thickness / 2}" y="${-w.thickness / 2}" width="${length + w.thickness}" height="${w.thickness}" fill="${color}"/>`;
    for (const o of w.openings) {
      const x = o.at * length - o.width / 2,
        chosen = this.state.selected?.id === o.id;
      markup += `<g stroke="${chosen ? "#bc7950" : "#6b8179"}" stroke-width=".027" fill="none"><rect x="${x}" y="${-w.thickness / 2 - 0.015}" width="${o.width}" height="${w.thickness + 0.03}" fill="#f6f5ef" stroke="none"/>`;
      if (o.type === "window")
        markup += `<rect x="${x}" y="${-w.thickness / 2}" width="${o.width}" height="${w.thickness}"/><path d="M${x} 0h${o.width}"/>`;
      else
        markup += `<path d="M${x} 0v${o.width}M${x} ${o.width}a${o.width} ${o.width} 0 0 0 ${o.width} ${-o.width}"/>`;
      markup += "</g>";
    }
    markup += "</g>";
    if (selected)
      for (const p of [w.a, w.b])
        markup += `<circle cx="${p.x}" cy="${p.y}" r="${5 / this.scale}" fill="#fff" stroke="#bc7950" stroke-width="${1.8 / this.scale}"/>`;
    return markup;
  }
  dimensions(walls) {
    return walls
      .map((w) => {
        const length = distance(w.a, w.b);
        if (length < 0.5) return "";
        const dx = (w.b.x - w.a.x) / length,
          dy = (w.b.y - w.a.y) / length;
        const normal = { x: dy * 0.42, y: -dx * 0.42 },
          a = { x: w.a.x + normal.x, y: w.a.y + normal.y },
          b = { x: w.b.x + normal.x, y: w.b.y + normal.y };
        let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (angle > 90 || angle < -90) angle += 180;
        return `<g stroke="#90998a" stroke-width=".012">${line(a, b)}${[a, b].map((p) => line({ x: p.x - 0.06, y: p.y - 0.09 }, { x: p.x + 0.06, y: p.y + 0.09 })).join("")}</g><text transform="translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2}) rotate(${angle})" y="-.09" text-anchor="middle" font-size=".18" fill="#798373" font-family="monospace">${format(length)} m</text>`;
      })
      .join("");
  }
  render() {
    const project = this.preview || this.store.project,
      rooms = findRooms(project.walls);
    const roomMarkup = rooms
      .map(
        (room, i) =>
          `<path d="${[room.polygon, ...room.holes].map((polygon) => `M${polygon.map((p) => `${p.x},${p.y}`).join("L")}Z`).join(" ")}" fill-rule="evenodd" fill="${surfaceMaterials[floorFinish(project, room).material].color}" fill-opacity=".35" stroke="${this.state.selected?.id === room.id ? "#bc7950" : "none"}" stroke-width=".04"/>`,
      )
      .join("");
    const labels = rooms
      .map(
        (room, i) =>
          `<g text-anchor="middle" fill="#57624f" font-family="'Manrope', sans-serif"><text x="${room.center.x}" y="${room.center.y - 0.08}" font-size=".22" font-weight="600" paint-order="stroke" stroke="#f1f2e8" stroke-width=".06" stroke-linejoin="round">Room ${String(i + 1).padStart(2, "0")}</text><text x="${room.center.x}" y="${room.center.y + 0.24}" font-size=".18" fill="#89917e" paint-order="stroke" stroke="#f1f2e8" stroke-width=".05">${format(room.area, 1)} m²</text></g>`,
      )
      .join("");
    const grid = this.state.grid
      ? `<rect width="100%" height="100%" fill="url(#grid)"/>`
      : "";
    const step = this.scale;
    let preview = "";
    if (this.start && this.hover && this.state.tool !== "camera") {
      if (this.state.tool === "room")
        preview = `<rect x="${Math.min(this.start.x, this.hover.x)}" y="${Math.min(this.start.y, this.hover.y)}" width="${Math.abs(this.start.x - this.hover.x)}" height="${Math.abs(this.start.y - this.hover.y)}" fill="#bc7950" fill-opacity=".08" stroke="#bc7950" stroke-width=".06" stroke-dasharray=".15 .1"/>`;
      else
        preview = line(
          this.start,
          this.hover,
          `stroke="#bc7950" stroke-width="${this.state.thickness}" opacity=".65"`,
        );
      preview += `<text x="${(this.start.x + this.hover.x) / 2}" y="${(this.start.y + this.hover.y) / 2 - 0.3}" font-size=".22" text-anchor="middle" fill="#a86137" font-family="monospace">${format(distance(this.start, this.hover))} m</text>`;
    }
    if (this.hover && ["wall", "room"].includes(this.state.tool))
      preview += `<circle cx="${this.hover.x}" cy="${this.hover.y}" r="${4 / this.scale}" fill="#fff" stroke="#bc7950" stroke-width="${1.5 / this.scale}"/>`;
    if (this.hover && this.state.tool.startsWith("furniture:"))
      preview += `<g opacity=".5">${this.furnitureMarkup({ ...this.hover, type: this.state.tool.split(":")[1], rotation: 0 })}</g>`;
    let camera = project.renderCamera;
    if (this.state.tool === "camera" && this.start && this.hover && distance(this.start, this.hover) >= 0.1) {
      camera = { ...makeRenderCamera(this.start, this.hover), ...project.renderCamera, position: this.start, target: this.hover };
    }
    const cameraMarkup = camera && validRenderCamera(camera) ? this.cameraMarkup(camera) : "";
    this.events.camera?.(cameraMarkup && (this.state.selected?.kind === "camera" || this.state.tool === "camera") ? camera : null);
    this.svg.setAttribute(
      "viewBox",
      `0 0 ${this.el.clientWidth || 100} ${this.el.clientHeight || 100}`,
    );
    this.svg.innerHTML = `<defs><pattern id="small-grid" width="${step / 10}" height="${step / 10}" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r=".55" fill="#c4c8bb"/></pattern><pattern id="grid" width="${step}" height="${step}" x="${this.offset.x % step}" y="${this.offset.y % step}" patternUnits="userSpaceOnUse"><rect width="${step}" height="${step}" fill="url(#small-grid)"/><path d="M${step} 0H0V${step}" fill="none" stroke="#d9ddd0" stroke-width=".6"/></pattern></defs>${grid}<g class="plan-world" transform="translate(${this.offset.x} ${this.offset.y}) scale(${this.scale})">${roomMarkup}${this.state.furniture ? project.furniture.map((f) => this.furnitureMarkup(f)).join("") : ""}${labels}${project.walls.map((w) => this.wallMarkup(w)).join("")}${this.state.dimensions ? this.dimensions(project.walls) : ""}${preview}${cameraMarkup}</g>`;
    this.svg.style.cursor =
      this.drag?.kind === "pan"
        ? "grabbing"
        : this.state.tool === "hand" || this.state.space
          ? "grab"
          : this.state.tool === "select"
            ? "default"
            : "crosshair";
  }
  exportSVG() {
    const b = bounds(this.store.project),
      padding = 1.2;
    const content = this.svg.querySelector(".plan-world").innerHTML;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.minX - padding} ${b.minY - padding} ${b.maxX - b.minX + padding * 2} ${b.maxY - b.minY + padding * 2}" width="1200" height="1000"><title>${escape(this.store.project.name)}</title><rect x="${b.minX - padding}" y="${b.minY - padding}" width="100%" height="100%" fill="#f6f5ef"/>${content}</svg>`;
  }
}
