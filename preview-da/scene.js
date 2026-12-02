import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { directions } from './directions.js';

const id = document.body.dataset.direction;
const theme = directions[id];
const stage = document.querySelector('.scene-stage');
const canvas = document.querySelector('#scene');
const isToon = theme.style === 'toon';
const isDark = theme.style === 'gothic';
const isClay = theme.style === 'clay';
let seed = 1204;
const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
const scene = new THREE.Scene();
scene.background = new THREE.Color(theme.background);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = isToon ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = theme.exposure;
const camera = new THREE.OrthographicCamera();
camera.position.set(11, 9.5, 15);
camera.lookAt(0, 2, 0);
const world = new THREE.Group();
scene.add(world);
const outlineMaterial = new THREE.MeshBasicMaterial({ color: theme.dark, side: THREE.BackSide });
const steps = new THREE.DataTexture(new Uint8Array([95, 190, 255]), 3, 1, THREE.RedFormat);
steps.minFilter = steps.magFilter = THREE.NearestFilter;
steps.needsUpdate = true;
const materials = new Map();
function material(color, { glow = 0, metal = 0, opacity = 1 } = {}) {
  const key = `${color}:${glow}:${metal}:${opacity}`;
  if (materials.has(key)) return materials.get(key);
  const options = { color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 };
  let value;
  if (isToon) value = new THREE.MeshToonMaterial({ ...options, gradientMap: steps });
  else value = new THREE.MeshStandardMaterial({ ...options, roughness: isClay ? .83 : .66, metalness: metal, flatShading: isDark });
  if (glow) { value.emissive = new THREE.Color(color); value.emissiveIntensity = glow; }
  materials.set(key, value);
  return value;
}
function mesh(geometry, color, parent = world, options = {}) {
  const object = new THREE.Mesh(geometry, typeof color === 'string' ? material(color, options) : color);
  object.castShadow = options.opacity == null || options.opacity >= 1;
  object.receiveShadow = true;
  if (isToon && !options.noOutline && !(options.opacity < 1)) {
    const outline = new THREE.Mesh(geometry, outlineMaterial);
    outline.scale.setScalar(1.025);
    object.add(outline);
  }
  parent.add(object);
  return object;
}
function group(parent = world, x = 0, y = 0, z = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g;
}
function box(w, h, d, x, y, z, color, parent = world, options = {}) {
  const geo = isClay ? new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d, .25) * .22) : new THREE.BoxGeometry(w, h, d);
  const obj = mesh(geo, color, parent, options); obj.position.set(x, y, z); return obj;
}
function sphere(r, x, y, z, color, parent = world, options = {}) {
  const obj = mesh(new THREE.SphereGeometry(r, isDark ? 12 : 24, isDark ? 8 : 16), color, parent, options);
  obj.position.set(x, y, z); return obj;
}
function cylinder(rt, rb, h, x, y, z, color, parent = world, options = {}) {
  const obj = mesh(new THREE.CylinderGeometry(rt, rb, h, isDark ? 12 : 32), color, parent, options);
  obj.position.set(x, y, z); return obj;
}
function torus(r, tube, x, y, z, color, parent = world, options = {}) {
  const obj = mesh(new THREE.TorusGeometry(r, tube, 8, 48), color, parent, options);
  obj.position.set(x, y, z); return obj;
}
function beam(a, b, radius, color, parent = world, options = {}) {
  const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
  const obj = cylinder(radius, radius, start.distanceTo(end), 0, 0, 0, color, parent, options);
  obj.position.copy(start.clone().add(end).multiplyScalar(.5));
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize());
  return obj;
}
function line(points, color, parent = world, thickness = .02, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), closed);
  return mesh(new THREE.TubeGeometry(curve, 32, thickness, 5, closed), color, parent);
}
function star(x, y, z, radius, color, parent = world) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5 + Math.PI / 2, r = i % 2 ? radius * .42 : radius;
    if (!i) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  const obj = mesh(new THREE.ExtrudeGeometry(shape, { depth: .035, bevelEnabled: false }), color, parent);
  obj.position.set(x, y, z); return obj;
}
function glowLight(color, power, x, y, z, range = 8) {
  const lamp = new THREE.PointLight(color, power, range, 1.8); lamp.position.set(x, y, z); scene.add(lamp); return lamp;
}

