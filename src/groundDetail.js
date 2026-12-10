import * as THREE from 'three/webgpu';

let cached;

function hashInt(x, y, seed) {
  let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Tileable 2D Perlin gradient noise on a rotated integer lattice [[a, b], [-b, a]].
 * Every corner (ix, iy) is canonically reduced modulo the torus spanned by (a, -b) and (b, a)
 * (determinant D = a² + b²), making it 100% seamless on [0, 1)² while rotating the lattice by
 * atan2(b, a) and keeping C² quintic derivatives non-zero across lattice lines.
 */
function rotatedGradNoise(u, v, a, b, seed) {
  const rx = a * u + b * v;
  const ry = -b * u + a * v;
  const x0 = Math.floor(rx);
  const y0 = Math.floor(ry);
  const tx = rx - x0;
  const ty = ry - y0;
  const sx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
  const sy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
  const D = a * a + b * b;

  const grad = (ix, iy, dx, dy) => {
    const cu = (((a * ix - b * iy) % D) + D) % D;
    const cv = (((b * ix + a * iy) % D) + D) % D;
    const ang = hashInt(cu, cv, seed) * Math.PI * 2;
    return Math.cos(ang) * dx + Math.sin(ang) * dy;
  };

  const n00 = grad(x0, y0, tx, ty);
  const n10 = grad(x0 + 1, y0, tx - 1, ty);
  const n01 = grad(x0, y0 + 1, tx, ty - 1);
  const n11 = grad(x0 + 1, y0 + 1, tx - 1, ty - 1);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return 0.5 + (nx0 + (nx1 - nx0) * sy) * 0.7;
}

function rotatedFbm(u, v, octaves, seed) {
  let sum = 0;
  let amp = 0;
  for (let i = 0; i < octaves.length; i++) {
    const [a, b, weight] = octaves[i];
    sum += rotatedGradNoise(u, v, a, b, seed + i * 0x9e3779b9) * weight;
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
 * Seamless 256x256 isotropic mipmapped micro-relief & slope textures shared by soil, slabs, and roots:
 * - `grain`:  R = organic soil clod/grit height, G = weathered chiseled stone height, B = moisture/roughness mask
 * - `slopes`: RG = soil (dH/dx, dH/dz) normal slope, BA = stone (dH/dx, dH/dz) normal slope
 * Domain-warped, rotated gradient octaves eliminate every trace of grid/pillow artifacts and wrap seamlessly.
 */
export function groundDetail() {
  if (cached) return cached;
  const size = 256;
  const soilH = new Float32Array(size * size);
  const stoneH = new Float32Array(size * size);
  const grainData = new Uint8Array(size * size * 4);
  const slopeData = new Uint8Array(size * size * 4);

  // Integer rotation matrices [a, b, weight]: distinct angles, strictly periodic on [0, 1)²
  const soilOctaves = [
    [3, 1, 0.40],     // 18.4°, freq 3.16
    [-4, 5, 0.30],    // 128.7°, freq 6.40
    [9, 7, 0.19],     // 37.9°, freq 11.40
    [-14, 13, 0.11],  // 137.1°, freq 19.10
  ];
  const stoneOctaves = [
    [2, 3, 0.36],     // 56.3°, freq 3.61
    [-6, 5, 0.30],    // 140.2°, freq 7.81
    [11, 6, 0.22],    // 28.6°, freq 12.53
    [-15, 14, 0.12],  // 137.0°, freq 20.52
  ];
  const roughOctaves = [
    [2, 1, 0.55],
    [-3, 4, 0.30],
    [7, 5, 0.15],
  ];

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Subtle seamless domain warp so organic clods & mineral seams curve naturally
      const wx = (rotatedGradNoise(u, v, 3, 2, 0x3141) - 0.5) * 0.065;
      const wy = (rotatedGradNoise(u, v, -2, 3, 0x2718) - 0.5) * 0.065;
      const wu = u + wx;
      const wv = v + wy;

      // Soil: isotropic clods + fine grit + subtle scattered organic earth grains
      const clods = rotatedFbm(wu, wv, soilOctaves, 0x1357);
      const grit = rotatedGradNoise(u, v, 21, 16, 0x2468);
      const pebble = Math.max(0, rotatedGradNoise(wu, wv, 13, -9, 0x55aa) - 0.62) * 2.1;
      const soil = Math.min(1, Math.max(0, (clods - 0.08) * 1.16 + (grit - 0.5) * 0.22 + pebble * 0.34));

      // Stone: weathered mineral grain + subtle organic ridges & shallow pits
      const ridgeSrc = rotatedGradNoise(wu, wv, 5, 3, 0x77cc) * 2 - 1;
      const ridge = 1 - Math.abs(ridgeSrc);
      const grain = rotatedFbm(wu, wv, stoneOctaves, 0x91e3);
      const pit = Math.max(0, rotatedGradNoise(u, v, 11, -8, 0x33bb) - 0.66) * 2.2;
      const stone = Math.min(1, Math.max(0, grain * 0.74 + ridge * ridge * 0.24 - pit * 0.34));

      // Broad organic moisture / worn-smoothness variation
      const rough = rotatedFbm(wu, wv, roughOctaves, 0xbeef);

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
  const scale = 6.2;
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
