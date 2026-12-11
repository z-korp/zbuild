import * as THREE from 'three/webgpu';
import { trackImage } from './ui/boot.js';

// Richly illustrated manuscript renderer for the POV Grimoire (apprenti_fp.glb:
// Grimoire_PageL / PageR / PageFlip / PageFlipBack).
//
// Each page renders to a high-DPI 896x1280 color CanvasTexture AND a matching 448x640
// arcane emissive glow CanvasTexture (used by the WebGPU TSL page shader in viewmodel.js
// to illuminate encrypted cipher runes, restored portal stones, wax seals, and potions).
//
// Layout (minimum 6 pages / 3 spreads):
//   Spread 0 (Pages 0-1): Frontispiece & Cryptographic Seal  |  The Three Portal Stones (Quest Clues)
//   Spread 1 (Pages 2-3): Herbarium · West Woods (4 reagents) |  Herbarium · East Woods (4 reagents)
//   Spread 2+ (Pages 4+): Apprentice's Brewing Notes (3 recipes per page, expanding automatically)

const W = 896;
const H = 1280;
const GW = 448;
const GH = 640;
const PER_PAGE = 3;
const NOTES_START_PAGE = 4;

const INK = '#1e1007';
const INK_SOFT = '#452a16';
const INK_MUTED = 'rgba(48, 28, 14, 0.78)';
const INK_CRIMSON = '#8f1712';
const INK_GOLD = '#7a4f0a';
const INK_VIOLET = '#3d1570';
const INK_TEAL = '#0d5248';

const FONT_TITLE = '"Cinzel Decorative", "Palatino Linotype", Georgia, serif';
const FONT_SERIF = '"EB Garamond", Georgia, "Times New Roman", serif';
const FONT_HAND = '"Kalam", "Bradley Hand", "Segoe Print", "Noteworthy", cursive';

const ASSET_URLS = {
  parchment: '/textures/grimoire/parchment_base.webp',
  cauldron: '/textures/grimoire/cauldron_sketch.webp',
  portal: '/textures/grimoire/portal_sketch.webp',
  ing_bluecap: '/textures/grimoire/ing_bluecap.webp',
  ing_crimsonroot: '/textures/grimoire/ing_crimsonroot.webp',
  ing_marshfrog: '/textures/grimoire/ing_marshfrog.webp',
  ing_moonfin: '/textures/grimoire/ing_moonfin.webp',
  ing_amethyst: '/textures/grimoire/ing_amethyst.webp',
  ing_skullcandle: '/textures/grimoire/ing_skullcandle.webp',
  ing_grovehoney: '/textures/grimoire/ing_grovehoney.webp',
  ing_pumpkin: '/textures/grimoire/ing_pumpkin.webp',
};

const HERBARIUM_SECTIONS = [
  // Page 2 (Left): West Woods
  [
    {
      zone: 'Mossy Undergrowth · NW',
      ids: ['bluecap', 'crimsonroot'],
    },
    {
      zone: 'Moonlit Marsh · SW',
      ids: ['marshfrog', 'moonfin'],
    },
  ],
  // Page 3 (Right): East Woods
  [
    {
      zone: 'Moonlit Crag · NE',
      ids: ['amethyst', 'skullcandle'],
    },
    {
      zone: 'Ancient Oak Grove · SE',
      ids: ['grovehoney', 'pumpkin'],
    },
  ],
];

const DEFAULT_REAGENTS = {
  bluecap: { id: 'bluecap', name: 'Bluecap', color: '#2d9cff' },
  crimsonroot: { id: 'crimsonroot', name: 'Crimson Root', color: '#e63962' },
  marshfrog: { id: 'marshfrog', name: 'Marsh Frog', color: '#52d65c' },
  moonfin: { id: 'moonfin', name: 'Moonfin Fish', color: '#4ce4eb' },
  amethyst: { id: 'amethyst', name: 'Amethyst Shard', color: '#a45eff' },
  skullcandle: { id: 'skullcandle', name: 'Skull Candle', color: '#f5d878' },
  grovehoney: { id: 'grovehoney', name: 'Grove Honey', color: '#ffb428' },
  pumpkin: { id: 'pumpkin', name: 'Forest Pumpkin', color: '#ff7024' },
};

/** Public portal stone landmarks (matching shared/level.js & portal-quest 3D stone models; never leaks locks). */
const PORTAL_STONES_INFO = [
  {
    id: 0,
    spot: 'island',
    title: 'Acid Island',
    dir: 'WEST',
    clue: '4.7 m beyond the bubbling acid rim',
    color: '#4ea8e8',
    glow: '#5cd6ff',
    rune: 'triangle',
    cipher: 'ᚠᚺᛉ ᛟᛞᚱ',
  },
  {
    id: 1,
    spot: 'ledge',
    title: 'Sheer Ledge',
    dir: 'EAST',
    clue: 'Atop the sheer 1.6 m forest crag',
    color: '#7cc636',
    glow: '#9dff55',
    rune: 'arrow',
    cipher: 'ᛏᛇᛒ ᚦᚨᛉ',
  },
  {
    id: 2,
    spot: 'burrow',
    title: 'Narrow Burrow',
    dir: 'SOUTH',
    clue: 'Inside the low 1.0 m stone tunnel',
    color: '#d94898',
    glow: '#ff66cc',
    rune: 'z',
    cipher: 'ᛉᚨᛗ ᚲᚢᛟ',
  },
];

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI'];

/** Deterministic pseudo-random generator per page so stains/splatters stay stable across redraws. */
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shared singleton image loader (no-op in headless Node tests). */
const loadedImages = new Map();
const imageListeners = new Set();
let imagesStarted = false;

function ensureImagesLoading() {
  if (imagesStarted || typeof Image === 'undefined') return;
  imagesStarted = true;
  for (const [key, url] of Object.entries(ASSET_URLS)) {
    const img = new Image();
    img.decoding = 'async';
    trackImage(img, url);
    img.onload = () => {
      loadedImages.set(key, img);
      for (const cb of imageListeners) cb();
    };
    img.src = url;
  }
}

