import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE,
  BURROW_EXIT_SCALE,
  NEUTRAL,
  body,
  createBurrowState,
  createJumpState,
  resolveLevelCollision,
  stepBurrowBody,
  stepHorizontalVelocity,
  stepJump,
} from '../shared/physics.js';
import { BURROW, HOME, STONE_SPOTS, inBurrow } from '../shared/level.js';

test('mid-air control steers crisply left/right/forward/back while preserving momentum when keys are released', () => {
  // 1. Mid-air lateral steering (jumping forward at sprint speed, then steering sharply right)
  const vel = { x: 0, z: -BASE.runSpeed };
  const wishRight = { x: BASE.runSpeed, z: 0 };
  for (let i = 0; i < 12; i++) stepHorizontalVelocity(vel, wishRight, false, 1 / 60); // 200 ms mid-air
  assert.ok(
    vel.x > BASE.runSpeed * 0.78,
    `mid-air lateral steering should reach >78% of wish within 200ms, got vx=${vel.x.toFixed(2)} / ${BASE.runSpeed}`
  );
  assert.ok(Math.abs(vel.z) < BASE.runSpeed * 0.25, `forward velocity should redirect cleanly, got vz=${vel.z.toFixed(2)}`);

  // 2. Mid-air reverse (braking backward mid-jump)
  const velBack = { x: 0, z: -BASE.runSpeed };
  const wishBack = { x: 0, z: BASE.walkSpeed };
  for (let i = 0; i < 15; i++) stepHorizontalVelocity(velBack, wishBack, false, 1 / 60);
  assert.ok(velBack.z > 0.5, `holding back in mid-air should cleanly reverse velocity, got vz=${velBack.z.toFixed(2)}`);

  // 3. Releasing all keys mid-air preserves natural jump momentum
  const velCoast = { x: 0, z: -BASE.runSpeed };
  const wishNone = { x: 0, z: 0 };
  for (let i = 0; i < 30; i++) stepHorizontalVelocity(velCoast, wishNone, false, 1 / 60); // 0.5s airborne coast
  assert.ok(
    Math.abs(velCoast.z) > BASE.runSpeed * 0.75,
    `releasing keys mid-air must preserve natural momentum, got vz=${velCoast.z.toFixed(2)}`
  );

  // 4. Scales proportionally under Low Gravity, Giant, and Tiny potions
  for (const fx of [
    { scale: 1, gravity: 0.4, speed: 1 },
    { scale: 2, gravity: 1, speed: 1 },
    { scale: 0.5, gravity: 1, speed: 1 },
  ]) {
    const b = body(fx);
    const target = BASE.runSpeed * b.moveFactor;
    const v = { x: 0, z: 0 };
    for (let i = 0; i < 12; i++) stepHorizontalVelocity(v, { x: target, z: 0 }, false, 1 / 60);
    assert.ok(v.x > target * 0.78, `air control under fx=${JSON.stringify(fx)} too weak: ${v.x.toFixed(2)}/${target.toFixed(2)}`);
  }
});

test('jump is strictly edge-triggered: holding Space across landing NEVER auto-jumps, releasing and re-pressing jumps cleanly', () => {
  const js = createJumpState();

  // Frame 0: grounded, fresh Space press -> launches 1st jump!
  assert.equal(stepJump(js, true, true, 1 / 60), true, 'initial fresh Space press must launch jump');

  // Airborne for 30 frames with Space STILL held -> must never fire mid-air
  for (let i = 0; i < 30; i++) {
    assert.equal(stepJump(js, true, false, 1 / 60), false, `airborne frame ${i} must not jump`);
  }

  // Lands and stays grounded for 30 frames with Space STILL held -> MUST NOT auto-jump!
  for (let i = 0; i < 30; i++) {
    assert.equal(stepJump(js, true, true, 1 / 60), false, `holding Space across landing (frame ${i}) must NOT auto-jump`);
  }

  // Release Space while grounded
  assert.equal(stepJump(js, false, true, 1 / 60), false, 'releasing Space must not jump');

  // Press Space again while grounded -> launches 2nd jump immediately!
  assert.equal(stepJump(js, true, true, 1 / 60), true, 'fresh Space press after release must trigger next jump');
});

