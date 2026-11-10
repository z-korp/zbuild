// Run through Vite in a WebGPU browser; see docs/render-tests/README.md.
import * as THREE from "three";
import { Renderer, WebGPUBackend, StandardNodeLibrary, NodeMaterial, QuadMesh } from "three/webgpu";
import { texture } from "three/tsl";
import { prepareRenderTextures } from "../../src/render-textures.js";
import { cloneRenderScene } from "../../src/render-test-scene.js";

export async function verifyTextureDecode() {
  const renderer = new Renderer(new WebGPUBackend(), { getFallback: null });
  renderer.library = new StandardNodeLibrary();
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setSize(8, 8);
  await renderer.init();
  const material = new NodeMaterial(), quad = new QuadMesh(material);
  async function pixels(map) {
    material.fragmentNode = texture(map); // Include the material's UV transform.
    material.needsUpdate = true;
    await renderer.compileAsync(quad, quad.camera);
    quad.render(renderer);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 8;
    const context = canvas.getContext("2d");
    context.drawImage(renderer.domElement, 0, 0);
    return [...context.getImageData(0, 0, 8, 8).data];
  }
  const cases = [];
  try {
    if (!renderer.backend.device.features.has("texture-compression-bc"))
      return { skipped: "The test fixture requires BC1 compression." };
    for (const flipY of [false, true]) for (const colorSpace of [THREE.SRGBColorSpace, THREE.NoColorSpace]) {
      const bytes = new Uint8Array(32);
      [0xf800, 0x07e0, 0x001f, 0x8410].forEach((colour, index) => {
        bytes[index * 8] = colour & 255; bytes[index * 8 + 1] = colour >> 8;
      });
      const original = new THREE.CompressedTexture([{ data: bytes, width: 8, height: 8 }], 8, 8, THREE.RGBA_S3TC_DXT1_Format);
      original.colorSpace = colorSpace; original.flipY = flipY;
      original.minFilter = original.magFilter = THREE.NearestFilter;
      original.wrapS = original.wrapT = THREE.RepeatWrapping;
      original.repeat.set(1.5, 2); original.offset.set(.125, .25);
      original.needsUpdate = true;
      const source = new THREE.Scene();
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({ map: original }));
      source.add(mesh);
      const snapshot = cloneRenderScene(source);
      try {
        const before = await pixels(snapshot.scene.children[0].material.map);
        await prepareRenderTextures(snapshot, new AbortController().signal);
        const after = await pixels(snapshot.scene.children[0].material.map);
        if (before.some((value, index) => Math.abs(value - after[index]) > 1))
          throw new Error(`Texture orientation, UV transform or colour changed: ${colorSpace}, flipY=${flipY}`);
        cases.push({ colorSpace, flipY, matched: true });
      } finally {
        snapshot.dispose(); original.dispose(); mesh.geometry.dispose(); mesh.material.dispose();
      }
    }
    return { cases };
  } finally { material.dispose(); await renderer.dispose(); }
}