export class GrimoirePages {
  constructor() {
    this.pages = []; // color CanvasTexture per page index
    this.glows = []; // emissive CanvasTexture per page index
    this.title = "Mushy's Grimoire";
    this.entries = [];
    this.ingredients = new Map(Object.entries(DEFAULT_REAGENTS));
    this.commitment = null;
    this.quest = {
      stones: PORTAL_STONES_INFO.map((s) => ({ id: s.id, at: 'home', holder: null })),
      sockets: [null, null, null],
      portalOpen: false,
      lockedAttempts: {}, // spotId -> count of failed unlock tries
    };
    this._redrawScheduled = false;

    this._onAssetsReady = () => this._scheduleRedraw();
    imageListeners.add(this._onAssetsReady);
    ensureImagesLoading();

    // Redraw once bundled calligraphic/handwritten web fonts finish loading
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => this._scheduleRedraw());
    }
  }

  /** Number of pages with content (at least 6: Quest, Herbarium, and first Brewing Notes spread). */
  get count() {
    const notesPages = Math.max(2, Math.ceil(this.entries.length / PER_PAGE));
    return NOTES_START_PAGE + notesPages;
  }

  /** Number of two-page spreads: pages (2s, 2s + 1). */
  get spreads() {
    return Math.ceil(this.count / 2);
  }

  /** Preferred spread index for a quick tab ('quest' | 'herbarium' | 'notes'). */
  spreadForSection(section) {
    if (section === 'quest') return 0;
    if (section === 'herbarium') return 1;
    // 'notes': jump to the latest brewing notes spread
    return Math.max(2, this.spreads - 1);
  }

  /** Set the cryptographic commitment seal published at game start. */
  setCommitment(hex) {
    if (this.commitment === hex) return;
    this.commitment = hex;
    this.redrawPage(0);
  }

  /** Update public portal stone quest progress (never reads or exposes secret locks). */
  setQuestState(next = {}) {
    let changed = false;
    if (next.stones) {
      const sig = JSON.stringify(next.stones.map((s) => [s.id, s.at, s.holder]));
      if (sig !== this._stonesSig) {
        this._stonesSig = sig;
        this.quest.stones = next.stones;
        changed = true;
      }
    }
    if (next.sockets) {
      const sig = JSON.stringify(next.sockets);
      if (sig !== this._socketsSig) {
        this._socketsSig = sig;
        this.quest.sockets = next.sockets;
        changed = true;
      }
    }
    if (typeof next.portalOpen === 'boolean' && next.portalOpen !== this.quest.portalOpen) {
      this.quest.portalOpen = next.portalOpen;
      changed = true;
    }
    if (next.lockedSpot) {
      this.quest.lockedAttempts[next.lockedSpot] = (this.quest.lockedAttempts[next.lockedSpot] ?? 0) + 1;
      changed = true;
    }
    if (next.resetLocks) {
      this.quest.lockedAttempts = {};
      changed = true;
    }
    if (changed) {
      this.redrawPage(0);
      this.redrawPage(1);
    }
  }

  /** Record a failed attempt to take a locked stone so a red margin note appears on Page 2. */
  noteLockedAttempt(spotId) {
    if (!spotId) return;
    this.setQuestState({ lockedSpot: spotId });
  }

  /** Color CanvasTexture of page `i`, created and drawn on demand. */
  texture(i) {
    this._ensurePage(i);
    return this.pages[i];
  }

  /** Emissive arcane glow CanvasTexture of page `i`, paired with `texture(i)`. */
  glowTexture(i) {
    this._ensurePage(i);
    return this.glows[i];
  }

  _ensurePage(i) {
    if (this.pages[i]) return;
    if (typeof document === 'undefined') {
      this.pages[i] = new THREE.Texture();
      this.glows[i] = new THREE.Texture();
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = false; // glTF page UVs run top to bottom
    texture.anisotropy = 8;
    texture.generateMipmaps = true;
    this.pages[i] = texture;

    const gCanvas = document.createElement('canvas');
    gCanvas.width = GW;
    gCanvas.height = GH;
    const gTexture = new THREE.CanvasTexture(gCanvas);
    gTexture.colorSpace = THREE.SRGBColorSpace;
    gTexture.flipY = false;
    gTexture.anisotropy = 4;
    this.glows[i] = gTexture;

    this.draw(i);
  }

  /**
   * Update notebook content from src/notebook.js.
   * @param {{ recipe: string[], effects: string[], pending: number }[]} entries oldest first
   * @param {Map<string, { name: string, color: string }>} ingredients
   */
  update(entries, ingredients) {
    this.entries = entries ?? [];
    if (ingredients?.size) this.ingredients = ingredients;
    this.redrawAll();
  }

  redrawPage(i) {
    if (this.pages[i]) this.draw(i);
  }

  redrawAll() {
    for (let i = 0; i < this.pages.length; i++) {
      if (this.pages[i]) this.draw(i);
    }
  }

  _scheduleRedraw() {
    if (this._redrawScheduled || typeof requestAnimationFrame === 'undefined') return;
    this._redrawScheduled = true;
    requestAnimationFrame(() => {
      this._redrawScheduled = false;
      this.redrawAll();
    });
  }

  /**
   * Deduce purely player-observed notes for one ingredient from the player's own brewing log.
   * Never touches or exposes any server secret.
   */
  deduceIngredientNotes(id) {
    let brews = 0;
    let exploded = 0;
    let pending = 0;
    const seenTags = new Set();
    for (const e of this.entries) {
      if (!e.recipe.includes(id)) continue;
      brews += 1;
      if (e.pending) pending += e.pending;
      for (const fx of e.effects) {
        if (fx === 'EXPLOSION') {
          exploded += 1;
          continue;
        }
        if (/giant/i.test(fx)) seenTags.add('giant');
        if (/small/i.test(fx)) seenTags.add('tiny');
        if (/gravity ×0\./i.test(fx)) seenTags.add('low-grav');
        if (/gravity ×[12]/i.test(fx)) seenTags.add('heavy');
        if (/speed ×[12]/i.test(fx)) seenTags.add('swift');
        if (/speed ×0\./i.test(fx)) seenTags.add('slow');
        if (/no effect/i.test(fx)) seenTags.add('inert');
      }
    }
    return { brews, exploded, pending, tags: [...seenTags] };
  }

  /** Render page `i` into both its color canvas and its arcane glow canvas. */
  draw(i) {
    const texture = this.pages[i];
    const glowTex = this.glows[i];
    if (!texture?.image?.getContext) return;
    const ctx = texture.image.getContext('2d');
    const gctx = glowTex.image.getContext('2d');
    const isLeft = i % 2 === 0;
    const rng = mulberry32(0x9e3779b9 ^ ((i + 1) * 2654435761));

    // Clear glow canvas to pure black (non-emissive)
    gctx.save();
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.fillStyle = '#000000';
    gctx.fillRect(0, 0, GW, GH);
    gctx.scale(GW / W, GH / H);

    // 1. Aged parchment base + procedural organic weathering, stains, and spine shadow
    this._drawParchmentBase(ctx, i, isLeft, rng);

    // 2. Content safe frame (extra breathing room near the central book spine)
    const x0 = isLeft ? 58 : 76;
    const x1 = isLeft ? W - 76 : W - 58;
    const cx = (x0 + x1) / 2;

    // 3. Ornate sepia & antique-gold corner filigree frame + outer section bookmark tab
    this._drawPageFrame(ctx, x0, x1, i, isLeft);

    // 4. Page-specific illustrated content
    ctx.textBaseline = 'alphabetic';
    if (i === 0) {
      this._drawFrontispiece(ctx, gctx, x0, x1, cx);
    } else if (i === 1) {
      this._drawPortalQuest(ctx, gctx, x0, x1, cx);
    } else if (i === 2 || i === 3) {
      this._drawHerbarium(ctx, gctx, x0, x1, cx, i - 2);
    } else {
      const noteIdx = i - NOTES_START_PAGE;
      const slice = this.entries.slice(noteIdx * PER_PAGE, (noteIdx + 1) * PER_PAGE);
      this._drawBrewingNotes(ctx, gctx, x0, x1, cx, slice, noteIdx * PER_PAGE, noteIdx);
    }

    // 5. Folio number & subtle section indicator at footer
    this._drawFooter(ctx, i, cx);

    gctx.restore();
    texture.needsUpdate = true;
    glowTex.needsUpdate = true;
  }

  // ==================== PARCHMENT & ORNAMENTATION ====================

  _drawParchmentBase(ctx, i, isLeft, rng) {
    const img = loadedImages.get('parchment');
    if (img) {
      ctx.save();
      if (!isLeft) {
        // Mirror horizontally for right pages so aging feels natural across the gutter
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(img, 0, 0, W, H);
      ctx.restore();
      // Gentle warm antique vellum tint (keeps parchment rich & dark ink high-contrast)
      ctx.fillStyle = 'rgba(218, 190, 138, 0.14)';
      ctx.fillRect(0, 0, W, H);
    } else {
      // Procedural warm parchment fallback (used before webp loads or in headless environments)
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#ead8ae');
      bg.addColorStop(0.5, '#f2e3bc');
      bg.addColorStop(1, '#dfc692');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
    }

    // Soft organic tea / potion ring stains (deterministic per page, subtle so text stays crisp)
    const ringCount = i === 0 ? 2 : 1 + Math.floor(rng() * 2);
    for (let r = 0; r < ringCount; r++) {
      const rx = 120 + rng() * (W - 240);
      const ry = 160 + rng() * (H - 300);
      const rad = 52 + rng() * 68;
      ctx.save();
      ctx.strokeStyle = `rgba(116, 72, 32, ${0.06 + rng() * 0.05})`;
      ctx.lineWidth = 4 + rng() * 6;
      ctx.beginPath();
      ctx.arc(rx, ry, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = `rgba(130, 86, 36, ${0.025 + rng() * 0.02})`;
      ctx.fill();
      ctx.restore();
    }

    // Tiny sepia ink splatters & age foxing dots near corners
    for (let s = 0; s < 18; s++) {
      const edgeBias = rng() < 0.7;
      const sx = edgeBias ? (rng() < 0.5 ? rng() * 140 : W - rng() * 140) : rng() * W;
      const sy = edgeBias ? (rng() < 0.5 ? rng() * 180 : H - rng() * 180) : rng() * H;
      const sr = 1 + rng() * 3.5;
      ctx.fillStyle = `rgba(72, 42, 20, ${0.07 + rng() * 0.14})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Warm darkened outer vignette + deeper binding gutter shadow along the spine side
    const vig = ctx.createRadialGradient(W * 0.5, H * 0.48, W * 0.34, W * 0.5, H * 0.5, W * 0.92);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(92, 54, 18, 0.24)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);

    const gutterGrad = isLeft
      ? ctx.createLinearGradient(W - 95, 0, W, 0)
      : ctx.createLinearGradient(95, 0, 0, 0);
    gutterGrad.addColorStop(0, 'rgba(54, 30, 12, 0)');
    gutterGrad.addColorStop(0.65, 'rgba(54, 30, 12, 0.14)');
    gutterGrad.addColorStop(1, 'rgba(38, 19, 8, 0.42)');
    ctx.fillStyle = gutterGrad;
    ctx.fillRect(isLeft ? W - 95 : 0, 0, 95, H);
  }

  _drawPageFrame(ctx, x0, x1, i, isLeft) {
    const y0 = 40;
    const y1 = H - 56;
    ctx.save();

    // Double hairline sepia/gold frame
    ctx.strokeStyle = 'rgba(104, 66, 30, 0.42)';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(x0 - 14, y0, x1 - x0 + 28, y1 - y0);
    ctx.strokeStyle = 'rgba(154, 108, 42, 0.32)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x0 - 8, y0 + 6, x1 - x0 + 16, y1 - y0 - 12);

    // Ornate hand-drawn corner flourishes
    const corners = [
      [x0 - 14, y0, 1, 1],
      [x1 + 14, y0, -1, 1],
      [x0 - 14, y1, 1, -1],
      [x1 + 14, y1, -1, -1],
    ];
    ctx.strokeStyle = 'rgba(110, 68, 28, 0.65)';
    ctx.fillStyle = 'rgba(148, 98, 34, 0.55)';
    ctx.lineWidth = 2.4;
    for (const [cx, cy, sx, sy] of corners) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sx, sy);
      ctx.beginPath();
      ctx.moveTo(4, 34);
      ctx.quadraticCurveTo(4, 4, 34, 4);
      ctx.moveTo(10, 26);
      ctx.quadraticCurveTo(10, 10, 26, 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(15, 15, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Subtle colored ribbon bookmark tab along outer edge indicating current chapter
    const tabIndex = i < 2 ? 0 : i < 4 ? 1 : 2;
    const tabColors = ['#7c2e48', '#256058', '#6b4298'];
    const tabLabels = ['I', 'II', 'III'];
    const tabY = 175 + tabIndex * 110;
    const tabX = isLeft ? 0 : W - 28;
    ctx.fillStyle = tabColors[tabIndex];
    ctx.globalAlpha = 0.82;
    ctx.beginPath();
    if (isLeft) {
      ctx.roundRect(0, tabY, 28, 76, [0, 8, 8, 0]);
    } else {
      ctx.roundRect(tabX, tabY, 28, 76, [8, 0, 0, 8]);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#f6e8c8';
    ctx.font = `700 20px ${FONT_TITLE}`;
    ctx.textAlign = 'center';
    ctx.fillText(tabLabels[tabIndex], tabX + 14, tabY + 45);
    ctx.restore();
  }

  _drawFooter(ctx, i, cx) {
    const label =
      i === 0 ? 'SEAL & CREED'
      : i === 1 ? 'PORTAL QUEST'
      : i === 2 ? 'HERBARIUM · WEST'
      : i === 3 ? 'HERBARIUM · EAST'
      : 'BREWING NOTES';
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(72, 44, 22, 0.65)';
    ctx.font = `600 22px ${FONT_SERIF}`;
    ctx.fillText(`✦  ${i + 1} · ${label}  ✦`, cx, H - 22);
    ctx.restore();
  }

  // ==================== PAGE 0: FRONTISPIECE & SEAL ====================

  _drawFrontispiece(ctx, gctx, x0, x1, cx) {
    const innerW = x1 - x0;

    // Illuminated calligraphic title (auto-fits long player names)
    ctx.save();
    ctx.textAlign = 'center';
    let fontSize = 52;
    ctx.font = `700 ${fontSize}px ${FONT_TITLE}`;
    while (fontSize > 32 && ctx.measureText(this.title).width > innerW - 36) {
      fontSize -= 2;
      ctx.font = `700 ${fontSize}px ${FONT_TITLE}`;
    }
    // Subtle gold drop shadow for illuminated manuscript feel
    ctx.fillStyle = 'rgba(182, 132, 48, 0.45)';
    ctx.fillText(this.title, cx + 2, 122);
    ctx.fillStyle = INK;
    ctx.fillText(this.title, cx, 120);

    // Ornate crescent divider beneath title
    this._drawDivider(ctx, cx, 148, innerW * 0.72);
    ctx.restore();

    // Central bubbling cauldron illustration (multiply-blended ink & watercolor richness)
    const cauldronImg = loadedImages.get('cauldron');
    const cSize = 320;
    const cX = cx - cSize / 2;
    const cY = 166;
    if (cauldronImg) {
      ctx.save();
      ctx.drawImage(cauldronImg, cX, cY, cSize, cSize);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.55;
      ctx.drawImage(cauldronImg, cX, cY, cSize, cSize);
      ctx.restore();
    } else {
      this._drawFallbackCauldron(ctx, cx, cY + cSize * 0.56);
    }

    // Subtle warm brew steam & fire ember glow in glowMap (soft, never washes out cauldron ink!)
    const emberGlow = gctx.createRadialGradient(cx, cY + cSize * 0.84, 4, cx, cY + cSize * 0.84, 52);
    emberGlow.addColorStop(0, 'rgba(255, 160, 60, 0.42)');
    emberGlow.addColorStop(1, 'rgba(0,0,0,0)');
    gctx.fillStyle = emberGlow;
    gctx.fillRect(cx - 60, cY + cSize * 0.64, 120, 100);

    // Hand-inked Apprentice Guide
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = `italic 600 28px ${FONT_SERIF}`;
    ctx.fillStyle = INK_SOFT;
    ctx.fillText('“Every forest reagent hides its secret power.”', cx, 526);

    const steps = [
      ['I.', 'Forage 2 or 3 reagents in the Night Forest'],
      ['II.', 'Toss in the cauldron & stir [R] to brew'],
      ['III.', 'Drink to unveil — or toss [G] at an ally!'],
    ];
    let sy = 588;
    ctx.textAlign = 'left';
    for (const [num, line] of steps) {
      ctx.font = `700 30px ${FONT_TITLE}`;
      ctx.fillStyle = INK_CRIMSON;
      ctx.fillText(num, x0 + 26, sy);
      ctx.font = `400 31px ${FONT_HAND}`;
      ctx.fillStyle = INK;
      ctx.fillText(line, x0 + 86, sy);
      sy += 62;
    }

    // Confidentiality note box
    ctx.fillStyle = 'rgba(88, 44, 134, 0.08)';
    ctx.strokeStyle = 'rgba(98, 52, 146, 0.34)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x0 + 20, 760, innerW - 40, 108, 12);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = `700 27px ${FONT_HAND}`;
    ctx.fillStyle = INK_VIOLET;
    ctx.fillText('✦  Private Alchemist Ledger  ✦', cx, 804);
    ctx.font = `italic 500 25px ${FONT_SERIF}`;
    ctx.fillStyle = INK_SOFT;
    ctx.fillText('Only you know what went into your flasks.', cx, 844);
    ctx.restore();

    // Bottom Cryptographic Seal & Progress + Glossy Violet-Crimson Wax Seal
    const sealY = 918;
    const placedCount = (this.quest.sockets ?? []).filter((s) => s !== null).length;
    const drunkCount = this.entries.filter((e) => e.effects.length > 0).length;
    const pendingCount = this.entries.reduce((acc, e) => acc + (e.pending || 0), 0);

    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = `700 24px ${FONT_TITLE}`;
    ctx.fillStyle = INK;
    ctx.fillText('GRIMOIRE CIPHER', x0 + 24, sealY + 34);

    const shortSeal = this.commitment ? `${this.commitment.slice(0, 14)}…` : 'sealing…';
    ctx.font = `700 24px ui-monospace, Menlo, monospace`;
    ctx.fillStyle = INK_VIOLET;
    ctx.fillText(shortSeal, x0 + 24, sealY + 72);

    ctx.font = `italic 500 23px ${FONT_SERIF}`;
    ctx.fillStyle = INK_MUTED;
    ctx.fillText('Locked before nightfall · Verified at dawn', x0 + 24, sealY + 106);

    ctx.font = `700 28px ${FONT_HAND}`;
    ctx.fillStyle = INK;
    ctx.fillText(`Portal Stones: ${placedCount} / 3`, x0 + 24, sealY + 162);
    ctx.fillText(`Formulas Noted: ${this.entries.length} (${drunkCount} unveiled)`, x0 + 24, sealY + 204);
    if (pendingCount > 0) {
      ctx.fillStyle = INK_VIOLET;
      ctx.font = `italic 600 24px ${FONT_HAND}`;
      ctx.fillText(`+ ${pendingCount} sealed flask${pendingCount > 1 ? 's' : ''} undrunk`, x0 + 24, sealY + 240);
    }
    ctx.restore();

    // Embossed crimson-plum Wax Seal on bottom-right
    this._drawWaxSeal(ctx, gctx, x1 - 118, sealY + 118, 86, 'SEALED');
  }

  // ==================== PAGE 1: THE THREE PORTAL STONES ====================

  _drawPortalQuest(ctx, gctx, x0, x1, cx) {
    const innerW = x1 - x0;
    const placedCount = (this.quest.sockets ?? []).filter((s) => s !== null).length;

    // Header
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = `700 40px ${FONT_TITLE}`;
    ctx.fillStyle = INK;
    ctx.fillText('The Stone Portal', cx, 108);
    ctx.font = `italic 600 26px ${FONT_SERIF}`;
    ctx.fillStyle = this.quest.portalOpen ? INK_TEAL : INK_SOFT;
    ctx.fillText(
      this.quest.portalOpen
        ? 'The gate stands open — flee into the light!'
        : `Three missing rune stones (${placedCount}/3 restored)`,
      cx,
      142
    );
    ctx.restore();

    // Portal sketch illustration (extra multiply pass deepens hand-drawn ink lines)
    const portalImg = loadedImages.get('portal');
    const pSize = 278;
    const pX = cx - pSize / 2;
    const pY = 158;
    if (portalImg) {
      ctx.save();
      ctx.drawImage(portalImg, pX, pY, pSize, pSize);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.5;
      ctx.drawImage(portalImg, pX, pY, pSize, pSize);
      ctx.restore();
    } else {
      this._drawFallbackPortal(ctx, cx, pY + pSize * 0.5);
    }

    // Subtle etched portal glow (only bright inside archway when portal is open!)
    const pGlow = gctx.createRadialGradient(cx, pY + pSize * 0.48, 8, cx, pY + pSize * 0.48, pSize * 0.38);
    if (this.quest.portalOpen) {
      pGlow.addColorStop(0, 'rgba(110, 240, 255, 0.8)');
      pGlow.addColorStop(0.55, 'rgba(120, 82, 245, 0.42)');
      pGlow.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      pGlow.addColorStop(0, 'rgba(72, 170, 245, 0.16)');
      pGlow.addColorStop(0.6, 'rgba(98, 72, 215, 0.08)');
      pGlow.addColorStop(1, 'rgba(0,0,0,0)');
    }
    gctx.fillStyle = pGlow;
    gctx.fillRect(pX, pY, pSize, pSize);

    // Three hand-inked Portal Stone clue cards
    let y = 456;
    const cardH = 204;
    const gap = 16;

    for (const info of PORTAL_STONES_INFO) {
      const live = this.quest.stones?.[info.id] ?? { at: 'home', holder: null };
      const isSocketed = live.at === 'socket' || this.quest.sockets?.[info.id] !== null;
      const isHeld = !isSocketed && live.at === 'held';
      const failedTries = this.quest.lockedAttempts?.[info.spot] ?? 0;

      // Soft parchment inset card
      ctx.save();
      ctx.fillStyle = isSocketed
        ? 'rgba(32, 124, 102, 0.10)'
        : isHeld
          ? 'rgba(182, 128, 34, 0.12)'
          : 'rgba(84, 52, 24, 0.06)';
      ctx.strokeStyle = isSocketed
        ? 'rgba(24, 118, 96, 0.52)'
        : 'rgba(104, 66, 30, 0.34)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x0 + 12, y, innerW - 24, cardH, 12);
      ctx.fill();
      ctx.stroke();

      // Left emblem: hand-drawn faceted rune stone matching the 3D portal-quest models
      this._drawRuneStoneIcon(ctx, gctx, x0 + 78, y + 88, info, isSocketed || isHeld);

      // Direction pill under stone icon
      ctx.fillStyle = 'rgba(54, 34, 18, 0.78)';
      ctx.beginPath();
      ctx.roundRect(x0 + 36, y + 150, 84, 30, 6);
      ctx.fill();
      ctx.fillStyle = '#f5e7c4';
      ctx.font = `700 18px ${FONT_SERIF}`;
      ctx.textAlign = 'center';
      ctx.fillText(info.dir, x0 + 78, y + 171);

      // Right text column
      const tx = x0 + 148;
      ctx.textAlign = 'left';
      ctx.font = `700 32px ${FONT_HAND}`;
      ctx.fillStyle = INK;
      ctx.fillText(info.title, tx, y + 48);

      ctx.font = `italic 500 25px ${FONT_SERIF}`;
      ctx.fillStyle = INK_SOFT;
      ctx.fillText(info.clue, tx, y + 84);

      // Confidentiality / live unlock state
      if (isSocketed) {
        ctx.fillStyle = INK_TEAL;
        ctx.font = `700 30px ${FONT_TITLE}`;
        ctx.fillText('✓  RESTORED', tx, y + 142);
        ctx.font = `italic 600 23px ${FONT_SERIF}`;
        ctx.fillStyle = '#0f4c44';
        ctx.fillText('Seated in its portal pedestal', tx, y + 176);

        // Subtle emerald glow over restored stamp (keeps dark teal text crisp!)
        gctx.fillStyle = 'rgba(55, 205, 165, 0.18)';
        gctx.fillRect(tx - 4, y + 114, 240, 36);
      } else if (isHeld) {
        ctx.fillStyle = INK_GOLD;
        ctx.font = `700 28px ${FONT_HAND}`;
        ctx.fillText('★ Stone in hand — set in portal!', tx, y + 142);
        ctx.font = `italic 500 22px ${FONT_SERIF}`;
        ctx.fillStyle = INK_SOFT;
        ctx.fillText('Match its rune on the standing stones', tx, y + 176);
      } else {
        // Sealed strip until the stone is taken: the brew that opens it is still unknown to the players
        this._drawSealedCipherBar(ctx, gctx, tx, y + 106, innerW - 186, 46, `SEALED BREW · ${info.cipher}`);
        if (failedTries > 0) {
          ctx.font = `700 23px ${FONT_HAND}`;
          ctx.fillStyle = INK_CRIMSON;
          ctx.fillText(`✗ Wouldn't budge! Needs another potion`, tx, y + 182);
        } else {
          ctx.font = `italic 500 22px ${FONT_SERIF}`;
          ctx.fillStyle = INK_MUTED;
          ctx.fillText('Required potion effect is encrypted', tx, y + 180);
        }
      }

      ctx.restore();
      y += cardH + gap;
    }

    // Midnight warning banner at bottom
    ctx.save();
    ctx.textAlign = 'center';
    this._drawDivider(ctx, cx, 1126, innerW * 0.6);
    ctx.font = `700 25px ${FONT_HAND}`;
    ctx.fillStyle = INK_CRIMSON;
    ctx.fillText('☽  Rebuild before 00:00 — the Devourer wakes at Midnight!  ☾', cx, 1168);
    ctx.font = `italic 500 22px ${FONT_SERIF}`;
    ctx.fillStyle = INK_MUTED;
    ctx.fillText('[LMB / RMB] turn pages · [1–3] jump chapters · [N] close', cx, 1200);
    ctx.restore();
  }

  // ==================== PAGES 2 & 3: HERBARIUM (8 REAGENTS) ====================

  _drawHerbarium(ctx, gctx, x0, x1, cx, sideIdx) {
    const innerW = x1 - x0;
    const sections = HERBARIUM_SECTIONS[sideIdx] ?? HERBARIUM_SECTIONS[0];

    // Header
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = `700 38px ${FONT_TITLE}`;
    ctx.fillStyle = INK;
    ctx.fillText(sideIdx === 0 ? 'Herbarium · West' : 'Herbarium · East', cx, 104);
    ctx.font = `italic 500 24px ${FONT_SERIF}`;
    ctx.fillStyle = INK_VIOLET;
    ctx.fillText('Reagent properties are sealed in cipher — brew to deduce', cx, 136);
    ctx.restore();

    const cardW = (innerW - 24) / 2;
    const cardH = 446;
    const rowY = [194, 706];

    sections.forEach((sec, sIdx) => {
      const topY = rowY[sIdx];

      // Zone heading
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `700 24px ${FONT_SERIF}`;
      ctx.fillStyle = INK_SOFT;
      ctx.fillText(`—  ${sec.zone}  —`, cx, topY - 14);
      ctx.restore();

      sec.ids.forEach((id, cIdx) => {
        const cardX = x0 + cIdx * (cardW + 24);
        const ing = this.ingredients.get(id) ?? DEFAULT_REAGENTS[id] ?? { id, name: id, color: '#666' };
        const obs = this.deduceIngredientNotes(id);

        ctx.save();
        // Delicate specimen frame
        ctx.fillStyle = 'rgba(255, 248, 228, 0.24)';
        ctx.strokeStyle = 'rgba(110, 72, 34, 0.32)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(cardX, topY, cardW, cardH, 12);
        ctx.fill();
        ctx.stroke();

        // Botanical watercolor spot illustration (subtle multiply pass gives crisp dip-pen contrast)
        const img = loadedImages.get(`ing_${id}`);
        const imgSize = 200;
        const ix = cardX + (cardW - imgSize) / 2;
        const iy = topY + 10;
        if (img) {
          ctx.drawImage(img, ix, iy, imgSize, imgSize);
          ctx.save();
          ctx.globalCompositeOperation = 'multiply';
          ctx.globalAlpha = 0.48;
          ctx.drawImage(img, ix, iy, imgSize, imgSize);
          ctx.restore();
        } else {
          this._drawFallbackIngredient(ctx, cardX + cardW / 2, iy + imgSize / 2, ing.color);
        }

        // Reagent Name
        ctx.textAlign = 'center';
        ctx.font = `700 30px ${FONT_HAND}`;
        ctx.fillStyle = darken(ing.color);
        ctx.fillText(ing.name, cardX + cardW / 2, topY + 236);

        // Small ink flourish underline
        ctx.strokeStyle = 'rgba(92, 56, 26, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cardX + 48, topY + 248);
        ctx.lineTo(cardX + cardW - 48, topY + 248);
        ctx.stroke();

        // Confidential / Sealed 4-property cipher strip (Size, Gravity, Speed, Instability)
        const propGlyphs = ['Sz', 'Gr', 'Sp', 'In'];
        const runes = ['ᚠ', 'ᚺ', 'ᛉ', 'ᛟ', 'ᛏ', 'ᛒ', 'ᚲ', 'ᛞ'];
        const stripX = cardX + 16;
        const stripW = cardW - 32;
        const stripY = topY + 264;
        this._drawSealedCipherBar(
          ctx,
          gctx,
          stripX,
          stripY,
          stripW,
          72,
          propGlyphs.map((p, k) => `${p}:${runes[(id.charCodeAt(0) + k * 3) % runes.length]}`).join('  '),
          true
        );

        // Live Apprentice Observation (derived strictly from player's own drunk potions!)
        const noteY = topY + 372;
        if (obs.brews === 0) {
          ctx.font = `italic 500 24px ${FONT_SERIF}`;
          ctx.fillStyle = INK_MUTED;
          ctx.fillText('Untested reagent', cardX + cardW / 2, noteY + 8);
          ctx.font = `italic 500 20px ${FONT_SERIF}`;
          ctx.fillText('Forage & brew to observe', cardX + cardW / 2, noteY + 38);
        } else if (obs.exploded > 0 && obs.tags.length === 0) {
          ctx.font = `700 25px ${FONT_HAND}`;
          ctx.fillStyle = INK_CRIMSON;
          ctx.fillText('Careful: volatile!', cardX + cardW / 2, noteY + 6);
          ctx.font = `500 22px ${FONT_HAND}`;
          ctx.fillStyle = INK_SOFT;
          ctx.fillText(`Exploded in ${obs.exploded} brew${obs.exploded > 1 ? 's' : ''}`, cardX + cardW / 2, noteY + 38);
        } else if (obs.tags.length > 0) {
          ctx.font = `700 24px ${FONT_HAND}`;
          ctx.fillStyle = INK;
          const summary = obs.tags.slice(0, 3).join(' · ');
          ctx.fillText(`Seen: ${summary}`, cardX + cardW / 2, noteY + 6);
          ctx.font = `600 21px ${FONT_HAND}`;
          ctx.fillStyle = obs.exploded > 0 ? INK_CRIMSON : INK_TEAL;
          ctx.fillText(
            obs.exploded > 0 ? `${obs.brews} brews (⚠ volatile!)` : `Tested in ${obs.brews} brew${obs.brews > 1 ? 's' : ''}`,
            cardX + cardW / 2,
            noteY + 38
          );
        } else {
          ctx.font = `italic 600 24px ${FONT_HAND}`;
          ctx.fillStyle = INK_VIOLET;
          ctx.fillText('In a sealed flask…', cardX + cardW / 2, noteY + 6);
          ctx.font = `italic 500 21px ${FONT_SERIF}`;
          ctx.fillStyle = INK_MUTED;
          ctx.fillText('Drink to note effect', cardX + cardW / 2, noteY + 38);
        }

        ctx.restore();
      });
    });
  }

  // ==================== PAGES 4+: APPRENTICE'S BREWING NOTES ====================

  _drawBrewingNotes(ctx, gctx, x0, x1, cx, entries, first, notePageIdx) {
    const innerW = x1 - x0;

    // Header
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = `700 38px ${FONT_TITLE}`;
    ctx.fillStyle = INK;
    ctx.fillText(notePageIdx === 0 ? 'Brewing Notes' : 'Brewing Notes · cont.', cx, 104);
    ctx.font = `italic 500 24px ${FONT_SERIF}`;
    ctx.fillStyle = INK_SOFT;
    const totalLabel = this.entries.length
      ? `${this.entries.length} private formula${this.entries.length > 1 ? 's' : ''} recorded`
      : 'Your private experiments are inked here';
    ctx.fillText(totalLabel, cx, 136);
    this._drawDivider(ctx, cx, 152, innerW * 0.72);
    ctx.restore();

    // Faint hand-ruled ledger lines across the writing field
    ctx.save();
    ctx.strokeStyle = 'rgba(116, 80, 44, 0.14)';
    ctx.lineWidth = 1.6;
    for (let ly = 212; ly < H - 96; ly += 48) {
      ctx.beginPath();
      ctx.moveTo(x0 + 14, ly);
      ctx.lineTo(x1 - 14, ly);
      ctx.stroke();
    }
    ctx.restore();

    // Empty state (either first notes page with 0 brews, or blank trailing right page)
    if (!entries.length) {
      this._drawEmptyNotesPage(ctx, gctx, x0, x1, cx, notePageIdx === 0);
      return;
    }

    let y = 174;
    const cardH = 312;
    const gap = 22;

    entries.forEach((e, k) => {
      const idx = first + k;
      const isBoom = e.effects.includes('EXPLOSION');
      const hasEffect = e.effects.length > 0;
      const fxTheme = classifyEffectTheme(e.effects);

      ctx.save();
      // Subtle recipe card border & watercolor wash
      ctx.fillStyle = isBoom
        ? 'rgba(164, 40, 28, 0.08)'
        : hasEffect
          ? 'rgba(255, 250, 232, 0.28)'
          : 'rgba(92, 48, 146, 0.08)';
      ctx.strokeStyle = isBoom
        ? 'rgba(156, 36, 26, 0.42)'
        : hasEffect
          ? 'rgba(112, 74, 34, 0.34)'
          : 'rgba(104, 58, 162, 0.38)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x0 + 8, y, innerW - 16, cardH, 12);
      ctx.fill();
      ctx.stroke();

      // Left column: hand-drawn dynamic Potion Flask illustration!
      this._drawPotionFlask(ctx, gctx, x0 + 88, y + 148, {
        exploded: isBoom,
        pendingOnly: !hasEffect && e.pending > 0,
        liquidColor: fxTheme.liquid,
        glowColor: fxTheme.glow,
      });

      // Entry Roman numeral badge above flask
      ctx.textAlign = 'center';
      ctx.font = `700 26px ${FONT_TITLE}`;
      ctx.fillStyle = INK_SOFT;
      ctx.fillText(`${ROMAN[idx] ?? `${idx + 1}`}.`, x0 + 88, y + 40);

      // Reset alignment to left for the recipe formula & effects column!
      ctx.textAlign = 'left';

      // Right column: ingredient formula + effects + margin scribble
      const tx = x0 + 174;
      const maxTextW = x1 - tx - 26;

      // Ingredient names in darkened ink with watercolor dots
      let curX = tx;
      let curY = y + 54;
      e.recipe.forEach((id, n) => {
        const ing = this.ingredients.get(id) ?? DEFAULT_REAGENTS[id];
        const name = ing?.name ?? id;
        const col = ing?.color ?? '#666';

        ctx.font = `700 31px ${FONT_HAND}`;
        if (n > 0) {
          ctx.fillStyle = INK_SOFT;
          const plusW = ctx.measureText('+ ').width;
          if (curX + plusW + 24 + ctx.measureText(name).width > tx + maxTextW) {
            curY += 44;
            curX = tx;
          }
          ctx.fillText('+ ', curX, curY);
          curX += plusW;
        }

        // Tiny hand-drawn watercolor dot beside ingredient
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(curX + 8, curY - 10, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        curX += 22;

        ctx.fillStyle = darken(col);
        ctx.fillText(name, curX, curY);
        curX += ctx.measureText(`${name} `).width;
      });

      // Subtle ink separator under formula
      const divY = curY + 18;
      ctx.strokeStyle = 'rgba(104, 66, 30, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(tx, divY);
      ctx.lineTo(x1 - 28, divY);
      ctx.stroke();

      // Effects list (crystal clear, readable at a glance)
      let ey = divY + 46;
      for (const fx of e.effects) {
        if (fx === 'EXPLOSION') {
          ctx.font = `700 34px ${FONT_HAND}`;
          ctx.fillStyle = INK_CRIMSON;
          ctx.fillText('✸ BOOM! Volatile explosion!', tx, ey);
          ey += 44;
        } else {
          ctx.font = `700 31px ${FONT_HAND}`;
          ctx.fillStyle = fxTheme.ink;
          ey = wrap(ctx, `→  ${fx}`, tx, ey, maxTextW, 42);
        }
      }

      // Pending (un-drunk) sealed draught cipher
      if (e.pending > 0) {
        const label =
          e.pending > 1
            ? `${e.pending} SEALED FLASKS · DRINK TO UNVEIL`
            : 'SEALED DRAUGHT · DRINK TO UNVEIL';
        this._drawSealedCipherBar(ctx, gctx, tx, Math.min(ey - 18, y + cardH - 84), maxTextW, 48, label);
      }

      // Tilted handwritten margin scribble for notable effects
      if (fxTheme.marginNote) {
        ctx.save();
        ctx.translate(x1 - 36, y + cardH - 34);
        ctx.rotate(-0.07);
        ctx.textAlign = 'right';
        ctx.font = `700 24px ${FONT_HAND}`;
        ctx.fillStyle = isBoom ? INK_CRIMSON : INK_TEAL;
        ctx.fillText(`✎ ${fxTheme.marginNote}`, 0, 0);
        ctx.restore();
      }

      ctx.restore();
      y += cardH + gap;
    });
  }

  _drawEmptyNotesPage(ctx, gctx, x0, x1, cx, isFirstNotesPage) {
    const innerW = x1 - x0;
    ctx.save();
    // Centered hand-drawn mystery sealed flask
    this._drawPotionFlask(ctx, gctx, cx, 460, {
      exploded: false,
      pendingOnly: true,
      liquidColor: '#6f42c1',
      glowColor: '#b57aff',
      scale: 1.45,
    });

    ctx.textAlign = 'center';
    if (isFirstNotesPage) {
      ctx.font = `700 34px ${FONT_HAND}`;
      ctx.fillStyle = INK;
      ctx.fillText('No draughts brewed yet…', cx, 678);
      ctx.font = `italic 500 27px ${FONT_SERIF}`;
      ctx.fillStyle = INK_SOFT;
      ctx.fillText('Gather 2 or 3 reagents from the forest,', cx, 728);
      ctx.fillText('toss them in the cauldron, and stir [R].', cx, 768);
      ctx.fillText('Drink your brew to unveil its secret effect!', cx, 808);
    } else {
      ctx.font = `700 32px ${FONT_HAND}`;
      ctx.fillStyle = INK_SOFT;
      ctx.fillText('Blank Folio', cx, 678);
      ctx.font = `italic 500 26px ${FONT_SERIF}`;
      ctx.fillStyle = INK_MUTED;
      ctx.fillText('More experiments will be inked here as you brew.', cx, 726);
    }

    // Glowing arcane cipher block at bottom
    this._drawSealedCipherBar(
      ctx,
      gctx,
      x0 + 64,
      878,
      innerW - 128,
      58,
      '✦ ᚠᚺᛉ · PRIVATE FORMULAS SEALED · ᛟᛞ ✦'
    );
    ctx.restore();
  }

  // ==================== HAND-DRAWN ALCHEMICAL MOTIFS ====================

  /** Ornamental horizontal alchemical divider with central diamond/moon. */
  _drawDivider(ctx, cx, y, width) {
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 68, 28, 0.55)';
    ctx.fillStyle = 'rgba(154, 106, 36, 0.72)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - width / 2, y);
    ctx.lineTo(cx - 22, y);
    ctx.moveTo(cx + 22, y);
    ctx.lineTo(cx + width / 2, y);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx, y - 8);
    ctx.lineTo(cx + 10, y);
    ctx.lineTo(cx, y + 8);
    ctx.lineTo(cx - 10, y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** Glossy crimson-violet occult Wax Seal with embossed skull-lock sigil & glowing halo. */
  _drawWaxSeal(ctx, gctx, cx, cy, r, label) {
    ctx.save();
    // Soft drop shadow on parchment
    ctx.fillStyle = 'rgba(42, 16, 10, 0.28)';
    ctx.beginPath();
    ctx.arc(cx + 4, cy + 6, r + 4, 0, Math.PI * 2);
    ctx.fill();

    // Organic melted wax wavy silhouette
    ctx.beginPath();
    const pts = 24;
    for (let k = 0; k <= pts; k++) {
      const a = (k / pts) * Math.PI * 2;
      const wobble = 1 + 0.065 * Math.sin(a * 5 + 0.7) + 0.035 * Math.cos(a * 9);
      const px = cx + Math.cos(a) * r * wobble;
      const py = cy + Math.sin(a) * r * wobble;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const waxGrad = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.28, r * 0.1, cx, cy, r * 1.05);
    waxGrad.addColorStop(0, '#c23f7e');
    waxGrad.addColorStop(0.55, '#7e1e56');
    waxGrad.addColorStop(1, '#440c2e');
    ctx.fillStyle = waxGrad;
    ctx.fill();
    ctx.strokeStyle = '#330820';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Inner recessed stamp ring
    ctx.strokeStyle = 'rgba(246, 198, 224, 0.45)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.74, 0, Math.PI * 2);
    ctx.stroke();

    // Embossed lock / arcane keyhole sigil inside wax
    ctx.strokeStyle = 'rgba(248, 214, 232, 0.85)';
    ctx.fillStyle = 'rgba(248, 214, 232, 0.85)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy - 18, 16, Math.PI, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(cx - 24, cy - 18, 48, 34, 7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy - 3, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + 2);
    ctx.lineTo(cx, cy + 10);
    ctx.stroke();

    // Label arc text
    ctx.font = `700 18px ${FONT_TITLE}`;
    ctx.fillStyle = 'rgba(255, 226, 240, 0.92)';
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy + 44);
    ctx.restore();

    // Subtle arcane violet shimmer on the wax seal in glowMap
    const sg = gctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.15);
    sg.addColorStop(0, 'rgba(210, 110, 255, 0.52)');
    sg.addColorStop(0.65, 'rgba(160, 56, 220, 0.22)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    gctx.fillStyle = sg;
    gctx.fillRect(cx - r * 1.3, cy - r * 1.3, r * 2.6, r * 2.6);
  }

  /**
   * Blurred, smudged, shimmering violet encrypted cipher ink strip representing
   * hidden/confidential FHE values (unknown ingredient properties, undrunk potions).
   */
  _drawSealedCipherBar(ctx, gctx, x, y, w, h, glyphText, compact = false) {
    ctx.save();
    // Smudged violet-charcoal watercolor mist backdrop
    const grad = ctx.createLinearGradient(x, y, x + w, y);
    grad.addColorStop(0, 'rgba(92, 46, 152, 0.08)');
    grad.addColorStop(0.18, 'rgba(104, 50, 178, 0.26)');
    grad.addColorStop(0.5, 'rgba(84, 38, 150, 0.30)');
    grad.addColorStop(0.82, 'rgba(104, 50, 178, 0.26)');
    grad.addColorStop(1, 'rgba(92, 46, 152, 0.08)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.fill();

    // Blurred/smudged under-layer of arcane runes (visual "blurred ink" confidentiality effect!)
    const fSize = compact ? 22 : 21;
    ctx.font = `700 ${fSize}px ${FONT_SERIF}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(106, 48, 188, 0.36)';
    for (const [ox, oy] of [[-3, -2], [3, -1], [-2, 2], [2, 2], [0, -3], [0, 3]]) {
      ctx.fillText(glyphText, x + w / 2 + ox, y + h * 0.62 + oy);
    }

    // Crisp luminous violet cipher runes on top
    ctx.fillStyle = '#4f2288';
    ctx.fillText(glyphText, x + w / 2, y + h * 0.62);

    // Subtle sealed strikethrough/lock flourish
    ctx.strokeStyle = 'rgba(128, 72, 210, 0.42)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 5]);
    ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
    ctx.restore();

    // Paint luminous violet glow in glowMap so the TSL shader animates pulsing encrypted shimmer!
    gctx.save();
    const gg = gctx.createLinearGradient(x, y, x + w, y);
    gg.addColorStop(0, 'rgba(130, 62, 235, 0.05)');
    gg.addColorStop(0.5, 'rgba(162, 86, 255, 0.34)');
    gg.addColorStop(1, 'rgba(130, 62, 235, 0.05)');
    gctx.fillStyle = gg;
    gctx.beginPath();
    gctx.roundRect(x - 2, y - 2, w + 4, h + 4, 12);
    gctx.fill();

    gctx.font = `700 ${fSize}px ${FONT_SERIF}`;
    gctx.textAlign = 'center';
    gctx.fillStyle = '#c88cff';
    gctx.fillText(glyphText, x + w / 2, y + h * 0.62);
    gctx.restore();
  }

  /** Hand-drawn faceted Portal Stone icon matching stone_1/2/3.glb colors & white runes. */
  _drawRuneStoneIcon(ctx, gctx, cx, cy, info, lit) {
    ctx.save();
    // Soft watercolor halo behind stone
    const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, 56);
    halo.addColorStop(0, `${info.color}55`);
    halo.addColorStop(1, `${info.color}00`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fill();

    // Stone crystal silhouette
    ctx.beginPath();
    if (info.rune === 'triangle') {
      // Tall hexagonal prism (stone_1: sky blue)
      ctx.moveTo(cx, cy - 46);
      ctx.lineTo(cx + 28, cy - 28);
      ctx.lineTo(cx + 28, cy + 28);
      ctx.lineTo(cx, cy + 46);
      ctx.lineTo(cx - 28, cy + 28);
      ctx.lineTo(cx - 28, cy - 28);
    } else if (info.rune === 'arrow') {
      // Faceted emerald gem (stone_2: lime green)
      ctx.moveTo(cx - 22, cy - 36);
      ctx.lineTo(cx + 22, cy - 36);
      ctx.lineTo(cx + 38, cy - 6);
      ctx.lineTo(cx, cy + 44);
      ctx.lineTo(cx - 38, cy - 6);
    } else {
      // Sharp octahedron (stone_3: magenta)
      ctx.moveTo(cx, cy - 46);
      ctx.lineTo(cx + 34, cy);
      ctx.lineTo(cx, cy + 46);
      ctx.lineTo(cx - 34, cy);
    }
    ctx.closePath();

    const grad = ctx.createLinearGradient(cx - 32, cy - 42, cx + 32, cy + 42);
    grad.addColorStop(0, lighten(info.color, 0.3));
    grad.addColorStop(0.55, info.color);
    grad.addColorStop(1, darken(info.color));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Glowing white carved rune on the stone face
    const drawRune = (targetCtx, strokeCol, width) => {
      targetCtx.save();
      targetCtx.strokeStyle = strokeCol;
      targetCtx.lineWidth = width;
      targetCtx.lineCap = 'round';
      targetCtx.lineJoin = 'round';
      targetCtx.beginPath();
      if (info.rune === 'triangle') {
        targetCtx.moveTo(cx, cy - 16);
        targetCtx.lineTo(cx + 15, cy + 12);
        targetCtx.lineTo(cx - 15, cy + 12);
        targetCtx.closePath();
      } else if (info.rune === 'arrow') {
        targetCtx.moveTo(cx, cy + 18);
        targetCtx.lineTo(cx, cy - 16);
        targetCtx.moveTo(cx - 14, cy - 2);
        targetCtx.lineTo(cx, cy - 16);
        targetCtx.lineTo(cx + 14, cy - 2);
      } else {
        targetCtx.moveTo(cx - 12, cy - 14);
        targetCtx.lineTo(cx + 12, cy - 14);
        targetCtx.lineTo(cx - 12, cy + 14);
        targetCtx.lineTo(cx + 12, cy + 14);
      }
      targetCtx.stroke();
      targetCtx.restore();
    };
    drawRune(ctx, '#ffffff', 5.2);
    ctx.restore();

    // Emit stone glow in glowMap (controlled brightness so stone facets stay rich)
    gctx.save();
    const sg = gctx.createRadialGradient(cx, cy, 4, cx, cy, lit ? 52 : 38);
    sg.addColorStop(0, `${info.color}88`);
    sg.addColorStop(0.55, lit ? `${info.color}44` : `${info.color}22`);
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    gctx.fillStyle = sg;
    gctx.fillRect(cx - 56, cy - 56, 112, 112);
    drawRune(gctx, '#d8f4ff', 4.5);
    gctx.restore();
  }

  /** Hand-drawn ink & watercolor corked Potion Flask for Brewing Notes entries. */
  _drawPotionFlask(ctx, gctx, cx, cy, { exploded, pendingOnly, liquidColor, glowColor, scale = 1 }) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    // Explosive red ink starburst behind flask
    if (exploded) {
      ctx.save();
      ctx.strokeStyle = INK_CRIMSON;
      ctx.fillStyle = 'rgba(212, 54, 34, 0.24)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const r = i % 2 === 0 ? 64 : 38;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r + 6;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Round bottom glass flask body
    const bodyY = 18;
    const r = 40;

    // Liquid inside flask (bottom 65% of bulb)
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, bodyY, r - 3, 0, Math.PI * 2);
    ctx.clip();
    const liqGrad = ctx.createLinearGradient(-r, bodyY - 12, r, bodyY + r);
    liqGrad.addColorStop(0, lighten(liquidColor, 0.25));
    liqGrad.addColorStop(0.55, liquidColor);
    liqGrad.addColorStop(1, darken(liquidColor));
    ctx.fillStyle = liqGrad;
    ctx.globalAlpha = pendingOnly ? 0.72 : 0.86;
    ctx.beginPath();
    ctx.moveTo(-r, bodyY - 8);
    ctx.quadraticCurveTo(-r * 0.4, bodyY - 16, 0, bodyY - 8);
    ctx.quadraticCurveTo(r * 0.4, bodyY, r, bodyY - 10);
    ctx.lineTo(r, bodyY + r + 4);
    ctx.lineTo(-r, bodyY + r + 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Little rising bubbles inside liquid
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    for (const [bx, by, br] of [[-12, bodyY + 14, 4.5], [8, bodyY + 4, 3.2], [-2, bodyY + 24, 2.5]]) {
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }

    // Glass flask ink outline (neck + lip + bulb)
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-12, -46);
    ctx.lineTo(-12, -22);
    ctx.quadraticCurveTo(-r, -12, -r, bodyY);
    ctx.arc(0, bodyY, r, Math.PI, 0, true);
    ctx.quadraticCurveTo(r, -12, 12, -22);
    ctx.lineTo(12, -46);
    ctx.stroke();

    // Glass rim lip
    ctx.fillStyle = 'rgba(232, 240, 245, 0.65)';
    ctx.beginPath();
    ctx.roundRect(-17, -51, 34, 9, 4);
    ctx.fill();
    ctx.stroke();

    // Cork stopper
    ctx.fillStyle = '#b47c44';
    ctx.beginPath();
    ctx.moveTo(-11, -51);
    ctx.lineTo(-14, -67);
    ctx.lineTo(14, -67);
    ctx.lineTo(11, -51);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Specular glass crescent highlight
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, bodyY, r - 11, Math.PI * 1.12, Math.PI * 1.46);
    ctx.stroke();

    // Crack lines if exploded, or glowing '?' arcane seal if pending
    if (exploded) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-6, bodyY - 12);
      ctx.lineTo(4, bodyY + 2);
      ctx.lineTo(-4, bodyY + 14);
      ctx.lineTo(10, bodyY + 26);
      ctx.stroke();
    } else if (pendingOnly) {
      ctx.fillStyle = '#4d1b7a';
      ctx.beginPath();
      ctx.arc(0, bodyY + 6, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e7c6ff';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.fillStyle = '#f5e4ff';
      ctx.font = `700 26px ${FONT_TITLE}`;
      ctx.textAlign = 'center';
      ctx.fillText('?', 0, bodyY + 15);
    }
    ctx.restore();

    // Paint subtle liquid / arcane seal glow in glowMap
    gctx.save();
    gctx.translate(cx, cy + 18 * scale);
    const fg = gctx.createRadialGradient(0, 0, 4, 0, 0, 46 * scale);
    fg.addColorStop(0, `${liquidColor}77`);
    fg.addColorStop(0.6, `${liquidColor}22`);
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    gctx.fillStyle = fg;
    gctx.fillRect(-52 * scale, -52 * scale, 104 * scale, 104 * scale);
    gctx.restore();
  }

  // ==================== FALLBACK VECTOR SKETCHES (while WebP loads / Node) ====================

  _drawFallbackCauldron(ctx, cx, cy) {
    ctx.save();
    ctx.fillStyle = '#4a3a34';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy + 16, 78, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#6ec494';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 34, 62, 18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  _drawFallbackPortal(ctx, cx, cy) {
    ctx.save();
    ctx.strokeStyle = '#5c5868';
    ctx.lineWidth = 28;
    ctx.beginPath();
    ctx.arc(cx, cy + 10, 74, Math.PI, 0);
    ctx.lineTo(cx + 74, cy + 90);
    ctx.moveTo(cx - 74, cy + 10);
    ctx.lineTo(cx - 74, cy + 90);
    ctx.stroke();
    ctx.restore();
  }

  _drawFallbackIngredient(ctx, cx, cy, colorHex) {
    ctx.save();
    ctx.fillStyle = colorHex;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

// ==================== HELPERS ====================

function classifyEffectTheme(effects) {
  if (!effects?.length) {
    return { liquid: '#7c4dff', glow: 'rgba(182, 126, 255, 0.8)', ink: INK_VIOLET, marginNote: '' };
  }
  const joined = effects.join(' ');
  if (/EXPLOSION/.test(joined)) {
    return { liquid: '#d93829', glow: 'rgba(255, 110, 64, 0.85)', ink: INK_CRIMSON, marginNote: "Don't shake!" };
  }
  if (/giant/i.test(joined)) {
    return { liquid: '#3eb858', glow: 'rgba(104, 245, 130, 0.72)', ink: '#1c6b32', marginNote: 'High reach!' };
  }
  if (/small/i.test(joined)) {
    return { liquid: '#e058b0', glow: 'rgba(255, 120, 210, 0.72)', ink: '#8f246c', marginNote: 'Tiny fit!' };
  }
  if (/gravity ×0\./i.test(joined) || /speed ×[12]/i.test(joined)) {
    return { liquid: '#2ba6e0', glow: 'rgba(92, 224, 255, 0.75)', ink: '#145a82', marginNote: 'Long leap!' };
  }
  return { liquid: '#9a8c78', glow: 'rgba(200, 185, 150, 0.35)', ink: INK_SOFT, marginNote: 'Mild brew' };
}

/** Darken an ingredient hex colour directly in sRGB so even yellow/cyan reads as rich ink on parchment. */
function darken(hex) {
  const s = hex.replace('#', '');
  const r = parseInt(s.slice(0, 2), 16) || 80;
  const g = parseInt(s.slice(2, 4), 16) || 60;
  const b = parseInt(s.slice(4, 6), 16) || 40;
  // Blend strongly toward deep espresso-sepia ink while keeping distinct hue identity
  const dr = Math.round(r * 0.44 + 26 * 0.56);
  const dg = Math.round(g * 0.40 + 14 * 0.60);
  const db = Math.round(b * 0.44 + 8 * 0.56);
  return `#${dr.toString(16).padStart(2, '0')}${dg.toString(16).padStart(2, '0')}${db.toString(16).padStart(2, '0')}`;
}

/** Lighten an ingredient hex colour directly in sRGB for crystal/liquid highlights. */
function lighten(hex, amount = 0.25) {
  const s = hex.replace('#', '');
  const r = parseInt(s.slice(0, 2), 16) || 128;
  const g = parseInt(s.slice(2, 4), 16) || 128;
  const b = parseInt(s.slice(4, 6), 16) || 128;
  const lr = Math.min(255, Math.round(r + (255 - r) * amount));
  const lg = Math.min(255, Math.round(g + (255 - g) * amount));
  const lb = Math.min(255, Math.round(b + (255 - b) * amount));
  return `#${lr.toString(16).padStart(2, '0')}${lg.toString(16).padStart(2, '0')}${lb.toString(16).padStart(2, '0')}`;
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
