import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BURROW, STONE_SPOTS, STONE_RANGE, inBurrow } from '../shared/level.js';
import { BASE, NEUTRAL, body, createBurrowState, stepBurrowBody, resolveLevelCollision } from '../shared/physics.js';
import { effectOf, opensStone } from '../shared/grimoire.js';
import { aimedStone, burrowHint, TINY_EXPIRED, TINY_REQUIRED } from '../src/stoneInteraction.js';

const stone = STONE_SPOTS[2].stone;
const fxFor = (size) => effectOf({ size, gravity: 0, speed: 0, instability: 0 });

test('only stone-eligible bodies pass the burrow tunnel, including the exact goal boundary', () => {
  for (const fx of [fxFor(-1), fxFor(-2), fxFor(-3), fxFor(-4), { ...NEUTRAL, scale: BURROW.roof.min[1] / BASE.height }, { ...NEUTRAL, scale: (BURROW.roof.min[1] + 0.001) / BASE.height }]) {
    const p = { x: 0, y: 0, z: BURROW.mouth[2] - 1 };
    const state = createBurrowState();
    for (let frame = 0; frame < 300; frame++) {
      const b = body(stepBurrowBody(state, p, fx).fx);
      p.z += Math.min(0.04, stone[2] - p.z);
      resolveLevelCollision(p, b.radius, b.height, b.step);
    }
    assert.equal(inBurrow([p.x, p.y, p.z]), opensStone('burrow', fx), `scale ${fx.scale}`);
    if (!opensStone('burrow', fx)) {
      assert.equal(state.deferred, false, 'a blocked player never gains the escape crouch');
      assert.equal(burrowHint([p.x, p.y, p.z], fx, false), TINY_REQUIRED);
    }
  }
});

test('tiny eye height, bobbing stone, and standing against the chamber wall never lose a nearby target', () => {
  for (const scale of [0.4, 0.5, 0.55]) for (const hover of [0.02, 0.14]) {
    for (const feet of [[0, 0, stone[2]], [0.8, 0, stone[2]], [0, 0, stone[2] - 0.8]]) {
      const entry = { id: 2, state: { at: 'home', p: stone }, position: [stone[0], stone[1] + hover, stone[2]] };
      assert.equal(aimedStone([entry], [feet[0], BASE.eye * scale, feet[2]], [0, 0, 1], feet), 2);
      for (const at of ['flying', 'held', 'socket']) assert.equal(aimedStone([{ ...entry, state: { ...entry.state, at } }], feet, [0, 0, 1], feet), null);
    }
  }
});

test('targeting respects shared reach and never picks a burrow stone through the chamber wall', () => {
  const entry = { id: 2, state: { at: 'home', p: stone }, position: stone };
  const far = [0, 0, stone[2] - STONE_RANGE - 0.01];
  assert.equal(aimedStone([entry], far, [0, 0, 1], far), null);
  const outside = [1.01, 0, stone[2]];
  assert.equal(aimedStone([entry], outside, [0, 0, 1], outside), null);
});

test('PR #97 escape body stays small but the persistent hint explains that Tiny expired', () => {
  const state = createBurrowState();
  const feet = [0, 0, stone[2]];
  stepBurrowBody(state, feet, fxFor(-3));
  const expired = stepBurrowBody(state, feet, NEUTRAL);
  assert.ok(expired.fx.scale <= 0.55);
  assert.equal(opensStone('burrow', null), false);
  assert.equal(burrowHint(feet, null, expired.deferred), TINY_EXPIRED);
  assert.match(burrowHint(feet, null, expired.deferred, true), /carry the stone out/);
  assert.equal(burrowHint(feet, fxFor(-3), false), '');
});
