import * as THREE from 'three/webgpu';

// First-person arms (Lethal Company / Satisfactory style).
// coolalien_fp.glb is authored in Blender (assets/blender/coolalien_fp.blend): the arm and
// hand poses are baked into clips, the held item is parented to the hand bone, and an
// exported FP_Camera marks the eye. We align that camera with the game camera, play the
// clip, and only add procedural walk bob / look sway on top.
// The viewmodel renders in its own scene after the world (depth cleared), so arms and
// items never clip into walls.

/**
 * Held items: object in coolalien_fp.glb (parented to the right hand), its pose clip, and an
 * in-game framing tweak in camera space (metres; x right, y up, z back) on top of the Blender pose.
 */
export const ITEMS = {
  flashlight: { object: 'Flashlight', clip: 'fp_flashlight_idle', viewOffset: new THREE.Vector3(0.07, -0.03, -0.03) },
  scanner: { object: 'Scanner', clip: 'fp_scanner_idle', viewOffset: new THREE.Vector3(0, 0, 0) },
};

/** Names of the items present in the asset (a clip and an object both exist). */
export function availableItems(gltf) {
  return Object.keys(ITEMS).filter(
    (k) => gltf.scene.getObjectByName(ITEMS[k].object) && gltf.animations.some((c) => c.name === ITEMS[k].clip)
  );
}

/** Show only `item`'s object under `root` and return its clip. */
export function showItem(root, animations, item) {
  for (const [key, { object }] of Object.entries(ITEMS)) {
    const o = root.getObjectByName(object);
    if (o) o.visible = key === item;
  }
  return animations.find((c) => c.name === ITEMS[item].clip);
}

import { ScannerScreen } from './scannerScreen.js';

