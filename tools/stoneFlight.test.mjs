import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stoneLaunch, simulateStoneFlight, stonePosition, STONE_RADIUS } from '../shared/stoneFlight.js';
import { BLOCKS, CYLINDERS, FOREST_RADIUS, inAcid } from '../shared/level.js';

const empty = { blocks: [], cylinders: [], acid: () => false, radius: 100 };

test('level aim travels 18 metres in a gravity arc, bounces and settles; direction is normalized', () => {
  for (const aim of [[1, 0, 0], [0, 0, -1], [1, 0, 1]]) {
    const launch = stoneLaunch([0, 0, 0], aim);
    const f = simulateStoneFlight(launch, empty);
    assert.equal(f.reason, null);
    const distance = Math.hypot(f.landing[0], f.landing[2]);
    assert.ok(distance >= 14 && distance <= 22, String(distance));
    assert.ok(Math.max(...f.points.map((p) => p[1])) > launch.start[1] + 1.5);
    assert.ok(f.points.every((p) => p[1] >= STONE_RADIUS));
    assert.ok(f.landing[1] < 0.001);
    assert.ok(Math.abs(f.landing[0] * aim[2] - f.landing[2] * aim[0]) < 1e-8);
    assert.deepEqual(simulateStoneFlight(stoneLaunch([0, 0, 0], aim.map((v) => v * 50)), empty), f);
    assert.deepEqual(stonePosition(f, 100), f.points.at(-1));
  }
  for (const aim of [null, [], [0, 0, 0], [NaN, 0, 0], [Infinity, 0, 0]]) assert.equal(stoneLaunch([0, 0, 0], aim), null);
});

test('real forest: island to clearing and ledge to clearing clear 14 metres onto dry ground', () => {
  for (const [feet, aim] of [[[-19, 0.25, 0], [1, 0, 0]], [[20, 1.6, 0], [-1, 0, 0]], [[0, 0, 5], [0, 0, -1]]]) {
    const f = simulateStoneFlight(stoneLaunch(feet, aim));
    assert.equal(f.reason, null);
    assert.ok(Math.hypot(f.landing[0] - feet[0], f.landing[2] - feet[2]) >= 14);
    assert.equal(inAcid(f.landing), false);
    assert.ok(f.landing[1] < 0.001);
  }
});

test('walls, ceilings and cylinder trunks bounce; tall tops recover instead of stranding stones', () => {
  const wall = { min: [3, 0, -5], max: [4, 10, 5] };
  const f = simulateStoneFlight(stoneLaunch([0, 0, 0], [1, 0, 0]), { ...empty, blocks: [wall] });
  assert.ok(f.points.every((p) => p[0] <= 3 - STONE_RADIUS + 0.001));
  assert.ok(f.landing[0] < 2);
  const ceiling = { min: [-20, 2, -20], max: [20, 3, 20] };
  const c = simulateStoneFlight(stoneLaunch([0, 0, 0], [0, 1, 0]), { ...empty, blocks: [ceiling] });
  assert.ok(c.points.every((p) => p[1] <= 2 - STONE_RADIUS + 0.001));
  assert.equal(c.reason, null);
  const tree = { x: 3, z: 0, radius: 0.5, height: 10 };
  const t = simulateStoneFlight(stoneLaunch([0, 0, 0], [1, 0, 0]), { ...empty, cylinders: [tree] });
  assert.ok(t.points.every((p) => Math.hypot(p[0] - 3, p[2]) >= 0.85 - 0.001));
  const top = simulateStoneFlight({ start: [3, 11, 0], velocity: [0, 0, 0] }, { ...empty, cylinders: [tree] });
  assert.equal(top.reason, 'perch');
});

test('acid and forest boundary recover, and hundreds of real-world throws always settle safely or recover', () => {
  assert.equal(simulateStoneFlight(stoneLaunch([-11, 0, 0], [-1, -1, 0])).reason, 'acid');
  assert.equal(simulateStoneFlight(stoneLaunch([28, 0, 0], [1, 0, 0])).reason, 'boundary');
  const starts = [[0, 0, 5], [-19, 0.25, 0], [20, 1.6, 0], [0, 0, 22.2], [0, 0, 16], [27, 0, 0]];
  for (const feet of starts) for (let a = 0; a < 16; a++) for (const y of [-1, 0, 1]) {
    const f = simulateStoneFlight(stoneLaunch(feet, [Math.cos(a), y, Math.sin(a)]));
    assert.ok(f.duration <= 6);
    assert.ok(f.points.every((p) => p.every(Number.isFinite)));
    if (f.reason) continue;
    assert.equal(inAcid(f.landing), false);
    assert.ok(Math.hypot(f.landing[0], f.landing[2]) <= FOREST_RADIUS);
    assert.ok(f.landing[1] >= 0 && f.landing[1] <= 1.2);
    for (const b of BLOCKS) assert.ok(!(f.landing[0] > b.min[0] && f.landing[0] < b.max[0] && f.landing[2] > b.min[2] && f.landing[2] < b.max[2] && f.landing[1] < b.max[1] && f.landing[1] + STONE_RADIUS * 2 > b.min[1]), 'no landing embedded in a wall');
    for (const c of CYLINDERS) assert.ok(f.landing[1] >= c.height || Math.hypot(f.landing[0] - c.x, f.landing[2] - c.z) >= c.radius, 'no landing inside a trunk');
  }
});
