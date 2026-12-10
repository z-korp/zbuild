import * as THREE from 'three/webgpu';

let cached;

function hash2(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function tileNoise(u, v, freq, seed) {
  const fx = u * freq;
  const fy = v * freq;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash2(x0, y0, freq, seed);
  const b = hash2(x0 + 1, y0, freq, seed);
  const c = hash2(x0, y0 + 1, freq, seed);
  const d = hash2(x0 + 1, y0 + 1, freq, seed);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

function fbm(u, v, octaves, seed) {
  let sum = 0;
  let amp = 0;
  for (let i = 0; i < octaves.length; i++) {
    const [freq, weight] = octaves[i];
    sum += tileNoise(u, v, freq, seed + i * 0x9e3779b9) * weight;
    amp += weight;
  }
  return sum / amp;
}

function makeTex(data, size) {
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Seamless 256x256 mipmapped micro-relief & slope textures shared by soil, slabs, and roots:
 * - `grain`:  R = soil clod/grit height, G = chiseled stone height, B = moisture/roughness mask
 * - `slopes`: RG = soil (dH/dx, dH/dz) normal slope, BA = stone (dH/dx, dH/dz) normal slope
 * Using precomputed mipmapped slopes makes normal relief crisp at close range and shimmer-free afar.
 */
export function groundDetail() {
  if (cached) return cached;
  const size = 256;
  const soilH = new Float32Array(size * size);
  const stoneH = new Float32Array(size * size);
  const grainData = new Uint8Array(size * size * 4);
  const slopeData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Soil: broad clods + gritty dirt + scattered tiny pebble bumps
      const clods = fbm(u, v, [[4, 0.44], [8, 0.30], [16, 0.16], [32, 0.10]], 0x1357);
      const grit = tileNoise(u, v, 44, 0x2468);
      const pebble = Math.max(0, tileNoise(u, v, 22, 0x55aa) - 0.70) * 2.5;
      const soil = Math.min(1, Math.max(0, (clods - 0.12) * 1.2 + (grit - 0.5) * 0.24 + pebble * 0.38));

      // Stone: chiseled facets + ridged mineral grain + subtle weathered pits
      const ridge = 1 - Math.abs(tileNoise(u, v, 6, 0x77cc) * 2 - 1);
      const grain = fbm(u, v, [[5, 0.34], [11, 0.30], [22, 0.24], [44, 0.12]], 0x91e3);
      const pit = Math.max(0, tileNoise(u, v, 18, 0x33bb) - 0.76) * 2.8;
      const stone = Math.min(1, Math.max(0, grain * 0.72 + ridge * ridge * 0.28 - pit * 0.44));

      // Broad organic moisture / worn-smoothness variation
      const rough = fbm(u, v, [[3, 0.55], [7, 0.30], [14, 0.15]], 0xbeef);

      const i = y * size + x;
      soilH[i] = soil;
      stoneH[i] = stone;
      grainData[i * 4] = Math.round(soil * 255);
      grainData[i * 4 + 1] = Math.round(stone * 255);
      grainData[i * 4 + 2] = Math.round(rough * 255);
      grainData[i * 4 + 3] = 255;
    }
  }

  // Exact central-difference slopes with periodic wrap
  const encode = (d) => Math.round(Math.min(1, Math.max(0, 0.5 + d * 0.5)) * 255);
  const scale = 7.5;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const i = y * size + x;
      const sdx = (soilH[y * size + xp] - soilH[y * size + xm]) * scale;
      const sdz = (soilH[yp * size + x] - soilH[ym * size + x]) * scale;
      const rdx = (stoneH[y * size + xp] - stoneH[y * size + xm]) * scale;
      const rdz = (stoneH[yp * size + x] - stoneH[ym * size + x]) * scale;
      slopeData[i * 4] = encode(-sdx);
      slopeData[i * 4 + 1] = encode(-sdz);
      slopeData[i * 4 + 2] = encode(-rdx);
      slopeData[i * 4 + 3] = encode(-rdz);
    }
  }

  cached = { grain: makeTex(grainData, size), slopes: makeTex(slopeData, size) };
  return cached;
}

export const groundGrain = () => groundDetail().grain;
