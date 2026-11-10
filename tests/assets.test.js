import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as THREE from "three";
import {
  aboCatalog,
  featuredAssets,
  searchAssets,
  assetURL,
} from "../src/abo-catalog.js";
import {
  fetchAsset,
  FurnitureAssets,
  normalizeAsset,
} from "../src/furniture-assets.js";
import { emptyProject, validateProject, projectExport } from "../src/model.js";
import { SceneView } from "../src/scene-view.js";

const fixtureURL = new URL(
  "../public/abo/models/B0714QGC72.glb",
  import.meta.url,
);
const turn = () => new Promise((resolve) => setImmediate(resolve));
function template() {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(2, 1, 3),
    new THREE.MeshStandardMaterial(),
  );
  mesh.position.set(8, -2, -5);
  return normalizeAsset(mesh);
}
function viewWithAssets(load, furniture) {
  const view = Object.create(SceneView.prototype);
  view.store = { project: { ...emptyProject(), furniture } };
  view.state = { grid: true, furniture: true };
  view.model = new THREE.Group();
  view.grid = new THREE.Group();
  view.assets = new FurnitureAssets(null, { load });
  view.rebuild();
  return view;
}
const chair = (id) => ({
  id,
  type: "abo_B07124WN69",
  x: 1,
  y: 2,
  rotation: 0,
  elevation: 0.5,
});

test("the catalog contains valid metre dimensions and the complete local selection", async () => {
  assert.equal(Object.keys(aboCatalog).length, 7953);
  for (const item of Object.values(aboCatalog))
    assert.ok(
      [item.w, item.h, item.d].every((n) => n > 0 && Number.isFinite(n)),
    );
  for (const id of featuredAssets) {
    const glb = await readFile(
      new URL(`../public${assetURL(id)}`, import.meta.url),
    );
    assert.equal(glb.toString("utf8", 0, 4), "glTF");
    assert.equal(glb.readUInt32LE(8), glb.length);
  }
  assert.equal(searchAssets("", "featured").length, 12);
  assert.ok(searchAssets("couch", "sofas").length > 800);
  const importedSofa = aboCatalog.abo_B075NNLR6F;
  assert.equal(importedSofa.name, "Movian sofa · B075NNLR6F");
  assert.match(importedSofa.title, /Movian Billan/);
  assert.equal(importedSofa.assetId, "B075NNLR6F");
  assert.ok(searchAssets("Movian sofa").some(([, item]) => item === importedSofa));
  assert.equal(searchAssets("B07124WN69")[0][1].assetId, "B07124WN69");
  assert.throws(() => assetURL("../arbitrary"));
});

test("ground alignment preserves metres, geometry and original material", () => {
  const root = template(),
    box = new THREE.Box3().setFromObject(root);
  assert.deepEqual(box.getSize(new THREE.Vector3()).toArray(), [2, 1, 3]);
  assert.deepEqual(box.min.toArray(), [-1, 0, -1.5]);
  assert.equal(root.children[0].material.roughness, 1);
});

test("downloaded models can load offline; corrupt responses and cache failures are handled", async () => {
  const bytes = await readFile(fixtureURL),
    storage = new Map();
  const cache = {
    match: async (url) => storage.get(url)?.clone(),
    put: async (url, response) => storage.set(url, response),
    delete: async (url) => storage.delete(url),
  };
  const cacheStorage = { open: async () => cache };
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return new Response(bytes);
  };
  assert.equal(
    (await fetchAsset("/model.glb", { cacheStorage, fetcher })).cached,
    true,
  );
  const offline = async () => {
    throw new Error("offline");
  };
  assert.equal(
    (await fetchAsset("/model.glb", { cacheStorage, fetcher: offline })).data
      .byteLength,
    bytes.length,
  );
  assert.equal(calls, 1);
  storage.set("/model.glb", new Response("corrupt"));
  await fetchAsset("/model.glb", { cacheStorage, fetcher });
  assert.equal(calls, 2);
  await assert.rejects(
    fetchAsset("/bad.glb", {
      cacheStorage,
      fetcher: async () => new Response("<html>error</html>"),
    }),
    /GLB/,
  );
  assert.equal(storage.has("/bad.glb"), false);
  cache.put = async () => {
    throw new Error("Quota");
  };
  const downloaded = await fetchAsset("/new.glb", { cacheStorage, fetcher });
  assert.equal(downloaded.cached, false);
  assert.equal(downloaded.data.byteLength, bytes.length);
});

test("duplicate instances share one download but independent selection; resources live until last release", async () => {
  let calls = 0,
    disposed = 0;
  const source = template();
  source.children[0].geometry.addEventListener("dispose", () => disposed++);
  const cache = new FurnitureAssets(null, {
    maxIdle: 0,
    load: async () => {
      calls++;
      return { template: source, cached: true };
    },
  });
  const [a, b] = await Promise.all([
    cache.acquire("chair"),
    cache.acquire("chair"),
  ]);
  assert.equal(calls, 1);
  assert.notEqual(a.object, b.object);
  assert.equal(a.object.children[0].geometry, b.object.children[0].geometry);
  a.object.children[0].userData.selection = "a";
  assert.equal(b.object.children[0].userData.selection, undefined);
  cache.release("chair");
  assert.equal(disposed, 0);
  cache.release("chair");
  assert.equal(disposed, 1);
});

test("wall edits, furniture transforms and selection preserve loaded models", async () => {
  let calls = 0;
  const view = viewWithAssets(async () => {
    calls++;
    return { template: template() };
  }, [chair("a")]);
  await turn();
  const object = view.furnitureObjects.get("a");
  assert.equal(object.userData.assetStatus, "ready");
  view.state.selected = { kind: "furniture", id: "a" };
  view.store.project.furniture[0].x = 5;
  view.store.project.furniture[0].rotation = 90;
  view.rebuild();
  assert.equal(view.furnitureObjects.get("a"), object);
  assert.equal(calls, 1);
  assert.deepEqual(object.position.toArray(), [5, 0.5, 2]);
  assert.equal(object.rotation.y, -Math.PI / 2);
  assert.ok(object.getObjectByName("selection-outline").visible);
});

test("removal during loading never resurrects furniture; duplicate failures retry together", async () => {
  let finish;
  const delayed = viewWithAssets(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    [chair("a")],
  );
  delayed.store.project.furniture = [];
  delayed.rebuild();
  finish({ template: template() });
  await turn();
  assert.equal(delayed.furnitureLayer.children.length, 0);
  let calls = 0;
  const view = viewWithAssets(async () => {
    if (++calls === 1) throw new Error("offline");
    return { template: template() };
  }, [chair("a"), chair("b")]);
  await turn();
  assert.equal(view.assetSummary().error, 2);
  view.retryFurniture("a");
  await turn();
  assert.equal(calls, 2);
  assert.equal(view.assetSummary().ready, 2);
});

test("project export round-trips ABO placement and carries deduplicated attribution", () => {
  const project = { ...emptyProject(), furniture: [chair("a"), chair("b")] };
  const exported = projectExport(project);
  assert.deepEqual(
    validateProject(JSON.parse(JSON.stringify(exported))).furniture,
    project.furniture,
  );
  assert.deepEqual(exported.assetAttribution.ids, ["B07124WN69"]);
  assert.equal(project.assetAttribution, undefined);
  project.furniture[0].elevation = NaN;
  assert.throws(() => validateProject(project));
});
