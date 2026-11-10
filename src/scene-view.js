import { planRenderCamera } from "./render-test-scene.js";
import { cameraFrames } from "./camera-model.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { bounds, catalog, distance, findRooms } from "./model.js";
import { buildWallSolids, openingBounds } from "./wall-geometry.js";
import { FurnitureAssets } from "./furniture-assets.js";
import {
  surfaceMaterials,
  floorFinish,
  wallFinish,
} from "./surface-materials.js";
import { SurfaceTextures, applySurfaceUVs } from "./surface-textures.js";

export class SceneView {
  constructor(element, store, state, events) {
    this.el = element;
    this.store = store;
    this.state = state;
    this.events = events;
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch {
      this.el.innerHTML =
        '<div class="webgl-fallback">The 3D view requires WebGL.<br>You can continue drawing in 2D.</div>';
      this.failed = true;
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor("#e9ece4");
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3;
    this.renderer.domElement.setAttribute(
      "aria-label",
      "Interactive 3D model: drag to orbit, scroll to zoom.",
    );
    this.el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog("#e9ece4", 35, 85);
    this.camera = new THREE.OrthographicCamera(-9, 9, 9, -9, 0.1, 150);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.minZoom = 0.25;
    this.controls.maxZoom = 7;
    this.controls.addEventListener("change", () => {
      this.dirty = true;
    });
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#b8bba6", 3));
    const light = new THREE.DirectionalLight("#fff8e9", 4.2);
    light.position.set(-8, 20, 8);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    light.shadow.camera.left = -20;
    light.shadow.camera.right = 20;
    light.shadow.camera.top = 20;
    light.shadow.camera.bottom = -20;
    light.shadow.normalBias = 0.035;
    light.shadow.bias = -0.0002;
    light.shadow.radius = 3;
    this.scene.add(light);
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(1500, 1500),
      new THREE.MeshStandardMaterial({ color: "#e5e8dd", roughness: 1 }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = -0.2;
    plane.receiveShadow = true;
    this.scene.add(plane);
    this.grid = new THREE.GridHelper(100, 100, "#c8d0c0", "#d2d8ca");
    this.grid.position.y = -0.19;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.45;
    this.scene.add(this.grid);
    this.model = new THREE.Group();
    this.scene.add(this.model);
    this.furnitureLayer = new THREE.Group();
    this.scene.add(this.furnitureLayer);
    this.furnitureObjects = new Map();
    this.assets = new FurnitureAssets(this.renderer);
    this.surfaces = new SurfaceTextures(
      () => {
        this.rebuild();
        this.events?.surfaces?.();
      },
      Math.min(8, this.renderer.capabilities.getMaxAnisotropy()),
    );
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.renderer.domElement.addEventListener("pointerdown", (e) => {
      this.down = { x: e.clientX, y: e.clientY };
    });
    this.renderer.domElement.addEventListener("pointerup", (e) => {
      if (this.previewCamera) return;
      if (
        !this.down ||
        Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 5
      )
        return;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        (-(e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = this.raycaster
        .intersectObjects(
          [...this.model.children, ...this.furnitureLayer.children],
          true,
        )
        .find((h) => h.object.userData.selection);
      this.events.select(hit?.object.userData.selection || null);
    });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.el);
    this.renderer.setAnimationLoop(() => {
      this.controls.update();
      if (this.dirty && this.el.clientWidth && this.el.clientHeight) {
        this.renderer.render(this.scene, this.previewCamera || this.camera);
        this.dirty = false;
      }
    });
    this.rebuild();
    this.fit();
  }
  resize() {
    const width = this.el.clientWidth,
      height = this.el.clientHeight;
    if (!width || !height) return;
    const aspect = this.previewCamera?.aspect;
    const renderWidth = aspect ? Math.min(width, height * aspect) : width;
    const renderHeight = aspect ? renderWidth / aspect : height;
    this.renderer.setSize(renderWidth, renderHeight);
    this.renderer.domElement.style.width = `${renderWidth}px`;
    this.renderer.domElement.style.height = `${renderHeight}px`;
    const viewportAspect = width / height,
      span = this.span || 8;
    this.camera.left = -span * viewportAspect;
    this.camera.right = span * viewportAspect;
    this.camera.top = span;
    this.camera.bottom = -span;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }
  setShot(shot) {
    if (this.failed) return;
    const key = JSON.stringify(shot);
    if (this.shotKey === key) {
      this.grid.visible = this.state.grid && !shot;
      return;
    }
    this.shotKey = key;
    this.previewCamera = shot ? planRenderCamera(shot, cameraFrames[shot.frame]) : null;
    this.controls.enabled = !shot;
    this.grid.visible = this.state.grid && !shot;
    this.el.classList.toggle("camera-preview", !!shot);
    this.resize();
    this.dirty = true;
  }
  fit() {
    if (this.failed) return;
    const b = bounds(this.store.project),
      x = (b.minX + b.maxX) / 2,
      z = (b.minY + b.maxY) / 2;
    const size = Math.max(b.maxX - b.minX, b.maxY - b.minY, 6);
    const aspect = this.el.clientWidth / Math.max(this.el.clientHeight, 1);
    this.span = Math.max(size * 0.65, (size * 0.72) / Math.max(aspect, 0.4));
    this.camera.position.set(x + 13, 17, z + 15);
    this.controls.target.set(x, 0.4, z);
    this.camera.zoom = 1;
    this.controls.update();
    this.resize();
  }
  material(color, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
  }
  surfaceMaterial(id) {
    return (
      this.surfaces?.material(id) || this.material(surfaceMaterials[id].color)
    );
  }
  box(parent, size, position, color, selection, rounded = false) {
    const geometry = rounded
      ? new RoundedBoxGeometry(...size, 2, Math.min(...size) * 0.12)
      : new THREE.BoxGeometry(...size);
    const mesh = new THREE.Mesh(geometry, this.material(color));
    mesh.position.set(...position);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.selection = selection;
    parent.add(mesh);
    return mesh;
  }
  buildFurniture(f) {
    const item = catalog[f.type],
      selection = { kind: "furniture", id: f.id };
    const color = this.state.selected?.id === f.id ? "#c59872" : item.color;
    const group = new THREE.Group();
    group.position.set(f.x, f.elevation || 0, f.y);
    group.rotation.y = (-f.rotation * Math.PI) / 180;
    group.userData.type = f.type;
    this.furnitureLayer.add(group);
    if (item.assetId && this.assets) {
      group.userData.assetId = item.assetId;
      group.userData.assetStatus = "loading";
      const placeholder = this.box(
        group,
        [item.w, Math.max(item.h, 0.03), item.d],
        [0, item.h / 2, 0],
        "#b3bda7",
        selection,
      );
      placeholder.material.wireframe = true;
      placeholder.material.transparent = true;
      placeholder.material.opacity = 0.3;
      placeholder.castShadow = false;
      this.assets
        .acquire(item.assetId)
        .then(({ object, cached }) => {
          if (this.furnitureObjects.get(f.id) !== group) return;
          group.remove(placeholder);
          placeholder.geometry.dispose();
          placeholder.material.dispose();
          object.traverse((mesh) => {
            if (mesh.isMesh) mesh.userData.selection = selection;
          });
          group.add(object);
          group.userData.assetStatus = "ready";
          group.userData.cached = cached;
          this.dirty = true;
          this.events?.assets?.();
        })
        .catch((error) => {
          if (this.furnitureObjects.get(f.id) !== group) return;
          group.userData.assetStatus = "error";
          group.userData.assetError = error.message;
          placeholder.material.color.set("#bc7950");
          placeholder.material.opacity = 0.8;
          this.dirty = true;
          this.events?.assets?.();
        });
      return group;
    }
    const box = (size, pos, c = color, round = true) =>
      this.box(group, size, pos, c, selection, round);
    if (f.type === "sofa") {
      box([item.w, 0.28, item.d], [0, 0.25, 0]);
      box([item.w, 0.38, 0.18], [0, 0.57, -0.36]);
      for (const x of [-1.04, 1.04]) box([0.22, 0.35, 0.9], [x, 0.49, 0]);
      for (const x of [-0.48, 0.48])
        box([0.9, 0.12, 0.65], [x, 0.44, 0.08], "#b2bfa7");
    } else if (f.type === "table") {
      box([item.w, 0.09, item.d], [0, 0.75, 0]);
      for (const x of [-0.65, 0.65])
        for (const z of [-0.3, 0.3])
          box([0.06, 0.7, 0.06], [x, 0.35, z], "#7b705c", false);
      for (const x of [-0.45, 0.45])
        for (const z of [-0.66, 0.66]) {
          box([0.38, 0.07, 0.36], [x, 0.43, z], "#c7c3ac");
          box([0.38, 0.35, 0.06], [x, 0.6, z + Math.sign(z) * 0.15], "#c7c3ac");
          for (const dx of [-0.13, 0.13])
            box([0.04, 0.4, 0.3], [x + dx, 0.2, z], "#8d8e7a", false);
        }
    } else if (f.type === "bed") {
      box([1.65, 0.3, 2.05], [0, 0.2, 0], "#aa9984");
      box([1.6, 0.24, 2], [0, 0.44, 0], "#f6f1e5");
      box([1.6, 0.045, 1.2], [0, 0.58, 0.35], "#c6c8b3");
      box([1.7, 0.9, 0.12], [0, 0.45, -1.05], "#b8ac97");
      for (const x of [-0.4, 0.4])
        box([0.65, 0.12, 0.4], [x, 0.6, -0.7], "#fffaf0");
    } else if (f.type === "kitchen") {
      box([2.4, 0.85, 0.65], [0, 0.425, 0]);
      box([2.44, 0.06, 0.69], [0, 0.88, 0], "#e7ddca");
      box([0.48, 0.015, 0.4], [-0.7, 0.92, 0], "#85908b");
      box([0.6, 0.015, 0.45], [0.7, 0.92, 0], "#505954");
      for (const x of [-0.8, 0, 0.8])
        box([0.25, 0.025, 0.03], [x, 0.7, 0.34], "#727969");
    } else if (f.type === "bath") {
      box([0.8, 0.5, 1.7], [0, 0.25, 0], "#f3f3eb");
      box([0.6, 0.015, 1.4], [0, 0.505, 0], "#c1d0c9");
    } else if (f.type === "plant") {
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.16, 0.35, 24),
        this.material("#c8b79d"),
      );
      pot.position.y = 0.175;
      pot.userData.selection = selection;
      pot.castShadow = true;
      group.add(pot);
      for (let i = 0; i < 7; i++) {
        const leaf = new THREE.Mesh(
          new THREE.SphereGeometry(0.18, 10, 8),
          this.material(i % 2 ? "#80936c" : "#6a805b"),
        );
        leaf.scale.set(0.55, 1.7, 0.7);
        leaf.position.set(
          Math.sin(i * 2.4) * 0.18,
          0.6 + (i % 3) * 0.13,
          Math.cos(i * 2.4) * 0.18,
        );
        leaf.rotation.z = Math.sin(i) * 0.65;
        leaf.userData.selection = selection;
        leaf.castShadow = true;
        group.add(leaf);
      }
    } else {
      this.box(
        group,
        [item.w, item.h, item.d],
        [0, item.h / 2, 0],
        item.color,
        selection,
      );
    }
    return group;
  }
  removeFurniture(id) {
    const group = this.furnitureObjects.get(id);
    if (!group) return;
    group.traverse((object) => {
      if (object.userData.sharedAsset) return;
      object.geometry?.dispose();
      if (object.material)
        [].concat(object.material).forEach((material) => material.dispose());
    });
    group.removeFromParent();
    this.furnitureObjects.delete(id);
    if (group.userData.assetId) this.assets?.release(group.userData.assetId);
  }
  syncFurniture() {
    this.furnitureLayer ||= new THREE.Group();
    this.furnitureObjects ||= new Map();
    const ids = new Set(this.store.project.furniture.map((f) => f.id));
    for (const [id, group] of this.furnitureObjects) {
      const current = this.store.project.furniture.find((f) => f.id === id);
      if (!ids.has(id) || group.userData.type !== current.type)
        this.removeFurniture(id);
    }
    for (const furniture of this.store.project.furniture) {
      let group = this.furnitureObjects.get(furniture.id);
      if (!group) {
        group = this.buildFurniture(furniture);
        this.furnitureObjects.set(furniture.id, group);
      }
      group.position.set(furniture.x, furniture.elevation || 0, furniture.y);
      group.rotation.y = (-furniture.rotation * Math.PI) / 180;
      const selected = this.state.selected?.id === furniture.id;
      let outline = group.getObjectByName("selection-outline");
      if (selected && !outline) {
        const item = catalog[furniture.type];
        const box = new THREE.BoxGeometry(
          item.w + 0.025,
          Math.max(item.h, 0.03) + 0.025,
          item.d + 0.025,
        );
        outline = new THREE.LineSegments(
          new THREE.EdgesGeometry(box),
          new THREE.LineBasicMaterial({ color: "#bc7950" }),
        );
        box.dispose();
        outline.name = "selection-outline";
        outline.position.y = item.h / 2;
        group.add(outline);
      }
      if (outline) outline.visible = selected;
    }
    this.furnitureLayer.visible = this.state.furniture;
    this.events?.assets?.();
  }
  retryFurniture(id) {
    const assetId = this.furnitureObjects.get(id)?.userData.assetId;
    for (const [key, group] of this.furnitureObjects) {
      if (
        key === id ||
        (assetId &&
          group.userData.assetId === assetId &&
          group.userData.assetStatus === "error")
      )
        this.removeFurniture(key);
    }
    this.syncFurniture();
    this.dirty = true;
  }
  furnitureStatus(id) {
    return this.furnitureObjects?.get(id)?.userData;
  }
  assetSummary() {
    const summary = { loading: 0, error: 0, ready: 0 };
    for (const group of this.furnitureObjects?.values() || []) {
      if (Object.hasOwn(summary, group.userData.assetStatus))
        summary[group.userData.assetStatus]++;
    }
    return summary;
  }
  rebuild() {
    if (this.failed) return;
    this.model.traverse((obj) => {
      obj.geometry?.dispose();
      if (obj.material)
        (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach(
          (m) => m.dispose(),
        );
    });
    this.model.clear();
    this.grid.visible = this.state.grid && !this.previewCamera;
    const rooms = findRooms(this.store.project.walls);
    rooms.forEach((room) => {
      const finish = floorFinish(this.store.project, room);
      const shape = new THREE.Shape(
        room.polygon.map((p) => new THREE.Vector2(p.x, -p.y)),
      );
      room.holes.forEach((polygon) =>
        shape.holes.push(
          new THREE.Path(polygon.map((p) => new THREE.Vector2(p.x, -p.y))),
        ),
      );
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: 0.12,
        bevelEnabled: false,
      });
      geometry.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(
        geometry,
        this.surfaceMaterial(finish.material),
      );
      applySurfaceUVs(geometry, finish);
      mesh.userData.selection = { kind: "room", id: room.id };
      mesh.position.y = -0.12;
      mesh.receiveShadow = true;
      this.model.add(mesh);
      if (this.state.selected?.id === room.id) {
        const points = [room.polygon, ...room.holes].flatMap((polygon) =>
          polygon.flatMap((p, index) => {
            const q = polygon[(index + 1) % polygon.length];
            return [
              new THREE.Vector3(p.x, 0.015, p.y),
              new THREE.Vector3(q.x, 0.015, q.y),
            ];
          }),
        );
        this.model.add(
          new THREE.LineSegments(
            new THREE.BufferGeometry().setFromPoints(points),
            new THREE.LineBasicMaterial({ color: "#bc7950" }),
          ),
        );
      }
    });
    const walls = new Map(
      this.store.project.walls.map((wall) => [wall.id, wall]),
    );
    for (const solid of buildWallSolids(this.store.project.walls, {
      cutaway: this.state.cutaway,
    })) {
      const wall = walls.get(solid.wallId);
      const shape = new THREE.Shape(
        solid.polygon[0].map(([x, z]) => new THREE.Vector2(x, -z)),
      );
      for (const ring of solid.polygon.slice(1))
        shape.holes.push(
          new THREE.Path(ring.map(([x, z]) => new THREE.Vector2(x, -z))),
        );
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: solid.top - solid.bottom,
        bevelEnabled: false,
        steps: 1,
      });
      geometry.rotateX(-Math.PI / 2);
      const finish = wallFinish(wall);
      applySurfaceUVs(geometry, finish, { wall, bottom: solid.bottom });
      const mesh = new THREE.Mesh(
        geometry,
        this.surfaceMaterial(finish.material),
      );
      if (this.state.selected?.id === wall.id) {
        const outline = new THREE.LineSegments(
          new THREE.EdgesGeometry(geometry),
          new THREE.LineBasicMaterial({ color: "#bc7950" }),
        );
        outline.position.y = solid.bottom;
        this.model.add(outline);
      }
      mesh.position.y = solid.bottom;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.selection = { kind: "wall", id: wall.id };
      this.model.add(mesh);
    }
    this.store.project.walls.forEach((w) => {
      const length = distance(w.a, w.b),
        height = this.state.cutaway ? Math.min(1.2, w.height) : w.height;
      const group = new THREE.Group();
      group.position.set(w.a.x, 0, w.a.y);
      group.rotation.y = -Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x);
      this.model.add(group);
      [...w.openings]
        .sort((a, b) => a.at - b.at)
        .forEach((o) => {
          const from = o.at * length - o.width / 2,
            to = from + o.width;
          const { bottom, top } = openingBounds(w, o);
          const selected = { kind: "opening", id: o.id, wallId: w.id };
          const frameColor =
            this.state.selected?.id === o.id ? "#bc7950" : "#a2aea0";
          if (height > bottom) {
            const visibleTop = Math.min(top, height),
              frameH = visibleTop - bottom;
            for (const x of [from + 0.025, to - 0.025])
              this.box(
                group,
                [0.05, frameH, w.thickness + 0.025],
                [x, bottom + frameH / 2, 0],
                frameColor,
                selected,
              );
            if (top <= height)
              this.box(
                group,
                [o.width - 0.1, 0.05, w.thickness + 0.025],
                [(from + to) / 2, top - 0.025, 0],
                frameColor,
                selected,
              );
            if (o.type === "window") {
              const paneHeight = frameH - (top <= height ? 0.05 : 0);
              const paneWidth = (o.width - 0.14) / 2;
              for (const side of [-1, 1]) {
                const glass = new THREE.Mesh(
                  new THREE.BoxGeometry(paneWidth, paneHeight, 0.02),
                  this.material("#bad3cf", {
                    transparent: true,
                    opacity: 0.4,
                    roughness: 0.15,
                    depthWrite: false,
                  }),
                );
                glass.position.set(
                  (from + to) / 2 + side * (0.02 + paneWidth / 2),
                  bottom + paneHeight / 2,
                  0,
                );
                glass.userData.selection = selected;
                group.add(glass);
              }
              this.box(
                group,
                [0.04, paneHeight, 0.05],
                [(from + to) / 2, bottom + paneHeight / 2, 0],
                frameColor,
                selected,
              );
            }
          }
        });
    });
    this.syncFurniture();
    this.events?.surfaces?.();
    this.dirty = true;
  }
  capture() {
    if (this.failed) throw new Error("The 3D view is unavailable.");
    if (this.surfaces?.summary().loading)
      throw new Error(
        "Textures are still loading. Try again shortly.",
      );
    if (this.assetSummary().loading)
      throw new Error(
        "3D objects are still loading. Try again shortly.",
      );
    this.renderer.render(this.scene, this.previewCamera || this.camera);
    const canvas = document.createElement("canvas");
    canvas.width = this.renderer.domElement.width;
    canvas.height = this.renderer.domElement.height;
    const context = canvas.getContext("2d");
    context.drawImage(this.renderer.domElement, 0, 0);
    if (this.assetSummary().ready) {
      const size = Math.max(10, Math.round(canvas.width / 100));
      context.font = `${size}px sans-serif`;
      context.fillStyle = "#f9faf4e8";
      context.fillRect(0, canvas.height - size * 3, canvas.width, size * 3);
      context.fillStyle = "#52634a";
      context.fillText(
        "3D : Amazon.com / ABO · GLB : CodePawl · CC BY 4.0",
        size,
        canvas.height - size * 1.1,
      );
    }
    return canvas.toDataURL("image/png");
  }
}
