// Original fantasy tabletop RPG SVG ornaments, wrought-iron filigree, D20 dice crests,
// sculpted wax seals, flickering torch sconces, arcane rune rings, and icons.
// Zero emojis, zero third-party trademarks.

let svgUid = 0;

const svg = (viewBox, body, cls = '') =>
  `<svg class="ui-icon ${cls}" viewBox="${viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  /** Sculpted 20-sided polyhedral tabletop RPG die crest with glowing etched facets. */
  d20: (cls = '') => {
    const id = `d20g_${++svgUid}`;
    return svg(
      '0 0 64 64',
      `<defs>
         <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
           <stop offset="0%" stop-color="#f7d586"/>
           <stop offset="50%" stop-color="#c98b34"/>
           <stop offset="100%" stop-color="#6e4116"/>
         </linearGradient>
       </defs>
       <polygon points="32,4 57,18 57,46 32,60 7,46 7,18" fill="#1a1524" stroke="url(#${id})" stroke-width="2.6" stroke-linejoin="round"/>
       <polygon points="32,12 49,42 15,42" fill="#2d1e3b" stroke="url(#${id})" stroke-width="1.8" stroke-linejoin="round"/>
       <path d="M32 4v8M57 18L32 12M7 18L32 12M57 18L49 42M7 18L15 42M57 46L49 42M7 46L15 42M32 60L49 42M32 60L15 42" stroke="url(#${id})" stroke-width="1.35" opacity=".88"/>
       <text x="32" y="37" text-anchor="middle" fill="#ffe6a3" font-family="Cinzel, Georgia, serif" font-weight="800" font-size="14" letter-spacing="0.5">20</text>`,
      `icon-d20 ${cls}`
    );
  },

  /** Ornate forged wrought-iron gothic corner filigree bracket with hammered rivet. */
  ironCorner: (cls = '') =>
    svg(
      '0 0 64 64',
      `<path d="M3 58V14C3 7.5 7.5 3 14 3h44l-8 7H16c-3.5 0-6 2.5-6 6v34l-7 8z" fill="#1d2129" stroke="#c89a4b" stroke-width="1.5" stroke-linejoin="round"/>
       <path d="M12 42c2-9 8-14 16-16 2-8 7-14 16-16-9 0-16 3-21 8-5 5-8 12-8 21l-3 3z" fill="#2c313b" stroke="#9e7434" stroke-width="1.2"/>
       <path d="M21 21c6 0 10-4 10-9M21 21c0 6-4 10-9 10" stroke="#e4bc70" stroke-width="1.4" stroke-linecap="round"/>
       <circle cx="13" cy="13" r="3.4" fill="#c89a4b" stroke="#12141a" stroke-width="1.4"/>
       <circle cx="12.2" cy="12.2" r="1" fill="#fff0c2"/>`,
      `iron-corner-svg ${cls}`
    ),

  /** Flickering wall-mounted wrought-iron torch sconce. */
  torch: (cls = '') => {
    const id = `tg_${++svgUid}`;
    return svg(
      '0 0 48 84',
      `<defs>
         <radialGradient id="${id}" cx="50%" cy="62%" r="55%">
           <stop offset="0%" stop-color="#fff8c9"/>
           <stop offset="45%" stop-color="#ff9b26"/>
           <stop offset="85%" stop-color="#d43d15" stop-opacity=".85"/>
           <stop offset="100%" stop-color="#d43d15" stop-opacity="0"/>
         </radialGradient>
       </defs>
       <g class="torch-flame-group">
         <path class="flame-outer" d="M24 3C31 14 38 22 36 33c-1.5 7-6 11-12 11s-10.5-4-12-11C10 22 17 14 24 3z" fill="url(#${id})"/>
         <path class="flame-mid" d="M24 12c4.5 7 8 13 7 20-.8 5-3.5 8-7 8s-6.2-3-7-8c-1-7 2.5-13 7-20z" fill="#ffba3b" opacity=".92"/>
         <path class="flame-core" d="M24 22c2.2 4 4 8 3.3 12-.5 2.7-1.7 4.2-3.3 4.2s-2.8-1.5-3.3-4.2C20 30 21.8 26 24 22z" fill="#fff6cf"/>
       </g>
       <path d="M13 42h22l-3 9H16l-3-9z" fill="#232730" stroke="#c49547" stroke-width="1.6" stroke-linejoin="round"/>
       <path d="M17 51h14l-3.5 27h-7L17 51z" fill="#181b22" stroke="#8a6530" stroke-width="1.5" stroke-linejoin="round"/>
       <path d="M15 45h18M18 57h12M19 67h10" stroke="#c49547" stroke-width="1.3" opacity=".7"/>
       <circle cx="24" cy="79" r="3" fill="#c49547" stroke="#14161c" stroke-width="1.3"/>`,
      `torch-svg ${cls}`
    );
  },

  /** Ornate gothic crown / wrought-iron arcane arch perched over the Blind Brew title. */
  titleCrest: (cls = '') =>
    svg(
      '0 0 280 56',
      `<path d="M16 46C58 46 84 22 140 8c56 14 82 38 124 38" stroke="#c99848" stroke-width="2.2" stroke-linecap="round"/>
       <path d="M36 48C74 44 98 28 140 16c42 12 66 28 104 32" stroke="#5d4220" stroke-width="3.5" stroke-linecap="round"/>
       <path d="M140 2l8 12-8 9-8-9 8-12z" fill="#e8be6a" stroke="#1c1510" stroke-width="1.5"/>
       <circle cx="140" cy="30" r="14" fill="#181c26" stroke="#d9aa56" stroke-width="2"/>
       <path d="M140 20c5 4 7 9 5 14-5 2-10 0-12-5 2-5 4-7 7-9zM132 32c5-4 11-4 16 0M140 20v19" stroke="#f2cb79" stroke-width="1.4" stroke-linecap="round"/>
       <path d="M84 36l6-6 6 6-6 6-6-6zM184 36l6-6 6 6-6 6-6-6z" fill="#9c272b" stroke="#e4bc70" stroke-width="1.3"/>`,
      `title-crest-svg ${cls}`
    ),

  /** Rotating circular arcane rune ring for the carved stone Night Sundial. */
  runeRing: (cls = '') =>
    svg(
      '0 0 120 120',
      `<circle cx="60" cy="60" r="55" stroke="#c99848" stroke-width="1.4" stroke-dasharray="4 5" opacity=".7"/>
       <circle cx="60" cy="60" r="48" stroke="#7d5d2b" stroke-width="1" opacity=".8"/>
       <g stroke="#f4c56a" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity=".82">
         <path d="M60 6v7M57 9l3-3 3 3"/>
         <path d="M60 107v7M57 111l3 3 3-3"/>
         <path d="M6 60h7M9 57l-3 3 3 3"/>
         <path d="M107 60h7M111 57l3 3-3 3"/>
         <path d="M22 22l5 5M93 27l5-5M22 98l5-5M93 93l5 5"/>
       </g>
       <g fill="#e8be6a" font-family="Cinzel, serif" font-size="8.5" font-weight="700" text-anchor="middle" opacity=".78">
         <text x="84" y="19">ᚠ</text>
         <text x="105" y="42">ᚢ</text>
         <text x="105" y="84">ᚦ</text>
         <text x="84" y="106">ᚨ</text>
         <text x="36" y="106">ᚱ</text>
         <text x="15" y="84">ᚲ</text>
         <text x="15" y="42">ᚷ</text>
         <text x="36" y="19">ᚹ</text>
       </g>`,
      `rune-ring-svg ${cls}`
    ),

  /** Thick scalloped wax seal with molten drips & stamped crest. */
  waxSeal: (cls = '') =>
    svg(
      '0 0 44 44',
      `<path d="M22 3c2.8 0 4.5 2.1 7.1 1.4 2.7-.7 5.2 1.2 6.1 3.7.8 2.4 3.5 3.1 4.1 5.6.6 2.5-.9 4.9.1 7.3 1 2.5-.4 5.3-2.6 6.7-2.2 1.4-2.1 4.4-4.4 5.6-2.2 1.1-4.8.2-7.1 1.5-1.1.6-1.9 4.2-3.3 4.2s-2.2-3.6-3.3-4.2c-2.3-1.3-4.9-.4-7.1-1.5-2.3-1.2-2.2-4.2-4.4-5.6-2.2-1.4-3.6-4.2-2.6-6.7 1-2.4-.5-4.8.1-7.3.6-2.5 3.3-3.2 4.1-5.6.9-2.5 3.4-4.4 6.1-3.7C17.5 5.1 19.2 3 22 3z" fill="currentColor" stroke="rgba(255,230,180,0.42)" stroke-width="1.2"/>
       <circle cx="22" cy="21" r="10.5" fill="none" stroke="rgba(255,232,185,0.55)" stroke-width="1.3"/>
       <path d="M22 14.5l5.2 10h-10.4l5.2-10zM22 18.2v4.6" stroke="rgba(255,240,205,0.85)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`,
      cls
    ),

  /** Verified emerald wax seal with embossed checkmark. */
  sealOk: (cls = '') =>
    svg(
      '0 0 44 44',
      `<path d="M22 3c2.8 0 4.5 2.1 7.1 1.4 2.7-.7 5.2 1.2 6.1 3.7.8 2.4 3.5 3.1 4.1 5.6.6 2.5-.9 4.9.1 7.3 1 2.5-.4 5.3-2.6 6.7-2.2 1.4-2.1 4.4-4.4 5.6-2.2 1.1-4.8.2-7.1 1.5-1.1.6-1.9 4.2-3.3 4.2s-2.2-3.6-3.3-4.2c-2.3-1.3-4.9-.4-7.1-1.5-2.3-1.2-2.2-4.2-4.4-5.6-2.2-1.4-3.6-4.2-2.6-6.7 1-2.4-.5-4.8.1-7.3.6-2.5 3.3-3.2 4.1-5.6.9-2.5 3.4-4.4 6.1-3.7C17.5 5.1 19.2 3 22 3z" fill="currentColor" stroke="rgba(215,255,230,0.48)" stroke-width="1.3"/>
       <circle cx="22" cy="21" r="11" fill="none" stroke="rgba(215,255,230,0.55)" stroke-width="1.3"/>
       <path d="M16.2 21.4l4 4 8.2-8.8" stroke="#f0fff6" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),

  /** Broken crimson seal cross. */
  sealBad: (cls = '') =>
    svg(
      '0 0 44 44',
      `<circle cx="22" cy="22" r="17" fill="currentColor" stroke="rgba(255,205,195,0.5)" stroke-width="1.5"/>
       <path d="M15.5 15.5l13 13M28.5 15.5l-13 13" stroke="#fff0ed" stroke-width="2.6" stroke-linecap="round"/>`,
      cls
    ),

  /** Three distinct original geometric standing-stone runes for portal stone sockets. */
  runeGlyph: (idx = 0, cls = '') => {
    const paths = [
      // Rune 0 (Leap / Wind): angular winged spear rune
      `<path d="M12 4v16M7 10l5-6 5 6M8.5 15.5l3.5-3.5 3.5 3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
      // Rune 1 (Giant / Pillar): tall mountain crown rune
      `<path d="M6 19l6-14 6 14M9 13h6M12 5v14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
      // Rune 2 (Tiny / Burrow): spiral diamond burrow rune
      `<path d="M12 4l6 8-6 8-6-8 6-8zM12 9v6M9.5 12h5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`,
    ];
    return svg('0 0 24 24', paths[idx % 3], cls);
  },

  /** Bubbling cast-iron alchemist's cauldron. */
  cauldron: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M9 5.5c0-1 .8-1.6.8-2.5M12.5 5c0-1.1.9-1.7.9-2.8M15.5 5.5c0-.9.7-1.4.7-2.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".82"/>
       <path d="M4.5 9.2h15M6.2 9.2c-.6 1.5-1 3.1-1 4.7 0 3.7 2.9 6.3 6.8 6.3s6.8-2.6 6.8-6.3c0-1.6-.4-3.2-1-4.7" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" fill="currentColor" fill-opacity=".16"/>
       <path d="M5.2 11.2c-1.4.2-2.2 1.1-2.2 2.2s.9 2 2.4 2.1M18.8 11.2c1.4.2 2.2 1.1 2.2 2.2s-.9 2-2.4 2.1M8.2 19.6l-1.1 2.3M15.8 19.6l1.1 2.3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
       <circle cx="10.2" cy="14" r="1.2" fill="currentColor"/>
       <circle cx="14.2" cy="12.5" r=".9" fill="currentColor"/>`,
      cls
    ),

  /** Ornate apothecary potion flask with glowing elixir liquid. */
  flask: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M9.5 3.5h5v2.3l-1 .7v2.4l4 4.8c1.1 1.4 1.1 3.5-.1 4.9-.9 1.1-2.2 1.7-3.7 1.7h-3.4c-1.5 0-2.8-.6-3.7-1.7-1.2-1.4-1.2-3.5-.1-4.9l4-4.8V6.5l-1-.7V3.5z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="currentColor" fill-opacity=".12"/>
       <path d="M9.5 2h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
       <path d="M7.2 15.2c1.8-.9 3.6.9 5.5 0 1.4-.7 2.8-.6 3.9.2-.3 1.9-1.7 3.2-3.5 3.2h-2.4c-1.9 0-3.3-1.4-3.5-3.4z" fill="currentColor" opacity=".52"/>
       <circle cx="10.7" cy="13.2" r="1" fill="currentColor"/>`,
      cls
    ),

  /** Crescent moon with arcane star. */
  moon: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M19.5 14.3A7.8 7.8 0 0 1 9.7 4.5a8.2 8.2 0 1 0 9.8 9.8z" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" fill="currentColor" fill-opacity=".22"/>
       <path d="M16.8 5l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6.6-1.5z" fill="currentColor"/>`,
      cls
    ),

  /** Cracked crimson blood-moon sigil for midnight danger & game over. */
  midnight: (cls = '') =>
    svg(
      '0 0 24 24',
      `<circle cx="12" cy="12" r="8.6" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity=".22"/>
       <path d="M13.5 3.6l-2.8 4.9 2.9 2.2-3.3 5 2 4.7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
       <circle cx="8.2" cy="10.2" r="1.3" fill="currentColor"/>
       <circle cx="15.8" cy="13.8" r="1.3" fill="currentColor"/>`,
      cls
    ),

  /** Faceted runestone crystal. */
  stone: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 2.2L18.8 7.4v9.2L12 21.8 5.2 16.6V7.4L12 2.2z" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" fill="currentColor" fill-opacity=".2"/>
       <path d="M12 7v10M9.2 10.2L12 7l2.8 3.2M9.6 14.4l4.8-2.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),

  /** Carved stone portal archway with arcane vortex core. */
  portal: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M4 20.5h16M6.2 20.5V11a5.8 5.8 0 0 1 11.6 0v9.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M9.4 20.5V11.6a2.6 2.6 0 0 1 5.2 0v8.9" stroke="currentColor" stroke-width="1.4" opacity=".7"/>
       <path d="M12 2.4l1.8 2.2-1.8 1.6-1.8-1.6L12 2.4z" fill="currentColor"/>
       <circle cx="12" cy="13.6" r="1.6" fill="currentColor"/>`,
      cls
    ),

  /** Iron-clasped spellbook grimoire. */
  grimoire: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M3.2 6c2.6-1.1 5.8-1.1 8.8.8 3-1.9 6.2-1.9 8.8-.8v12.5c-2.7-1-5.8-.9-8.8.9-3-1.8-6.1-1.9-8.8-.9V6z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="currentColor" fill-opacity=".16"/>
       <path d="M12 6.8v12.6M6.2 10h3.2M6.2 13.2h2.7M14.6 10h3.2M14.6 13.2h2.7" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>
       <path d="M15 18.8v3.2l1.2-.9 1.2.9v-3.2" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>`,
      cls
    ),

  /** Hanging wrought-iron guild lantern. */
  lantern: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M9.5 4.5a2.5 2.5 0 0 1 5 0M7.2 7h9.6M7.8 7l-1.3 9.5h11L16.2 7M7.2 19.2h9.6" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M12 10c1.3 1.5 1.9 2.5 1.9 3.5a1.9 1.9 0 1 1-3.8 0c0-1 .6-2 1.9-3.5z" fill="currentColor"/>`,
      cls
    ),

  /** Feathered scribe's quill. */
  quill: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M20 4c-4.9.2-9.5 2.9-12.3 7.7L5 19l7.3-2.7C17.1 13.5 19.8 8.9 20 4z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" fill="currentColor" fill-opacity=".16"/>
       <path d="M4 20L14.6 9.4M10 10.6l-2.6.6M13.2 8l-2.2.3" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/>`,
      cls
    ),

  /** Stylized Mushy guild emblem for the heraldic banner. */
  mushroom: (cls = '') =>
    svg(
      '0 0 32 32',
      `<path d="M5 17.5C5 10.5 9.8 6 16 6s11 4.5 11 11.5c0 1.1-.9 2-2 2H7c-1.1 0-2-.9-2-2z" fill="#b73230" stroke="#f2cf7e" stroke-width="1.7"/>
       <path d="M11.5 19.5v5.2c0 1.7 2 3 4.5 3s4.5-1.3 4.5-3v-5.2" fill="#e9d3ab" stroke="#24160e" stroke-width="1.6"/>
       <circle cx="11.5" cy="12.4" r="2" fill="#f7e8c8"/>
       <circle cx="20.4" cy="11.5" r="2.3" fill="#f7e8c8"/>
       <circle cx="16.5" cy="15.5" r="1.3" fill="#f7e8c8"/>
       <circle cx="14.2" cy="23.2" r="1" fill="#24160e"/>
       <circle cx="17.8" cy="23.2" r="1" fill="#24160e"/>`,
      cls
    ),

  /** Heraldic emerald cauldron emblem for the twin banner. */
  bannerCauldron: (cls = '') =>
    svg(
      '0 0 32 32',
      `<circle cx="13" cy="8.5" r="1.8" fill="#7cf08d"/>
       <circle cx="18.5" cy="6.5" r="1.3" fill="#a8ff9e"/>
       <circle cx="16" cy="11" r="1.1" fill="#7cf08d"/>
       <path d="M7 14h18M9 14c-.8 2-1.2 4-1.2 6 0 4.5 3.6 7.8 8.2 7.8s8.2-3.3 8.2-7.8c0-2-.4-4-1.2-6" fill="#23202a" stroke="#f2cf7e" stroke-width="1.8" stroke-linejoin="round"/>
       <ellipse cx="16" cy="14" rx="7.2" ry="2" fill="#5ce071" stroke="#f2cf7e" stroke-width="1.2"/>
       <path d="M11 27l-1.5 3M21 27l1.5 3" stroke="#f2cf7e" stroke-width="1.8" stroke-linecap="round"/>`,
      cls
    ),

  /** Botanical herb sprig for foraged ingredients. */
  herb: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 20V8.2M12 15.6c-4.2-.2-6.7-2.7-6.7-6.4 3.8 0 6.3 2.3 6.7 6.4zM12 12.6c4-.3 6.4-2.7 6.4-6.2-3.6.1-6 2.3-6.4 6.2z" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="currentColor" fill-opacity=".22"/>
       <circle cx="12" cy="4.8" r="1.6" fill="currentColor"/>`,
      cls
    ),

  /** Arcane compass star for active elixir aura. */
  sparkle: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 2.4l2.3 6.5 6.5 2.3-6.5 2.3L12 20l-2.3-6.5L3.2 11.2l6.5-2.3L12 2.4z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="currentColor" fill-opacity=".26"/>
       <circle cx="18.6" cy="5.4" r="1.2" fill="currentColor"/>
       <circle cx="5.4" cy="18.6" r="1" fill="currentColor"/>`,
      cls
    ),

  /** Scroll copy icon. */
  copy: (cls = '') =>
    svg(
      '0 0 24 24',
      `<rect x="8.5" y="7.5" width="10" height="12" rx="1.5" stroke="currentColor" stroke-width="1.75"/>
       <path d="M15.5 7.5V5.8A1.8 1.8 0 0 0 13.7 4H6.8A1.8 1.8 0 0 0 5 5.8v9.9a1.8 1.8 0 0 0 1.8 1.8h1.7" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>`,
      cls
    ),

  check: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M4.8 12.5l4.7 4.7L19.2 7.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),

  compass: (cls = '') =>
    svg(
      '0 0 24 24',
      `<circle cx="12" cy="12" r="8.6" stroke="currentColor" stroke-width="1.75"/>
       <path d="M15.6 8.4l-2 5.2-5.2 2 2-5.2 5.2-2z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="currentColor" fill-opacity=".28"/>
       <circle cx="12" cy="12" r="1.1" fill="currentColor"/>`,
      cls
    ),

  play: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M7 5l11.5 7L7 19V5z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="currentColor" fill-opacity=".3"/>`,
      cls
    ),

  campfire: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 4.2c2.5 2.6 4.2 5.2 4.2 7.8a4.2 4.2 0 1 1-8.4 0c0-1.6.7-3.1 1.8-4.6.1 1.5.8 2.3 1.6 2.5-.5-2.1.1-4.1.8-5.7z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="currentColor" fill-opacity=".24"/>
       <path d="M5.2 19l13.6-3.4M5.2 15.6L18.8 19" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"/>`,
      cls
    ),
};
