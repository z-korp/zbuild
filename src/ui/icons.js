// Hand-crafted storybook / apothecary SVG icon set for Blind Brew.
// Zero emojis anywhere: every icon uses warm inked strokes & cohesive storybook silhouettes.

const svg = (viewBox, body, cls = '') =>
  `<svg class="ui-icon ${cls}" viewBox="${viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  /** Bubbling cast-iron cauldron with gentle steam curls. */
  cauldron: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M9 5.5c0-1 .8-1.6.8-2.5M12.5 5c0-1.1.9-1.7.9-2.8M15.5 5.5c0-.9.7-1.4.7-2.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity=".75"/>
       <path d="M5 9.5h14M6.5 9.5c-.6 1.5-1 3.1-1 4.6 0 3.6 2.8 6.2 6.5 6.2s6.5-2.6 6.5-6.2c0-1.5-.4-3.1-1-4.6" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M5.5 11.2c-1.4.2-2.2 1.1-2.2 2.2s.9 2 2.4 2.1M18.5 11.2c1.4.2 2.2 1.1 2.2 2.2s-.9 2-2.4 2.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
       <path d="M8.5 19.6l-1 2.2M15.5 19.6l1 2.2" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>
       <circle cx="10.2" cy="13.8" r="1.1" fill="currentColor" opacity=".8"/>
       <circle cx="14" cy="12.5" r=".8" fill="currentColor" opacity=".7"/>`,
      cls
    ),

  /** Corked round apothecary potion flask. */
  flask: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M9.5 3.5h5v2.3l-1 .7v2.4l3.9 4.7c1.1 1.4 1.1 3.5-.1 4.9-.9 1.1-2.2 1.7-3.6 1.7h-3.4c-1.4 0-2.7-.6-3.6-1.7-1.2-1.4-1.2-3.5-.1-4.9l3.9-4.7V6.5l-1-.7V3.5z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
       <path d="M9.8 2.2h4.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
       <path d="M7.3 15.2c1.8-.9 3.6.9 5.5 0 1.4-.7 2.8-.6 3.9.2-.3 1.9-1.7 3.2-3.5 3.2h-2.4c-1.9 0-3.3-1.4-3.5-3.4z" fill="currentColor" opacity=".42"/>
       <circle cx="10.8" cy="13.3" r=".85" fill="currentColor"/>`,
      cls
    ),

  /** Crescent moon with tiny storybook stars for the night timepiece. */
  moon: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M19.5 14.3A7.8 7.8 0 0 1 9.7 4.5a8.2 8.2 0 1 0 9.8 9.8z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" fill="currentColor" fill-opacity=".18"/>
       <path d="M16.8 5.2l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5.5-1.3z" fill="currentColor"/>
       <circle cx="19.6" cy="9.7" r=".9" fill="currentColor" opacity=".8"/>`,
      cls
    ),

  /** Cracked midnight moon / warning crest for <60s & game over. */
  midnight: (cls = '') =>
    svg(
      '0 0 24 24',
      `<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity=".16"/>
       <path d="M13.2 3.8l-2.4 4.7 2.6 2.1-3.1 4.9 1.9 4.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
       <circle cx="8.4" cy="10.2" r="1.2" fill="currentColor"/>
       <circle cx="15.8" cy="13.8" r="1.2" fill="currentColor"/>`,
      cls
    ),

  /** Faceted portal rune stone crystal. */
  stone: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 2.5L18.5 7.5v9L12 21.5 5.5 16.5v-9L12 2.5z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" fill="currentColor" fill-opacity=".18"/>
       <path d="M12 7.2v9.6M9.3 10.2L12 7.2l2.7 3M9.8 14.2l4.4-2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),

  /** Ancient stone portal arch with swirling center. */
  portal: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M4.5 20.5h15M6.5 20.5V11a5.5 5.5 0 0 1 11 0v9.5" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M9.5 20.5V11.5a2.5 2.5 0 0 1 5 0v9" stroke="currentColor" stroke-width="1.4" opacity=".65"/>
       <path d="M12 2.8l1.6 2.1-1.6 1.5-1.6-1.5L12 2.8z" fill="currentColor"/>
       <circle cx="12" cy="13.8" r="1.4" fill="currentColor" opacity=".85"/>`,
      cls
    ),

  /** Open stitched grimoire with ribbon bookmark. */
  grimoire: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M3.5 6.2c2.5-1.1 5.6-1.1 8.5.8 2.9-1.9 6-1.9 8.5-.8v12.2c-2.6-1-5.6-.9-8.5.9-2.9-1.8-5.9-1.9-8.5-.9V6.2z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="currentColor" fill-opacity=".12"/>
       <path d="M12 7v12.3M6.3 10h3.1M6.3 13h2.6M14.6 10h3.1M14.6 13h2.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
       <path d="M14.8 18.6v3.2l1.2-.9 1.2.9v-3.2" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>`,
      cls
    ),

  /** Scalloped alchemist wax seal stamp. */
  waxSeal: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 2.6l2 1.2 2.3-.2 1.2 2 2.1 1 .1 2.3 1.4 1.8-.9 2.1.5 2.2-1.8 1.4-.6 2.2-2.2.5-1.5 1.7-2.2-.6-2.2.6-1.5-1.7-2.2-.5-.6-2.2-1.8-1.4.5-2.2-.9-2.1 1.4-1.8.1-2.3 2.1-1 1.2-2 2.3.2L12 2.6z" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
       <circle cx="12" cy="12" r="5.2" stroke="currentColor" stroke-width="1.35" opacity=".85"/>
       <path d="M12 8.7l2.5 4.8h-5L12 8.7z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>`,
      cls
    ),

  /** Verified checkmark inside wax seal ring. */
  sealOk: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 2.6l2 1.2 2.3-.2 1.2 2 2.1 1 .1 2.3 1.4 1.8-.9 2.1.5 2.2-1.8 1.4-.6 2.2-2.2.5-1.5 1.7-2.2-.6-2.2.6-1.5-1.7-2.2-.5-.6-2.2-1.8-1.4.5-2.2-.9-2.1 1.4-1.8.1-2.3 2.1-1 1.2-2 2.3.2L12 2.6z" fill="currentColor" fill-opacity=".24" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
       <path d="M8.6 12.2l2.3 2.3 4.8-5.1" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),

  /** Broken seal cross. */
  sealBad: (cls = '') =>
    svg(
      '0 0 24 24',
      `<circle cx="12" cy="12" r="8.8" fill="currentColor" fill-opacity=".2" stroke="currentColor" stroke-width="1.7"/>
       <path d="M8.8 8.8l6.4 6.4M15.2 8.8l-6.4 6.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
      cls
    ),

  /** Warm hanging camp lantern for party/players indicator. */
  lantern: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M9.5 4.5a2.5 2.5 0 0 1 5 0M7.5 7h9M8 7l-1.2 9.5h10.4L16 7M7.5 19.2h9" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M12 10.2c1.2 1.4 1.8 2.4 1.8 3.3a1.8 1.8 0 1 1-3.6 0c0-.9.6-1.9 1.8-3.3z" fill="currentColor" opacity=".88"/>`,
      cls
    ),

  /** Feather quill for signing name / chat. */
  quill: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M19.8 4.2c-4.7.2-9.2 2.8-12 7.5L5.2 18.8l7.1-2.6c4.7-2.8 7.3-7.3 7.5-12z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" fill="currentColor" fill-opacity=".14"/>
       <path d="M4.2 19.8L14.5 9.5M10.2 10.6l-2.6.6M13.2 8.2l-2.2.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
      cls
    ),

  /** Stylized storybook Mushy mushroom emblem. */
  mushroom: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M4.5 12.6C4.5 7.9 7.9 4.5 12 4.5s7.5 3.4 7.5 8.1c0 .8-.7 1.4-1.5 1.4H6c-.8 0-1.5-.6-1.5-1.4z" stroke="currentColor" stroke-width="1.7" fill="currentColor" fill-opacity=".18"/>
       <path d="M9.2 14v3.8c0 1.2 1.2 2.2 2.8 2.2s2.8-1 2.8-2.2V14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
       <circle cx="9.2" cy="9.2" r="1.2" fill="currentColor"/>
       <circle cx="14.5" cy="8.5" r="1.4" fill="currentColor"/>
       <circle cx="12.6" cy="11.4" r=".85" fill="currentColor"/>`,
      cls
    ),

  /** Botanical herb sprig for foraged ingredients. */
  herb: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 20V8.5M12 15.5c-4-.2-6.5-2.6-6.5-6.2 3.6 0 6.1 2.2 6.5 6.2zM12 12.5c3.8-.3 6.2-2.6 6.2-6-3.4.1-5.8 2.2-6.2 6z" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" fill="currentColor" fill-opacity=".18"/>
       <circle cx="12" cy="5.2" r="1.5" fill="currentColor"/>`,
      cls
    ),

  /** Alchemical star sparkle for active potion effects. */
  sparkle: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 3l2.1 6.1L20.2 12l-6.1 2.1L12 20.2l-2.1-6.1L3.8 12l6.1-2.1L12 3z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="currentColor" fill-opacity=".22"/>
       <circle cx="18.2" cy="5.8" r="1.1" fill="currentColor"/>
       <circle cx="5.8" cy="18.2" r=".9" fill="currentColor"/>`,
      cls
    ),

  /** Copy invite scroll icon. */
  copy: (cls = '') =>
    svg(
      '0 0 24 24',
      `<rect x="8.5" y="7.5" width="10" height="12" rx="2" stroke="currentColor" stroke-width="1.65"/>
       <path d="M15.5 7.5V5.8A1.8 1.8 0 0 0 13.7 4H6.8A1.8 1.8 0 0 0 5 5.8v9.9a1.8 1.8 0 0 0 1.8 1.8h1.7" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>`,
      cls
    ),

  /** Checkmark icon. */
  check: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),

  /** Compass / keybinds icon for Field Controls. */
  compass: (cls = '') =>
    svg(
      '0 0 24 24',
      `<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.65"/>
       <path d="M15.4 8.6l-1.9 5-5 1.8 1.9-5 5-1.8z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" fill="currentColor" fill-opacity=".22"/>
       <circle cx="12" cy="12" r="1" fill="currentColor"/>`,
      cls
    ),

  /** Play / resume arrow. */
  play: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M7.5 5.5l11 6.5-11 6.5V5.5z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" fill="currentColor" fill-opacity=".24"/>`,
      cls
    ),

  /** Campfire clearing return icon. */
  campfire: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 4.5c2.4 2.5 4 5 4 7.5a4 4 0 1 1-8 0c0-1.5.7-3 1.7-4.4.1 1.4.8 2.2 1.5 2.4-.5-2 .1-4 .8-5.5z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" fill="currentColor" fill-opacity=".2"/>
       <path d="M5.5 18.8l13-3.2M5.5 15.6l13 3.2" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>`,
      cls
    ),

  /** Decorative storybook botanical divider with tiny fern & mushroom center. */
  botanicalRule: () =>
    `<svg class="ui-divider-svg" viewBox="0 0 320 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M12 13h112M196 13h112" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".55"/>
      <path d="M98 13c7-6 14-6 21 0-7 6-14 6-21 0zM222 13c-7-6-14-6-21 0 7 6 14 6 21 0z" stroke="currentColor" stroke-width="1.2" fill="currentColor" fill-opacity=".14"/>
      <path d="M72 13c3-4 8-4 11 0M248 13c-3-4-8-4-11 0" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" opacity=".7"/>
      <circle cx="136" cy="13" r="2" fill="currentColor" opacity=".7"/>
      <circle cx="184" cy="13" r="2" fill="currentColor" opacity=".7"/>
      <path d="M150 14.5c0-4.5 4.4-7.5 10-7.5s10 3 10 7.5c0 .7-.6 1.2-1.3 1.2h-17.4c-.7 0-1.3-.5-1.3-1.2z" stroke="currentColor" stroke-width="1.4" fill="currentColor" fill-opacity=".16"/>
      <path d="M157 15.7v4.1c0 1 1.3 1.7 3 1.7s3-.7 3-1.7v-4.1" stroke="currentColor" stroke-width="1.4"/>
      <circle cx="156.5" cy="11.2" r="1.2" fill="currentColor"/>
      <circle cx="163.5" cy="10.8" r="1.4" fill="currentColor"/>
    </svg>`,

  /** Mossy corner sprig SVG for the illuminated grimoire binding. */
  mossCorner: (cls = '') =>
    svg(
      '0 0 64 32',
      `<path d="M4 26c3-7 9-11 16-10 3-6 10-9 17-6 5-4 12-4 17 1 4 0 7 3 8 7-10 3-21 4-32 4-9 0-18 1-26 4z" fill="#3a6337"/>
       <path d="M10 24c3-5 8-8 14-7 3-4 8-6 14-4 4-3 9-2 13 2-8 2-17 3-26 4-6 0-11 2-15 5z" fill="#5b8d4f"/>
       <circle cx="19" cy="18" r="2" fill="#82b86a"/>
       <circle cx="33" cy="14" r="2.3" fill="#82b86a"/>
       <circle cx="45" cy="16" r="1.6" fill="#a2cf83"/>`,
      cls
    ),
};