// A self-contained, open-front tower miniature.
cylinder(5.2, 5.4, .45, 0, -.26, 0, theme.trim);
cylinder(5.18, 5.18, .08, 0, .005, 0, theme.floor);
const tileColors = isClay ? ['#d3b6a4', '#e4cbb6', '#dabbab'] : isDark ? ['#41454c', '#343b45', '#4b4d51'] : ['#f5d649', '#f9e583'];
for (let x = -4.4; x < 5; x += 1.05) for (let z = -4.4; z < 5; z += 1.05) {
  if (Math.hypot(x, z) > 4.65) continue;
  box(1.01, .045, 1.01, x, .065, z, tileColors[Math.floor(random() * tileColors.length)], world, { noOutline: true });
}
// Wall segments leave a real aperture around the window.
const wallHeight = isDark ? 5.9 : 4.7;
box(2.4, wallHeight, .34, -3.48, wallHeight / 2, -3.28, theme.wall);
box(2.5, wallHeight, .34, 3.28, wallHeight / 2, -3.28, theme.wall);
box(4.4, 1.35, .34, -.08, .68, -3.28, theme.wall);
box(4.4, isDark ? 1.45 : .5, .34, -.08, wallHeight - (isDark ? .725 : .25), -3.28, theme.wall);
box(.34, isDark ? 4.7 : 3.65, 3.4, -4.52, (isDark ? 4.7 : 3.65) / 2, -1.6, theme.wall);
box(9.5, .18, .52, 0, .32, -3.01, theme.trim);
box(9.5, .18, .52, 0, wallHeight, -3.28, theme.trim);
box(.5, .18, 3.7, -4.52, isDark ? 4.7 : 3.65, -1.5, theme.trim);
// Wood uprights / stone buttresses.
for (const x of [-4.6, -2.05, 2.03, 4.5]) {
  box(isDark ? .42 : .22, wallHeight, .5, x, wallHeight / 2, -3.0, theme.trim);
  if (isDark) { box(.58, .25, .66, x, 1.1, -3, theme.accent); box(.6, .22, .64, x, 4.9, -3, theme.trim); }
}
if (isDark) {
  for (let row = 0; row < 8; row++) for (let i = 0; i < 8; i++) {
    const x = -4.25 + i * 1.15 + (row % 2 ? .4 : 0), y = .6 + row * .68;
    if (x > 4.5 || (Math.abs(x) < 2 && y > 1.3 && y < 4.5)) continue;
    box(.94, .025, .02, x, y, -3.095, '#171d2c', world, { noOutline: true });
  }
}

