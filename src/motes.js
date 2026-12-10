import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  instancedArray,
  instanceIndex,
  hash,
  float,
  vec3,
  vec2,
  uniform,
  time,
  sin,
  cos,
  sqrt,
  dot,
  length,
  select,
  smoothstep,
  varying,
  uv,
  PI,
} from 'three/tsl';
import { MOON_DIR } from './materials.js';
import { onToggle } from './beauty.js';

// Beauty `motes`: dust motes drifting inside the moonbeam shafts plus a handful of fireflies,
// simulated in a WebGPU compute pass (one dispatch, one instanced sprite draw). Dust stays below
// the bloom threshold so only the fireflies glow.

const DUST_PER_BEAM = 140;
const FIREFLIES_PER_BEAM = 4;
const PER_BEAM = DUST_PER_BEAM + FIREFLIES_PER_BEAM;
const MIN_H = 0.25; // metres above the ground
const MAX_H = 5.5;

let update = null;
let enabled = false;
const dtU = uniform(0);

/**
 * Add the motes to `scene`, filling the shafts returned by addVolumetricMoonbeams
 * ({ x, z, rTop, rBot, h } each, slanted along MOON_DIR from the ground point).
 */
export function addMoonbeamMotes(scene, shafts) {
  const beams = shafts.length;
  const count = beams * PER_BEAM;
  const axis = MOON_DIR.clone();
  const e1 = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(0, 1, 0)).normalize();
  const e2 = new THREE.Vector3().crossVectors(axis, e1).normalize();
  const A = vec3(axis.x, axis.y, axis.z);
  const E1 = vec3(e1.x, e1.y, e1.z);
  const E2 = vec3(e2.x, e2.y, e2.z);
  const tMin = MIN_H / axis.y;
  const tMax = MAX_H / axis.y;

  /** Beam parameters for a particle, chosen by index (beams are few, so a select chain). */
  const beamOf = (i) => {
    const b = i.div(PER_BEAM);
    let base = vec3(shafts[0].x, -0.6, shafts[0].z);
    let r0 = float(shafts[0].rBot);
    let r1 = float(shafts[0].rTop);
    let h = float(shafts[0].h);
    for (let k = 1; k < beams; k++) {
      const s = shafts[k];
      const pick = b.equal(k);
      base = select(pick, vec3(s.x, -0.6, s.z), base);
      r0 = select(pick, float(s.rBot), r0);
      r1 = select(pick, float(s.rTop), r1);
      h = select(pick, float(s.h), h);
    }
    return { base, r0, r1, h };
  };
  const radiusAt = (beam, t) => beam.r0.add(beam.r1.sub(beam.r0).mul(t.div(beam.h))).mul(0.85);

  const positions = instancedArray(count, 'vec3');

  const spawn = (i, salt) => {
    const beam = beamOf(i);
    const seed = float(i).add(salt);
    const t = float(tMin).add(hash(seed.mul(1.31)).mul(tMax - tMin));
    const rad = sqrt(hash(seed.mul(2.17).add(7.1))).mul(radiusAt(beam, t));
    const ang = hash(seed.mul(3.73).add(3.3)).mul(PI.mul(2));
    return beam.base.add(A.mul(t)).add(E1.mul(cos(ang).mul(rad))).add(E2.mul(sin(ang).mul(rad)));
  };

  const init = Fn(() => {
    positions.element(instanceIndex).assign(spawn(instanceIndex, float(0)));
  })().compute(count);

  update = Fn(() => {
    const i = instanceIndex;
    const p = positions.element(i);
    const isFly = i.mod(PER_BEAM).greaterThanEqual(DUST_PER_BEAM);
    const ph = float(i).mul(0.618);
    const tt = time.mul(0.35);
    // Lazy swirling drift for dust, wider wandering for fireflies
    const drift = vec3(
      sin(p.y.mul(1.7).add(tt).add(ph)),
      sin(p.z.mul(1.3).sub(tt.mul(0.8)).add(ph)).mul(0.5).sub(0.18),
      cos(p.x.mul(1.5).add(tt.mul(1.1)).add(ph))
    );
    const speed = select(isFly, float(0.32), float(0.045));
    p.addAssign(drift.mul(speed).mul(dtU));

    const beam = beamOf(i);
    const d = p.sub(beam.base);
    const t = dot(d, A);
    const radial = length(d.sub(A.mul(t)));
    If(t.lessThan(tMin).or(t.greaterThan(tMax)).or(radial.greaterThan(radiusAt(beam, t))), () => {
      p.assign(spawn(i, time.mul(13.7)));
    });
  })().compute(count);

  // --- Rendering: one instanced sprite draw --------------------------------------------------
  const mat = new THREE.SpriteNodeMaterial({ fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const pos = positions.toAttribute();
  const isFlyV = instanceIndex.mod(PER_BEAM).greaterThanEqual(DUST_PER_BEAM);
  const beamV = beamOf(instanceIndex);
  const dV = pos.sub(beamV.base);
  const tV = dot(dV, A);
  const edge = smoothstep(1.0, 0.55, length(dV.sub(A.mul(tV))).div(radiusAt(beamV, tV)));
  const flicker = sin(time.mul(float(1.3).add(hash(float(instanceIndex)).mul(1.6))).add(float(instanceIndex))).mul(0.5).add(0.5);
  const tint = varying(
    select(
      isFlyV,
      vec3(1.0, 0.9, 0.45).mul(flicker.mul(flicker).mul(2.6).add(0.15)),
      vec3(0.66, 0.79, 1.0).mul(edge.mul(flicker.mul(0.5).add(0.5)).mul(0.8))
    ),
    'vMoteTint'
  );
  mat.positionNode = pos;
  mat.scaleNode = vec2(select(isFlyV, float(0.05), float(0.02).add(hash(float(instanceIndex).add(5.0)).mul(0.018))));
  const dist = length(uv().sub(0.5)).mul(2.0);
  const disc = smoothstep(1.0, 0.0, dist);
  mat.colorNode = tint.mul(disc.mul(disc));
  mat.opacityNode = disc;

  const sprite = new THREE.Sprite(mat);
  sprite.count = count;
  sprite.name = 'beauty_moonbeam_motes';
  sprite.frustumCulled = false;
  sprite.renderOrder = 4;
  sprite.raycast = () => {};
  scene.add(sprite);

  sprite.userData.init = init;
  onToggle('motes', (on) => {
    enabled = on;
    sprite.visible = on;
  });
  return sprite;
}

let initialised = false;
/** Advance the compute simulation; call once per frame before rendering. */
export function updateMotes(renderer, scene, dt) {
  if (!update || !enabled || !renderer.hasInitialized()) return;
  if (!initialised) {
    const sprite = scene.getObjectByName('beauty_moonbeam_motes');
    renderer.compute(sprite.userData.init);
    initialised = true;
  }
  dtU.value = dt;
  renderer.compute(update);
}
