import * as THREE from "three";
import { surfaceMaterials } from "./surface-materials.js";

export function applySurfaceUVs(geometry, finish, { wall, bottom = 0 } = {}) {
  const { size } = surfaceMaterials[finish.material];
  const positions = geometry.attributes.position,
    normals = geometry.attributes.normal;
  const uv = new Float32Array(positions.count * 2);
  const angle = (finish.rotation * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const length = wall
    ? Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y)
    : 1;
  const dx = wall ? (wall.b.x - wall.a.x) / length : 1,
    dz = wall ? (wall.b.y - wall.a.y) / length : 0;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      z = positions.getZ(i);
    let u = x,
      v = z;
    if (wall && Math.abs(normals.getY(i)) < 0.5) {
      const end = Math.abs(normals.getX(i) * dx + normals.getZ(i) * dz) > 0.7;
      u = end
        ? -(x - wall.a.x) * dz + (z - wall.a.y) * dx
        : (x - wall.a.x) * dx + (z - wall.a.y) * dz;
      v = positions.getY(i) + bottom;
    }
    uv[i * 2] = (u * c - v * s) / (size[0] * finish.scale);
    uv[i * 2 + 1] = (u * s + v * c) / (size[1] * finish.scale);
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
}

export class SurfaceTextures {
  constructor(changed, anisotropy = 4) {
    this.entries = new Map();
    this.changed = changed;
    this.anisotropy = anisotropy;
    this.loader = new THREE.TextureLoader();
  }
  request(id) {
    if (this.entries.has(id)) return this.entries.get(id);
    const entry = { status: "loading", textures: {} };
    this.entries.set(id, entry);
    entry.promise = Promise.allSettled(
      Object.entries(surfaceMaterials[id].maps).map(async ([channel, map]) => {
        const texture = await this.loader.loadAsync(map.path);
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.anisotropy = this.anisotropy;
        texture.colorSpace =
          channel === "color" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        entry.textures[channel] = texture;
      }),
    ).then((results) => {
      entry.status = results.some((r) => r.status === "rejected")
        ? "error"
        : "ready";
      this.changed();
    });
    return entry;
  }
  material(id) {
    const entry = this.request(id),
      textures = entry.textures;
    return new THREE.MeshStandardMaterial({
      color: textures.color ? "#ffffff" : surfaceMaterials[id].color,
      map: textures.color || null,
      normalMap: textures.normal || null,
      roughnessMap: textures.roughness || null,
      roughness: 1,
      metalness: 0,
      normalScale: new THREE.Vector2(0.55, 0.55),
    });
  }
  summary() {
    const counts = { loading: 0, error: 0 };
    for (const entry of this.entries.values())
      if (entry.status in counts) counts[entry.status]++;
    return counts;
  }
  async settled() {
    await Promise.all([...this.entries.values()].map((entry) => entry.promise));
  }
}
