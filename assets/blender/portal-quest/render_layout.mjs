// Dump the public layout of shared/level.js (trees, rocks, quest pieces) as JSON for
// render_in_forest.py. Usage: node render_layout.mjs > layout.json
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const L = await import(pathToFileURL(path.join(here, '..', '..', '..', 'shared', 'level.js')).href);
const out = {};
for (const [k, v] of Object.entries(L)) if (typeof v !== 'function') out[k] = v;
console.log(JSON.stringify(out));
