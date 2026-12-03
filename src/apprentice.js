import * as THREE from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

// Full-body apprentice (public/models/apprenti.glb, see the README of
// preview/characters/3d on the characters branch): 10 colourable parts on one Mixamo
// skeleton, 12 clips. The game drives position, so the clips' root motion is removed.
// Used for other players and for the local player's shadow.

const MODEL_HEIGHT = 1.49;
export const MODEL_SCALE = 1.6 / MODEL_HEIGHT; // the game's body is 1.6 m tall

/** Ground speed of each looping clip at MODEL_SCALE (m/s), from the README's cycle lengths. */
const CLIP_SPEED = {
  walk: (0.9 / 1.03) * MODEL_SCALE,
  run: (1.6 / 0.7) * MODEL_SCALE,
  strafe_walk_left: (0.94 / 1.03) * MODEL_SCALE,
  strafe_walk_right: (0.94 / 1.03) * MODEL_SCALE,
  strafe_left: (1.58 / 0.67) * MODEL_SCALE,
  strafe_right: (1.51 / 0.67) * MODEL_SCALE,
};

/** Game animation names (sent over the network) to apprentice clips. */
const CLIP_OF = {
  idle: 'idle',
  walk: 'walk',
  run: 'run',
  jump: 'jump',
  strafeLeftWalk: 'strafe_walk_left',
  strafeRightWalk: 'strafe_walk_right',
  strafeLeft: 'strafe_left',
  strafeRight: 'strafe_right',
};

/**
 * Pin the Hips bone in place: X/Z (ground plane in the Hips' parent space) keep their first
 * key; in `jump` the rise is cut too (the game moves the body) while the crouch stays.
 */
function inPlace(clip) {
  const clone = clip.clone();
  const track = clone.tracks.find((t) => t.name === 'mixamorigHips.position');
  if (!track) return clone;
  const v = track.values;
  const [x0, y0, z0] = [v[0], v[1], v[2]];
  for (let i = 0; i < v.length; i += 3) {
    v[i] = x0;
    v[i + 2] = z0;
    if (clip.name === 'jump') v[i + 1] = Math.min(v[i + 1], y0);
  }
  return clone;
}

/** Hat and cape colours for a player's hue (radians, as the relay hands it out). */
function colours(hue) {
  const h = (((hue / (Math.PI * 2)) % 1) + 1) % 1;
  return { hat: new THREE.Color().setHSL(h, 0.62, 0.45), cape: new THREE.Color().setHSL(h, 0.62, 0.33) };
}

export class ApprenticeKit {
  /** @param {{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }} gltf apprenti.glb */
  constructor(gltf) {
    this.source = gltf.scene;
    this.clips = gltf.animations.filter((c) => Object.values(CLIP_OF).includes(c.name)).map(inPlace);
  }

  /** A new apprentice wearing `hue`'s colours. */
  create(hue) {
    return new Apprentice(this, hue);
  }
}

export class Apprentice {
  constructor(kit, hue) {
    this.model = cloneSkinned(kit.source);
    this.model.scale.setScalar(MODEL_SCALE);
    const { hat, cape } = colours(hue);
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false;
      if (o.name === 'Apprenti_Chapeau' || o.name === 'Apprenti_Cape') {
        o.material = o.material.clone(); // clones share the asset's materials
        o.material.color.copy(o.name === 'Apprenti_Chapeau' ? hat : cape);
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = Object.fromEntries(kit.clips.map((c) => [c.name, this.mixer.clipAction(c)]));
    const jump = this.actions.jump;
    jump.setLoop(THREE.LoopOnce, 1);
    jump.clampWhenFinished = true;
    this.current = null;
    this.play('idle', 0);
  }

  play(clip, fade = 0.2) {
    const next = this.actions[clip];
    if (!next || next === this.current) return;
    next.reset().play();
    if (clip === 'jump') next.time = 0.35; // skip the wind-up: the game takes off at once
    if (this.current) next.crossFadeFrom(this.current, fade, true);
    this.current = next;
  }

  /**
   * @param {string} anim game animation name (idle, walk, run, strafe..., jump)
   * @param {number} speed measured ground speed (m/s, world)
   * @param {boolean} back walking backwards
   * @param {number} bodyScale potion scale of the body (the clips' stride scales with it)
   * @param {number} dt
   */
  update(anim, speed, back, bodyScale, dt) {
    const clip = CLIP_OF[anim] ?? 'idle';
    this.play(clip);
    const base = CLIP_SPEED[clip];
    if (base) this.current.timeScale = THREE.MathUtils.clamp(speed / (base * bodyScale), 0.4, 2.5) * (back ? -1 : 1);
    else this.current.timeScale = clip === 'jump' ? 1.4 : 1;
    this.mixer.update(dt);
  }
}
