import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { ABO_REVISION, assetURL } from "./abo-catalog.js";

const CACHE_NAME = `zbuild-abo-${ABO_REVISION}`;

function validGLB(data) {
  if (data.byteLength < 12) return false;
  const header = new DataView(data);
  return (
    header.getUint32(0, true) === 0x46546c67 &&
    header.getUint32(4, true) === 2 &&
    header.getUint32(8, true) === data.byteLength
  );
}

export function normalizeAsset(model) {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty() || !Number.isFinite(box.min.y))
    throw new Error("Modèle 3D vide ou invalide.");
  const center = box.getCenter(new THREE.Vector3());
  const root = new THREE.Group();
  // Translation only: retain the source's metre scale and proportions.
  model.position.x -= center.x;
  model.position.y -= box.min.y;
  model.position.z -= center.z;
  root.add(model);
  root.traverse((object) => {
    if (!object.isMesh) return;
    object.castShadow = true;
    object.receiveShadow = true;
    object.userData.sharedAsset = true;
  });
  root.updateMatrixWorld(true);
  return root;
}

function disposeTemplate(root) {
  const geometries = new Set(),
    materials = new Set(),
    textures = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of object.material ? [].concat(object.material) : []) {
      materials.add(material);
      Object.values(material).forEach((value) => {
        if (value?.isTexture) textures.add(value);
      });
    }
  });
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  textures.forEach((t) => t.dispose());
}

export async function fetchAsset(
  url,
  { fetcher = globalThis.fetch, cacheStorage = globalThis.caches } = {},
) {
  let cache;
  try {
    cache = await cacheStorage?.open(CACHE_NAME);
    const cached = await cache?.match(url);
    if (cached) {
      const data = await cached.arrayBuffer();
      if (validGLB(data)) return { data, cached: true };
      await cache.delete(url);
    }
  } catch {
    /* Storage may be disabled; loading still works. */
  }
  const response = await fetcher(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok)
    throw new Error(`Téléchargement impossible (HTTP ${response.status}).`);
  const data = await response.arrayBuffer();
  if (!validGLB(data))
    throw new Error("Le fichier reçu n’est pas un modèle GLB.");
  let cached = false;
  try {
    if (cache) {
      await cache.put(
        url,
        new Response(data, {
          headers: { "Content-Type": "model/gltf-binary" },
        }),
      );
      cached = true;
    }
  } catch {
    /* A full cache must not discard a downloaded model. */
  }
  return { data, cached };
}

export class FurnitureAssets {
  constructor(renderer, { load, maxIdle = 12 } = {}) {
    this.entries = new Map();
    this.maxIdle = maxIdle;
    this.queue = [];
    this.active = 0;
    if (load) this.load = load;
    else {
      this.ktx2 = new KTX2Loader()
        .setTranscoderPath("/decoders/basis/")
        .setWorkerLimit(2)
        .detectSupport(renderer);
      this.loader = new GLTFLoader()
        .setMeshoptDecoder(MeshoptDecoder)
        .setKTX2Loader(this.ktx2);
      this.load = async (id) => {
        const { data, cached } = await fetchAsset(assetURL(id));
        const gltf = await this.loader.parseAsync(data, "");
        return { template: normalizeAsset(gltf.scene), cached };
      };
    }
  }
  acquire(id) {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = { refs: 0, used: Date.now() };
      this.entries.set(id, entry);
      entry.promise = new Promise((resolve, reject) => {
        this.queue.push(async () => {
          try {
            const result = await this.load(id);
            entry.template = result.template;
            entry.cached = result.cached;
            resolve(result);
          } catch (error) {
            entry.error = error;
            reject(error);
          } finally {
            this.active--;
            this.pump();
            this.prune();
          }
        });
      });
    }
    entry.refs++;
    entry.used = Date.now();
    this.pump();
    return entry.promise.then(({ template, cached }) => ({
      object: template.clone(true),
      cached,
    }));
  }
  pump() {
    while (this.active < 3 && this.queue.length) {
      this.active++;
      this.queue.shift()();
    }
  }
  release(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.refs = Math.max(0, entry.refs - 1);
    if (!entry.refs && entry.error) this.entries.delete(id);
    this.prune();
  }
  prune() {
    const idle = [...this.entries]
      .filter(([, e]) => !e.refs && e.template)
      .sort((a, b) => a[1].used - b[1].used);
    while (idle.length > this.maxIdle) {
      const [id, entry] = idle.shift();
      disposeTemplate(entry.template);
      this.entries.delete(id);
    }
  }
}