// Arched window, a stained moon and brass tracery.
function archShape(width, height) {
  const s = new THREE.Shape(), r = width / 2;
  s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, height - r);
  s.absarc(0, height - r, r, 0, Math.PI, false); s.lineTo(-r, 0); return s;
}
const windowGroup = group(world, -.1, 1.35, -3.05);
const arch = mesh(new THREE.ShapeGeometry(archShape(3.55, isDark ? 3.55 : 2.82)), material(theme.sky, { glow: .23 }), windowGroup, { noOutline: true });
arch.position.z = -.1;
const archPoints = [[-1.8, 0, .01], [-1.8, isDark ? 1.8 : 1.04, .01]];
for (let i = 0; i <= 24; i++) {
  const a = Math.PI - i * Math.PI / 24;
  archPoints.push([Math.cos(a) * 1.8, Math.sin(a) * 1.8 + (isDark ? 1.8 : 1.04), .01]);
}
archPoints.push([1.8, 0, .01]);
line(archPoints, theme.trim, windowGroup, isDark ? .14 : .12);
beam([0, 0, .08], [0, isDark ? 3.58 : 2.84, .08], .055, theme.trim, windowGroup);
beam([-1.8, 1.2, .08], [1.8, 1.2, .08], .055, theme.trim, windowGroup);
box(4, .16, .6, 0, -.04, .09, theme.trim, windowGroup);
const moon = sphere(.49, -.76, isDark ? 2.26 : 1.96, -.015, theme.window, windowGroup, { glow: .5, noOutline: true });
moon.scale.z = .1;
if (isDark) {
  const eclipse = sphere(.45, -.52, 2.42, .04, theme.sky, windowGroup, { noOutline: true }); eclipse.scale.z = .1;
  for (let i = 0; i < 15; i++) { const x = random() * 3 - 1.5, y = random() * 2.5 + .4; sphere(.015 + random() * .02, x, y, .06, '#daede5', windowGroup, { glow: .8 }); }
  torus(.43, .035, .85, 2.2, .1, theme.accent, windowGroup);
  beam([.85, 1.55, .1], [.85, 2.84, .1], .016, theme.accent, windowGroup);
} else if (isClay) {
  for (const [x, y, s] of [[.9, 1.9, .35], [-.8, .7, .3]]) {
    sphere(s, x, y, -.01, '#fff3de', windowGroup).scale.set(1.6, .45, .2);
    sphere(s * .75, x - .2, y + .14, -.01, '#fff3de', windowGroup).scale.z = .2;
  }
} else {
  star(.83, 2, .08, .35, '#ef5a91', windowGroup);
  star(-.85, .55, .08, .27, '#5752d9', windowGroup);
}

// Back shelving: identifiable silhouettes for mystery ingredients.
function bottle(x, y, z, scale, color, parent = world, variant = 0) {
  const g = group(parent, x, y, z); g.scale.setScalar(scale);
  const body = variant === 1 ? cylinder(.29, .38, .56, 0, .4, 0, color, g) : sphere(.37, 0, .42, 0, color, g);
  if (variant !== 1) body.scale.y = .94;
  cylinder(.13, .2, .27, 0, .81, 0, color, g);
  torus(.136, .035, 0, .94, 0, theme.accent, g).rotation.x = Math.PI / 2;
  cylinder(.115, .12, .14, 0, 1.015, 0, '#9b7655', g);
  const highlight = sphere(.07, -.15, .55, .29, isDark ? '#c1e6d7' : '#fff8e4', g, { noOutline: true }); highlight.scale.set(.55, 1.8, .25);
  box(.19, .21, .025, .035, .38, .353, isDark ? '#cdb38c' : '#fff0d6', g);
  star(.035, .38, .377, .062, theme.dark, g);
  return g;
}
function mushroom(x, y, z, scale = 1, parent = world, color = '#d992a5') {
  const g = group(parent, x, y, z); g.scale.setScalar(scale);
  cylinder(.095, .14, .42, 0, .21, 0, '#efdcc2', g);
  const cap = sphere(.34, 0, .49, 0, color, g); cap.scale.y = .52;
  for (let i = 0; i < 5; i++) { const a = i * 1.256; sphere(.045, Math.cos(a) * .21, .605, Math.sin(a) * .21, '#fff0d6', g); }
  return g;
}
function crystal(x, y, z, scale = 1, parent = world, color = '#8bbfbb') {
  const g = group(parent, x, y, z); g.scale.setScalar(scale);
  for (let i = 0; i < 3; i++) {
    const obj = mesh(new THREE.ConeGeometry(.15, .8 - i * .12, 5), material(color, { glow: isDark ? .25 : 0 }), g);
    obj.position.set((i - 1) * .14, .3, (i % 2) * .12); obj.rotation.z = (i - 1) * .3;
  }
  return g;
}
for (const y of [1.68, 3.03]) {
  box(2.15, .15, .82, 3.2, y, -2.66, theme.trim);
  beam([2.4, y - .5, -2.98], [2.4, y, -2.3], .05, theme.accent);
  beam([4, y - .5, -2.98], [4, y, -2.3], .05, theme.accent);
}
mushroom(2.48, 1.77, -2.62, .75, world, isDark ? '#a64b64' : theme.metal);
crystal(3.23, 1.8, -2.62, .9, world, '#79c9ba');
bottle(3.92, 1.78, -2.61, .65, '#d7aa69', world, 1);
bottle(2.55, 3.12, -2.6, .6, isDark ? '#a86c91' : '#d992a5');
bottle(3.14, 3.12, -2.6, .72, '#9ab9ab', world, 1);
// A jar of unknown floating eyes, deliberately opaque and toy-like.
cylinder(.27, .27, .48, 3.86, 3.39, -2.61, isDark ? '#8e8d68' : '#e5c46f');
cylinder(.3, .3, .1, 3.86, 3.68, -2.61, theme.trim);
sphere(.1, 3.85, 3.43, -2.35, '#fff8e6'); sphere(.041, 3.86, 3.43, -2.26, theme.dark);
// Hanging herb bundles.
for (let i = 0; i < 3; i++) {
  const x = -3.95 + i * .55;
  beam([x, 3.6, -2.92], [x, 2.9, -2.92], .015, theme.trim);
  for (let j = 0; j < 5; j++) {
    const leaf = sphere(.13, x + Math.sin(j * 2) * .17, 2.9 - j * .08, -2.88 + Math.cos(j) * .08, isDark ? '#5d725e' : '#92ad87');
    leaf.scale.set(.7, 1.6, .5); leaf.rotation.z = Math.sin(j) * .7;
  }
}

