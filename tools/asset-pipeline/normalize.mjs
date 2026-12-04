// Normalise the selected CC0 assets: assets-incoming/raw/** -> assets-incoming/glb/<id>.glb
//
// For each item of selection.json: load the raw file (textures embedded), drop unwanted
// materials, bake every node transform, scale to the target size in metres, put the origin at
// the bottom centre of the bounding box (Y up), make every material matte (roughness 1,
// metalness 0) and recolour flat materials with the shared palette. Writes manifest.json.
//
// Usage: node tools/asset-pipeline/normalize.mjs   (from the repository root)

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { clearNodeTransform, dedup, getBounds, prune, weld } from '@gltf-transform/functions';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, '../..');
const incoming = path.join(root, 'assets-incoming');
const sel = JSON.parse(fs.readFileSync(path.join(here, 'selection.json'), 'utf8'));
const sources = JSON.parse(fs.readFileSync(path.join(here, 'sources.json'), 'utf8'));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const hexToLinear = (hex) => [1, 3, 5].map((i) => srgbToLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
const palette = Object.fromEntries(Object.entries(sel.palette).map(([k, v]) => [k, hexToLinear(v)]));

fs.mkdirSync(path.join(incoming, 'glb'), { recursive: true });
const manifest = [];

for (const item of sel.items) {
  const raw = item.source === 'kenney' ? `raw/kenney/${item.kit}/${item.file}.glb` : `raw/polypizza/${item.ppid}.glb`;
  const doc = await io.read(path.join(incoming, raw));
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];

  // Drop primitives that use a removed material (e.g. the cauldron's baked soup)
  for (const mesh of doc.getRoot().listMeshes())
    for (const prim of mesh.listPrimitives())
      if (item.remove?.includes(prim.getMaterial()?.getName())) prim.dispose();

  // Matte, palette-coherent materials
  for (const mat of doc.getRoot().listMaterials()) {
    mat.setMetallicFactor(0).setRoughnessFactor(1).setMetallicRoughnessTexture(null);
    mat.setEmissiveFactor([0, 0, 0]).setEmissiveTexture(null);
    const key = item.colors?.[mat.getName()] ?? item.tint;
    if (key) {
      if (!palette[key]) throw new Error(`${item.id}: unknown palette key ${key}`);
      mat.setBaseColorFactor([...palette[key], 1]);
      if (item.colors?.[mat.getName()]) mat.setBaseColorTexture(null);
    }
  }

  // Bake every transform into the meshes, under one root node
  const top = doc.createNode(item.id);
  for (const child of scene.listChildren()) top.addChild(child);
  scene.addChild(top);
  const bake = (node) => {
    clearNodeTransform(node);
    node.listChildren().forEach(bake);
  };
  top.listChildren().forEach(bake);

  // Scale to the target size, origin at the bottom centre
  let b = getBounds(scene);
  const size = b.max.map((v, i) => v - b.min[i]);
  const measured = item.fit.axis === 'xz' ? Math.max(size[0], size[2]) : size[{ x: 0, y: 1, z: 2 }[item.fit.axis]];
  const s = item.fit.size / measured;
  top.setScale([s, s, s]);
  top.setTranslation([-(b.min[0] + b.max[0]) / 2 * s, -b.min[1] * s, -(b.min[2] + b.max[2]) / 2 * s]);
  bake(top);
  b = getBounds(scene);

  await doc.transform(weld(), dedup(), prune());
  const out = path.join(incoming, 'glb', `${item.id}.glb`);
  await io.write(out, doc);

  let triangles = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const prim of mesh.listPrimitives()) {
      const n = prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION').getCount();
      if (prim.getMode() === 4) triangles += n / 3;
    }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const meta = item.source === 'kenney'
    ? {
        source: `Kenney — ${item.kit}`,
        url: `https://kenney.nl/assets/${item.kit}`,
        source_file: `Models/GLB format/${item.file}.glb`,
        license: 'CC0-1.0',
        license_evidence: `raw/kenney/${item.kit}/License.txt ("Creative Commons Zero, CC0") + page kenney.nl "CC0 licensed"`,
        author: 'Kenney (www.kenney.nl)',
      }
    : {
        source: `Poly Pizza — ${sources[item.ppid].title}`,
        url: sources[item.ppid].page_url,
        download_url: sources[item.ppid].download_url,
        license: 'CC0-1.0',
        license_evidence: `poly.pizza page field "Licence": "${sources[item.ppid].license_on_page}" (checked 2026-12-04)`,
        author: sources[item.ppid].author,
      };
  manifest.push({
    id: item.id,
    label: item.label,
    file: `glb/${item.id}.glb`,
    raw: raw,
    replaces: item.game ?? null,
    decor: !!item.decor,
    ...meta,
    modifications: [
      'textures embarquées, transforms appliqués, origine au centre-bas',
      `mis à l'échelle (${item.fit.axis} = ${item.fit.size} m)`,
      'matériaux mats (roughness 1, metalness 0, sans émissif)',
      ...(item.colors ? [`recoloré palette : ${Object.entries(item.colors).map(([k, v]) => `${k}→${v}`).join(', ')}`] : []),
      ...(item.tint ? [`teinte palette ${item.tint}`] : []),
      ...(item.remove ? [`matériaux retirés : ${item.remove.join(', ')}`] : []),
    ],
    note: item.note ?? null,
    dimensions_m: b.max.map((v, i) => r3(v - b.min[i])),
    triangles,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex'),
  });
  console.log(item.id.padEnd(22), manifest.at(-1).dimensions_m.join(' x '), `${triangles} tris`);
}

fs.writeFileSync(
  path.join(incoming, 'manifest.json'),
  JSON.stringify(
    {
      description: "Assets CC0 pour Alchimie aveugle (labo d'alchimiste, DA toon stylisée). Voir README.md.",
      units: 'metres, Y up, origine au centre-bas de la boîte englobante',
      license_policy: 'CC0 uniquement ; aucun asset de jeu existant, aucune licence NC ou attribution incertaine.',
      palette: sel.palette,
      assets: manifest,
      missing: sel.missing,
    },
    null,
    2
  ) + '\n'
);
