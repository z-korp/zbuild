import * as THREE from 'three/webgpu';
import {
  uniform,
  color,
  float,
  positionLocal,
  normalLocal,
  positionWorld,
  normalView,
  positionViewDirection,
  smoothstep,
  fract,
  abs,
  step,
  max,
} from 'three/tsl';

// Scanner "use" effect: raycast from the crosshair, then wrap the hit object in a cyan
// outline (inverted hull) and a holographic sweep that climbs it bottom to top.

const SCAN_COLOR = 0x4ff7ff;
const SWEEP_TIME = 1.1; // s, scan line from bottom to top
const HOLD_TIME = 2.5; // s, outline kept after the sweep
const FADE_TIME = 0.6; // s
const MAX_DISTANCE = 30;
const ASSIST_RANGE = 8; // m: within this, aiming close to a target is enough
const ASSIST_ANGLE = 0.15; // rad (~8.5°) between the crosshair and the target's centre
const _hit = new THREE.Vector3();
const _box = new THREE.Box3();
const _center = new THREE.Vector3();
const _ray = new THREE.Ray();

/**
 * Overlay materials, built once and shared by every scan: rebuilding node materials per scan
 * forced a WebGPU pipeline compile on each click, which is what hitched.
 */
function createScanMaterials() {
  const u = {
    progress: uniform(0), // 0..1 sweep
    fade: uniform(0), // global opacity
    minY: uniform(0),
    maxY: uniform(1),
    hull: uniform(0.012), // character hull thickness, in the skinned mesh's local units
  };

  // Height of the fragment within the target's world bounds (0 bottom, 1 top)
  const h = positionWorld.y.sub(u.minY).div(max(u.maxY.sub(u.minY), float(1e-3)));
  const front = u.progress.mul(1.15).sub(0.05);
  const scanned = float(1).sub(step(front, h)); // already swept
  const line = smoothstep(front.sub(0.06), front, h).mul(float(1).sub(step(front, h))); // bright front edge
  const grid = step(0.9, fract(positionWorld.y.mul(25))); // horizontal scan lines
  const fresnel = float(1).sub(abs(normalView.dot(positionViewDirection))).pow(2);

  // Coplanar with the target's own surface: bias its depth toward the camera so it never z-fights.
  const holo = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  holo.colorNode = color(SCAN_COLOR);
  holo.opacityNode = line.mul(1.6).add(scanned.mul(grid.mul(0.35).add(fresnel.mul(0.55)))).mul(u.fade);

  // Outline appears where the sweep has passed, then stays until the fade
  const outline = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, transparent: true, depthWrite: false });
  outline.colorNode = color(SCAN_COLOR);
  outline.opacityNode = scanned.mul(u.fade);

  // Characters have smooth normals: push the hull outward along them
  const outlineSkinned = outline.clone();
  outlineSkinned.colorNode = outline.colorNode;
  outlineSkinned.opacityNode = outline.opacityNode;
  outlineSkinned.positionNode = positionLocal.add(normalLocal.mul(u.hull));

  return { u, holo, outline, outlineSkinned };
}

/** Overlay a mesh with `material`: a sibling bound to the same skeleton for skinned meshes, else a child. */
function overlay(mesh, material, hullScale = 1) {
  let o;
  if (mesh.isSkinnedMesh) {
    o = new THREE.SkinnedMesh(mesh.geometry, material);
    o.bind(mesh.skeleton, mesh.bindMatrix);
    o.position.copy(mesh.position);
    o.quaternion.copy(mesh.quaternion);
    o.scale.copy(mesh.scale);
    mesh.parent.add(o);
  } else {
    o = new THREE.Mesh(mesh.geometry, material);
    o.scale.setScalar(hullScale); // primitives have split normals: scale the hull instead
    mesh.add(o);
  }
  o.frustumCulled = false;
  o.renderOrder = 10;
  o.raycast = () => {}; // never a scan target itself
  o.userData.scanOverlay = true;
  return o;
}

