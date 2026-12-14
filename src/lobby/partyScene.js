import * as THREE from 'three/webgpu';
import { MODEL_SCALE } from '../apprentice.js';
import { nameTag } from '../net.js';
import { LobbyMouseLook } from './mouseLook.js';
import { SkinMorphController } from '../skinMorph.js';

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
const _ringMorphColor = new THREE.Color();

class LobbyAvatar {
  constructor(kit, member, fx = {}) {
    this.id = member.id;
    this.fx = fx;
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
    this.ringBaseColor = WAITING.clone();
    this.target = new THREE.Vector3();
    this.tag = null;
    this.ready = null;
    this.wave = 0;
    this.skin = member.skin;
    this.morph = new SkinMorphController({
      initialSkin: member.skin,
      onRequestTexture: (id, gen) => {
        this.body.requestSkin(id, (tex) => this.morph.onTextureLoaded(id, tex, gen));
      },
      onCommitTexture: (id, tex) => {
        this.body.commitSkin(id, tex);
      },
      onCancelPending: (shownId) => {
        this.body.cancelSkinRequest(shownId);
      },
      onBurst: (stage, palette) => {
        this.fx.vfx?.skinMorphBurst?.(this.root.position, palette.primary, palette.accent, stage);
      },
      onSound: (stage) => {
        this.fx.audio?.blip?.(stage === 'recompose' ? 'skinMorphSnap' : 'skinMorph');
      },
    });
    this.set(member, false);
  }

  set(member, host) {
    if (member.skin !== this.skin) {
      this.skin = member.skin;
      this.morph.trigger(member.skin);
    }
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
    this.ringBaseColor.copy(member.ready ? READY : host ? HOST : WAITING);
    this.ring.material.color.copy(this.ringBaseColor);
  }

  update(dt, t, camera, pointer, viewport) {
    this.mouseLook.restore();
    this.root.position.lerp(this.target, 1 - Math.exp(-6 * dt));
    this.morph.update(dt);
    this.morph.applyToUniforms(this.body.morphUniforms);

    // Compose elastic squash/pop cleanly on top of MODEL_SCALE
    this.body.model.scale.set(
      MODEL_SCALE * this.morph.scaleX,
      MODEL_SCALE * this.morph.scaleY,
      MODEL_SCALE * this.morph.scaleZ,
    );

    // A little idle sway under the gaze, plus a subtle front-facing flourish during morph.
    this.root.rotation.y = Math.sin(t * 0.6 + this.id) * 0.04 + this.morph.twist;
    const pulse = this.ready ? 0.75 + 0.25 * Math.sin(t * 4) : 0.6;
    if (this.morph.dissolve > 0.001) {
      _ringMorphColor.setHex(this.morph.palette.primary);
      this.ring.material.color.copy(this.ringBaseColor).lerp(_ringMorphColor, Math.min(1, this.morph.dissolve * 1.4));
      this.ring.material.opacity = Math.min(1, pulse + this.morph.dissolve * 0.4);
    } else {
      this.ring.material.color.copy(this.ringBaseColor);
      this.ring.material.opacity = pulse;
    }
    this.body.update('idle', 0, false, 1, dt, 0);
    this.mouseLook.update(dt, camera, pointer, viewport, this.morph.active);
  }

  dispose() {
    this.morph.dispose();
    this.root.removeFromParent();
    this.body.dispose();
    this.tag?.material.map.dispose();
  }
}

export class PartyScene {
  /**
   * @param {THREE.Scene} scene
   * @param {{ vfx?: import('../vfx.js').VfxSystem, audio?: import('../audio.js').GameAudio }} [fx]
   */
  constructor(scene, fx = {}) {
    this.scene = scene;
    this.fx = fx;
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
        a = new LobbyAvatar(this.kit, m, this.fx);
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