// The oversize mixing pot; all bubbles are frozen into a repeatable tableau.
const pot = group(world, -.2, 0, 1.18);
const points = [[.57, .3], [.82, .32], [1.05, .6], [1.18, 1], [1.16, 1.28], [1.04, 1.55]].map(p => new THREE.Vector2(...p));
mesh(new THREE.LatheGeometry(points, isDark ? 16 : 40), material(theme.metal, { metal: isDark ? .65 : .1 }), pot);
for (let i = 0; i < 3; i++) {
  const a = i * Math.PI * 2 / 3 + .3;
  beam([Math.sin(a) * .6, .4, Math.cos(a) * .6], [Math.sin(a) * .8, .09, Math.cos(a) * .8], .13, theme.metal, pot);
}
torus(1.05, .115, 0, 1.55, 0, theme.accent, pot).rotation.x = Math.PI / 2;
cylinder(1.01, 1.01, .05, 0, 1.51, 0, theme.liquid, pot, { glow: isDark ? .4 : .02 });
for (const r of [.32, .67]) torus(r, .02, 0, 1.555, 0, '#e1ffdc', pot, { glow: .4, noOutline: true }).rotation.x = Math.PI / 2;
for (const x of [-1.23, 1.23]) { const handle = torus(.26, .07, x, 1.25, 0, theme.accent, pot); handle.rotation.y = Math.PI / 2; }
star(0, .94, 1.125, .22, theme.accent, pot);
for (let i = 0; i < 19; i++) {
  const a = random() * Math.PI * 2, r = random() * .88, height = .08 + Math.pow(random(), 2) * 1.6;
  const bubble = sphere(.06 + random() * .13, Math.cos(a) * r, 1.55 + height, Math.sin(a) * r, i % 3 ? theme.liquid : '#e9ffd7', pot, { glow: isDark ? .5 : .04, noOutline: true });
  if (i % 3 === 0) sphere(.024, bubble.position.x - .02, bubble.position.y + .035, bubble.position.z + .08, '#ffffff', pot, { noOutline: true });
}
for (let i = 0; i < 8; i++) {
  const a = i * .78;
  const flame = mesh(new THREE.ConeGeometry(.17, .45 + random() * .15, 6), material(isDark ? '#ffb65c' : isToon ? '#ef5a91' : '#eac36d', { glow: isDark ? 1 : .03 }), pot);
  flame.position.set(Math.sin(a) * .56, .28, Math.cos(a) * .56);
}
beam([.43, 1.25, -.1], [1.08, 3.1, -.4], .065, theme.trim, pot);
sphere(.13, 1.08, 3.12, -.4, theme.accent, pot);
glowLight(theme.liquid, isDark ? 6 : .8, -.2, 2.05, 1.18, 6);
if (isDark) glowLight('#ff8c35', 4, -.2, .35, 1.18, 4);