const SLOTS = 3; // concurrent scans (own + other players'), each with its own uniforms

export class Scanner {
  /**
   * @param {THREE.Camera} camera
   */
  constructor(camera) {
    this.camera = camera;
    /** @type {import('./scannerScreen.js').ScannerScreen | null} readout on the device */
    this.display = null;
    this.noTargetTimer = 0;
    this.targets = new Map(); // root Object3D -> { name, bounds(), key }
    this.byKey = new Map(); // network key -> root
    // Materials are built once per slot: rebuilding node materials per scan recompiles pipelines.
    this.slots = Array.from({ length: SLOTS }, () => ({ materials: createScanMaterials(), scan: null }));
    this.local = null; // the slot running this player's own scan (drives the device screen)
    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = MAX_DISTANCE;
    /** @type {THREE.Box3[]} walls and crates: nothing is scanned through them */
    this.occluders = [];
  }

  /** Distance along `ray` to the first occluder (floors ignored), or Infinity. */
  wallDistance(ray) {
    let nearest = Infinity;
    for (const b of this.occluders) {
      if (b.max.y <= 0.3 || !ray.intersectBox(b, _hit)) continue;
      nearest = Math.min(nearest, _hit.distanceTo(ray.origin));
    }
    return nearest;
  }

  /**
   * Target under the crosshair: a direct hit on its (slightly padded) box, else the visible
   * target closest to the crosshair within a few degrees, so small items don't need pixel aim.
   * @returns {{ root: THREE.Object3D, distance: number } | null}
   */
  pick(ray) {
    const wall = this.wallDistance(ray);
    let direct = null;
    let directD = Math.min(MAX_DISTANCE, wall);
    let assisted = null;
    let assistedAngle = ASSIST_ANGLE;
    for (const [target, { bounds }] of this.targets) {
      if (!target.visible) continue;
      const box = bounds();
      if (box.isEmpty()) continue;
      if (ray.intersectBox(_box.copy(box).expandByScalar(0.08), _hit)) {
        const d = _hit.distanceTo(ray.origin);
        if (d < directD) {
          directD = d;
          direct = target;
        }
        continue;
      }
      box.getCenter(_center).sub(ray.origin);
      const d = _center.length();
      if (d > ASSIST_RANGE || d < 1e-3) continue;
      const angle = _center.angleTo(ray.direction);
      if (angle >= assistedAngle) continue;
      _ray.origin.copy(ray.origin);
      _ray.direction.copy(_center).divideScalar(d);
      if (this.wallDistance(_ray) < d) continue; // behind a wall
      assistedAngle = angle;
      assisted = { root: target, distance: d };
    }
    return direct ? { root: direct, distance: directD } : assisted;
  }

  /**
   * @param {THREE.Object3D} root
   * @param {string} name
   * @param {string} key stable id shared by every client (e.g. "prop:3", "npc:7", "player:12")
   * @param {() => THREE.Box3} [bounds] world box used for aiming; defaults to the root's box
   *   computed once (fine for static props; pass a live one for things that move).
   */
  addTarget(root, name, key, bounds) {
    if (!bounds) {
      const box = new THREE.Box3().setFromObject(root);
      bounds = () => box;
    }
    this.targets.set(root, { name, bounds, key });
    this.byKey.set(key, root);
  }

  removeTarget(root) {
    const target = this.targets.get(root);
    if (!target) return;
    for (const slot of this.slots) if (slot.scan?.root === root) this.stop(slot);
    this.byKey.delete(target.key);
    this.targets.delete(root);
  }

  /** Overlays for every visible mesh of `root` (collected first: overlays join the hierarchy). */
  attach(root, { holo, outline, outlineSkinned, u }) {
    const meshes = [];
    root.traverseVisible((o) => {
      if (o.isMesh && !o.userData.scanOverlay) meshes.push(o);
    });
    return meshes.flatMap((m) => {
      if (m.isSkinnedMesh) u.hull.value = 0.012 / Math.max(m.getWorldScale(new THREE.Vector3()).x, 1e-3);
      return [overlay(m, holo), m.isSkinnedMesh ? overlay(m, outlineSkinned) : overlay(m, outline, 1.035)];
    });
  }

