import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGrassFootprints, grassFootprintsFor, ROCK_MARGIN } from '../src/grassFootprints.js';
import { createGrassField, grassClearance, placeTufts } from '../src/grass.js';
import { slabGeometry } from '../src/groundRelief.js';
import { CAULDRON, ROCKS, ZONE_PROPS, QUEST_PIECES, distToTrails } from '../shared/level.js';
import { acidPoolDressing } from '../src/acidPool.js';

// Parse production GLBs (including their node transforms), without fetching browser textures.
const loader = new GLTFLoader().register(() => ({ name: 'test-no-textures', loadTexture: () => Promise.resolve(null) }));
const models = new Map();
async function model(path) {
  if (!models.has(path)) models.set(path, readFile(new URL(`../public/models/${path}`, import.meta.url)).then((b) =>
    loader.parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '').then((g) => g.scene)));
  return (await models.get(path)).clone();
}
const texture = (rgba) => new THREE.Texture({ width: 1, height: 1, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(rgba) }) }) });
const fieldOptions = () => ({ trailTex: texture([0, 0, 0, 255]), detailTex: texture([255, 0, 0, 255]), worldSpan: 88, groundElevation: () => 0 });

function transformedMesh(geometry, x, z, scale = [1, 1, 1], yaw = 0) {
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 1);
  const transform = new THREE.Object3D();
  transform.position.set(x, 0, z);
  transform.rotation.set(0.06, yaw, -0.04);
  transform.scale.set(...scale);
  transform.updateMatrix();
  mesh.setMatrixAt(0, transform.matrix);
  return mesh;
}

test('full irregular slab rims, tilted instances and negative hash cells are excluded with a clean margin', () => {
  const mask = createGrassFootprints();
  const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
  for (let variant = 0; variant < 6; variant++) {
    const mesh = transformedMesh(slabGeometry(0xabc0 + variant * 17, variant), -2 + variant * 1.7, -2.01, [1.12, 1.24, 0.92], variant * 0.7);
    mask.addMesh(mesh);
    mesh.getMatrixAt(0, matrix);
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      point.fromBufferAttribute(p, i).applyMatrix4(matrix);
      assert.ok(mask.excludes(point.x, point.z), 'every rendered slab vertex, including the old unmasked rim');
      assert.ok(mask.excludes(point.x + 0.1, point.z), 'blade-width margin');
    }
  }
  assert.equal(mask.excludes(-20, -20), false);
  const long = transformedMesh(new THREE.BoxGeometry(12, 0.2, 0.6), -12, 5);
  mask.addMesh(long);
  assert.ok(mask.excludes(-17.8, 5), 'footprints span as many hash cells as their real bounds require');
});

