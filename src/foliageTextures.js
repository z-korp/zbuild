import * as THREE from 'three/webgpu';

/**
 * Hand-painted matte stylized foliage textures (512x512 seamless WebP, generated with Nano Banana 3).
 * Used for Night Forest pine boughs, deciduous canopies (common, maple, birch, ancient oak), and bushes.
 */
export const FOLIAGE_TEXTURE_PATHS = {
  pineFoliage: '/textures/foliage/pine_foliage.webp',
  leafCanopy: '/textures/foliage/leaf_canopy.webp',
};

const cache = new Map();
let loader = null;

function createFallbackTexture() {
  const tex = new THREE.DataTexture(new Uint8Array([150, 165, 148, 255]), 1, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lazily load and cache a seamless hand-painted matte foliage texture.
 * Returns a tiny neutral DataTexture in Node/SSR environments so unit tests run offline.
 */
export function getFoliageTexture(key) {
  if (cache.has(key)) return cache.get(key);
  const path = FOLIAGE_TEXTURE_PATHS[key];
  if (!path) throw new Error(`Unknown foliage texture key: ${key}`);

  let tex;
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    tex = createFallbackTexture();
  } else {
    if (!loader) loader = new THREE.TextureLoader();
    tex = loader.load(path);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.generateMipmaps = true;
  }

  cache.set(key, tex);
  return tex;
}

/** Dispose all cached foliage textures and reset cache (for clean teardown). */
export function disposeFoliageTextures() {
  for (const tex of cache.values()) {
    tex.dispose();
  }
  cache.clear();
}
