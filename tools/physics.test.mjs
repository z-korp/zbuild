import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE,
  body,
  createJumpState,
  stepHorizontalVelocity,
  stepJump,
} from '../shared/physics.js';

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
