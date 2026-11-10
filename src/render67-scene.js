import * as THREE from "three";

function attributeValues(attribute, size) {
  const values = new Float32Array(attribute.count * size);
  const getters = ["getX", "getY", "getZ", "getW"];
  for (let i = 0; i < attribute.count; i++) {
    for (let j = 0; j < size; j++)
      values[i * size + j] = attribute[getters[j]](i);
  }
  return values;
}

export function geometryTo67(source, start = 0, count = Infinity) {
  const geometry = source.attributes.normal ? source : source.clone();
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const position = geometry.attributes.position;
  const total = geometry.index?.count ?? position.count;
  const length = Math.max(0, Math.min(count, total - start));
  const result = {
    positions: attributeValues(position, 3),
    normals: attributeValues(geometry.attributes.normal, 3),
    indices: Uint32Array.from({ length }, (_, i) =>
      geometry.index ? geometry.index.getX(i + start) : i + start,
    ),
  };
  if (geometry.attributes.uv)
    result.uvs = attributeValues(geometry.attributes.uv, 2);
  if (geometry !== source) geometry.dispose();
  return result;
}

export function materialTo67(material, textureCache = new Map()) {
  const result = {
    tag: "gltf",
    color: material.color?.toArray() ?? [1, 1, 1],
    roughness: material.roughness ?? 0.85,
    metallic: material.metalness ?? 0,
    emission: material.emissiveIntensity ?? 0,
    emissiveColor: material.emissive?.toArray() ?? [0, 0, 0],
    opacity: material.opacity ?? 1,
    alphaMode: material.transparent
      ? "blend"
      : material.alphaTest
        ? "mask"
        : "opaque",
    alphaCutoff: material.alphaTest || 0.5,
    doubleSided: material.side === THREE.DoubleSide,
  };
  const descriptor = (texture, colorSpace) => {
    const key = `${texture.uuid}:${colorSpace}`;
    if (!textureCache.has(key))
      textureCache.set(key, {
        image: texture.image,
        flipY: texture.flipY,
        colorSpace,
        wrapS: texture.wrapS === THREE.RepeatWrapping ? 10497 : 33071,
        wrapT: texture.wrapT === THREE.RepeatWrapping ? 10497 : 33071,
        minFilter: 9987,
        magFilter: 9729,
      });
    return textureCache.get(key);
  };
  if (material.map?.image) result.map = descriptor(material.map, "srgb");
  if (material.normalMap?.image) {
    result.normalMap = descriptor(material.normalMap, "linear");
    result.normalScale = material.normalScale.toArray();
  }
  // Surface roughness images are grayscale: G carries roughness; metallic stays zero.
  if (material.roughnessMap?.image)
    result.metallicRoughnessMap = descriptor(material.roughnessMap, "linear");
  return result;
}

// Copy the current geometry before asynchronous asset loading: subsequent editor
// changes may dispose the original Three.js buffers. Imported assets use their
// own loader below so that all PBR texture channels survive the engine boundary.
export function collect67Scene(roots) {
  const parts = [],
    assets = [],
    geometryCache = new Map(),
    materialCache = new Map(),
    textureCache = new Map();
  function visit(object) {
    if (!object.visible) return;
    if (object.userData.assetId) {
      assets.push({
        id: object.userData.assetId,
        matrix: object.matrixWorld.clone(),
      });
      return;
    }
    if (object.isMesh && !object.material?.wireframe) {
      const materials = Array.isArray(object.material)
        ? object.material
        : [object.material];
      const groups = Array.isArray(object.material)
        ? object.geometry.groups
        : [{ start: 0, count: Infinity, materialIndex: 0 }];
      for (const group of groups) {
        const material = materials[group.materialIndex];
        if (!material?.visible) continue;
        const key = `${object.geometry.uuid}:${group.start}:${group.count}`;
        if (!geometryCache.has(key))
          geometryCache.set(
            key,
            geometryTo67(object.geometry, group.start, group.count),
          );
        if (!materialCache.has(material))
          materialCache.set(material, materialTo67(material, textureCache));
        parts.push({
          name: object.name || object.uuid,
          geometry: geometryCache.get(key),
          matrix: new Float32Array(object.matrixWorld.elements),
          material: materialCache.get(material),
          castShadow: object.castShadow,
          receiveShadow: object.receiveShadow,
        });
      }
    }
    object.children.forEach(visit);
  }
  roots.forEach((root) => {
    root.updateWorldMatrix(true, true);
    visit(root);
  });
  return { parts, assets };
}

export function place67Asset(parts, worldMatrix) {
  const bounds = new THREE.Box3();
  for (const part of parts) {
    const box = new THREE.Box3().setFromArray(part.geometry.positions);
    box.applyMatrix4(new THREE.Matrix4().fromArray(part.matrix));
    bounds.union(box);
  }
  if (bounds.isEmpty())
    throw new Error("The model contains no geometry.");
  const center = bounds.getCenter(new THREE.Vector3());
  const placement = worldMatrix
    .clone()
    .multiply(
      new THREE.Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z),
    );
  return parts.map((part) => ({
    ...part,
    matrix: new Float32Array(
      placement.clone().multiply(new THREE.Matrix4().fromArray(part.matrix))
        .elements,
    ),
  }));
}

export function camera67(camera, target) {
  return {
    eye: camera.position.toArray(),
    target: target.toArray(),
    up: camera.up.toArray(),
    near: camera.near,
    far: camera.far,
    projection: "orthographic",
    orthographicHeight: (camera.top - camera.bottom) / camera.zoom,
  };
}
