import * as THREE from 'three/webgpu';
import { abs, float, normalLocal, normalWorld, positionLocal, positionWorld, pow, texture, vec3 } from 'three/tsl';

/**
 * Hand-painted stylized decor textures (512x512 seamless WebP, generated with Nano Banana 3).
 * Shared across the Night Forest ground, flagstones, portal arch, menhirs, boulders,
 * cauldron iron, tree bark, and hearth logs.
 */
export const DECOR_TEXTURE_PATHS = {
  portalRunestone: '/textures/decor/portal_runestone.webp',
  mossyRock: '/textures/decor/mossy_rock.webp',
  flagstone: '/textures/decor/flagstone.webp',
  forestSoil: '/textures/decor/forest_soil.webp',
  cauldronIron: '/textures/decor/cauldron_iron.webp',
  enchantedBark: '/textures/decor/enchanted_bark.webp',
};

const cache = new Map();
let loader = null;

function createFallbackTexture() {
  const tex = new THREE.DataTexture(new Uint8Array([160, 160, 160, 255]), 1, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lazily load and cache a seamless hand-painted decor texture.
 * Returns a tiny neutral DataTexture in Node/SSR environments so unit tests run offline.
 */
export function getDecorTexture(key) {
  if (cache.has(key)) return cache.get(key);
  const path = DECOR_TEXTURE_PATHS[key];
  if (!path) throw new Error(`Unknown decor texture key: ${key}`);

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

/**
 * Seamless TSL triplanar projection for meshes lacking clean UV maps (portal arch, cauldron,
 * boulders, menhirs, cliffs). Avoids seams and stretching across arbitrary geometry.
 */
export function triplanarDecorNode(tex, scale = 0.5, { space = 'world', sharpness = 4.0 } = {}) {
  const pos = space === 'local' ? positionLocal : positionWorld;
  const nrm = abs(space === 'local' ? normalLocal : normalWorld);
  const blend = pow(nrm.max(0.001), vec3(sharpness));
  const weights = blend.div(blend.x.add(blend.y).add(blend.z));
  const s = float(scale);

  const tx = texture(tex, pos.zy.mul(s)).rgb;
  const ty = texture(tex, pos.xz.mul(s)).rgb;
  const tz = texture(tex, pos.xy.mul(s)).rgb;

  return tx.mul(weights.x).add(ty.mul(weights.y)).add(tz.mul(weights.z));
}

/** Dispose all cached decor textures and reset cache (for clean teardown). */
export function disposeDecorTextures() {
  for (const tex of cache.values()) {
    tex.dispose();
  }
  cache.clear();
}
