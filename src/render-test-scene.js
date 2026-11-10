import * as THREE from "three";
import { cameraFrames } from "./camera-model.js";
import { pointInRoom } from "./surface-materials.js";

export const renderPresets = {
  daylight: { name: "Daylight", environment: "/environments/overcast_soil_1k.hdr", intensity: 1, rotation: 90 },
  studio: { name: "Soft studio", environment: "/environments/studio_small_09_1k.hdr", intensity: 1, rotation: 30 },
  evening: { name: "Late sun", environment: "/environments/overcast_soil_1k.hdr", intensity: 0.4, rotation: 90, sun: 3, colour: "#ffd6a2", position: [-12, 6, 5] },
};

// Render-owned resources: the editor's buffers and materials are never modified or released.
export function cloneRenderScene(source) {
  const scene = source.clone(true);
  const geometries = new Map(), materials = new Map(), textures = new Map();
  const texture = (original) => {
    if (!textures.has(original)) textures.set(original, original.clone());
    return textures.get(original);
  };
  const material = (original) => {
    if (!materials.has(original)) {
      const copy = original.clone();
      for (const [key, value] of Object.entries(original))
        if (value?.isTexture) copy[key] = texture(value);
      materials.set(original, copy);
    }
    return materials.get(original);
  };
  const guides = [];
  scene.traverse((object) => {
    if (object.isLine || object.isHelper) guides.push(object);
    if (object.geometry) {
      if (!geometries.has(object.geometry)) geometries.set(object.geometry, object.geometry.clone());
      object.geometry = geometries.get(object.geometry);
    }
    if (object.material)
      object.material = Array.isArray(object.material) ? object.material.map(material) : material(object.material);
  });
  guides.forEach((object) => object.removeFromParent());
  if (scene.background?.isTexture) scene.background = texture(scene.background);
  if (scene.environment?.isTexture) scene.environment = texture(scene.environment);
  let disposed = false;
  return {
    scene, textures: [...textures.values()],
    dispose() {
      if (disposed) return;
      disposed = true;
      // Include resources added during render preparation, and ones replaced along the way.
      const allGeometries = new Set(geometries.values()), allMaterials = new Set(materials.values()), allTextures = new Set(textures.values());
      scene.traverse((object) => {
        object.shadow?.dispose();
        if (object.geometry) allGeometries.add(object.geometry);
        for (const material of object.material ? [].concat(object.material) : []) {
          allMaterials.add(material);
          Object.values(material).forEach((value) => { if (value?.isTexture) allTextures.add(value); });
        }
      });
      allGeometries.forEach((value) => value.dispose());
      allMaterials.forEach((value) => value.dispose());
      allTextures.forEach((value) => value.dispose());
      scene.clear();
    },
  };
}

