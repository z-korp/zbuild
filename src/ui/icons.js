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

  stone: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 2.2L18.8 7.4v9.2L12 21.8 5.2 16.6V7.4L12 2.2z" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" fill="currentColor" fill-opacity=".2"/>
       <path d="M12 7v10M9.2 10.2L12 7l2.8 3.2M9.6 14.4l4.8-2.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),

  herb: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 20V8.2M12 15.6c-4.2-.2-6.7-2.7-6.7-6.4 3.8 0 6.3 2.3 6.7 6.4zM12 12.6c4-.3 6.4-2.7 6.4-6.2-3.6.1-6 2.3-6.4 6.2z" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="currentColor" fill-opacity=".22"/>
       <circle cx="12" cy="4.8" r="1.6" fill="currentColor"/>`,
      cls
    ),

  sparkle: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M12 2.4l2.3 6.5 6.5 2.3-6.5 2.3L12 20l-2.3-6.5L3.2 11.2l6.5-2.3L12 2.4z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="currentColor" fill-opacity=".26"/>
       <circle cx="18.6" cy="5.4" r="1.2" fill="currentColor"/>
       <circle cx="5.4" cy="18.6" r="1" fill="currentColor"/>`,
      cls
    ),

  check: (cls = '') =>
    svg(
      '0 0 24 24',
      `<path d="M4.8 12.5l4.7 4.7L19.2 7.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
      cls
    ),
};
