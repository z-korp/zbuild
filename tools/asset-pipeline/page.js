import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const spec = JSON.parse(decodeURIComponent(location.hash.slice(1)));
document.documentElement.style.setProperty('--w', (spec.width ?? 1600) + 'px');
const SIZE = spec.size ?? 300;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(SIZE, SIZE);
renderer.shadowMap.enabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const loader = new GLTFLoader();
const grid = document.getElementById('grid');
if (spec.title) grid.insertAdjacentHTML('beforeend', `<div class="title">${spec.title}</div>`);

const toonRamp = (() => {
  const t = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
})();
function toonify(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    const conv = (m) => new THREE.MeshToonMaterial({ color: m.color, map: m.map, gradientMap: toonRamp, vertexColors: m.vertexColors, transparent: m.transparent, opacity: m.opacity, side: m.side });
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });
}

// ---- "Before": the primitives the game builds today (copied from src/lab.js, src/world.js, src/viewmodel.js)
const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
const mesh = (geo, mat, y = 0) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; return m; };
function ingredient(shape, col) {
  const mat = std(col, { roughness: 0.45, emissive: col, emissiveIntensity: 0.15 });
  const g = new THREE.Group();
  const add = (geo, y) => { const m = mesh(geo, mat, y); g.add(m); return m; };
  switch (shape) {
    case 'root': add(new THREE.ConeGeometry(0.07, 0.32, 7), 0.16).rotation.z = Math.PI; add(new THREE.SphereGeometry(0.09, 10, 8), 0.3); break;
    case 'orb': add(new THREE.SphereGeometry(0.12, 18, 12), 0.12); break;
    case 'dust': add(new THREE.CylinderGeometry(0.09, 0.11, 0.2, 12), 0.1); add(new THREE.SphereGeometry(0.08, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0.2); break;
    case 'cap': add(new THREE.CylinderGeometry(0.035, 0.045, 0.16, 8), 0.08); add(new THREE.SphereGeometry(0.13, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0.15); break;
    case 'feather': add(new THREE.ConeGeometry(0.06, 0.4, 4), 0.2).scale.set(1, 1, 0.25); break;
    case 'crystal': add(new THREE.OctahedronGeometry(0.13), 0.13).scale.set(0.7, 1.3, 0.7); break;
    case 'blob': add(new THREE.SphereGeometry(0.13, 16, 10), 0.07).scale.set(1.2, 0.55, 1); break;
  }
  return g;
}
function labelSprite(text, w = 2.4) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const x = c.getContext('2d'); x.fillStyle = 'rgba(20,10,30,0.8)'; x.beginPath(); x.roundRect(0, 0, 512, 96, 20); x.fill();
  x.fillStyle = '#e1c6ff'; x.font = '700 54px ui-monospace, Menlo, monospace'; x.textAlign = 'center'; x.fillText(text, 256, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true })); s.scale.set(w, w * 96 / 512, 1); return s;
}
const stone = () => std(0x5a5168, { roughness: 0.9 });
const before = {
  cauldron() {
    const pts = [];
    for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI * 0.62; pts.push(new THREE.Vector2(Math.sin(a) * 0.8 + 0.02, (1 - Math.cos(a)) * 0.75)); }
    pts.push(new THREE.Vector2(0.86, 1.04), new THREE.Vector2(0.84, 1.08));
    const g = new THREE.Group();
    g.add(mesh(new THREE.LatheGeometry(pts, 32), std(0x4a4452, { roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide }), 0.05));
    const liq = mesh(new THREE.CircleGeometry(0.72, 32), std(0x5e4b7a, { roughness: 0.2, emissive: 0x5e4b7a, emissiveIntensity: 0.45 }), 0.9); liq.rotation.x = -Math.PI / 2; g.add(liq);
    return g;
  },
  ladle() {
    const g = new THREE.Group(); const wood = std(0x8d5a3b);
    g.add(mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.7, 8), wood, 0.45));
    g.add(mesh(new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), wood, 0.1));
    return g;
  },
  potion() {
    const g = new THREE.Group(); const glass = std(0xb388ff, { roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85, emissive: 0x7c4dff, emissiveIntensity: 0.55 });
    g.add(mesh(new THREE.SphereGeometry(0.13, 18, 14), glass, 0.13), mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.12, 10), glass, 0.29), mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.05, 10), std(0x8d6e63, { roughness: 0.9 }), 0.37));
    return g;
  },
  mandrake: () => ingredient('root', '#8bc34a'), newt: () => ingredient('orb', '#ffeb3b'), moondust: () => ingredient('dust', '#cfd8dc'),
  bluecap: () => ingredient('cap', '#2196f3'), phoenix: () => ingredient('feather', '#ff5722'), blacksalt: () => ingredient('crystal', '#37474f'),
  toadslime: () => ingredient('blob', '#4caf50'), emberroot: () => ingredient('root', '#e91e63'),
  pedestal() { const g = new THREE.Group(); g.add(mesh(new THREE.CylinderGeometry(0.35, 0.42, 0.9, 16), std(0x5d4037), 0.45)); const i = ingredient('cap', '#2196f3'); i.position.y = 0.9; g.add(i); return g; },
  wall() {
    const g = new THREE.Group(); const w = mesh(new THREE.BoxGeometry(4, 3, 0.5), stone(), 1.5); g.add(w);
    const band = mesh(new THREE.BoxGeometry(4.01, 0.25, 0.51), std(0x7a55b0), 0.125); g.add(band); return g;
  },
  floor() {
    const g = new THREE.Group(); const f = mesh(new THREE.PlaneGeometry(4, 4), std(0x5b5068, { roughness: 0.95 })); f.rotation.x = -Math.PI / 2; g.add(f);
    const gh = new THREE.GridHelper(4, 4, 0x6d6280, 0x6d6280); gh.position.y = 0.002; g.add(gh); return g;
  },
  pit() {
    const g = new THREE.Group(); const f = mesh(new THREE.PlaneGeometry(6, 6), std(0x5b5068)); f.rotation.x = -Math.PI / 2; g.add(f);
    const a = mesh(new THREE.PlaneGeometry(5, 2.5), std(0x6abf45, { roughness: 0.3, emissive: 0x4caf50, emissiveIntensity: 0.6 }), 0.012); a.rotation.x = -Math.PI / 2; g.add(a); return g;
  },
  ledge() { const g = new THREE.Group(); g.add(mesh(new THREE.BoxGeometry(4, 1.7, 2), stone(), 0.85)); return g; },
  tunnel() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(1.4, 3, 1.5), stone(), 1.5).translateX(-1.3), mesh(new THREE.BoxGeometry(1.4, 3, 1.5), stone(), 1.5).translateX(1.3), mesh(new THREE.BoxGeometry(1.2, 2.05, 1.5), stone(), 1.975));
    return g;
  },
  portal() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.TorusGeometry(1.6, 0.12, 12, 48), new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.45 }), 1.9));
    const pad = mesh(new THREE.PlaneGeometry(4, 3), std(0xffe082, { emissive: 0x8d6e00, roughness: 0.6 }), 0.01); pad.rotation.x = -Math.PI / 2; g.add(pad); return g;
  },
  sign() { const g = new THREE.Group(); const s = labelSprite('FOSSE ACIDE'); s.position.y = 1; g.add(s); return g; },
  none() { return null; },
};