export function renderCamera(source, width, height, { perspective = false, target } = {}) {
  let camera = source.clone();
  if (perspective && source.isOrthographicCamera) {
    camera = new THREE.PerspectiveCamera(45, width / height, 0.05, 500);
    const aim = target || new THREE.Vector3();
    const direction = source.position.clone().sub(aim).normalize();
    const halfHeight = (source.top - source.bottom) / (2 * source.zoom);
    camera.position.copy(aim).addScaledVector(direction, halfHeight / Math.tan(THREE.MathUtils.degToRad(22.5)));
    camera.lookAt(aim);
  } else if (camera.isOrthographicCamera) {
    const centre = (camera.left + camera.right) / 2;
    const halfWidth = ((camera.top - camera.bottom) * width) / height / 2;
    camera.left = centre - halfWidth;
    camera.right = centre + halfWidth;
  } else if (camera.isPerspectiveCamera) camera.aspect = width / height;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

export function planRenderCamera(shot, aspect = cameraFrames[shot.frame]) {
  const camera = new THREE.PerspectiveCamera(shot.fov, aspect, 0.04, 1500);
  camera.position.set(shot.position.x, shot.height, shot.position.y);
  camera.lookAt(shot.target.x, shot.targetHeight, shot.target.y);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

export function interiorCamera(room, width, height, angle = 0) {
  const centre = room.center;
  const direction = new THREE.Vector2(Math.cos(angle), Math.sin(angle));
  // Walk outwards inside the detected room, then leave space behind the lens.
  let distance = 0;
  for (let step = 0.1; step <= 100; step += 0.1) {
    const p = { x: centre.x + direction.x * step, y: centre.y + direction.y * step };
    if (!pointInRoom(p, room)) break;
    distance = step;
  }
  distance = Math.max(0, distance - 0.55);
  const camera = new THREE.PerspectiveCamera(65, width / height, 0.04, 250);
  camera.position.set(centre.x + direction.x * distance, 1.55, centre.y + direction.y * distance);
  camera.lookAt(centre.x - direction.x, 1.45, centre.y - direction.y);
  camera.updateMatrixWorld(true);
  return camera;
}

export function prepareArchitecture(scene, project, rooms, interior) {
  scene.fog = null;
  scene.background = null;
  scene.environment = null;
  scene.traverse((object) => {
    if (!object.isMesh) return;
    const selection = object.userData.selection;
    for (const material of [].concat(object.material)) {
      if (["wall", "room"].includes(selection?.kind))
        material.userData.cpuRenderer = { ...material.userData.cpuRenderer, bevel: 0.002 };
    }
    // Only the editor's window panes, never arbitrary translucent furniture.
    if (selection?.kind === "opening" && object.material.transparent && object.material.opacity === 0.4) {
      object.material.dispose();
      object.material = new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.025, metalness: 0, transmission: 1, ior: 1.5, thickness: 0 });
    }
  });
  if (!interior) return;
  for (const room of rooms) {
    const heights = project.walls.filter((wall) => room.wallIds.includes(wall.id)).map((wall) => wall.height);
    if (!heights.length) continue;
    const shape = new THREE.Shape(room.polygon.map((point) => new THREE.Vector2(point.x, -point.y)));
    for (const hole of room.holes)
      shape.holes.push(new THREE.Path(hole.map((point) => new THREE.Vector2(point.x, -point.y))));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.12, steps: 1, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    const ceiling = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: "#e8e6e1", roughness: 0.85 }));
    ceiling.position.y = Math.min(...heights);
    ceiling.name = "Render ceiling";
    scene.add(ceiling);
  }
}

export function applyRenderLighting(scene, preset, centre = new THREE.Vector3()) {
  const settings = renderPresets[preset];
  if (!settings) throw new Error("Unknown lighting preset.");
  const lights = [];
  scene.traverse((object) => { if (object.isLight) lights.push(object); });
  lights.forEach((light) => { light.shadow?.dispose(); light.removeFromParent(); });
  // The HDR environment lights the scene. A hemisphere fill would bypass occlusion.
  if (settings.sun) {
    const sun = new THREE.DirectionalLight(settings.colour, settings.sun);
    sun.position.copy(centre).add(new THREE.Vector3(...settings.position));
    sun.target.position.copy(centre);
    scene.add(sun, sun.target);
  }
  return { kind: "hdri", url: settings.environment, intensity: settings.intensity, rotation: settings.rotation };
}

export async function probeWebGPU({ secure = globalThis.isSecureContext, gpu = globalThis.navigator?.gpu } = {}) {
  if (!secure) return { available: false, reason: "WebGPU requires HTTPS or localhost. Open this project over HTTPS to render from another computer." };
  if (!gpu) return { available: false, reason: "This browser does not expose WebGPU. Use a browser with WebGPU enabled." };
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return { available: false, reason: "No WebGPU adapter is available. Check your browser and graphics settings." };
    const info = adapter.info;
    return { available: true, adapter: { vendor: info?.vendor || "", architecture: info?.architecture || "", device: info?.device || "", description: info?.description || "" }, features: [...adapter.features] };
  } catch (error) {
    return { available: false, reason: `WebGPU could not start: ${error.message}` };
  }
}
