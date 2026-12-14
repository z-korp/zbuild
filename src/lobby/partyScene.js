import * as THREE from 'three/webgpu';
import { nameTag } from '../net.js';
import { LobbyMouseLook } from './mouseLook.js';

// The party lobby in 3D: the party's apprentices line up in front of the cauldron, the local
// player in the middle, each with a name tag and a ring at their feet that lights up when ready.
// The camera frames them from the clearing; the portal glows behind the cauldron.

/** Lineup in front of the cauldron (facing the camera, +z). */
const ROW_Z = 2.3;
const SPACING = 0.95;
// Looking a little left of the lineup puts it right of the lobby panel
// Low, at the apprentices' eye level, so their faces show under the caps
const CAMERA_POS = new THREE.Vector3(-1.0, 0.95, 5.3);
const CAMERA_LOOK = new THREE.Vector3(-1.0, 1.1, 1.2);
const READY = new THREE.Color(0x69f0ae);
const WAITING = new THREE.Color(0x6d5a8c);
const HOST = new THREE.Color(0xffd54f);

class LobbyAvatar {
  constructor(kit, member) {
    this.id = member.id;
    this.body = kit.create(member.hue, member.skin);
    this.root = new THREE.Group();
    this.root.add(this.body.model);
    this.mouseLook = new LobbyMouseLook(this.body.model);
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 40),
      new THREE.MeshBasicNodeMaterial({ color: WAITING, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.02;
    this.root.add(this.ring);
    this.target = new THREE.Vector3();
    this.tag = null;
    this.ready = null;
    this.wave = 0;
    this.turn = 0; // what is left of the full turn that shows off a new skin (radians)
    this.skin = member.skin;
    this.set(member, false);
  }

  set(member, host) {
    if (member.skin !== this.skin) this.turn = Math.PI * 2;
    this.skin = member.skin;
    this.body.setSkin(member.skin);
    const label = host ? `${member.name} ★` : member.name;
    if (this.tag?.userData.name !== label) {
      this.tag?.removeFromParent();
      this.tag?.material.map.dispose();
      this.tag = nameTag(label, member.hue);
      this.tag.scale.multiplyScalar(1.6); // read from the lobby camera, a few metres away
      this.tag.position.y = 2.05;
      this.root.add(this.tag);
    }
    if (this.ready !== member.ready) {
      if (member.ready) this.body.action('stir'); // a little flourish when they ready up
      this.ready = member.ready;
    }
    this.ring.material.color.copy(member.ready ? READY : host ? HOST : WAITING);
  }

  update(dt, t, camera, pointer, viewport) {
    this.mouseLook.restore();
    this.root.position.lerp(this.target, 1 - Math.exp(-6 * dt));
    // A little idle sway under the gaze; keep the full turn when showing a new skin.
    this.turn = Math.max(0, this.turn - dt * 4.5);
    this.root.rotation.y = Math.sin(t * 0.6 + this.id) * 0.04 + this.turn;
    const pulse = this.ready ? 0.75 + 0.25 * Math.sin(t * 4) : 0.6;
    this.ring.material.opacity = pulse;
    this.body.update('idle', 0, false, 1, dt, 0);
    this.mouseLook.update(dt, camera, pointer, viewport, this.turn > 0);
  }

  dispose() {
    this.root.removeFromParent();
    this.body.dispose();
    this.tag?.material.map.dispose();
  }
}

export class PartyScene {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.kit = null;
    /** @type {Map<number, LobbyAvatar>} */
    this.avatars = new Map();
    this.members = [];
    this.host = null;
    this.you = null;
    this.t = 0;
    this.pointer = null;
    this.pointerPosition = { x: 0, y: 0 };
    this.viewport = { width: 0, height: 0 };
    this.pointerEvents = null;
  }

  /** Listen across the page, including over lobby panels; detach as soon as play starts. */
  setMouseLookEnabled(enabled) {
    this.pointerEvents?.abort();
    this.pointerEvents = null;
    this.pointer = null;
    if (!enabled) return;
    this.pointerEvents = new AbortController();
    const options = { signal: this.pointerEvents.signal, passive: true };
    window.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return;
      this.pointerPosition.x = event.clientX;
      this.pointerPosition.y = event.clientY;
      this.pointer = this.pointerPosition;
    }, options);
    const neutral = () => { this.pointer = null; };
    document.documentElement.addEventListener('pointerleave', neutral, options);
    window.addEventListener('pointerleave', neutral, options);
    window.addEventListener('blur', neutral, options);
  }

  /** @param {import('../apprentice.js').ApprenticeKit} kit */
  setKit(kit) {
    this.kit = kit;
    this.sync(this.members, this.host, this.you);
  }

  /** Party view from the relay (or just the local player before a party exists). */
  sync(members, host, you) {
    this.members = members;
    this.host = host;
    this.you = you;
    if (!this.kit) return;
    const ids = new Set(members.map((m) => m.id));
    for (const [id, a] of this.avatars) if (!ids.has(id)) (a.dispose(), this.avatars.delete(id));
    // The local player stands in the middle, the others alternate right and left of them
    const order = [...members].sort((a, b) => (a.id === you ? -1 : b.id === you ? 1 : 0));
    order.forEach((m, i) => {
      let a = this.avatars.get(m.id);
      if (!a) {
        a = new LobbyAvatar(this.kit, m);
        this.avatars.set(m.id, a);
        this.scene.add(a.root);
        const side = i % 2 ? -1 : 1;
        a.root.position.set(side * SPACING * Math.ceil(i / 2), 0, ROW_Z + 1.2); // walk in from the camera side
      }
      a.set(m, m.id === host);
      const slot = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      a.target.set(slot * SPACING, 0, ROW_Z - Math.abs(slot) * 0.18);
    });
  }

  /** Per frame while in the lobby: animate the lineup and frame it. */
  update(dt, camera) {
    this.t += dt;
    camera.position.copy(CAMERA_POS);
    camera.position.x += Math.sin(this.t * 0.15) * 0.25; // slow drift
    camera.lookAt(CAMERA_LOOK);
    camera.updateMatrixWorld();
    this.viewport.width = window.innerWidth;
    this.viewport.height = window.innerHeight;
    for (const a of this.avatars.values()) a.update(dt, this.t, camera, this.pointer, this.viewport);
  }

  clear() {
    this.setMouseLookEnabled(false);
    for (const a of this.avatars.values()) a.dispose();
    this.avatars.clear();
    this.members = [];
  }
}
