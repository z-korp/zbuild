import * as THREE from "three";

// Decode compressed ABO maps through a native WebGPU pass, retaining the original
// UV transform and colour space. The path tracer needs readable RGBA pixels.
export async function prepareRenderTextures(snapshot, signal) {
  const compressed = snapshot.textures.filter((texture) => texture.isCompressedTexture);
  if (!compressed.length) return;
  const { Renderer, WebGPUBackend, StandardNodeLibrary, QuadMesh, NodeMaterial } = await import("three/webgpu");
  const { texture, uv } = await import("three/tsl");
  const renderer = new Renderer(new WebGPUBackend(), { getFallback: null });
  renderer.library = new StandardNodeLibrary();
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(1);
  const material = new NodeMaterial();
  const quad = new QuadMesh(material);
  const decoded = new Map();
  let device, scoped = false;
  try {
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) throw new Error("A native WebGPU device is required.");
    device = renderer.backend.device;
    device.pushErrorScope("validation");
    scoped = true;
    for (const original of compressed) {
      signal.throwIfAborted();
      const { width, height } = original.image;
      renderer.setSize(width, height, false);
      renderer.outputColorSpace = original.colorSpace || THREE.LinearSRGBColorSpace;
      material.fragmentNode = texture(original, uv().flipY());
      material.needsUpdate = true;
      await renderer.compileAsync(quad, quad.camera);
      quad.render(renderer);
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      canvas.getContext("2d").drawImage(renderer.domElement, 0, 0);
      const readable = new THREE.CanvasTexture(canvas);
      // The blit normalises to canvas orientation. CanvasTexture's flipY=true
      // reverses that transform; copying the compressed map's flipY mirrors it.
      for (const key of ["wrapS", "wrapT", "magFilter", "minFilter", "colorSpace", "name", "channel", "matrixAutoUpdate", "anisotropy", "rotation"])
        readable[key] = original[key];
      for (const key of ["offset", "repeat", "center", "matrix"]) readable[key].copy(original[key]);
      decoded.set(original, readable);
    }
    const error = await device.popErrorScope();
    scoped = false;
    if (error) throw new Error(`Furniture texture conversion failed: ${error.message}`);
    snapshot.scene.traverse((object) => {
      for (const material of object.material ? [].concat(object.material) : [])
        for (const [key, value] of Object.entries(material))
          if (decoded.has(value)) material[key] = decoded.get(value);
    });
    // Owned by the snapshot from this point, including if rendering is cancelled.
    snapshot.textures.push(...decoded.values());
    decoded.clear();
  } finally {
    if (scoped) await device.popErrorScope();
    decoded.forEach((texture) => texture.dispose());
    material.dispose();
    try { await renderer.dispose(); } catch { device?.destroy(); }
  }
}
