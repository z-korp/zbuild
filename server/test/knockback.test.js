import test from 'node:test';
import assert from 'node:assert/strict';
import { MovementGuard } from '../movement.js';
import { applyKnockback, createKnockback, stepKnockback, knockbackDistance } from '../../shared/physics.js';
import { BLOCKS, STONE_SPOTS, ACID } from '../../shared/level.js';
import { opensStone } from '../../shared/grimoire.js';

test('authorized normal/Giant/Tiny knockback passes at 20 Hz with an exhausted movement budget', () => {
  for (const power of [0.4, 1, 2.2]) {
    const guard = new MovementGuard([0, 0, 5], 0);
    guard.budget = 0;
    const hit = { vx: 10 * power, vy: 4.2 * Math.sqrt(power), vz: 0 };
    guard.grantKnockback(hit, 0);
    const state = createKnockback();
    applyKnockback(state, hit);
    let x = 0;
    for (let ms = 50; ms <= 1300; ms += 50) {
      x += stepKnockback(state, 0.05).x;
      assert.equal(guard.move([x, 0, 5], null, ms).verdict, 'ok', `power=${power}, t=${ms}`);
    }
    assert.ok(Math.abs(guard.p[0] - knockbackDistance(hit.vx)) < 1e-8);
  }
});

test('impulse allowance covers delayed snapshot bursts, is directional, bounded and expires/reset clears it', () => {
  const hit = { vx: 22, vy: 6, vz: 0 };
  const guard = new MovementGuard([0, 0, 5], 0);
  guard.budget = 0;
  guard.grantKnockback(hit, 0);
  assert.equal(guard.move([knockbackDistance(22), 0, 5], null, 1300).verdict, 'ok');
  for (const [x, z] of [[-8, 5], [0, -3], [100, 5]]) {
    const g = new MovementGuard([0, 0, 5], 0);
    g.budget = 0;
    g.grantKnockback(hit, 0);
    assert.equal(g.move([x, 0, z], null, 0).verdict, 'clamped');
  }
  guard.move(guard.p, null, 2000);
  guard.budget = 0;
  assert.equal(guard.move([guard.p[0] + 4, 0, 5], null, 2000).verdict, 'clamped');
  guard.grantKnockback(hit, 2100);
  guard.reset([0, 0, 5], 2100);
  assert.equal(guard.knockback, null);
  assert.equal(guard.acidImpulse, 0);
});

test('a knockback never grants passage through walls or a Tiny-only roof', () => {
  const box = BLOCKS[2];
  const z = (box.min[2] + box.max[2]) / 2;
  const g = new MovementGuard([box.min[0] - 0.5, 0, z], 0);
  g.grantKnockback({ vx: 22, vy: 6, vz: 0 }, 0);
  assert.equal(g.move([box.min[0] + 0.5, 0, z], null, 50).verdict, 'blocked');
});

test('physical acid crossing uses a finite hit allowance but never opens a potion-gated stone', () => {
  const g = new MovementGuard([ACID.x + ACID.radius + 0.1, 1, ACID.z], 0);
  g.grantKnockback({ vx: -22, vy: 6, vz: 0 }, 0);
  const distance = ACID.radius - STONE_SPOTS[0].radius + 0.2;
  assert.equal(g.move([g.p[0] - distance, 1, ACID.z], null, 600).verdict, 'ok');
  assert.equal(opensStone('island', { scale: 1, gravity: 1, speed: 1 }), false);
});
