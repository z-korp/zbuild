import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import catalog from "../src/data/surface-materials.json" with { type: "json" };

// The manifest pins the source URLs and checksums, rather than querying a live
// catalog at runtime. The application serves every texture from its own origin.
const queue = Object.values(catalog).flatMap((item) =>
  Object.values(item.maps),
);
await Promise.all(
  Array.from({ length: 3 }, async () => {
    while (queue.length) {
      const map = queue.shift();
      const response = await fetch(map.url, {
        headers: { "User-Agent": "ZbuildTextureSync/0.1" },
        signal: AbortSignal.timeout(60000),
      });
      if (!response.ok) throw new Error(`${map.url}: HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (createHash("md5").update(bytes).digest("hex") !== map.md5)
        throw new Error(`Checksum mismatch: ${map.path}`);
      const output = new URL(`../public${map.path}`, import.meta.url);
      await mkdir(new URL("./", output), { recursive: true });
      await writeFile(output, bytes);
      console.log(`${map.path}: ${Math.round(bytes.length / 1024)} KiB`);
    }
  }),
);