// ---- Render one pane
const scene = new THREE.Scene();
scene.background = new THREE.Color(spec.bg ?? 0xd8d4cd);
scene.add(new THREE.HemisphereLight(0xfff6ee, 0x8a8290, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(3, 6, 4); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);
const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.ShadowMaterial({ opacity: 0.18 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 500);

function shot(obj, { toon = false, view = [1, 0.75, 1.15], fitTo = null } = {}) {
  const holder = new THREE.Group();
  if (obj) { holder.add(obj); if (toon) toonify(obj); }
  holder.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(holder);
  const box = new THREE.Box3().setFromObject(fitTo ?? holder);
  if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const r = Math.max(sphere.radius, 0.05);
  ground.scale.setScalar(r * 3); ground.position.y = box.min.y;
  const dir = new THREE.Vector3(...view).normalize();
  camera.position.copy(sphere.center).addScaledVector(dir, r / Math.sin(THREE.MathUtils.degToRad(15)) * 1.05);
  camera.near = r / 50; camera.far = r * 50; camera.updateProjectionMatrix();
  camera.lookAt(sphere.center);
  sun.position.copy(sphere.center).add(new THREE.Vector3(3, 6, 4).multiplyScalar(r));
  sun.target.position.copy(sphere.center);
  Object.assign(sun.shadow.camera, { left: -r * 2, right: r * 2, top: r * 2, bottom: -r * 2, near: 0.01, far: r * 20 }); sun.shadow.camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  const size = box.getSize(new THREE.Vector3());
  scene.remove(holder);
  return { url, size };
}
const load = (p) => new Promise((res, rej) => loader.load(p, (g) => res(g.scene), undefined, rej));
const dims = (s) => `${s.x.toFixed(2)} × ${s.y.toFixed(2)} × ${s.z.toFixed(2)} m`;

async function afterGroup(paths) {
  const g = new THREE.Group();
  let x = 0;
  for (const item of paths) {
    const p = typeof item === 'string' ? { path: item } : item;
    const m = await load(p.path);
    if (p.color) m.traverse((o) => { if (o.isMesh) o.material = o.material.clone(), o.material.color.set(p.color), o.material.map = null; });
    if (p.pos) m.position.fromArray(p.pos); else { const b = new THREE.Box3().setFromObject(m); m.position.x = x - b.min.x; x += b.max.x - b.min.x + 0.15; }
    if (p.rotY) m.rotation.y = p.rotY;
    if (p.scale) m.scale.setScalar(p.scale);
    g.add(m);
  }
  if (!paths.some((p) => p.pos)) { const b = new THREE.Box3().setFromObject(g); g.position.x = -(b.min.x + b.max.x) / 2; }
  return g;
}

for (const item of spec.items) {
  const cell = document.createElement('div'); cell.className = 'cell'; if (item.id) cell.dataset.id = item.id;
  cell.innerHTML = `<h3>${item.label}</h3><div class="row"></div>`;
  const row = cell.querySelector('.row');
  const pane = (src, caption) => row.insertAdjacentHTML('beforeend', `<div class="pane"><img width="${SIZE}" height="${SIZE}" src="${src}"><span>${caption}</span></div>`);
  try {
    if (item.before) { const r = shot(before[item.before]()); pane(r.url, `avant — primitives three.js · ${dims(r.size)}`); }
    if (item.after) { const r = shot(await afterGroup(item.after), { toon: spec.toon !== false, ...(item.view ? { view: item.view } : {}) }); pane(r.url, `${item.caption ?? 'après'} · ${dims(r.size)}`); }
    if (item.brief) pane('data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><rect width="100%" height="100%" fill="#d8d4cd"/><text x="50%" y="47%" text-anchor="middle" font-family="Helvetica" font-size="${SIZE/14}" fill="#6b6470">Aucun asset CC0 retenu</text><text x="50%" y="57%" text-anchor="middle" font-family="Helvetica" font-size="${SIZE/18}" fill="#6b6470">brief : briefs/BRIEFS.md</text></svg>`), 'après — à modéliser');
  } catch (e) { console.log('ERR', item.label, e.message); row.insertAdjacentHTML('beforeend', `<span>ERREUR ${e.message}</span>`); }
  grid.appendChild(cell);
}
window.__done = true;
