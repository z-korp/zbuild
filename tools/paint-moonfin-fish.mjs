// Repaints Kenney's CC0 `pond_fish.glb` into the Peak-style Moonfin Fish (`ing_moonfin_fish.glb`),
// preserving 100% of the original artist mesh (vertices, normals, indices) while re-projecting
// clean side-profile UVs and embedding a 512x256 hand-crafted PNG texture directly inside the GLB.
import fs from 'node:fs';
import zlib from 'node:zlib';

const IN_PATH = 'assets-incoming/cc0-ingredients/glb/pond_fish.glb';
const OUT_PATH = 'public/models/lab/ing_moonfin_fish.glb';
const TEX_PREVIEW = 'assets-incoming/cc0-ingredients/moonfin_texture.png';

// --- Minimal pure-Node RGBA PNG encoder ---------------------------------------
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Paint 512x256 stylized Peak Moonfin Fish texture -------------------------
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const mixRgb = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

function paintMoonfinTexture(W = 512, H = 256) {
  const rgba = Buffer.alloc(W * H * 4);

  // Rich nocturnal lunar fish palette
  const deepIndigo = [24, 62, 114];
  const oceanTeal = [36, 118, 152];
  const moonSilverMid = [118, 198, 224];
  const paleBelly = [214, 238, 248];
  const barTeal = [28, 86, 128];
  const scaleHighlight = [178, 234, 250];
  const finTurqDeep = [34, 154, 174];
  const finTurqBright = [92, 232, 238];
  const finMoonTip = [184, 252, 255];
  const gillDark = [18, 46, 82];

  // Note: fish vertex bounds: X in [-0.102, +0.102] -> u in [0, 1] (0 = snout, 1 = tail tip)
  // Y in [0.000, 0.106] -> v in [0, 1] (0 = dorsal fin peak y=0.106, 1 = bottom belly/fins y=0.000)
  // Body ridge top sits around y = 0.072 -> v ~ 0.32; center line y = 0.038 -> v ~ 0.64
  for (let py = 0; py < H; py++) {
    const v = (py + 0.5) / H;
    for (let px = 0; px < W; px++) {
      const u = (px + 0.5) / W;

      // 1. Base vertical body gradient: deep indigo-teal dorsal -> luminous silver-aqua flanks -> pale moon-silver belly
      const backToMid = smoothstep(0.32, 0.58, v);
      const midToBelly = smoothstep(0.62, 0.90, v);
      let col = mixRgb(deepIndigo, oceanTeal, smoothstep(0.28, 0.48, v));
      col = mixRgb(col, moonSilverMid, backToMid);
      col = mixRgb(col, paleBelly, midToBelly);

      // 2. Stylized Peak crescent fish scales & soft nocturnal vertical stripes along torso (u in 0.25..0.76)
      const torsoMask = smoothstep(0.22, 0.30, u) * smoothstep(0.80, 0.68, u) * smoothstep(0.34, 0.44, v) * smoothstep(0.86, 0.72, v);
      if (torsoMask > 0.001) {
        // Subtle vertical lunar stripes
        const stripes = Math.pow(0.5 + 0.5 * Math.sin((u - 0.26) * Math.PI * 13.0), 2.5);
        col = mixRgb(col, barTeal, stripes * torsoMask * 0.38);

        // Crisp stylized overlapping crescent scale highlights
        const sx = u * 26.0;
        const sy = v * 15.0 + (Math.floor(sx) % 2) * 0.5;
        const fx = sx - Math.floor(sx) - 0.5;
        const fy = sy - Math.floor(sy) - 0.5;
        const sd = Math.hypot(fx, fy);
        const arc = smoothstep(0.46, 0.38, sd) * smoothstep(0.24, 0.34, sd) * (fx > -0.05 ? 1 : 0.2);
        col = mixRgb(col, scaleHighlight, arc * torsoMask * 0.42);
      }

      // 3. Iridescent lateral lunar stripe running snout-to-tail along the flank
      const latCenter = 0.59 + Math.sin(u * Math.PI * 1.4) * 0.03;
      const latBand = smoothstep(0.08, 0.0, Math.abs(v - latCenter)) * smoothstep(0.18, 0.28, u) * smoothstep(0.84, 0.70, u);
      col = mixRgb(col, [145, 240, 252], latBand * 0.45);

      // 4. Dorsal fin (top ridge v < 0.35, u in 0.35..0.74) -> vibrant turquoise with radial fin rays & bright lunar tip
      const dorsalMask = smoothstep(0.37, 0.28, v) * smoothstep(0.32, 0.44, u) * smoothstep(0.76, 0.66, u);
      if (dorsalMask > 0.001) {
        const finGrad = smoothstep(0.36, 0.05, v);
        let finCol = mixRgb(finTurqDeep, finTurqBright, finGrad);
        finCol = mixRgb(finCol, finMoonTip, smoothstep(0.16, 0.02, v) * 0.75);
        const ray = 0.5 + 0.5 * Math.sin((u * 38.0 - v * 12.0) * Math.PI);
        finCol = mixRgb(finCol, deepIndigo, smoothstep(0.78, 0.96, ray) * 0.35);
        col = mixRgb(col, finCol, dorsalMask);
      }

      // 5. Forked caudal tail fin (u > 0.76) -> glowing turquoise with fan rays & moon-white rim
      const tailMask = smoothstep(0.74, 0.82, u);
      if (tailMask > 0.001) {
        const tailT = smoothstep(0.75, 0.98, u);
        let tailCol = mixRgb(finTurqDeep, finTurqBright, tailT);
        tailCol = mixRgb(tailCol, finMoonTip, smoothstep(0.89, 0.99, u) * 0.72);
        const angle = Math.atan2(v - 0.62, Math.max(0.02, u - 0.72));
        const rays = 0.5 + 0.5 * Math.sin(angle * 22.0);
        tailCol = mixRgb(tailCol, deepIndigo, smoothstep(0.76, 0.95, rays) * 0.32);
        col = mixRgb(col, tailCol, tailMask);
      }

      // 6. Pectoral & ventral/pelvic lower fins (near u ~ 0.30 & u ~ 0.71, v > 0.80)
      const pecDist = Math.hypot((u - 0.30) * 1.9, (v - 0.94) * 1.15);
      const pelvDist = Math.hypot((u - 0.71) * 2.1, (v - 0.94) * 1.15);
      const lowFinMask = Math.max(smoothstep(0.24, 0.13, pecDist), smoothstep(0.22, 0.12, pelvDist));
      if (lowFinMask > 0.001) {
        const lowCol = mixRgb(finTurqDeep, finTurqBright, smoothstep(0.80, 0.98, v));
        col = mixRgb(col, lowCol, lowFinMask * 0.92);
      }

      // 7. Curved gill cover arc separating head from torso (center around u=0.14, v=0.61)
      const gillR = Math.hypot((u - 0.145) * 1.15, (v - 0.61) * 0.72);
      const gillArc = smoothstep(0.016, 0.004, Math.abs(gillR - 0.135)) * smoothstep(0.21, 0.245, u) * smoothstep(0.42, 0.50, v) * smoothstep(0.84, 0.76, v);
      col = mixRgb(col, gillDark, gillArc * 0.82);

      // 8. Subtle head brow & snout shading + cute dark mouth curve
      const snoutDark = smoothstep(0.11, 0.01, u) * smoothstep(0.55, 0.35, v);
      col = mixRgb(col, deepIndigo, snoutDark * 0.35);
      const mouthDist = Math.abs(v - (0.66 + (0.06 - u) * 0.25));
      const mouthMask = smoothstep(0.014, 0.003, mouthDist) * smoothstep(0.075, 0.045, u);
      col = mixRgb(col, [16, 36, 66], mouthMask * 0.85);

      // 9. Crisp expressive cartoon eye on BOTH sides of the head (aspect-corrected circular eye!)
      // Fish aspect ratio: width 0.204 m, height 0.106 m -> 1 unit of u = 1.925x height of 1 unit of v
      const eyeU = 0.135;
      const eyeV = 0.565;
      const dx = (u - eyeU) * 1.925;
      const dy = v - eyeV;
      const ed = Math.hypot(dx, dy);

      // Outer dark rim -> bright cyan-white sclera/iris -> glossy jet-black pupil -> crisp white catchlight
      if (ed < 0.125) {
        const outerRing = smoothstep(0.118, 0.104, ed);
        col = mixRgb(col, [18, 42, 74], outerRing * 0.85);
        const irisMask = smoothstep(0.098, 0.086, ed);
        const irisCol = mixRgb([125, 242, 255], [242, 252, 255], smoothstep(0.085, 0.045, ed));
        col = mixRgb(col, irisCol, irisMask);
        const pupilMask = smoothstep(0.064, 0.052, ed);
        col = mixRgb(col, [12, 16, 26], pupilMask);
        // Primary white specular catchlight (upper-front of eye)
        const hl1 = Math.hypot(dx + 0.022, dy + 0.024);
        col = mixRgb(col, [255, 255, 255], smoothstep(0.026, 0.015, hl1));
        // Secondary tiny sparkle
        const hl2 = Math.hypot(dx - 0.020, dy - 0.020);
        col = mixRgb(col, [225, 248, 255], smoothstep(0.013, 0.006, hl2) * 0.85);
      }

      const idx = (py * W + px) * 4;
      rgba[idx] = clamp(Math.round(col[0]), 0, 255);
      rgba[idx + 1] = clamp(Math.round(col[1]), 0, 255);
      rgba[idx + 2] = clamp(Math.round(col[2]), 0, 255);
      rgba[idx + 3] = 255;
    }
  }
  return encodePng(W, H, rgba);
}

