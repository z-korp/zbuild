import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ingredientHandSlots, ownCarryResources, disposeCarriedMesh } from '../src/carriedItems.js';
import { LabView } from '../src/lab.js';
import { INGREDIENTS } from '../shared/grimoire.js';

test('carry order maps all three ingredients to visible palms, preserving duplicates and pour promotion', () => {
  assert.deepEqual(ingredientHandSlots(null), []);
  assert.deepEqual(ingredientHandSlots('bluecap').map((s) => s.side), ['right']);
  assert.deepEqual(ingredientHandSlots('bluecap', ['moonfin']).map((s) => s.side), ['right', 'left']);
  const three = ingredientHandSlots('bluecap', ['moonfin', 'bluecap']);
  assert.deepEqual(three.map((s) => [s.id, s.side]), [['bluecap', 'right'], ['moonfin', 'left'], ['bluecap', 'right']]);
  assert.ok(new THREE.Vector3(...three[0].offset).distanceTo(new THREE.Vector3(...three[2].offset)) > 0.13);
  assert.deepEqual(ingredientHandSlots('moonfin', ['bluecap']).map((s) => [s.id, s.side]), [['moonfin', 'right'], ['bluecap', 'left']]);
});

test('carry cleanup disposes owned fallback resources exactly once, never shared model resources', () => {
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry();
  const mat = new THREE.MeshBasicMaterial();
  root.add(new THREE.Mesh(geo, mat), new THREE.Mesh(geo, mat));
  ownCarryResources(root, [mat]);
  const shared = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  root.add(shared);
  const calls = [];
  shared.addEventListener('dispose', () => calls.push('object'));
  geo.addEventListener('dispose', () => calls.push('geometry'));
  mat.addEventListener('dispose', () => calls.push('material'));
  shared.geometry.addEventListener('dispose', () => calls.push('shared'));
  shared.material.addEventListener('dispose', () => calls.push('shared'));
  new THREE.Group().add(root);
  disposeCarriedMesh(root);
  disposeCarriedMesh(root);
  assert.deepEqual(calls, ['geometry', 'material', 'object']);
  assert.equal(root.parent, null);
  assert.equal(root.children.length, 0);
  assert.equal(root.userData.disposed, true);
});

test('local carry reuses meshes on repeated snapshots and promotion, then releases the whole recipe', () => {
  const lab = Object.create(LabView.prototype);
  Object.assign(lab, { byId: new Map(INGREDIENTS.map((i) => [i.id, i])), heldItems: [],
    carrySocket: new THREE.Group(), leftCarrySocket: new THREE.Group(), selected: 0 });
  for (const socket of [lab.carrySocket, lab.leftCarrySocket]) socket.userData.fitHeld = (mesh, kind, id, slot) => {
    mesh.position.fromArray(slot.offset);
    mesh.scale.setScalar(slot.scale);
  };
  lab.setInventory('bluecap', [], null, ['moonfin', 'bluecap']);
  lab.showHeld();
  const original = lab.heldItems.map((e) => e.mesh);
  lab.showHeld();
  assert.deepEqual(lab.heldItems.map((e) => e.mesh), original);
  assert.equal(lab.carrySocket.children.length, 2);
  assert.equal(lab.leftCarrySocket.children.length, 1);
  lab.setInventory('moonfin', [], null, ['bluecap']);
  lab.showHeld();
  assert.equal(lab.heldItems[0].mesh, original[1]);
  assert.equal(original[1].parent, lab.carrySocket);
  assert.equal(original[2].userData.disposed, true);
  lab.setInventory(null, []);
  lab.showHeld();
  assert.equal(lab.held, null);
  assert.equal(lab.carrySocket.children.length + lab.leftCarrySocket.children.length, 0);
  assert.ok(original.every((mesh) => mesh.userData.disposed));
});

test('cauldron snapshots retain matching meshes and dispose contents when brewed or emptied', () => {
  const lab = new LabView(new THREE.Scene());
  lab.byId = new Map(INGREDIENTS.map((i) => [i.id, i]));
  const state = { cauldron: ['bluecap', 'moonfin', 'bluecap'], ground: [], potions: [], picked: [] };
  lab.sync(state);
  const meshes = [...lab.contents.children];
  lab.sync(state);
  assert.deepEqual(lab.contents.children, meshes);
  lab.sync({ ...state, cauldron: [] });
  assert.equal(lab.contents.children.length, 0);
  assert.ok(meshes.every((m) => m.userData.disposed));
});
