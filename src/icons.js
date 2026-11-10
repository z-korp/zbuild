const paths = {
  cursor: '<path d="m5 3 14 9-7 1-3 7z"/>',
  wall: '<path d="M4 4h16v16H4zM4 10h16M4 15h16M10 4v6m5 0v5m-5 0v5"/>',
  room: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M4 4l16 16"/>',
  door: '<path d="M5 20V4h14v16M9 20V6l10-2M9 20l10-2M14 12v2"/>',
  window:
    '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M12 4v16M4 12h16"/>',
  hand: '<path d="M8 12V6a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 4 0v9c0 4-3 6-7 6-3 0-5-2-7-5l-3-4a2 2 0 0 1 3-2l2 2"/>',
  cube: '<path d="m12 3 9 5v9l-9 5-9-5V8zM3 8l9 5 9-5m-9 5v9M8 5l9 5"/>',
  plan: '<path d="M3 3h18v18H3zM3 12h8V3m0 9v9m0-6h10"/>',
  split:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8zm-9 9 9 5 9-5m-18 5 9 5 9-5"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  undo: '<path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12" transform="translate(0 -2)"/>',
  redo: '<path d="m15 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12" transform="translate(0 -2)"/>',
  export: '<path d="M12 15V3m-4 4 4-4 4 4M4 14v6h16v-6"/>',
  import: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',
  camera: '<path d="M3 7h4l2-3h6l2 3h4v14H3z"/><circle cx="12" cy="13" r="4"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/>',
  magnet:
    '<path d="M4 4h5v9a3 3 0 0 0 6 0V4h5v9a8 8 0 0 1-16 0zM4 8h5m6 0h5"/>',
  ruler:
    '<path d="m3 16 13-13 5 5L8 21zM13 6l2 2m-5 1 2 2m-5 1 2 2m-5 1 2 2"/>',
  fit: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/><path d="m8 8-5-5m13 5 5-5M8 16l-5 5m13-5 5 5"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  rotate: '<path d="M20 8a8 8 0 1 0 0 8M20 3v5h-5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3v.1"/>',
  folder: '<path d="M3 6V4h6l2 3h10v13H3z"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  sofa: '<path d="M5 10V5h14v5M3 10h3v5h12v-5h3v9H3zM5 19v2m14-2v2"/>',
  table: '<path d="M3 7h18v4H3zM5 11v10m14-10v10M8 7V3m8 4V3"/>',
  bed: '<path d="M3 18V7m18 11V7M3 16h18M3 12h18M5 12V5h14v7M7 8h3m4 0h3M3 18v3m18-3v3"/>',
  kitchen:
    '<path d="M3 4h18v16H3zM3 10h18M11 10v10M6 7h3m6 0h3M7 13v3m8-3v3"/>',
  bath: '<path d="M2 11h20M4 11v5a4 4 0 0 0 4 4h8a4 4 0 0 0 4-4v-5M5 11V5a2 2 0 0 1 4 0M7 20v2m10-2v2"/>',
  plant:
    '<path d="M8 15h8l-1 7H9zM12 15V8M12 10C4 10 4 3 4 3s8 0 8 7Zm0 2c8 0 8-8 8-8s-8 0-8 8Z"/>',
};
export const icon = (name, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.cube}</svg>`;