test('edge-triggered jump supports ~100ms fresh-press input buffer before landing and ~100ms coyote time after ledge', () => {
  // 1. Jump buffer: fresh press 60ms before touching ground fires right on touchdown
  const buf = createJumpState();
  stepJump(buf, false, false, 1 / 60); // airborne, Space released
  assert.equal(stepJump(buf, true, false, 1 / 60), false, 'buffered press while airborne does not jump yet');
  assert.equal(stepJump(buf, true, false, 0.05), false, 'still airborne 50ms later');
  assert.equal(stepJump(buf, true, true, 1 / 60), true, 'buffered fresh press must fire immediately upon landing');
  // Continuing to hold after buffered jump lands again -> still never auto-jumps
  assert.equal(stepJump(buf, true, false, 0.2), false);
  assert.equal(stepJump(buf, true, true, 1 / 60), false);

  // 2. Coyote time: fresh press 60ms after stepping off a ledge still launches cleanly
  const coy = createJumpState();
  assert.equal(stepJump(coy, false, true, 1 / 60), false); // grounded
  assert.equal(stepJump(coy, false, false, 0.06), false); // 60ms past ledge (< 100ms coyote window)
  assert.equal(stepJump(coy, true, false, 1 / 60), true, 'fresh press inside 100ms coyote window must jump');
  // Beyond 100ms coyote window -> must NOT jump
  const late = createJumpState();
  assert.equal(stepJump(late, false, true, 1 / 60), false);
  assert.equal(stepJump(late, false, false, 0.14), false); // 140ms past ledge
  assert.equal(stepJump(late, true, false, 1 / 60), false, 'press past coyote window must not jump');
});

const TINY_FX = { scale: 0.5, gravity: 1, speed: 1 };
const BURROW_SPOT = STONE_SPOTS.find((s) => s.id === 'burrow');

/** Step a simulated player horizontally toward `targetZ` at `x = 0` for `frames` frames (60 Hz). */
function walkZ(pos, burrowState, fx, targetZ, frames = 300) {
  const dt = 1 / 60;
  let lastStep = null;
  for (let i = 0; i < frames; i++) {
    lastStep = stepBurrowBody(burrowState, pos, fx);
    const b = body(lastStep.fx);
    const dz = targetZ - pos.z;
    if (Math.abs(dz) < 0.02) break;
    const step = Math.sign(dz) * Math.min(Math.abs(dz), BASE.runSpeed * b.moveFactor * dt);
    pos.z += step;
    resolveLevelCollision(pos, b.radius, b.height, b.step);
  }
  return lastStep;
}

test('burrow Tiny expiry: entering while Tiny -> Tiny expires inside chamber or tunnel -> walks cleanly out -> restores full size once clear', () => {
  for (const expireAt of ['chamber', 'tunnel']) {
    const pos = { x: HOME[0], y: 0, z: HOME[2] };
    const burrow = createBurrowState();

    // 1. Walk into the burrow while Tiny
    const targetInside = expireAt === 'chamber' ? BURROW_SPOT.stone[2] : (BURROW.tunnel.min[2] + BURROW.tunnel.max[2]) / 2;
    walkZ(pos, burrow, TINY_FX, targetInside, 600);
    assert.ok(inBurrow([pos.x, pos.y, pos.z]), `${expireAt}: tiny player reaches inside burrow (z=${pos.z.toFixed(2)})`);
    assert.ok(Math.abs(pos.z - targetInside) < 0.1, `${expireAt}: reached target z=${targetInside}, got ${pos.z.toFixed(2)}`);

    // 2. Tiny expires while still inside (simulating carrying the burrow stone back out)
    const expired = stepBurrowBody(burrow, pos, NEUTRAL);
    assert.equal(expired.deferred, true, `${expireAt}: full size restore must be deferred while inside burrow`);
    assert.equal(expired.justDeferred, true, `${expireAt}: justDeferred signals first deferred frame`);
    assert.ok(expired.fx.scale <= BURROW_EXIT_SCALE, `${expireAt}: scale stays small enough to fit under roof`);
    assert.ok(body(expired.fx).height < BURROW.roof.min[1], `${expireAt}: collider height stays below 1.06 m roof`);

    // 3. Walk all the way out to the clearing with NEUTRAL (expired) effect — must NEVER get wedged!
    let restoredAtZ = null;
    const dt = 1 / 60;
    for (let i = 0; i < 600; i++) {
      const res = stepBurrowBody(burrow, pos, NEUTRAL);
      if (res.justRestored) restoredAtZ = pos.z;
      const b = body(res.fx);
      if (pos.z <= HOME[2]) break;
      pos.z -= BASE.runSpeed * b.moveFactor * dt;
      resolveLevelCollision(pos, b.radius, b.height, b.step);
      assert.ok(Math.abs(pos.x) < 0.5, `${expireAt}: never ejected sideways into tunnel wall (x=${pos.x.toFixed(2)}, z=${pos.z.toFixed(2)})`);
    }

    // 4. Reached the clearing cleanly and restored full normal size right after clearing the tunnel mouth
    assert.ok(pos.z <= HOME[2] + 0.1, `${expireAt}: walked all the way back to clearing (z=${pos.z.toFixed(2)})`);
    assert.ok(restoredAtZ !== null, `${expireAt}: full size restored once clear of burrow`);
    assert.ok(
      restoredAtZ < BURROW.roof.min[2] - BASE.radius,
      `${expireAt}: restored only after full-size capsule cleared mouth (z=${restoredAtZ.toFixed(2)} < ${(BURROW.roof.min[2] - BASE.radius).toFixed(2)})`
    );
    const finalRes = stepBurrowBody(burrow, pos, NEUTRAL);
    assert.equal(finalRes.deferred, false);
    assert.equal(finalRes.fx.scale, 1);

    // 5. Now clear and back to full size, turning around without Tiny CANNOT re-enter the burrow
    walkZ(pos, burrow, NEUTRAL, BURROW_SPOT.stone[2], 600);
    assert.equal(inBurrow([pos.x, pos.y, pos.z]), false, `${expireAt}: full-size player cannot re-enter after exiting`);
    assert.ok(pos.z <= BURROW.roof.min[2] - BASE.radius + 1e-3, `${expireAt}: stopped outside tunnel mouth (z=${pos.z.toFixed(2)})`);
  }
});

