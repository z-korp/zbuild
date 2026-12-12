import * as THREE from 'three/webgpu';
import { uniform, dot, normalView, positionViewDirection, attribute, materialColor, vec3, vec4, max, min, mix, smoothstep } from 'three/tsl';
import { toPeakToon } from './materials.js';
import { skinOf } from '../shared/skins.js';

// Shared helpers for public/models/mushy_33anims.glb (Mixamo skeleton, 61 nodes,
// single SkinnedMesh "mesh_char_27" with material "char25", 33 animations at 30 fps).
//
// Important rig coordinate note:
// Every clip keys Armature.rotation = +90 deg X ([0.7071, 0, 0, 0.7071]) and
// Armature.scale = [0.01, 0.01, 0.01]. Thus in Armature local space:
//   - X is world lateral X
//   - Y is world forward +Z (horizontal root motion!)
//   - Z is world vertical -Y (hip height & bounce — keep intact!)
// At Armature.scale = 0.01, Mushy stands 0.1255 m tall with feet at y = 0, facing +Z.

export const MUSHY_RAW_HEIGHT = 0.1255;
export const MUSHY_TARGET_HEIGHT = 1.72;
export const MUSHY_SCALE = MUSHY_TARGET_HEIGHT / MUSHY_RAW_HEIGHT;
export const MUSHY_FPS = 30;
export const MUSHY_ARMATURE_SCALE = 0.01;
export const MUSHY_GLB_URL = '/models/mushy_33anims.glb?v=textured-ae72219';

const ARM_BONE_RE = /^mixamorig:?(Left|Right)(Arm|ForeArm|Hand)/;
const HIPS_POS_RE = /^mixamorig:?Hips\.position$/;

/**
 * Clamp the 44 middle-fingertip UV vertices that slightly overshoot the right edge of
 * texture_25.png's bottom-left peach limb island (u = 0.185..0.191 -> black atlas padding)
 * cleanly back inside the solid peach island (u <= 0.180) so 1P & 3P fingertips have zero
 * dark mipmap bleed while preserving the official GLB bit-for-bit.
 */
export function clampMushyLimbUVs(root) {
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const uv = o.geometry.attributes?.uv;
    if (!uv || o.geometry.userData._mushyLimbUvClamped) return;
    let changed = false;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      if (u > 0.18 && u <= 0.195 && v >= 0.91 && v <= 0.96) {
        uv.setX(i, 0.18);
        changed = true;
      }
    }
    if (changed) uv.needsUpdate = true;
    o.geometry.userData._mushyLimbUvClamped = true;
  });
  return root;
}

/**
 * Mark Mushy's eyes and mouth with a per-vertex `faceInk` attribute (1 on them, 0 elsewhere).
 * The official GLB maps those small face islands (u 0.42..0.47, v 0.42..0.46) onto the peach
 * skin block of texture_25.png (255, 198, 139), so under the warm campfire they read yellow.
 * createMushyMaterial paints `faceInk` vertices pure black and keeps rim and brew glow off
 * them. No other triangle of the mesh uses that UV box, and each face island is its own
 * connected piece, so the mask never bleeds onto the skin around it.
 */
export function markMushyFaceInk(root) {
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const geo = o.geometry;
    const uv = geo.attributes?.uv;
    if (!uv || geo.attributes.faceInk) return;
    const ink = new Float32Array(uv.count);
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      if (u >= 0.42 && u <= 0.47 && v >= 0.415 && v <= 0.465) ink[i] = 1;
    }
    geo.setAttribute('faceInk', new THREE.BufferAttribute(ink, 1));
  });
  return root;
}

/** Put Armature into its animated upright scale/rotation even before the first mixer tick. */
export function normalizeMushyArmature(root) {
  const armature = root.getObjectByName('Armature');
  if (armature) {
    armature.position.set(0, 0, 0);
    armature.rotation.set(Math.PI / 2, 0, 0);
    armature.scale.setScalar(MUSHY_ARMATURE_SCALE);
  }
  clampMushyLimbUVs(root);
  markMushyFaceInk(root);
  return root;
}

/**
 * Strip horizontal root motion from mixamorigHips.position while preserving vertical hip bob.
 * Because Armature is rotated +90 deg around X, local X and Y are horizontal (world X and +Z),
 * whereas local Z is vertical (world -Y).
 */
export function stripMushyRootMotion(clip) {
  const clone = clip.clone();
  const track = clone.tracks.find((t) => HIPS_POS_RE.test(t.name));
  if (!track) return clone;
  const v = track.values;
  const x0 = v[0];
  const y0 = v[1];
  for (let i = 0; i < v.length; i += 3) {
    v[i] = x0;
    v[i + 1] = y0;
    // Keep v[i + 2] (vertical height & bounce in world Y) intact
  }
  return clone;
}

/**
 * Slice an optional frame range [startFrame, endFrame] at 30 fps and strip horizontal root motion.
 * Falls back gracefully to the full clip when frame bounds are omitted.
 */