  /** Compile every slot's pipelines up front (static + skinned) so scans don't hitch. */
  async warmup(renderer, scene, samples) {
    const overlays = this.slots.flatMap(({ materials }) => samples.flatMap((root) => this.attach(root, materials)));
    await renderer.compileAsync(scene, this.camera);
    for (const o of overlays) o.removeFromParent();
  }

  /** Scan whatever is under the crosshair. Returns the target's network key, or null. */
  scan() {
    // Aim against bounding boxes: raycasting skinned meshes skins every vertex on the CPU.
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const picked = this.pick(this.raycaster.ray);
    const root = picked?.root ?? null;
    const distance = picked?.distance ?? MAX_DISTANCE;
    if (this.local) this.stop(this.local);
    if (!root) {
      this.noTargetTimer = 1.2;
      return null;
    }
    this.noTargetTimer = 0;
    this.local = this.start(root, distance);
    return this.targets.get(root).key;
  }

  /** Play the effect for a scan another player made. */
  scanRemote(key) {
    const root = this.byKey.get(key);
    if (root) this.start(root, null);
  }

  start(root, distance) {
    for (const slot of this.slots) if (slot.scan?.root === root) this.stop(slot); // restart, don't stack
    const slot =
      this.slots.find((s) => !s.scan && s !== this.local) ??
      this.slots.filter((s) => s !== this.local).sort((a, b) => b.scan.t - a.scan.t)[0];
    this.stop(slot);

    const box = new THREE.Box3().setFromObject(root); // non-precise: precise skins every vertex on the CPU
    const { u } = slot.materials;
    u.minY.value = box.min.y;
    u.maxY.value = box.max.y;
    u.progress.value = 0;
    u.fade.value = 1;
    const { name, key } = this.targets.get(root);
    slot.scan = {
      root,
      key,
      overlays: this.attach(root, slot.materials),
      t: 0,
      // Loot attributes come from the oracle (server, later the FHE contract): wait for them
      result: key.startsWith('item:') ? { name, pending: true } : { name, height: box.max.y - box.min.y, distance },
    };
    return slot;
  }

  /** Oracle answer for this player's scan of `key`: an attribute range for the device screen. */
  applyResult(key, result) {
    const scan = this.local?.scan;
    if (scan?.key === key) scan.result = { name: scan.result.name, ...result };
  }

  stop(slot) {
    if (!slot?.scan) return;
    for (const o of slot.scan.overlays) o.removeFromParent();
    slot.scan = null;
    if (slot === this.local) this.local = null;
  }

  update(dt) {
    const fadeStart = SWEEP_TIME + HOLD_TIME;
    for (const slot of this.slots) {
      const scan = slot.scan;
      if (!scan) continue;
      const { u } = slot.materials;
      scan.t += dt;
      u.progress.value = Math.min(scan.t / SWEEP_TIME, 1);
      u.fade.value = 1 - THREE.MathUtils.clamp((scan.t - fadeStart) / FADE_TIME, 0, 1);
      if (scan.t > fadeStart + FADE_TIME) this.stop(slot);
    }

    this.noTargetTimer = Math.max(0, this.noTargetTimer - dt);
    this.display?.show(this.displayState());
  }

  /** What the device screen should show right now (own scans only). */
  displayState() {
    const scan = this.local?.scan;
    if (scan && (scan.t < SWEEP_TIME || scan.result.pending)) return { mode: 'scanning', progress: Math.round((scan.t / SWEEP_TIME) * 20) / 20 };
    if (scan) {
      this.lastResult = scan.result; // stays on the screen until the next scan
      return { mode: 'result', ...scan.result };
    }
    if (this.noTargetTimer > 0) return { mode: 'none' };
    return this.lastResult ? { mode: 'result', ...this.lastResult } : { mode: 'idle' };
  }
}
