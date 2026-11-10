import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// The night creature as seen by every client: follows the server's snapshots. Placeholder body
// (dark capsule, one glowing eye) until /models/monster.glb exists.

export class MonsterView {
  constructor(scene) {
    this.root = new THREE.Group();
    this.root.visible = false;
    this.body = new THREE.Group();
    const skin = new THREE.MeshStandardNodeMaterial({ color: 0x2a2233, roughness: 0.55 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.0, 6, 16), skin);
    torso.position.y = 1.05;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 24, 16), skin);
    head.position.set(0, 1.78, 0.05);
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 16, 12),
      new THREE.MeshBasicNodeMaterial({ color: 0xff5a1f })
    );
    eye.position.set(0, 1.8, 0.27);
    for (const o of [torso, head]) o.castShadow = true;
    this.body.add(torso, head, eye);
    this.root.add(this.body);

    this.eyeLight = new THREE.PointLight(0xff5a1f, 3, 6, 2);
    this.eyeLight.position.set(0, 1.8, 0.4);
    this.root.add(this.eyeLight);
    scene.add(this.root);

    this.target = new THREE.Vector3();
    this.targetYaw = 0;
    this.state = 'dormant';
    this.t = 0;

    new GLTFLoader()
      .loadAsync('/models/monster.glb')
      .then((g) => {
        g.scene.traverse((o) => {
          if (o.isMesh) o.castShadow = true;
        });
        this.root.remove(this.body);
        this.body = g.scene;
        this.root.add(this.body);
      })
      .catch(() => {}); // keep the placeholder
  }

  apply(state) {
    if (!state) return;
    const wasDormant = this.state === 'dormant';
    this.state = state.state;
    this.target.fromArray(state.p);
    this.targetYaw = state.yaw;
    if (wasDormant) this.root.position.copy(this.target); // appear where it wakes, no slide-in
    this.root.visible = state.state !== 'dormant';
  }

  update(dt) {
    if (!this.root.visible) return;
    const k = 1 - Math.exp(-10 * dt);
    this.root.position.lerp(this.target, k);
    let d = this.targetYaw - this.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.root.rotation.y += d * k;
    // Procedural menace until the model brings its own animation: sway and bob, faster when chasing
    const stunned = this.state === 'stunned';
    this.t += dt * (this.state === 'chase' ? 9 : stunned ? 22 : 4);
    this.body.position.y = Math.abs(Math.sin(this.t)) * 0.06;
    this.body.rotation.z = Math.sin(this.t * 0.5) * (stunned ? 0.18 : 0.08); // shudders when stunned
    this.eyeLight.intensity = stunned ? 0.6 : this.state === 'chase' ? 6 : 3;
  }
}
