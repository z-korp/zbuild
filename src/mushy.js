import * as THREE from 'three/webgpu';
import { uniform, dot, normalView, positionViewDirection, attribute, materialColor, vec4, mix } from 'three/tsl';
import { toPeakToon } from './materials.js';
import { attachSkinMorphShader } from './skinMorph.js';
import { isSkin, skinOf, skinTextureUrl } from '../shared/skins.js';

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

  // Eyes and mouth (markMushyFaceInk): painted in the skin's ink, black by default with no
  // emissive, so no light, rim or potion glow can lift them off black. A dark-faced skin
  // (shared/skins.js `ink: 'light'`) inks them in a soft cream that glows a little, readable at night.
  const ink = { color: uniform(new THREE.Color(0, 0, 0)), glow: uniform(0) };
  const faceInk = attribute('faceInk', 'float');
  mat.colorNode = vec4(mix(materialColor.rgb, ink.color, faceInk), materialColor.a);
  mat.emissiveNode = mix(emissive, ink.color.mul(ink.glow), faceInk);
  if (!pov) attachSkinMorphShader(mat);
  mat.userData.ink = ink;
  mat.userData.brewGlow = brewGlow;
  mat.userData.baseMap = mat.map;
  setMushySkin(mat, skin);

  return mat;
}

// Skin textures (shared/skins.js), fetched the first time someone in the room wears the skin and
// shared by every Mushy wearing it. Same sampling as the GLB's own map, so swapping one for the
// other only rebinds a texture: no shader recompiles, and the frame never waits on a download.
// A texture nobody wears or still shows any more waits in a small least-recently-worn list, so
// swapping back to a skin just worn rebinds it with no reload hitch; past IDLE_SKINS it is disposed
// (1024 px with mipmaps is about 5.6 MB of VRAM each), so a long session never piles up every skin.
const IDLE_SKINS = 6;
const skinTextures = new Map();
const loadedSkinTextures = new Map();
/** Unworn skin ids, least recently worn first. */
const idleSkins = new Set();
const textureLoader = new THREE.TextureLoader();
/** The live Mushy materials that wear a skin (released with releaseMushySkins). */
const wearers = new Set();
const LIGHT_INK = new THREE.Color(0xf6ead0);
const DARK_INK = new THREE.Color(0, 0, 0);

/** Skin `id`'s texture, loading (a promise) the first time it is asked for. */
function skinTexture(id, like) {
  let entry = skinTextures.get(id);
  if (!entry) {
    entry = textureLoader.loadAsync(skinTextureUrl(id)).then(
      (tex) => {
        tex.flipY = false; // glTF UV convention, as the GLB's own map
        tex.colorSpace = THREE.SRGBColorSpace;
        if (like) {
          tex.wrapS = like.wrapS;
          tex.wrapT = like.wrapT;
          tex.magFilter = like.magFilter;
          tex.minFilter = like.minFilter;
          tex.anisotropy = like.anisotropy;
        }
        tex.needsUpdate = true;
        if (skinTextures.get(id) === entry) loadedSkinTextures.set(id, tex);
        return tex;
      },
      (err) => {
        // A later wear tries again
        if (skinTextures.get(id) === entry) {
          skinTextures.delete(id);
          loadedSkinTextures.delete(id);
          idleSkins.delete(id);
        }
        console.warn(`[skins] could not load ${id}`, err?.message ?? err);
        return null;
      },
    );
    skinTextures.set(id, entry);
  }
  return entry;
}

/** Move the skin textures no live material wears, waits for or shows to the idle list; dispose past IDLE_SKINS. */
function sweepSkinTextures() {
  const used = new Set();
  for (const m of wearers) used.add(m.userData.skinId).add(m.userData.shownSkin);
  for (const id of skinTextures.keys()) {
    if (used.has(id)) idleSkins.delete(id);
    else idleSkins.add(id); // a Set keeps the first time it went idle: least recently worn first
  }
  for (const id of idleSkins) {
    if (idleSkins.size <= IDLE_SKINS) break;
    idleSkins.delete(id);
    loadedSkinTextures.delete(id);
    skinTextures.get(id)?.then((tex) => tex?.dispose());
    skinTextures.delete(id);
  }
}

/** Paint the eyes and mouth in skin `id`'s ink (black, or cream on a dark face). */
function setInk(mat, id) {
  const light = isSkin(id) && skinOf(id).ink === 'light';
  mat.userData.ink?.color.value.copy(light ? LIGHT_INK : DARK_INK);
  if (mat.userData.ink) mat.userData.ink.glow.value = light ? 0.35 : 0;
}

/**
 * Request skin `id`'s texture for `mat` without rebinding `mat.map` yet (used by the TSL
 * dissolve morph so the old skin stays visible while decomposing and swaps at the peak).
 * Preserves `wearers` and `IDLE_SKINS = 6` VRAM disposal.
 */
export function requestMushySkin(mat, id, onReady) {
  if (!mat.userData.baseMap) return;
  wearers.add(mat);
  mat.userData.skinId = id;
  if (!isSkin(id)) {
    sweepSkinTextures();
    onReady?.(null);
    return;
  }
  const cached = loadedSkinTextures.get(id);
  if (cached) {
    sweepSkinTextures();
    onReady?.(cached);
    return;
  }
  skinTexture(id, mat.userData.baseMap).then((tex) => {
    if (mat.userData.skinId !== id || !wearers.has(mat)) return;
    onReady?.(tex);
  });
}

/** Commit a loaded skin texture onto `mat`, updating face ink and sweeping now-unworn textures. */
export function commitMushySkin(mat, id, tex) {
  if (!tex || !mat.userData.baseMap || !wearers.has(mat)) return false;
  mat.map = tex;
  mat.userData.skinId = id;
  mat.userData.shownSkin = id;
  setInk(mat, id);
  sweepSkinTextures();
  return true;
}

/** Cancel a pending morph texture request when reverting to the already-shown skin. */
export function cancelMushySkinRequest(mat, shownId) {
  if (!mat.userData.baseMap || !wearers.has(mat)) return;
  mat.userData.skinId = shownId;
  sweepSkinTextures();
}

/**
 * Dress a Mushy material in skin `id` (shared/skins.js). Until its texture arrives the material
 * keeps what it wears (the GLB's own texture at first); an unknown id or null keeps that too.
 */
export function setMushySkin(mat, id) {
  if (!mat.userData.baseMap) return;
  requestMushySkin(mat, id, (tex) => {
    if (!tex || mat.userData.skinId !== id || !wearers.has(mat)) return; // a later pick won, or released
    commitMushySkin(mat, id, tex);
  });
}

/** A Mushy leaves for good (a player leaves, a lineup shrinks): its materials free their skins. */
export function releaseMushySkins(root) {
  root.traverse((o) => {
    if (!o.isMesh || !wearers.has(o.material)) return;
    wearers.delete(o.material);
    o.material.map = o.material.userData.baseMap;
    o.material.userData.skinId = o.material.userData.shownSkin = null;
  });
  sweepSkinTextures();
}

/** The skin textures held (loaded or loading; worn or idle), for tests and the VRAM budget. */
export const heldSkinTextures = () => [...skinTextures.keys()];
/** The held skin textures nobody wears, least recently worn first (at most IDLE_SKINS). */
export const idleSkinTextures = () => [...idleSkins];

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