// --- Rebuild ing_moonfin_fish.glb with side-projection UVs & embedded PNG -----
const pngBuf = paintMoonfinTexture(512, 256);
fs.writeFileSync(TEX_PREVIEW, pngBuf);

const orig = Buffer.from(fs.readFileSync(IN_PATH));
const origJsonLen = orig.readUInt32LE(12);
const j = JSON.parse(orig.slice(20, 20 + origJsonLen).toString('utf8'));
const origBinOff = 20 + origJsonLen;
const origBinLen = orig.readUInt32LE(origBinOff);
let bin = Buffer.from(orig.slice(origBinOff + 8, origBinOff + 8 + origBinLen));

// Update TEXCOORD_0 from exact vertex (x, y) positions (original vertices untouched!)
const prim = j.meshes[0].primitives[0];
const posAcc = j.accessors[prim.attributes.POSITION];
const uvAcc = j.accessors[prim.attributes.TEXCOORD_0];
const posBv = j.bufferViews[posAcc.bufferView];
const uvBv = j.bufferViews[uvAcc.bufferView];
const posBase = (posBv.byteOffset || 0) + (posAcc.byteOffset || 0);
const uvBase = (uvBv.byteOffset || 0) + (uvAcc.byteOffset || 0);
const posStride = posBv.byteStride || 12;
const uvStride = uvBv.byteStride || 8;