// Potions arranged on a worn workbench, separate from the ingredients.
const bench = group(world, 3.05, 0, -.05);
box(2.52, .22, 1.25, 0, 1.22, 0, theme.trim, bench);
for (const x of [-1.04, 1.04]) for (const z of [-.42, .42]) box(.16, 1.13, .16, x, .57, z, theme.trim, bench);
box(2.15, .12, .9, 0, .37, 0, theme.trim, bench);
for (const [x, col, s, variant] of [[-.8, isDark ? '#a84e75' : '#df85a1', .85, 0], [0, '#68b8a7', .98, 1], [.8, '#d7ad5c', .72, 0]]) bottle(x, 1.34, 0, s, col, bench, variant);
for (let i = 0; i < 3; i++) {
  const book = box(.65, .14, .55, -.5 + i * .35, .48 + i * .14, 0, [theme.robe, theme.accent, theme.metal][i], bench);
  book.rotation.y = i * .13;
  box(.55, .085, .57, book.position.x, book.position.y, .01, '#d8c6a5', bench);
}

// A locked grimoire: the secret recipe is visible as a sealed object, never text.
const bookStand = group(world, -3.0, 0, 2.85);
cylinder(.1, .2, .95, 0, .48, 0, theme.trim, bookStand);
for (let i = 0; i < 3; i++) { const a = i * 2.094; beam([0, .24, 0], [Math.sin(a) * .52, .07, Math.cos(a) * .52], .06, theme.trim, bookStand); }
const grimoire = group(bookStand, 0, 1.03, 0); grimoire.rotation.x = -.35; grimoire.rotation.y = -.1;
box(1.18, .18, .85, 0, 0, 0, theme.robe, grimoire);
box(1.04, .1, .78, .02, .02, 0, '#e5cca1', grimoire);
box(1.2, .045, .87, 0, .1, 0, theme.robe, grimoire);
box(.15, .04, .9, .28, .135, 0, theme.accent, grimoire);
const seal = torus(.16, .028, -.18, .135, 0, theme.accent, grimoire); seal.rotation.x = Math.PI / 2;
box(.17, .11, .13, .28, .18, .15, theme.accent, grimoire);
sphere(.025, .28, .235, .15, theme.dark, grimoire);
for (const x of [-.48, .48]) for (const z of [-.3, .3]) box(.13, .025, .13, x, .14, z, theme.accent, grimoire);

