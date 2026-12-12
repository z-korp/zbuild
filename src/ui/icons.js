// Small original fantasy icons used by the HUD and the reveal (zero emojis, zero trademarks).

const svg = (viewBox, body, cls = '') =>
  `<svg class="ui-icon ${cls}" viewBox="${viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

export const ICONS = {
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

  check: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M4.8 12.5l4.7 4.7L19.2 7.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),
};