const minX = posAcc.min[0];
const spanX = posAcc.max[0] - posAcc.min[0];
const minY = posAcc.min[1];
const spanY = posAcc.max[1] - posAcc.min[1];

for (let i = 0; i < posAcc.count; i++) {
  const x = bin.readFloatLE(posBase + i * posStride);
  const y = bin.readFloatLE(posBase + i * posStride + 4);
  const u = clamp((x - minX) / spanX, 0.004, 0.996);
  const v = clamp(1.0 - (y - minY) / spanY, 0.004, 0.996);
  bin.writeFloatLE(u, uvBase + i * uvStride);
  bin.writeFloatLE(v, uvBase + i * uvStride + 4);
}
uvAcc.min = [0.004, 0.004];
uvAcc.max = [0.996, 0.996];

// Append embedded PNG bufferView to BIN chunk (4-byte aligned)
const prePad = (4 - (bin.length % 4)) % 4;
if (prePad) bin = Buffer.concat([bin, Buffer.alloc(prePad, 0)]);
const imgOffset = bin.length;
bin = Buffer.concat([bin, pngBuf]);
const postPad = (4 - (bin.length % 4)) % 4;
if (postPad) bin = Buffer.concat([bin, Buffer.alloc(postPad, 0)]);

const imgBvIdx = j.bufferViews.length;
j.bufferViews.push({ buffer: 0, byteOffset: imgOffset, byteLength: pngBuf.length });
j.buffers[0].byteLength = bin.length;

// Replace broken external URI with embedded PNG bufferView
j.images = [{ bufferView: imgBvIdx, mimeType: 'image/png', name: 'moonfin_fish_albedo' }];
j.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
j.textures = [{ source: 0, sampler: 0 }];
j.materials[0].name = 'M_MoonfinFish';
j.materials[0].pbrMetallicRoughness = {
  baseColorTexture: { index: 0 },
  baseColorFactor: [1, 1, 1, 1],
  metallicFactor: 0,
  roughnessFactor: 0.72,
};

// Repack clean GLB
let jsonBuf = Buffer.from(JSON.stringify(j), 'utf8');
const jPad = (4 - (jsonBuf.length % 4)) % 4;
if (jPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jPad, 0x20)]);

const total = 12 + 8 + jsonBuf.length + 8 + bin.length;
const out = Buffer.alloc(total);
out.writeUInt32LE(0x46546c67, 0); // glTF
out.writeUInt32LE(2, 4);
out.writeUInt32LE(total, 8);
out.writeUInt32LE(jsonBuf.length, 12);
out.writeUInt32LE(0x4e4f534a, 16); // JSON
jsonBuf.copy(out, 20);
out.writeUInt32LE(bin.length, 20 + jsonBuf.length);
out.writeUInt32LE(0x004e4942, 24 + jsonBuf.length); // BIN
bin.copy(out, 28 + jsonBuf.length);

fs.writeFileSync(OUT_PATH, out);
console.log(`Wrote ${OUT_PATH} (${(out.length / 1024).toFixed(1)} KB, embedded PNG ${(pngBuf.length / 1024).toFixed(1)} KB)`);
