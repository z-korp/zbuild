import { mkdir, writeFile, readFile, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { englishCatalogLabels } from "./abo-english-labels.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const revision = "11517bd633d927f9e78e4614973e07f7819122e4";
const source = `https://huggingface.co/datasets/codepawl/abo-glb/resolve/${revision}`;
const featured = [
  "B0714QGC72",
  "B07124WMX5",
  "B07124WN69",
  "B009S7IYKY",
  "B0719SNKSY",
  "B07374K536",
  "B07374M818",
  "B0154WJZH2",
  "B07121ZWNC",
  "B078JM1J41",
  "B003DQ5B2U",
  "B0719WQH8N",
];
async function get(resource) {
  const response = await fetch(`${source}/${resource}`, {
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`${resource}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
await mkdir(path.join(root, "src/data"), { recursive: true });
await mkdir(path.join(root, "public/abo/models"), { recursive: true });
await mkdir(path.join(root, "public/abo/thumbs"), { recursive: true });
await mkdir(path.join(root, "public/decoders/basis"), { recursive: true });
const raw = process.env.ABO_METADATA_PATH
  ? await readFile(process.env.ABO_METADATA_PATH, "utf8")
  : new TextDecoder().decode(await get("metadata.jsonl"));
const records = raw
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
const entries = records.map((row) => {
  if (
    !/^[A-Z0-9]{10}$/.test(row.id) ||
    row.size_metres.length !== 3 ||
    row.size_metres.some((n) => !Number.isFinite(n) || n <= 0)
  )
    throw new Error(`Invalid ABO metadata: ${row.id}`);
  return [
    row.id,
    row.name || row.id,
    row.product_type || "other",
    ...row.size_metres,
    row.lods[0].bytes,
  ];
});
await writeFile(
  path.join(root, "src/data/abo-catalog.json"),
  JSON.stringify({ revision, featured, entries }),
);
await writeFile(
  path.join(root, "src/data/abo-labels.en.json"),
  JSON.stringify(englishCatalogLabels(records), null, 2) + "\n",
);
const queue = featured.flatMap((id) => [
  [`lods/${id}/${id}_lod1.glb`, `public/abo/models/${id}.glb`],
  [`thumbs/${id}.webp`, `public/abo/thumbs/${id}.webp`],
]);
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const [remote, local] = queue.shift();
      const data = await get(remote);
      await writeFile(path.join(root, local), data);
      console.log(`${local}: ${Math.round(data.length / 1024)} KiB`);
    }
  }),
);
await writeFile(
  path.join(root, "public/abo/LICENSE-CC-BY-4.0.txt"),
  await get("LICENSE-CC-BY-4.0.txt"),
);
for (const file of ["basis_transcoder.js", "basis_transcoder.wasm"])
  await copyFile(
    path.join(root, "node_modules/three/examples/jsm/libs/basis", file),
    path.join(root, "public/decoders/basis", file),
  );
await writeFile(
  path.join(root, "public/decoders/basis/NOTICE.txt"),
  "Basis Universal transcoder, by Binomial LLC. Apache License 2.0.\nhttps://github.com/BinomialLLC/basis_universal\nDistributed with Three.js; see embedded copyright notices.\n",
);
const basisLicense = await fetch(
  "https://raw.githubusercontent.com/BinomialLLC/basis_universal/master/LICENSE",
  { signal: AbortSignal.timeout(30000) },
);
if (!basisLicense.ok)
  throw new Error(`Basis license: HTTP ${basisLicense.status}`);
await writeFile(
  path.join(root, "public/decoders/basis/LICENSE-APACHE-2.0.txt"),
  await basisLicense.text(),
);
await copyFile(
  path.join(root, "node_modules/three/LICENSE"),
  path.join(root, "public/decoders/THREE-LICENSE.txt"),
);
console.log(
  `${entries.length} indexed models; ${featured.length} bundled models. Revision ${revision}.`,
);
