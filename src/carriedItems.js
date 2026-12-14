// The recipe order is also the pour order: right palm, left palm, then the right-hand fan.
export function ingredientHandSlots(hand, pouch = []) {
  const ids = hand ? [hand, ...pouch] : [];
  return ids.map((id, index) => ({
    id,
    side: index % 2 ? 'left' : 'right',
    offset: ids.length > 2 && index % 2 === 0
      ? [index === 0 ? -0.065 : 0.065, index === 0 ? 0 : 0.055, index === 0 ? 0 : -0.035]
      : [0, 0, 0],
    scale: ids.length > 2 && index % 2 === 0 ? 0.85 : 1,
  }));
}

// Model instances share their loaded GLB geometry, materials and textures. Only the primitive
// fallback resources belong to an instance; retain their references before dress() replaces them.
const owned = new WeakMap();
export function ownCarryResources(root, materials = []) {
  const geometry = new Set();
  root.traverse((o) => { if (o.geometry) geometry.add(o.geometry); });
  owned.set(root, { geometry, materials: new Set(materials) });
  return root;
}

export function disposeCarriedMesh(root) {
  if (!root || root.userData.disposed) return;
  root.removeFromParent();
  root.traverse((o) => {
    o.userData.disposed = true; // ignore late asynchronous asset loads
    o.dispose(); // WebGPU releases per-object uniform buffers; shared GLB resources stay alive
    const resources = owned.get(o);
    resources?.geometry.forEach((g) => g.dispose());
    resources?.materials.forEach((m) => m.dispose());
    owned.delete(o);
  });
  root.clear();
}