// The same hapless friends in three material languages; sizes read at a glance.
function wizard(x, y, z, scale, color, pose = 'normal') {
  const g = group(world, x, y, z); g.scale.setScalar(scale); g.rotation.y = .25;
  const robe = mesh(new THREE.ConeGeometry(.42, .85, isDark ? 7 : 24), color, g); robe.position.y = .65;
  const belly = sphere(.34, 0, .71, 0, color, g); belly.scale.y = .85;
  for (const sx of [-.19, .19]) { const foot = sphere(.17, sx, .11, .12, theme.dark, g); foot.scale.set(.8, .65, 1.4); }
  const head = sphere(.29, 0, 1.24, .035, isDark ? '#cbb4a4' : '#f2d3b8', g); head.scale.set(1, .96, .95);
  // Mask-like dark eyes, a rosy nose, a little open mouth.
  for (const sx of [-.105, .105]) { const eye = sphere(.036, sx, 1.27, .292, theme.dark, g); eye.scale.y = 1.35; }
  sphere(.055, 0, 1.18, .327, isDark ? '#aa8276' : '#e8ab9f', g);
  const mouth = sphere(.045, 0, 1.08, .281, theme.dark, g); mouth.scale.set(.8, .65, .3);
  for (const sx of [-.19, .19]) { const cheek = sphere(.054, sx, 1.16, .25, isDark ? '#ac787d' : '#dc94a5', g); cheek.scale.set(1, .45, .25); }
  cylinder(.41, .43, .09, 0, 1.46, 0, color, g);
  const hat = mesh(new THREE.ConeGeometry(.31, .75, isDark ? 7 : 24), color, g); hat.position.set(.03, 1.83, 0); hat.rotation.z = -.16;
  sphere(.075, .09, 2.18, 0, theme.accent, g);
  cylinder(.31, .33, .09, .005, 1.58, 0, theme.accent, g);
  star(-.01, 1.82, .22, .09, theme.accent, g);
  const arms = pose === 'giant' ? [[[-.29,.94,0],[-.64,1.1,.1],[-.7,1.35,.17]], [[.29,.94,0],[.62,1.1,.1],[.7,1.4,.15]]] : [[[-.3,.94,0],[-.5,1.22,.1],[-.58,1.42,.13]], [[.3,.94,0],[.5,.75,.1],[.61,.91,.2]]];
  for (const [shoulder, elbow, hand] of arms) { beam(shoulder, elbow, .13, color, g); beam(elbow, hand, .12, color, g); sphere(.13, ...hand, '#e7c2a8', g); }
  box(.48, .08, .045, 0, .63, .28, theme.accent, g);
  box(.11, .12, .07, 0, .63, .315, theme.dark, g);
  return g;
}
const giant = wizard(-2.66, .08, .15, 1.9, theme.robe, 'giant');
giant.rotation.z = isToon ? .06 : -.035;
const tiny = wizard(2.25, .08, 2.63, .43, isDark ? '#486c71' : '#cf8c6b');
tiny.rotation.y = -.35;
// One startled, weightless apprentice in the back right.
const floating = wizard(3.8, 2.7, .8, .62, isDark ? '#6d6c48' : '#8db7a1');
floating.rotation.set(.03, -.35, -.27);
for (let i = 0; i < 3; i++) {
  const ring = torus(.26 + i * .08, .018, 3.8, 2.5 - i * .18, .8, theme.accent, world, { noOutline: true, glow: isDark ? .2 : 0 }); ring.rotation.x = Math.PI / 2;
}

// Peripheral props make the room feel inhabited without external assets.
for (const [x, z, s] of [[-4.1,1.4,.7], [-4.4,.7,.5], [1.3,3.9,.45]]) mushroom(x, .12, z, s, world, isDark ? '#824d5d' : theme.metal);
crystal(-.8, .1, 3.5, .75, world, isDark ? '#67a3a4' : '#9ab9ab');
box(.83, .67, .72, -3.88, .43, -1.78, theme.trim);
for (const x of [-4.16, -3.6]) box(.06, .69, .74, x, .44, -1.78, theme.accent);
mushroom(-3.85, .8, -1.78, 1.2, world, isDark ? '#a86c61' : '#d992a5');
// A whimsical leaning ladder.
for (const x of [-1.52, -.75]) beam([x, .1, -2.2], [x, 3.4, -2.93], .055, theme.trim);
for (let i = 0; i < 7; i++) beam([-1.52, .45 + i * .43, -2.27 - i * .095], [-.75, .45 + i * .43, -2.27 - i * .095], .045, theme.trim);

