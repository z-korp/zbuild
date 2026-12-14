import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { DECOR_TEXTURE_PATHS, getDecorTexture, disposeDecorTextures } from '../src/decorTextures.js';

test('all decor WebP assets exist on disk and stay lean (<150 KB each)', () => {
  const entries = Object.entries(DECOR_TEXTURE_PATHS);
  assert.equal(entries.length, 6);
  let totalBytes = 0;
  for (const [key, relPath] of entries) {
    assert.ok(relPath.startsWith('/textures/decor/') && relPath.endsWith('.webp'), `${key} path format`);
    const absPath = resolve('public', relPath.slice(1));
    assert.ok(existsSync(absPath), `missing decor texture ${absPath}`);
    const size = statSync(absPath).size;
    assert.ok(size > 1024 && size < 150_000, `${key} size ${size} bytes out of expected range`);
    totalBytes += size;
  }
  assert.ok(totalBytes < 350_000, `total decor texture size ${totalBytes} bytes should stay lean`);
});

test('getDecorTexture caches textures offline and disposeDecorTextures resets cleanly', () => {
  const first = getDecorTexture('portalRunestone');
  const second = getDecorTexture('portalRunestone');
  assert.equal(first, second);
  assert.throws(() => getDecorTexture('nonexistent'), /Unknown decor texture key/);
  disposeDecorTextures();
  const reloaded = getDecorTexture('portalRunestone');
  assert.notEqual(reloaded, first);
  disposeDecorTextures();
});
