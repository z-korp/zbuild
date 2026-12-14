import * as THREE from 'three/webgpu';

// CPU-only, build-time masks from the actual rendered geometry, including GLB node transforms.
// Unlike gameplay colliders these include decorative/non-solid rocks and the full slab rim.
export const ROCK_MARGIN = 0.16;
const CELL = 2;
const scenes = new WeakMap();
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function hull(points) {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length > 1 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(points), ...half([...points].reverse())];
}

function contains(points, x, z, margin) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[j], [bx, bz] = points[i];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    if ((x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2 <= margin * margin) return true;
  }
  return inside;
}

export function createGrassFootprints() {
  const grid = new Map();
  const footprints = [];
  const pending = [];
  function add(points, source) {
    if (!points.length) return;
    const minX = Math.min(...points.map((p) => p[0])), maxX = Math.max(...points.map((p) => p[0]));
    const minZ = Math.min(...points.map((p) => p[1])), maxZ = Math.max(...points.map((p) => p[1]));
    const footprint = { points, source, minX, maxX, minZ, maxZ };
    footprints.push(footprint);
    for (let x = Math.floor(minX / CELL); x <= Math.floor(maxX / CELL); x++) {
      for (let z = Math.floor(minZ / CELL); z <= Math.floor(maxZ / CELL); z++) {
        const key = `${x},${z}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(footprint);
      }
    }
  }
  function excludes(x, z, margin = ROCK_MARGIN) {
    for (let gx = Math.floor((x - margin) / CELL); gx <= Math.floor((x + margin) / CELL); gx++) {
      for (let gz = Math.floor((z - margin) / CELL); gz <= Math.floor((z + margin) / CELL); gz++) {
        for (const f of grid.get(`${gx},${gz}`) ?? []) {
          if (x < f.minX - margin || x > f.maxX + margin || z < f.minZ - margin || z > f.maxZ + margin) continue;
          if (contains(f.points, x, z, margin)) return true;
        }
      }
    }
    return false;
  }
  function addMesh(mesh, { groundOnly = false } = {}) {
    mesh.updateWorldMatrix(true, false);
    const local = new THREE.Matrix4(), matrix = new THREE.Matrix4(), v = new THREE.Vector3();
    const position = mesh.geometry.attributes.position;
    for (let i = 0; i < (mesh.isInstancedMesh ? mesh.count : 1); i++) {
      if (mesh.isInstancedMesh) mesh.getMatrixAt(i, local);
      matrix.multiplyMatrices(mesh.matrixWorld, local);
      const vertices = Array.from({ length: position.count }, (_, k) => {
        v.fromBufferAttribute(position, k).applyMatrix4(matrix);
        return [v.x, v.z, v.y];
      });
      if (!groundOnly) {
        add(hull(vertices), mesh.name);
        continue;
      }
      // Compound quest GLBs contain disconnected stones and overhead arches. Project their
      // low triangles individually so the portal opening is not filled by one huge hull.
      const index = mesh.geometry.index;
      for (let k = 0; k < (index?.count ?? position.count); k += 3) {
        const triangle = [0, 1, 2].map((j) => vertices[index ? index.getX(k + j) : k + j]);
        if (Math.min(...triangle.map((p) => p[2])) <= 0.8) add(triangle, mesh.name);
      }
    }
  }
  return {
    footprints,
    excludes,
    addMesh,
    addObject(root, options) {
      root.traverseVisible((o) => { if (o.isMesh) addMesh(o, options); });
    },
    waitFor(promise) { pending.push(promise); return promise; },
    async ready() {
      // Forest, sanctuary and quest loaders all register during the synchronous world build.
      await Promise.resolve();
      await Promise.all(pending);
    },
  };
}

export function grassFootprintsFor(scene) {
  if (!scenes.has(scene)) scenes.set(scene, createGrassFootprints());
  return scenes.get(scene);
}
