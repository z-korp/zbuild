// Before/after boards: one PNG per object in assets-incoming/boards/, plus overview.png and lineup.png.
// Usage: node tools/asset-pipeline/boards.mjs   (after normalize.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { renderSpec } from './render.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const incoming = path.resolve(here, '../../assets-incoming');
const sel = JSON.parse(fs.readFileSync(path.join(here, 'selection.json'), 'utf8'));
const out = path.join(incoming, 'boards');
const glb = (id) => path.join(incoming, 'glb', `${id}.glb`);

const items = [
  ...sel.items.map((it) => ({ id: it.id, label: `${it.label}${it.decor ? ' (décor, nouveau)' : ''}`, before: it.decor || it.before === 'none' ? null : it.before, after: [glb(it.id)], caption: 'après — CC0 normalisé, rendu toon' })),
  ...sel.missing.map((m) => ({ id: m.id, label: `${m.label} — à modéliser`, before: m.before, brief: `${m.id}` })),
];
await renderSpec({ size: 340, width: 1900, items }, { cellsDir: out });
await renderSpec({ size: 220, width: 1900, title: 'Alchimie aveugle — assets CC0 : avant / après', items }, { grid: path.join(out, 'overview.png') });

// Normalised assets side by side at true scale (metres), small props and furniture apart
const small = ['ladle', 'potion_flask', 'potion_flask_alt', 'ing_moondust', 'ing_bluecap', 'ing_blacksalt', 'ing_emberroot', 'decor_book', 'decor_grimoire_open', 'decor_candles', 'decor_lantern', 'decor_skull', 'decor_scroll'];
const big = ['cauldron', 'pedestal', 'fire_pit', 'sign_post', 'decor_bookcase', 'decor_table', 'decor_barrel', 'decor_chest', 'decor_crate', 'decor_banner'];
await renderSpec(
  {
    size: 900,
    width: 1900,
    items: [
      { id: 'lineup_props', label: 'Échelle commune — petits objets (ingrédients, fioles, louche)', after: small.map(glb), caption: 'même échelle', view: [0.25, 0.45, 1] },
      { id: 'lineup_furniture', label: 'Échelle commune — mobilier et gros objets', after: big.map(glb), caption: 'même échelle', view: [0.25, 0.45, 1] },
    ],
  },
  { cellsDir: out }
);
console.log('boards in', out);
