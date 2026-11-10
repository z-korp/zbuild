// Sandbox level as data, shared by the client (meshes, player collisions) and the server
// (creature steering). Plain JS, no three.js, so both sides can import it.

const crates = [
  [1, [-3, 0, -12], 'orange'],
  [1, [-1.8, 0, -12.4], 'grey'],
  [0.5, [-2.4, 1, -12.1], 'orange'],
  [2, [6, 0, -14], 'grey'],
  [1, [6.4, 2, -14.2], 'orange'],
  [0.5, [3.5, 0, -10], 'blue'],
  [1.5, [-14, 0, 2], 'grey'],
  [1, [-13.6, 1.5, 2.2], 'blue'],
  [1, [14, 0, 4], 'orange'],
  [0.5, [13, 0, 5.2], 'grey'],
];

/** Every prop: box (size w,h,d; pos x,y,z of its bottom centre), cylinder or sphere (pos x,z). */
export const PROPS = [
  ...crates.map(([s, pos, color]) => ({ kind: 'box', size: [s, s, s], pos, color, label: 'Caisse' })),
  // Stairs up to a platform
  ...Array.from({ length: 6 }, (_, i) => ({
    kind: 'box',
    size: [2, 0.3 * (i + 1), 0.6],
    pos: [12, 0, -6 - i * 0.6],
    color: i % 2 ? 'grey' : 'white',
    label: 'Marche',
  })),
  { kind: 'box', size: [4, 1.8, 4], pos: [12, 0, -11.6], color: 'dark', label: 'Plateforme' },
  // L-shaped walls: a corner to test the flashlight in
  { kind: 'box', size: [10, 3, 0.4], pos: [-12, 0, -18], color: 'white', label: 'Mur' },
  { kind: 'box', size: [0.4, 3, 8], pos: [-16.8, 0, -14.2], color: 'white', label: 'Mur' },
  { kind: 'box', size: [0.4, 3, 4], pos: [-7.2, 0, -16.2], color: 'grey', label: 'Mur' },
  // Pillars and spheres
  { kind: 'cylinder', radius: 0.4, height: 4, pos: [0, -20], color: 'grey', label: 'Pilier' },
  { kind: 'cylinder', radius: 0.4, height: 4, pos: [4, -20], color: 'grey', label: 'Pilier' },
  { kind: 'cylinder', radius: 0.4, height: 4, pos: [-4, -20], color: 'grey', label: 'Pilier' },
  { kind: 'sphere', radius: 0.6, pos: [8, 10], color: 'blue', label: 'Sphère' },
  { kind: 'sphere', radius: 1, pos: [-8, 12], color: 'orange', label: 'Sphère' },
];

/** Axis-aligned bounds of a prop: { min: [x,y,z], max: [x,y,z] }. */
export function propBounds(p) {
  if (p.kind === 'box') {
    const [w, h, d] = p.size;
    const [x, y, z] = p.pos;
    return { min: [x - w / 2, y, z - d / 2], max: [x + w / 2, y + h, z + d / 2] };
  }
  const [x, z] = p.pos;
  const r = p.radius;
  const h = p.kind === 'cylinder' ? p.height : 2 * r;
  return { min: [x - r, 0, z - r], max: [x + r, h, z + r] };
}