function candle(x, y, z, height = .4) {
  cylinder(.16, .2, .09, x, y + .04, z, theme.accent);
  cylinder(.09, .1, height, x, y + height / 2 + .09, z, '#dfc293');
  const flame = sphere(.065, x, y + height + .19, z, '#ffd89a', world, { glow: 1.5, noOutline: true }); flame.scale.y = 2;
  glowLight('#ffba71', 2, x, y + height + .24, z, 3);
}
if (isDark) {
  candle(-4.2, .12, 2.4, .75); candle(-3.8, .12, 2.6, .42);
  candle(4.1, 1.36, -.5, .52); candle(2.05, .12, 3.2, .36);
  candle(-2.1, 1.45, -2.8, .6); candle(1.8, 1.45, -2.8, .7);
  // Suspended astrolabe instead of a ceiling that would hide the tableau.
  const astrolabe = group(world, -.2, 5.4, -.4);
  for (const angle of [0, Math.PI / 2, Math.PI / 4]) { const r = torus(1.1, .025, 0, 0, 0, theme.accent, astrolabe); r.rotation.set(.6, angle, .15); }
  sphere(.16, 0, 0, 0, '#9ed6c4', astrolabe, { glow: .45 });
  beam([0, 5.8, -.4], [0, 6.4, -.4], .018, theme.accent);
  // Low-lying transparent spectral wisps around the pot.
  for (let i = 0; i < 7; i++) {
    const puff = sphere(.25 + random() * .2, -.55 + random(), 2.3 + i * .16, 1.18 + random() * .3, '#9de9d6', world, { opacity: .045, noOutline: true });
    puff.scale.set(1.4, .6, 1);
  }
} else if (isClay) {
  // A scalloped garland and a generous mushroom lamp.
  line([[-4.5, 4.4, -2.7], [-2, 4.2, -2.3], [.2, 4.7, -2.55], [2.5, 4.3, -2.3], [4.5, 4.6, -2.7]], '#aa8c70', world, .018);
  for (let i = 0; i < 10; i++) {
    const x = -4.35 + i * .96, y = 4.35 - Math.sin(i * .8) * .18;
    sphere(.075, x, y, -2.5, i % 2 ? '#f5dda0' : '#f9c8b6', world, { glow: .5 });
  }
  cylinder(.1, .14, 1.2, 4.35, .65, -1.65, '#d5ad7f');
  const shade = sphere(.5, 4.35, 1.3, -1.65, '#e6b889'); shade.scale.y = .5;
  glowLight('#ffd298', 5, 4.35, 1.1, -1.65, 4);
  // Rounded leaves climbing the open edge of the tower.
  line([[-4.65,.3,-1],[-4.65,1.7,-1.15],[-4.6,3,-1.35],[-4.45,3.8,-1.8]], '#8b9b77', world, .035);
  for (let i = 0; i < 10; i++) {
    const leaf = sphere(.15, -4.64 + (i % 2 ? .15 : -.15), .7 + i * .29, -1.13 - i * .05, '#9ab9ab');
    leaf.scale.set(1.4, .55, .65); leaf.rotation.z = i % 2 ? .4 : -.4;
  }
} else {
  // Graphic punctuation is a physical cut-out in the scene.
  const burst = star(2.05, 3.25, .8, .55, '#fdf387'); burst.rotation.z = .16;
  box(.09, .43, .07, 2.05, 3.33, .85, theme.dark); sphere(.06, 2.05, 2.99, .85, theme.dark);
  const bang = group(world, -3.8, 4.5, .1); bang.rotation.z = .25;
  box(.12, .5, .07, 0, .1, 0, theme.accent, bang); sphere(.08, 0, -.3, 0, theme.accent, bang);
  for (let i = 0; i < 7; i++) {
    const x = -2.7 + random() * 5.3, y = 2.8 + random() * 1.6, z = .5 + random();
    const confetti = box(.07, .19, .04, x, y, z, ['#ef5a91','#67ddb6','#5752d9'][i % 3]); confetti.rotation.z = random() * Math.PI;
  }
}

