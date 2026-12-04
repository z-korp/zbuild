import * as THREE from 'three/webgpu';

// The player's notebook, written by hand on the pages of the POV grimoire (apprenti_fp.glb:
// Grimoire_PageL / PageR / PageFlip / PageFlipBack). Each page is a 560 x 800 canvas
// (the page quads are 16.4 x 23.4 cm). Page 0 is the title page; the tried recipes follow,
// a few per page, newest last, the way a notebook fills up.

const W = 560;
const H = 800;
const PER_PAGE = 3;
const INK = '#3b2414';
const HAND = '"Bradley Hand", "Segoe Print", "Noteworthy", "Comic Sans MS", cursive';

export class GrimoirePages {
  constructor() {
    this.pages = []; // CanvasTexture per page index
    this.title = 'My grimoire';
    this.entries = [];
    this.ingredients = new Map();
  }

  /** Number of pages with content (at least the title page and one blank facing page). */
  get count() {
    return Math.max(2, 1 + Math.ceil(this.entries.length / PER_PAGE));
  }

  /** Spreads: pages (2s, 2s + 1). */
  get spreads() {
    return Math.ceil(this.count / 2);
  }

  /** Texture of page `i` (blank beyond the content), redrawn on demand. */
  texture(i) {
    if (!this.pages[i]) {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = false; // as glTF textures: v runs top to bottom in the page UVs
      texture.anisotropy = 4;
      this.pages[i] = texture;
      this.draw(i);
    }
    return this.pages[i];
  }

  /**
   * New notebook content.
   * @param {{ recipe: string[], effects: string[], pending: number }[]} entries oldest first
   * @param {Map<string, { name: string, color: string }>} ingredients
   */
  update(entries, ingredients) {
    this.entries = entries;
    this.ingredients = ingredients;
    this.pages.forEach((_, i) => this.draw(i));
  }

  draw(i) {
    const texture = this.pages[i];
    if (!texture) return;
    const ctx = texture.image.getContext('2d');
    // Paper: warm cream with a faint vignette and ruled lines
    ctx.fillStyle = '#f6edd5';
    ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, H / 2, W * 0.3, W / 2, H / 2, W * 0.85);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(120,80,30,0.18)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(120, 90, 60, 0.24)';
    ctx.lineWidth = 3;
    ctx.strokeRect(24, 24, W - 48, H - 48);
    ctx.strokeStyle = 'rgba(120, 90, 60, 0.16)';
    ctx.lineWidth = 2;
    for (let y = 150; y < H - 56; y += 46) {
      ctx.beginPath();
      ctx.moveTo(40, y);
      ctx.lineTo(W - 40, y);
      ctx.stroke();
    }
    ctx.fillStyle = INK;
    ctx.textBaseline = 'alphabetic';
    if (i === 0) this.drawTitle(ctx);
    else this.drawEntries(ctx, this.entries.slice((i - 1) * PER_PAGE, i * PER_PAGE), (i - 1) * PER_PAGE);
    ctx.font = `28px ${HAND}`;
    ctx.fillStyle = 'rgba(59, 36, 20, 0.6)';
    ctx.textAlign = 'center';
    ctx.fillText(`~ ${i + 1} ~`, W / 2, H - 28);
    ctx.textAlign = 'left';
    texture.needsUpdate = true;
  }

  drawTitle(ctx) {
    ctx.textAlign = 'center';
    ctx.font = `bold 56px ${HAND}`;
    ctx.fillText(this.title, W / 2, 110);
    // Small decorative alchemy divider under title
    ctx.strokeStyle = 'rgba(90, 56, 28, 0.45)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(110, 134);
    ctx.lineTo(W / 2 - 22, 134);
    ctx.moveTo(W / 2 + 22, 134);
    ctx.lineTo(W - 110, 134);
    ctx.stroke();
    ctx.font = `26px ${HAND}`;
    ctx.fillText('✦', W / 2, 143);
    ctx.font = `34px ${HAND}`;
    const lines = [
      'Every ingredient hides',
      'its own powers.',
      '',
      'Put 2 or 3 in the cauldron,',
      'stir [R], then drink',
      'and write down what happens.',
      '',
      'Only I know what went',
      'into my potions.',
    ];
    lines.forEach((line, k) => ctx.fillText(line, W / 2, 200 + k * 48));
    if (!this.entries.length) {
      ctx.font = `italic 30px ${HAND}`;
      ctx.fillText('No recipe tried yet...', W / 2, 660);
    }
    ctx.textAlign = 'left';
  }

  drawEntries(ctx, entries, first) {
    let y = 92;
    entries.forEach((e, k) => {
      ctx.font = `bold 40px ${HAND}`;
      ctx.fillStyle = INK;
      ctx.fillText(`${first + k + 1}.`, 30, y);
      // Ingredients, each in its own ink colour
      let x = 86;
      e.recipe.forEach((id, n) => {
        const ing = this.ingredients.get(id);
        ctx.font = `bold 40px ${HAND}`;
        if (n) {
          ctx.fillStyle = INK;
          ctx.fillText('+ ', x, y);
          x += ctx.measureText('+ ').width;
        }
        const name = ing?.name ?? id;
        if (x + ctx.measureText(name).width > W - 30) {
          y += 48;
          x = 86;
        }
        ctx.fillStyle = darken(ing?.color ?? '#555');
        ctx.fillText(name, x, y);
        x += ctx.measureText(`${name} `).width;
      });
      y += 50;
      ctx.font = `36px ${HAND}`;
      for (const fx of e.effects) {
        ctx.fillStyle = fx === 'EXPLOSION' ? '#a32b12' : INK;
        y = wrap(ctx, fx === 'EXPLOSION' ? 'BOOM! it exploded' : `→ ${fx}`, 96, y, W - 120, 44);
      }
      if (e.pending) {
        ctx.fillStyle = 'rgba(59, 36, 20, 0.65)';
        ctx.font = `italic 32px ${HAND}`;
        y = wrap(ctx, `${e.pending} potion${e.pending > 1 ? 's' : ''} not drunk yet`, 96, y, W - 120, 42);
      }
      y += 26;
    });
  }
}

/** Ingredient colours darkened enough to read crisply as ink on cream paper. */
function darken(hex) {
  const c = new THREE.Color(hex);
  const hsl = {};
  c.getHSL(hsl);
  // Yellow / bright-green hues look much lighter perceptually on cream parchment: darken further
  const brightHue = hsl.h > 0.09 && hsl.h < 0.42;
  const maxL = brightHue ? 0.24 : 0.3;
  c.setHSL(hsl.h, Math.min(1, hsl.s + 0.12), Math.min(hsl.l, maxL));
  return `#${c.getHexString()}`;
}

/** Word-wrapped text; returns the next line's baseline. */
function wrap(ctx, text, x, y, width, lineHeight) {
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) {
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = word;
    } else line = next;
  }
  if (line) ctx.fillText(line, x, y);
  return y + lineHeight;
}