test('production clearing stones, trail slabs, boulders, fire pit and portal/challenge footprints reject every grass instance', async () => {
  const scene = new THREE.Scene();
  const mask = grassFootprintsFor(scene);
  const sources = new Set();
  async function add(path, item, category, groundOnly = false) {
    const root = await model(path);
    root.position.set(item.x, item.y ?? 0, item.z);
    root.rotation.set(item.rx ?? 0, item.ry ?? 0, item.rz ?? 0);
    root.scale.set(item.sx ?? item.s ?? 1, item.sy ?? item.s ?? 1, item.sz ?? item.s ?? 1);
    root.traverse((o) => {
      if (/^wood/.test(o.material?.name ?? '') || o.name === 'portal_active') o.visible = false;
      if (o.isMesh) o.name = `${category}:${o.name}`;
    });
    mask.addObject(root, { groundOnly });
    sources.add(category);
  }
  const rocks = ['q_rock_1.glb', 'q_rock_2.glb', 'q_rock_3.glb'];
  for (const r of ROCKS) await add(`forest/${rocks[r.variant % 3]}`, {
    x: r.x, z: r.z, y: -0.06, ry: r.rotY, sx: r.radius * 0.96, sy: r.height, sz: r.radius * 0.96 * (0.9 + (r.variant % 3) * 0.08),
  }, 'boulder');
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * Math.PI * 2 + 0.18, x = Math.cos(a) * 4.05, z = Math.sin(a) * 4.05;
    if (distToTrails(x, z) < 1.35 || z > 2.2 && Math.abs(x) < 2.9) continue;
    const flat = i % 3 === 1;
    await add(`forest/${flat ? 'stone_smallFlatA.glb' : rocks[i % 3]}`, {
      x, z, y: -0.04, ry: a + 0.4, sx: flat ? 0.56 : 0.44 + i % 3 * 0.06,
      sy: flat ? 0.95 : 0.34 + i % 2 * 0.08, sz: flat ? 0.52 : 0.42 + (i + 1) % 3 * 0.05,
    }, 'clearing');
  }
  for (const s of ZONE_PROPS.flatStones) await add('forest/stone_smallFlatA.glb', {
    x: s.x, z: s.z, ry: s.rotY, sx: s.radius * 2 / 1.35, sy: s.height / 0.18, sz: s.radius * 1.9 / 1.21,
  }, 'flat-stone');
  for (const [i, s] of ZONE_PROPS.groveStones.entries()) await add(`forest/${rocks[i % 3]}`, {
    x: s.x, z: s.z, y: -0.05, ry: s.rotY, sx: s.radius * 1.05, sy: s.height * 0.85, sz: s.radius * 0.98,
  }, 'grove');
  for (const [i, s] of ZONE_PROPS.cragOutcrops.entries()) {
    const menhir = s.kind === 'basalt' && i < 2;
    await add(`forest/${menhir ? 'statue_obelisk.glb' : rocks[i % 3]}`, {
      x: s.x, z: s.z, y: -0.06, ry: s.rotY, sx: menhir ? 1.15 : s.radius * 0.92,
      sy: menhir ? s.height * 1.45 / 3.2 : s.height * 0.92, sz: menhir ? 1.15 : s.radius * 0.88,
    }, 'crag');
  }
  await add('forest/statue_obelisk.glb', { x: 13.6, z: -15.3, rx: 0.04, ry: 0.7, rz: -0.05, sx: 1.05, sy: 0.95, sz: 1.05 }, 'crag');
  for (const { file, item } of acidPoolDressing().props) if (file.startsWith('q_rock')) await add(`forest/${file}`, item, 'acid-bank');
  for (let i = 0; i < 6; i++) {
    const mesh = transformedMesh(slabGeometry(0xabc0 + i * 17, i), -1 + i * 0.8, i % 2 ? 3.2 : -7.5, [1.12, 1.24, 0.92], i * 0.7);
    mesh.name = i % 2 ? 'hearth-slab' : 'trail-slab';
    mask.addMesh(mesh);
    sources.add(mesh.name);
  }
  await add('lab/fire_pit.glb', { x: CAULDRON[0], z: CAULDRON[2], s: 1.42 }, 'fire-pit');
  await add('lab/cauldron.glb', { x: CAULDRON[0], z: CAULDRON[2], s: 0.82 }, 'cauldron');
  for (const [key, file] of [['portal', 'portal.glb'], ['ledge', 'high_ledge.glb'], ['tunnel', 'narrow_tunnel.glb']]) {
    const p = QUEST_PIECES[key];
    await add(`portal-quest/${file}`, { x: p.x, z: p.z, ry: p.rotY }, key, true);
  }
  assert.equal(sources.size, 13, 'all required placement categories exercised');
  assert.ok(mask.excludes(-3.1, -10) && mask.excludes(3.1, -10), 'both portal pillars');
  assert.equal(mask.excludes(0, -10), false, 'overhead arch does not erase the open gateway');
  assert.ok(mask.excludes(2, 18.5), 'burrow mound');
  assert.ok(mask.excludes(20, 0), 'high ledge');

  const options = fieldOptions();
  const baseline = [...placeTufts(options).values()].flat();
  const expected = new Map(baseline.filter(([x, , z, scale]) => !mask.excludes(x, z, grassClearance(scale))).map((t) => [`${Math.fround(t[0])},${Math.fround(t[2])}`, t]));
  const field = createGrassField(scene, options);
  assert.equal(field.stats().totalTufts, 0, 'no instances spawn before footprint loading completes');
  await field.ready;
  let count = 0;
  for (const mesh of field.group.children.filter((m) => m.name === 'grass_chunk_4')) {
    const p = mesh.geometry.attributes.aBlade;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), scale = p.getW(i);
      assert.equal(mask.excludes(x, z, grassClearance(scale) - 1e-5), false, 'zero GPU instances inside a stone footprint or its blade envelope');
      const original = expected.get(`${x},${z}`);
      assert.ok(original, 'unaffected tuft positions are unchanged');
      assert.equal(scale, Math.fround(original[3]), 'unaffected tuft scales are unchanged');
      count++;
    }
  }
  assert.equal(count, expected.size, 'density outside exclusions is identical');
  assert.ok(count > 50000 && count < baseline.length, 'retain a dense meadow and actually remove collisions');
  for (const quality of ['low', 'off', 'high']) {
    field.setQuality(quality);
    assert.equal(field.stats().totalTufts, count, 'quality changes reuse the safe scatter');
  }
});

test('scatter waits for asynchronously mounted footprints, including later synchronous registrations', async () => {
  const scene = new THREE.Scene(), mask = grassFootprintsFor(scene);
  const options = fieldOptions();
  const field = createGrassField(scene, options);
  let release;
  mask.waitFor(new Promise((resolve) => { release = resolve; }).then(() => {
    mask.addMesh(transformedMesh(new THREE.BoxGeometry(10, 1, 10), 8, 8));
  }));
  await Promise.resolve();
  assert.equal(field.stats().totalTufts, 0);
  release();
  await field.ready;
  for (const mesh of field.group.children) {
    const p = mesh.geometry.attributes.aBlade;
    for (let i = 0; i < p.count; i++) assert.ok(Math.abs(p.getX(i) - 8) > 5 + ROCK_MARGIN || Math.abs(p.getZ(i) - 8) > 5 + ROCK_MARGIN);
  }
  assert.equal(grassFootprintsFor(new THREE.Scene()).excludes(8, 8), false, 'scene masks stay isolated');
});