// Fine suspended particles, seeded once: there is no gameplay or animation loop.
const positions = [], colors = [], moteColor = new THREE.Color(isDark ? '#ddb476' : isToon ? '#222039' : '#fff6db');
for (let i = 0; i < (isDark ? 95 : 40); i++) {
  positions.push((random() - .5) * 9, .7 + random() * 4.9, (random() - .5) * 6);
  colors.push(moteColor.r, moteColor.g, moteColor.b);
}
const particleGeo = new THREE.BufferGeometry();
particleGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
particleGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
scene.add(new THREE.Points(particleGeo, new THREE.PointsMaterial({ size: isToon ? .035 : .023, vertexColors: true, transparent: true, opacity: .65 })));

const ground = mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ color: '#171528', opacity: isDark ? .3 : .14 }), scene, { noOutline: true });
ground.rotation.x = -Math.PI / 2; ground.position.y = -.53; ground.castShadow = false;
const hemi = new THREE.HemisphereLight(theme.light, theme.fill, isDark ? .65 : isToon ? .65 : .9); scene.add(hemi);
const key = new THREE.DirectionalLight(isDark ? '#bdcedd' : theme.light, isDark ? 1.8 : isToon ? 1.35 : 2.4);
key.position.set(-4, 9, 7); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -9, right: 9, top: 10, bottom: -8, near: .5, far: 30 });
key.shadow.normalBias = .045; key.shadow.bias = -.00015; key.shadow.radius = isClay ? 5 : 3;
scene.add(key);
const rim = new THREE.DirectionalLight(theme.fill, isDark ? 1.25 : .65); rim.position.set(5, 6, -5); scene.add(rim);
if (isDark) glowLight('#82b4d6', 8, 0, 3.5, -2.3, 7);

const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(100, 100), theme.bloom, .45, isDark ? .85 : 1.15);
composer.addPass(bloom);
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, amount: { value: theme.vignette }, grain: { value: isDark ? .0025 : isClay ? .002 : .001 } },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float amount; uniform float grain; varying vec2 vUv;
    void main(){vec4 c=texture2D(tDiffuse,vUv); vec2 p=vUv-.5; float vignette=smoothstep(.15,.7,length(p));
    float noise=fract(sin(dot(vUv,vec2(12.9898,78.233)))*43758.5453)-.5;
    gl_FragColor=vec4(c.rgb*(1.-amount*vignette)+noise*grain,c.a);}`,
});
composer.addPass(finish);
composer.addPass(new OutputPass());

const anchors = [
  { element: document.querySelector('[data-label="giant"]'), point: new THREE.Vector3(-2.8, .12, 1.05) },
  { element: document.querySelector('[data-label="tiny"]'), point: new THREE.Vector3(2.25, .1, 2.63) },
];
function render() {
  const width = stage.clientWidth, height = stage.clientHeight, ratio = width / height;
  // Reserve the upper band for the title; keep the whole diorama on narrow screens.
  const viewHeight = ratio < .9 ? 15.4 / ratio : ratio < 1.3 ? 13.3 : isDark ? 11.5 : 10.7;
  camera.left = -viewHeight * ratio / 2; camera.right = viewHeight * ratio / 2;
  camera.top = viewHeight / 2; camera.bottom = -viewHeight / 2; camera.near = .1; camera.far = 250;
  camera.setViewOffset(width, height, 0, ratio < .9 ? -height * .08 : -height * .045, width, height);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false); composer.setSize(width, height);
  composer.render();
  for (const { element, point } of anchors) {
    const p = point.clone().project(camera);
    element.style.left = `${(p.x * .5 + .5) * width}px`;
    element.style.top = `${(-p.y * .5 + .5) * height + 24}px`;
  }
  window.__PREVIEW_READY__ = true;
  window.__PREVIEW_INFO__ = { direction: id, three: THREE.REVISION, objects: scene.children.length, geometries: renderer.info.memory.geometries, static: true };
}
new ResizeObserver(render).observe(stage);
render();