test('non-tiny player outside the burrow cannot enter the burrow or trigger deferral', () => {
  const pos = { x: HOME[0], y: 0, z: HOME[2] };
  const burrow = createBurrowState();

  const res = walkZ(pos, burrow, NEUTRAL, BURROW_SPOT.stone[2], 600);
  assert.equal(burrow.inside, false, 'non-tiny player never enters burrow state');
  assert.equal(res.deferred, false, 'deferral never triggers from outside');
  assert.equal(res.fx.scale, 1, 'scale remains normal');
  assert.equal(inBurrow([pos.x, pos.y, pos.z]), false, 'stays outside the burrow');
  assert.ok(pos.z <= BURROW.roof.min[2] - BASE.radius + 1e-3, `blocked outside mouth at z=${pos.z.toFixed(2)}`);
});

test('ceiling head-bonk & full-size overlap safety guard inside tunnel never wedge the player into side walls', () => {
  // 1. Jumping while Tiny under the tunnel roof bonks head vertically without sideways ejection
  const tinyBody = body(TINY_FX);
  const jumpPos = { x: 0, y: 0.4, z: 18.0 }; // 0.4 + 0.8 = 1.2 > 1.06 roof
  const hit = resolveLevelCollision(jumpPos, tinyBody.radius, tinyBody.height, tinyBody.step);
  assert.equal(hit.ceilingHit, true, 'head hit overhead tunnel roof');
  assert.ok(jumpPos.y <= BURROW.roof.min[1] - tinyBody.height + 1e-6, `clamped beneath roof (y=${jumpPos.y.toFixed(3)})`);
  assert.equal(jumpPos.x, 0, 'never ejected sideways into tunnel wall on head-bonk');
  assert.equal(jumpPos.z, 18.0, 'horizontal position preserved on head-bonk');

  // 2. Safety guard: even if a full-size capsule somehow overlaps the tunnel roof footprint,
  // it escapes outward toward the clearing (-Z), never wedging into East/West walls or deeper into the chamber!
  const normalBody = body(NEUTRAL);
  for (const startZ of [16.5, 18.0, 20.0]) {
    const stuckPos = { x: 0, y: 0, z: startZ };
    resolveLevelCollision(stuckPos, normalBody.radius, normalBody.height, normalBody.step);
    assert.ok(
      stuckPos.z <= BURROW.roof.min[2] - normalBody.radius + 1e-3,
      `startZ=${startZ}: safety guard pushed outward to clearing (got z=${stuckPos.z.toFixed(2)}, x=${stuckPos.x.toFixed(2)})`
    );
    assert.ok(Math.abs(stuckPos.x) < 0.575, `startZ=${startZ}: never pushed into side walls (x=${stuckPos.x.toFixed(2)})`);
  }
});