export function prepareMushyClip(clip, { name = clip.name, startFrame = null, endFrame = null } = {}) {
  let out = clip;
  if (startFrame !== null && endFrame !== null) {
    out = THREE.AnimationUtils.subclip(clip, name, startFrame, endFrame, MUSHY_FPS);
  } else {
    out = clip.clone();
    out.name = name;
  }
  return stripMushyRootMotion(out);
}

/**
 * Return a cloned BufferGeometry keeping ONLY triangles skinned to arm/hand/finger bones
 * (Left/Right Shoulder, Arm, ForeArm, Hand, Fingers). Used for the 1st-person POV clone
 * so the mushroom cap, head, torso, and legs never clip into the camera.
 */
export function filterArmsOnlyGeometry(skinnedMesh, minWeight = 0.85) {
  const src = skinnedMesh.geometry;
  const geo = src.clone();
  const index = src.index;
  const si = src.attributes.skinIndex;
  const sw = src.attributes.skinWeight;
  const bones = skinnedMesh.skeleton?.bones ?? [];
  if (!index || !si || !sw || !bones.length) return geo;

  const armBoneMask = bones.map((b) => ARM_BONE_RE.test(b.name));
  const vertIsArm = new Uint8Array(si.count);
  for (let i = 0; i < si.count; i++) {
    let armW = 0;
    for (let k = 0; k < 4; k++) {
      const bi = si.getComponent(i, k);
      if (armBoneMask[bi]) armW += sw.getComponent(i, k);
    }
    if (armW >= minWeight) vertIsArm[i] = 1;
  }

  const kept = [];
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t);
    const b = index.getX(t + 1);
    const c = index.getX(t + 2);
    if (vertIsArm[a] && vertIsArm[b] && vertIsArm[c]) {
      kept.push(a, b, c);
    }
  }
  const ctor = index.array.constructor;
  geo.setIndex(new THREE.BufferAttribute(new ctor(kept), 1));
  return geo;
}

/**
 * Build a WebGPU-compatible stylized material for Mushy's char25 mesh.
 * Preserves the embedded 1024x1024 official baseColorTexture (`map`) intact in SRGBColorSpace
 * with a pure `#ffffff` base color multiplier so Mushy's red/white cap, gills, warm peach hands,
 * and golden stalk shine vibrantly and unmuddied. Per-player hue differentiation on 3P characters
 * uses only a subtle Fresnel rim accent (plus colored nameplate in net.js), never tinting the map.
 */
export function createMushyMaterial(source, { hue = null, pov = false, skin = null } = {}) {
  const map = source?.map ?? null;
  if (map) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
  }

  let tint = null;
  let rimCool = pov ? 0xc8d8ff : 0x8eb8ff;
  if (!map) {
    if (pov) {
      // Warm luminous mushroom-ivory skin fallback when untextured
      tint = new THREE.Color(0xf6ede2);
    } else if (hue !== null && hue !== undefined) {
      const h = (((hue / (Math.PI * 2)) % 1) + 1) % 1;
      const accent = new THREE.Color().setHSL(h, 0.52, 0.78);
      tint = new THREE.Color(0xf7f0e6).lerp(accent, 0.28);
    } else {
      tint = new THREE.Color(0xf7f0e6);
    }
  } else if (!pov && hue !== null && hue !== undefined) {
    // Keep baseColor pure #ffffff so official texture colors stay vibrant;
    // apply only a subtle grazing rim accent from the player's hue.
    const h = (((hue / (Math.PI * 2)) % 1) + 1) % 1;
    const accent = new THREE.Color().setHSL(h, 0.55, 0.72);
    rimCool = new THREE.Color(0x8eb8ff).lerp(accent, 0.42).getHex();
  }

  const mat = toPeakToon(source, {
    rim: pov ? 0.14 : 0.22,
    rimWarm: 0xffe8cc,
    rimCool,
    warmStone: false,
    tint,
    moonRim: pov ? 0 : 1.4,
  });

  if (map) {
    // Guarantee pure white base multiplier & intact SRGB texture on textured Mushy
    mat.color.setHex(0xffffff);
    mat.map = map;
  }

  // "Potion taking effect" glow (src/brewFx.js): a per-material colour uniform, black when idle.
  // It is part of the shader from the start, so lighting it up never recompiles anything.
  const brewGlow = uniform(new THREE.Color(0, 0, 0));
  const edge = dot(normalView, positionViewDirection).clamp(0, 1).oneMinus();
  const glow = brewGlow.mul(edge.mul(edge).mul(1.1).add(0.22));
  const emissive = mat.emissiveNode ? mat.emissiveNode.add(glow) : glow;

  // Eyes and mouth (markMushyFaceInk): pure black diffuse and no emissive, so no light,
  // rim or potion glow can lift them off black.
  const faceSkin = attribute('faceInk', 'float').oneMinus();
  const swap = skinSwapNode(materialColor.rgb);
  mat.colorNode = vec4(swap.color.mul(faceSkin), materialColor.a);
  mat.emissiveNode = emissive.mul(faceSkin);
  mat.userData.brewGlow = brewGlow;
  mat.userData.skin = swap.uniforms;
  setMushySkin(mat, skin);

  return mat;
}