const _pos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class Viewmodel {
  /**
   * @param {{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }} gltf coolalien_fp.glb
   * @param {THREE.Scene} worldScene receives the flashlight's SpotLight
   */
  constructor(gltf, worldScene) {
    this.scene = new THREE.Scene();
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.8);
    this.key = new THREE.DirectionalLight(0xffffff, 1.6);
    this.key.position.set(1, 2, 1);
    this.scene.add(this.hemi, this.key);

    this.root = new THREE.Group(); // follows the game camera
    this.scene.add(this.root);
    this.offset = new THREE.Group(); // bob / sway, in camera space
    this.root.add(this.offset);

    const model = gltf.scene;
    for (const name of ['mixamorigHead', 'mixamorigLeftUpLeg', 'mixamorigRightUpLeg']) {
      model.getObjectByName(name)?.scale.setScalar(1e-4);
    }
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = o.receiveShadow = false;
        o.frustumCulled = false;
      }
    });

    // Express the model in FP_Camera space so the authored framing matches the game camera.
    model.updateMatrixWorld(true);
    const fpCamera = model.getObjectByName('FP_Camera');
    model.applyMatrix4(fpCamera.matrixWorld.clone().invert());
    this.offset.add(model);

    /** Camera-space anchor for loot carried in both hands (arms and tool are hidden meanwhile). */
    this.carrySocket = new THREE.Group();
    this.carrySocket.position.set(0, -0.42, -0.62);
    this.carrySocket.rotation.y = Math.PI / 6;
    this.offset.add(this.carrySocket);

    // Own camera: keeps the authored horizontal FOV so narrow windows don't crop the arms.
    this.camera = new THREE.PerspectiveCamera(fpCamera.fov, fpCamera.aspect, 0.01, 10);
    this.authoredTanHalfH = Math.tan(THREE.MathUtils.degToRad(fpCamera.fov) / 2) * fpCamera.aspect;

    this.model = model;
    this.animations = gltf.animations;
    this.items = availableItems(gltf);
    this.mixer = new THREE.AnimationMixer(model);
    this.action = null;
    this.item = null;

    // Flashlight: Flashlight_Light marks the lens (beam direction: see update()).
    this.lightMarker = model.getObjectByName('Flashlight_Light');
    // Own copy: NPC clones share the asset's materials, so toggling the shared one lit their lenses.
    const glassMesh = model.getObjectByName('Flashlight_Glass');
    if (glassMesh) glassMesh.material = glassMesh.material.clone();
    this.glass = glassMesh?.material;

    const screenMarker = model.getObjectByName('Scanner_Screen');
    /** Player-facing readout on the held scanner, or null if the asset has no scanner. */
    this.scannerScreen = screenMarker ? new ScannerScreen(screenMarker) : null;
    this.light = new THREE.SpotLight(0xfff2d0, 60, 30, Math.PI / 7, 0.4, 1.5);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(512, 512); // walls only need to block it; 1024 cost ~20 fps
    this.light.shadow.camera.far = 20;
    worldScene.add(this.light, this.light.target);
    this.lightOn = false;

    this.equip(this.items[0]);

    this.bobPhase = 0;
    this.sway = new THREE.Vector2();
    this.lookVelocity = new THREE.Vector2(); // filtered camera angular velocity (rad/s)
    this.framing = new THREE.Vector3(); // eases toward the held item's viewOffset
    this.prevYaw = 0;
    this.prevPitch = 0;
  }

  /** Switch the held item: show its object and crossfade to its pose clip. */
  equip(item) {
    if (!this.items.includes(item) || item === this.item) return;
    this.item = item;
    const next = this.mixer.clipAction(showItem(this.model, this.animations, item));
    next.reset().play();
    if (this.action) next.crossFadeFrom(this.action, 0.25, true);
    this.action = next;
    this.applyLight();
  }

  /** Equip the next (+1) or previous (-1) available item, wrapping around. */
  cycle(direction) {
    const n = this.items.length;
    if (n < 2) return;
    const i = this.items.indexOf(this.item);
    this.equip(this.items[(i + direction + n) % n]);
  }

  /** Match the arms' own lighting to the world (0 = night, 1 = day). */
  setDaylight(amount) {
    this.hemi.intensity = THREE.MathUtils.lerp(0.25, 1.8, amount);
    this.key.intensity = THREE.MathUtils.lerp(0.15, 1.6, amount);
  }

  setCarrying(carrying) {
    this.model.visible = !carrying;
  }

  /** Primary action of the held item. */
  useItem() {
    if (this.item === 'flashlight') this.toggleFlashlight();
  }

  toggleFlashlight() {
    this.lightOn = !this.lightOn;
    this.applyLight();
  }

  applyLight() {
    this.light.visible = this.lightOn && this.item === 'flashlight';
    if (this.glass) this.glass.emissiveIntensity = this.lightOn ? 1 : 0;
  }

  /**
   * @param {THREE.Camera} camera
   * @param {number} dt
   * @param {number} speed horizontal speed (m/s)
   * @param {boolean} grounded
   */
  update(camera, dt, speed, grounded) {
    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);
    this.camera.position.copy(camera.position);
    this.camera.quaternion.copy(camera.quaternion);
    const tanHalfV = Math.max(this.authoredTanHalfH / camera.aspect, Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanHalfV));
    this.camera.aspect = camera.aspect;
    this.camera.updateProjectionMatrix();

    // Walk bob + look sway (arms lag behind mouse motion)
    this.bobPhase += dt * (speed > 0.1 && grounded ? 3 + speed * 2.2 : 0);
    const bobAmp = Math.min(speed, 4) * 0.006;
    const dYaw = Math.atan2(Math.sin(camera.rotation.y - this.prevYaw), Math.cos(camera.rotation.y - this.prevYaw));
    const dPitch = camera.rotation.x - this.prevPitch;
    this.prevYaw = camera.rotation.y;
    this.prevPitch = camera.rotation.x;
    // Mouse events don't land once per frame, so the raw per-frame delta jumps between 0 and
    // spikes. Low-pass the angular velocity first, then ease the arms toward the lag it implies.
    if (dt > 0) {
      const v = 1 - Math.exp(-dt / 0.08);
      this.lookVelocity.x += (dYaw / dt - this.lookVelocity.x) * v;
      this.lookVelocity.y += (-dPitch / dt - this.lookVelocity.y) * v;
    }
    const k = 1 - Math.exp(-8 * dt);
    const maxSway = 0.04;
    this.sway.x += (THREE.MathUtils.clamp(this.lookVelocity.x * 0.012, -maxSway, maxSway) - this.sway.x) * k;
    this.sway.y += (THREE.MathUtils.clamp(this.lookVelocity.y * 0.012, -maxSway, maxSway) - this.sway.y) * k;
    if (this.item) this.framing.lerp(ITEMS[this.item].viewOffset, 1 - Math.exp(-8 * dt));
    this.offset.position.set(
      Math.cos(this.bobPhase) * bobAmp + this.sway.x,
      -Math.abs(Math.sin(this.bobPhase)) * bobAmp + this.sway.y,
      0
    ).add(this.framing);

    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);

    // Viewmodel space coincides with world space, so the marker drives the world light.
    if (this.lightMarker) {
      this.lightMarker.getWorldPosition(_pos);
      // Blender authored the beam along the empty's local -Z; the glTF exporter's Z-up to
      // Y-up conversion turns that into local -Y.
      _dir.set(0, -1, 0).applyQuaternion(this.lightMarker.getWorldQuaternion(_q));
      this.light.position.copy(_pos);
      this.light.target.position.copy(_pos).addScaledVector(_dir, 10);
    }
  }
}
