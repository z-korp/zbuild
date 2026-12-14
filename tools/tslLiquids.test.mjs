import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { ACID, POND } from '../shared/level.js';
import { brewSimmer, brewSurfaceHeight, cauldronLiquid, createSubdividedDiscGeometry, voronoi2D } from '../src/liquids.js';
import { buildAcidPool } from '../src/acidPool.js';
import { createNightPondWaterMaterial, createPuddleMaterial, MOON_DIR } from '../src/materials.js';

test('createSubdividedDiscGeometry builds a closed, NaN-free subdivided disc with planar UVs', () => {
  const geo = createSubdividedDiscGeometry(2.5, 32, 8);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const idx = geo.index;

  assert.equal(pos.count, 1 + 8 * 33, 'expected center vertex plus ringSegments * (radialSegments + 1)');
  assert.equal(uv.count, pos.count);
  assert.ok(idx && idx.count > 32 * 3, 'expected center fan plus concentric ring triangles');

  // Center vertex sits at origin with UV (0.5, 0.5)
  assert.equal(pos.getX(0), 0);
  assert.equal(pos.getY(0), 0);
  assert.equal(pos.getZ(0), 0);
  assert.equal(uv.getX(0), 0.5);
  assert.equal(uv.getY(0), 0.5);

  let maxR = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = uv.getX(i);
    const v = uv.getY(i);
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z));
    assert.equal(z, 0);
    assert.ok(u >= -1e-6 && u <= 1 + 1e-6 && v >= -1e-6 && v <= 1 + 1e-6, 'UVs stay within [0, 1]');
    maxR = Math.max(maxR, Math.hypot(x, y));
  }
  assert.ok(Math.abs(maxR - 2.5) < 1e-5, `outer radius should match 2.5, got ${maxR}`);
});

test('cauldronLiquid builds TSL Voronoi surface material and preserves uniform & height API', () => {
  const { material, uniforms } = cauldronLiquid(0.55);
  assert.ok(material instanceof THREE.MeshBasicNodeMaterial);
  assert.ok(material.colorNode, 'cauldron liquid should define a TSL colorNode');
  assert.ok(material.positionNode, 'cauldron liquid should define a TSL positionNode');
  assert.ok(uniforms.colour && uniforms.murk && uniforms.swirl && uniforms.vortex);
  assert.equal(typeof voronoi2D, 'function');
  assert.equal(typeof brewSimmer, 'function');
  assert.equal(typeof brewSurfaceHeight, 'function');
});

test('buildAcidPool mounts TSL acid surface, shore rings, island mound, GPU bubbles, and toxic vapor', () => {
  const pool = buildAcidPool();
  assert.equal(pool.name, 'acid-pool');
  assert.equal(pool.position.x, ACID.x);
  assert.equal(pool.position.z, ACID.z);

  const bubbles = pool.getObjectByName('acid_bubbles');
  const vapor = pool.getObjectByName('acid_vapor');
  assert.ok(bubbles?.isInstancedMesh && bubbles.count >= 20, 'acid bubbles should be a single instanced draw call');
  assert.ok(vapor?.isInstancedMesh && vapor.count >= 8, 'acid vapor should be a single instanced draw call');
  assert.ok(bubbles.material.positionNode && bubbles.material.colorNode && bubbles.material.opacityNode);
  assert.ok(vapor.material.positionNode && vapor.material.colorNode && vapor.material.opacityNode);

  const meshes = pool.children.filter((c) => c.isMesh && !c.isInstancedMesh);
  const surface = meshes.find((m) => m.material?.positionNode && m.material?.colorNode && m.material?.opacityNode);
  assert.ok(surface, 'acid pool should contain the TSL animated wave surface mesh');
  assert.ok(surface.position.y >= 0.04, 'acid surface should sit cleanly above the y = 0 forest floor');
});

test('createNightPondWaterMaterial and createPuddleMaterial build TSL water shaders cleanly', () => {
  const pondDefault = createNightPondWaterMaterial(POND);
  assert.ok(pondDefault instanceof THREE.MeshBasicNodeMaterial);
  assert.ok(pondDefault.positionNode && pondDefault.colorNode && pondDefault.opacityNode);

  const pondWithObs = createNightPondWaterMaterial(POND, MOON_DIR, {
    lilies: [{ dx: -1.4, dz: -0.8, s: 1.1, big: true }],
    stones: [{ x: -13.2, z: 14.2, radius: 0.62 }],
  });
  assert.ok(pondWithObs.positionNode && pondWithObs.colorNode && pondWithObs.opacityNode);

  const puddle = createPuddleMaterial();
  assert.ok(puddle instanceof THREE.MeshBasicNodeMaterial);
  assert.ok(puddle.colorNode && puddle.opacityNode);
});