/**
 * Skin palette swap (shared/skins.js) on texture_25.png's colour blocks, in one shader for every
 * skin (only uniforms change, so a new pick never recompiles anything):
 *   - the cap family, red through pink to the white spots (blue/green about equal, or red far
 *     over green), becomes
 *     mix(cap, spots) along the red to white axis (green/red), so the spots' soft edges stay soft;
 *   - the stem family, the saturated orange of the stem and gills (blue well under green),
 *     becomes the stem colour;
 *   - the peach face and hands (blue/green ~0.7, green/red ~0.78) and the dark grey shoes keep
 *     the texture's colours.
 * Each keeps the texel's brightness against its block's reference, so brush strokes stay.
 */
function skinSwapNode(base) {
  const uniforms = {
    on: uniform(0),
    cap: uniform(new THREE.Color()),
    spots: uniform(new THREE.Color()),
    stem: uniform(new THREE.Color()),
  };
  const s = base.max(1e-4).pow(1 / 2.2); // ~sRGB, where the texture's blocks were painted
  const hi = max(max(s.r, s.g), s.b);
  const lit = smoothstep(0.1, 0.25, hi); // the black atlas padding stays out
  const bg = s.b.div(s.g.max(1e-3));
  const gr = s.g.div(s.r.max(1e-3));
  // Cap family: blue about green (red to white), or red well over green (the cap's red where the
  // texture filter blends it into the orange gills, which blue/green alone would miss).
  // The dark grey shoes are blue about green too: only bright texels count.
  const capW = max(smoothstep(0.78, 0.9, bg), smoothstep(0.3, 0.42, gr).oneMinus()).mul(smoothstep(0.3, 0.5, hi));
  const toSpot = smoothstep(0.2, 0.9, gr);
  const capShade = hi.div(0.94).clamp(0, 1.25).pow(2.2);
  const capColor = mix(uniforms.cap, uniforms.spots, toSpot).mul(capShade);
  const stemW = smoothstep(0.52, 0.62, bg).oneMinus().mul(lit);
  const stemShade = s.r.add(s.g).mul(0.5).div(0.84).clamp(0, 1.25).pow(2.2);
  const stemColor = uniforms.stem.mul(stemShade);
  const swapped = mix(mix(base, capColor, capW), stemColor, stemW);
  return { uniforms, color: mix(base, swapped, uniforms.on) };
}

/** Dress a Mushy material in skin `id` (shared/skins.js); the original skin is the texture itself. */
export function setMushySkin(mat, id) {
  const u = mat.userData.skin;
  if (!u) return;
  const skin = skinOf(id);
  u.on.value = skin.original ? 0 : 1;
  u.cap.value.set(skin.cap);
  u.spots.value.set(skin.spots);
  u.stem.value.set(skin.stem);
}

/** The brew-glow uniforms of every Mushy material under `root` (see createMushyMaterial). */
export function collectBrewGlow(root) {
  const out = new Set();
  root.traverse((o) => {
    for (const m of [o.material].flat()) if (m?.userData?.brewGlow) out.add(m.userData.brewGlow);
  });
  return [...out];
}

/** Light those uniforms with `hex` at strength `k` (0 = off). */
export function setBrewGlow(glows, hex, k) {
  for (const u of glows) u.value.setHex(hex).multiplyScalar(k);
}

/**
 * Attach standardized hand_R_socket, hand_L_socket, grip_R, and book_socket empties onto a
 * Mushy rig so 3rd-person and 1st-person props (ingredients, potions, ladle, grimoire) mount
 * seamlessly. When `unitScale` is provided, sockets are pre-scaled to 1 m world units.
 */
export function attachMushySockets(root, { unitScale = null } = {}) {
  const handR = root.getObjectByName('mixamorigRightHand');
  const handL = root.getObjectByName('mixamorigLeftHand');
  const spine2 = root.getObjectByName('mixamorigSpine2');

  const makeSocket = (name, parent, pos, rot = [0, 0, 0]) => {
    let s = root.getObjectByName(name);
    if (!s) {
      s = new THREE.Object3D();
      s.name = name;
      parent?.add(s);
    }
    s.position.fromArray(pos);
    s.rotation.fromArray(rot);
    if (unitScale !== null) s.scale.setScalar(unitScale);
    return s;
  };

  // Palm center in Mixamo hand bone units (+Y along fingers, +Z out of palm into curled grip)
  const handSocket = makeSocket('hand_R_socket', handR, [0.02, 0.4, 0.42]);
  const leftHandSocket = makeSocket('hand_L_socket', handL, [-0.02, 0.4, 0.42]);
  // Hammer grip for ladle: rotate -90 deg Z so grip +Y aligns with RightHand +X (thumb up)
  const gripSocket = makeSocket('grip_R', handR, [0.02, 0.34, 0.16], [0, 0, -Math.PI / 2]);
  // Chest-front socket on Spine2 for 3rd-person grimoire display (Spine2 local -Z = world +Z forward!)
  const bookSocket = makeSocket('book_socket', spine2, [0, 1.4, -2.9], [0, Math.PI, 0]);

  return { handSocket, leftHandSocket, gripSocket, bookSocket };
}
