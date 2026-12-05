import * as THREE from 'three/webgpu';
import { float, fract, sin, cos, time, vec2, vec3, PI, texture, modelPosition } from 'three/tsl';
import { CAULDRON, FOREST_RADIUS } from '../shared/level.js';
import { createFireflyMaterial } from './materials.js';

// Dynamic Night Forest atmospheric accents layered on top of Blender V2 `night_forest.glb`
// (mounted in src/assets.js): rising campfire embers/smoke beacon over the central cauldron
// and sparse, GPU-animated ambient woodland fireflies (zero static geometry duplicates).

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Soft rising embers + subtle hearth smoke above the cauldron to help orient from afar. */
function addCampfireBeacon(scene, [cx, , cz]) {
  const sparkCanvas = document.createElement('canvas');
  sparkCanvas.width = sparkCanvas.height = 32;
  const sctx = sparkCanvas.getContext('2d');
  const sg = sctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  sg.addColorStop(0, 'rgba(255, 245, 200, 1)');
  sg.addColorStop(0.45, 'rgba(255, 155, 55, 0.85)');
  sg.addColorStop(1, 'rgba(255, 95, 20, 0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 32, 32);
  const sparkTex = new THREE.CanvasTexture(sparkCanvas);
  sparkTex.colorSpace = THREE.SRGBColorSpace;

  const sparkMat = new THREE.SpriteNodeMaterial({
    map: sparkTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const seed = modelPosition.x.mul(7.3).add(modelPosition.z.mul(11.1)).add(modelPosition.y.mul(3.7));
  const speed = float(0.11).add(fract(seed.mul(0.37)).mul(0.07));
  const phase = fract(time.mul(speed).add(seed));
  const swirlR = phase.mul(0.85).add(0.22);
  sparkMat.positionNode = vec3(
    sin(time.mul(1.2).add(seed).add(phase.mul(5.0))).mul(swirlR),
    phase.mul(12.5),
    cos(time.mul(1.05).add(seed).add(phase.mul(4.5))).mul(swirlR)
  );
  sparkMat.opacityNode = texture(sparkTex).a.mul(sin(phase.mul(PI)).mul(0.95));
  sparkMat.scaleNode = vec2(sin(phase.mul(PI)).mul(0.18).add(0.08));

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = 0.2 + (i % 4) * 0.14;
    const sp = new THREE.Sprite(sparkMat);
    sp.position.set(cx + Math.cos(a) * r, 0.9 + (i % 5) * 0.4, cz + Math.sin(a) * r);
    sp.raycast = () => {};
    scene.add(sp);
  }

  const smokeCanvas = document.createElement('canvas');
  smokeCanvas.width = smokeCanvas.height = 64;
  const mctx = smokeCanvas.getContext('2d');
  const mg = mctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  mg.addColorStop(0, 'rgba(255, 185, 110, 0.52)');
  mg.addColorStop(0.55, 'rgba(205, 130, 85, 0.22)');
  mg.addColorStop(1, 'rgba(120, 90, 90, 0)');
  mctx.fillStyle = mg;
  mctx.fillRect(0, 0, 64, 64);
  const smokeTex = new THREE.CanvasTexture(smokeCanvas);
  smokeTex.colorSpace = THREE.SRGBColorSpace;

  const smokeMat = new THREE.SpriteNodeMaterial({
    map: smokeTex,
    transparent: true,
    depthWrite: false,
  });
  const sSeed = modelPosition.x.mul(5.1).add(modelPosition.z.mul(8.9)).add(modelPosition.y.mul(2.3));
  const sPhase = fract(time.mul(0.075).add(sSeed));
  smokeMat.positionNode = vec3(
    sin(time.mul(0.55).add(sSeed)).mul(sPhase.mul(1.1).add(0.2)),
    sPhase.mul(11.0),
    cos(time.mul(0.48).add(sSeed)).mul(sPhase.mul(1.1).add(0.2))
  );
  smokeMat.opacityNode = texture(smokeTex).a.mul(sin(sPhase.mul(PI)).mul(0.28));
  smokeMat.scaleNode = vec2(sPhase.mul(2.6).add(0.9));

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const puff = new THREE.Sprite(smokeMat);
    puff.position.set(cx + Math.cos(a) * 0.25, 1.8 + i * 0.3, cz + Math.sin(a) * 0.25);
    puff.raycast = () => {};
    scene.add(puff);
  }
}

/** Sparse, natural ambient woodland fireflies drifting evenly across the woods (never marking spots). */
function buildAmbientFireflies(scene) {
  const rand = mulberry32(0x7c3b219f);
  const count = 65;
  const geo = new THREE.OctahedronGeometry(1.0, 0);
  const mat = createFireflyMaterial();
  const inst = new THREE.InstancedMesh(geo, mat, count);
  inst.name = 'ambient_fireflies';
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.raycast = () => {};

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const ambientColors = [0xffe882, 0xd4f788, 0xbae8cc, 0xffd878];
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = 4.2 + Math.sqrt(rand()) * (FOREST_RADIUS - 4.5);
    dummy.position.set(Math.cos(a) * r, 0.85 + rand() * 3.2, Math.sin(a) * r);
    dummy.rotation.set(0, i * 0.5, 0);
    dummy.scale.setScalar(0.036 + rand() * 0.032);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    col.setHex(ambientColors[i % ambientColors.length]).multiplyScalar(1.18);
    inst.setColorAt(i, col);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.instanceColor.needsUpdate = true;
  scene.add(inst);
}

/** Add dynamic Night Forest atmosphere (campfire embers/smoke + ambient fireflies) to `scene`. */
export function buildNightForest(scene) {
  addCampfireBeacon(scene, CAULDRON);
  buildAmbientFireflies(scene);
}
