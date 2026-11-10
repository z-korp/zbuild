import test from "node:test";
import assert from "node:assert/strict";
import polygonClipping from "polygon-clipping";
import { buildWallSolids } from "../src/wall-geometry.js";
import { demoProject, makeWall } from "../src/model.js";

function area(polygon) {
  return polygon.reduce((total, ring, i) => {
    const value =
      Math.abs(
        ring.reduce((sum, p, index) => {
          const q = ring[(index + 1) % ring.length];
          return sum + p[0] * q[1] - p[1] * q[0];
        }, 0),
      ) / 2;
    return total + (i ? -value : value);
  }, 0);
}
function assertNoOverlap(solids) {
  for (let i = 0; i < solids.length; i++)
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i],
        b = solids[j];
      const height = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
      if (height <= 1e-8) continue;
      const overlap = polygonClipping
        .intersection(a.polygon, b.polygon)
        .reduce((total, p) => total + area(p), 0);
      assert.ok(
        overlap * height < 1e-8,
        `Overlapping wall solids: ${a.wallId}, ${b.wallId}`,
      );
    }
}
test("corner volume is the exact union, without gaps or hidden duplicate solids", () => {
  const walls = [
    makeWall({ x: 0, y: 0 }, { x: 4, y: 0 }),
    makeWall({ x: 4, y: 0 }, { x: 4, y: 4 }),
  ];
  const solids = buildWallSolids(walls);
  const volume = solids.reduce(
    (total, solid) => total + area(solid.polygon) * (solid.top - solid.bottom),
    0,
  );
  assert.ok(Math.abs(volume - (2 * 4.2 * 0.2 - 0.2 * 0.2) * 2.7) < 1e-8);
  assertNoOverlap(solids);
});
test("walls of different thicknesses and heights remain disjoint at an angled crossing", () => {
  const walls = [
    makeWall({ x: -4, y: 0 }, { x: 4, y: 0 }, { thickness: 0.35, height: 2.4 }),
    makeWall(
      { x: -3, y: -2 },
      { x: 3, y: 2 },
      { thickness: 0.12, height: 3.2 },
    ),
  ];
  assertNoOverlap(buildWallSolids(walls));
});
test("example openings and junctions have no overlapping wall volumes in either mode", () => {
  for (const cutaway of [true, false])
    assertNoOverlap(buildWallSolids(demoProject().walls, { cutaway }));
});
