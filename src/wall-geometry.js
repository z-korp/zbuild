import polygonClipping from "polygon-clipping";
import { distance } from "./model.js";

const EPSILON = 1e-8;
const coordinate = (value) => Math.round(value / EPSILON) * EPSILON;

export function openingBounds(wall, opening) {
  return {
    bottom: opening.type === "window" ? Math.min(0.9, wall.height * 0.35) : 0,
    top:
      opening.type === "window"
        ? Math.min(2.2, wall.height * 0.85)
        : Math.min(2.1, wall.height * 0.9),
  };
}

function wallPrisms(wall, cutaway) {
  const length = distance(wall.a, wall.b);
  if (length < EPSILON) return [];
  const height = cutaway ? Math.min(1.2, wall.height) : wall.height;
  const dx = (wall.b.x - wall.a.x) / length,
    dy = (wall.b.y - wall.a.y) / length;
  const half = wall.thickness / 2,
    prisms = [];
  function section(from, to, bottom, top) {
    top = Math.min(height, top);
    if (to - from < EPSILON || top - bottom < EPSILON) return;
    const ring = [
      [from, -half],
      [to, -half],
      [to, half],
      [from, half],
    ].map(([x, y]) => [
      coordinate(wall.a.x + dx * x - dy * y),
      coordinate(wall.a.y + dy * x + dx * y),
    ]);
    prisms.push({
      wallId: wall.id,
      polygon: [ring],
      bottom,
      top,
      minX: Math.min(...ring.map((p) => p[0])),
      maxX: Math.max(...ring.map((p) => p[0])),
      minY: Math.min(...ring.map((p) => p[1])),
      maxY: Math.max(...ring.map((p) => p[1])),
    });
  }
  let cursor = -half;
  for (const opening of [...wall.openings].sort((a, b) => a.at - b.at)) {
    const from = opening.at * length - opening.width / 2,
      to = from + opening.width;
    const { bottom, top } = openingBounds(wall, opening);
    section(cursor, from, 0, height);
    section(from, to, 0, bottom);
    section(from, to, top, height);
    cursor = to;
  }
  section(cursor, length + half, 0, height);
  return prisms;
}

function overlaps(a, b) {
  return (
    a.minX < b.maxX - EPSILON &&
    a.maxX > b.minX + EPSILON &&
    a.minY < b.maxY - EPSILON &&
    a.maxY > b.minY + EPSILON &&
    a.bottom < b.top - EPSILON &&
    a.top > b.bottom + EPSILON
  );
}

// Partition the physical wall volume, retaining ownership for materials and picking.
// Only neighboring prisms participate. Different heights and openings split the local
// vertical interval, so trimming a junction never removes a neighboring lintel or sill.
export function buildWallSolids(walls, { cutaway = false } = {}) {
  const occupied = [],
    solids = [];
  for (const wall of walls) {
    for (const prism of wallPrisms(wall, cutaway)) {
      const neighbors = occupied.filter((other) => overlaps(prism, other));
      const levels = [
        prism.bottom,
        prism.top,
        ...neighbors.flatMap((other) => [
          Math.max(prism.bottom, other.bottom),
          Math.min(prism.top, other.top),
        ]),
      ]
        .sort((a, b) => a - b)
        .filter((level, i, values) => !i || level - values[i - 1] > EPSILON);
      for (let i = 0; i < levels.length - 1; i++) {
        const bottom = levels[i],
          top = levels[i + 1],
          middle = (bottom + top) / 2;
        const blockers = neighbors.filter(
          (other) => other.bottom < middle && other.top > middle,
        );
        const polygons = blockers.length
          ? polygonClipping.difference(
              prism.polygon,
              ...blockers.map((other) => other.polygon),
            )
          : [prism.polygon];
        for (const polygon of polygons)
          solids.push({ wallId: wall.id, polygon, bottom, top });
      }
      occupied.push(prism);
    }
  }
  return solids;
}
