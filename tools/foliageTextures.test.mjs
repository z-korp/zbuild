import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { FOLIAGE_TEXTURE_PATHS, getFoliageTexture, disposeFoliageTextures } from '../src/foliageTextures.js';
import { createQuaterniusFoliageMaterial } from '../src/materials.js';

test('all matte foliage WebP assets exist on disk and stay lean (<100 KB each)', () => {
  const entries = Object.entries(FOLIAGE_TEXTURE_PATHS);
  assert.equal(entries.length, 2);
  let totalBytes = 0;
  for (const [key, relPath] of entries) {
    assert.ok(relPath.startsWith('/textures/foliage/') && relPath.endsWith('.webp'), `${key} path format`);
    const absPath = resolve('public', relPath.slice(1));
    assert.ok(existsSync(absPath), `missing foliage texture ${absPath}`);
    const size = statSync(absPath).size;
    assert.ok(size > 1024 && size < 100_000, `${key} size ${size} bytes out of expected range`);
    totalBytes += size;
  }
  assert.ok(totalBytes < 160_000, `total foliage texture size ${totalBytes} bytes should stay lean`);
});

test('getFoliageTexture caches textures offline and disposeFoliageTextures resets cleanly', () => {
  const first = getFoliageTexture('pineFoliage');
  const second = getFoliageTexture('pineFoliage');
  assert.equal(first, second);
  assert.throws(() => getFoliageTexture('nonexistent'), /Unknown foliage texture key/);
  disposeFoliageTextures();
  const reloaded = getFoliageTexture('pineFoliage');
  assert.notEqual(reloaded, first);
  disposeFoliageTextures();
});

test('createQuaterniusFoliageMaterial builds strictly matte textured foliage materials', () => {
  const pineMat = createQuaterniusFoliageMaterial(null, {
    foliageKey: 'pineFoliage',
    foliageScale: 1.15,
    rimStrength: 0,
    moonSheen: 0,
    moonRim: 0,
  });
  assert.equal(pineMat.isMeshToonNodeMaterial, true);
  assert.ok(pineMat.colorNode, 'pine foliage should bind painted colorNode');
  assert.equal(pineMat.userData.matte, true);

  const leafMat = createQuaterniusFoliageMaterial(null, {
    foliageKey: 'leafCanopy',
    foliageScale: 0.65,
    rimStrength: 0,
    moonSheen: 0,
    moonRim: 0,
  });
  assert.equal(leafMat.isMeshToonNodeMaterial, true);
  assert.ok(leafMat.colorNode, 'leaf canopy should bind painted colorNode');
  assert.equal(leafMat.userData.matte, true);
  disposeFoliageTextures();
});
