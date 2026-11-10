import catalog from "./data/surface-materials.json" with { type: "json" };

export const surfaceMaterials = catalog;
export const defaultFloorFinish = Object.freeze({
  material: "oak",
  scale: 1,
  rotation: 0,
});
export function floorFinish(project, room) {
  return (
    project.roomFinishes?.[room?.id] ||
    project.floorFinish ||
    defaultFloorFinish
  );
}
export function wallFinish(wall) {
  return {
    material: wall.material,
    scale: wall.materialScale ?? 1,
    rotation: wall.materialRotation ?? 0,
  };
}
export function validFinish(finish, usage) {
  return (
    !!finish &&
    typeof finish === "object" &&
    !Array.isArray(finish) &&
    Object.hasOwn(catalog, finish.material) &&
    catalog[finish.material].uses.includes(usage) &&
    Number.isFinite(finish.scale) &&
    finish.scale >= 0.25 &&
    finish.scale <= 4 &&
    Number.isFinite(finish.rotation) &&
    finish.rotation >= -360 &&
    finish.rotation <= 360
  );
}

export function roomIdentity(boundaries) {
  // Stable through wall moves, height edits and room area reordering. A split or
  // merge changes the boundary and therefore creates a new finish target.
  const text = JSON.stringify([...new Set(boundaries)].sort());
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++)
    hash = BigInt.asUintN(
      64,
      (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n,
    );
  return `room_${hash.toString(16).padStart(16, "0")}`;
}

export function pointInRoom(point, room) {
  const inside = (polygon) => {
    let result = false;
    polygon.forEach((a, i) => {
      const b = polygon[(i + 1) % polygon.length];
      if (
        a.y > point.y !== b.y > point.y &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      )
        result = !result;
    });
    return result;
  };
  return inside(room.polygon) && !room.holes.some(inside);
}
