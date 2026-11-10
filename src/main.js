import * as THREE from 'three/webgpu';
import { color, positionLocal, sin, time } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070a);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(3, 2, 4);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0x8899ff, 0x111122, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(5, 8, 3);
scene.add(sun);

// TSL node material: color pulses with time and vertical position
const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.4, metalness: 0.2 });
material.colorNode = color(0x2f6bff).mul(sin(time.add(positionLocal.y.mul(3))).mul(0.5).add(0.75));

const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.3, 200, 32), material);
scene.add(mesh);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

renderer.setAnimationLoop(() => {
  mesh.rotation.y += 0.005;
  controls.update();
  renderer.render(scene, camera);
});
