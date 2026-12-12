// Mushy skins: the colours a player's mushroom wears, picked in the party lobby.
// createMushyMaterial (src/mushy.js) swaps the texture's red cap, white spots and orange stem for
// these; the peach face and hands and the black eyes stay as they are. Adding a skin is one line.
// `cap`, `spots` and `stem` are sRGB hex; the first skin wears the texture's own colours.

export const SKINS = [
  { id: 'toadstool', name: 'Toadstool', cap: '#e62626', spots: '#f2f2f2', stem: '#ffb050', original: true },
  { id: 'bluecap', name: 'Bluecap', cap: '#2f6fe0', spots: '#ffd84a', stem: '#f0dcb4' },
  { id: 'violet', name: 'Violet', cap: '#8a3fd8', spots: '#a6f06e', stem: '#e2cdf2' },
  { id: 'golden', name: 'Golden', cap: '#f5b915', spots: '#fff6cf', stem: '#d08a30' },
  { id: 'shadow', name: 'Shadow', cap: '#23283a', spots: '#3fe8cc', stem: '#93a3ae' },
  { id: 'bubblegum', name: 'Bubblegum', cap: '#ff6fb4', spots: '#ffffff', stem: '#ffd5e8' },
  { id: 'moss', name: 'Moss', cap: '#3d9a3a', spots: '#eef7b4', stem: '#b98a52' },
  { id: 'ember', name: 'Ember', cap: '#ff7417', spots: '#4a1c08', stem: '#ffd27a' },
];

export const DEFAULT_SKIN = SKINS[0].id;

export const isSkin = (id) => SKINS.some((s) => s.id === id);

/** The skin `id` names, or the default one. */
export const skinOf = (id) => SKINS.find((s) => s.id === id) ?? SKINS[0];

/** The first skin nobody in `taken` wears (cycling once all are worn). */
export function freeSkin(taken) {
  const list = [...taken];
  return (SKINS.find((s) => !list.includes(s.id)) ?? SKINS[list.length % SKINS.length]).id;
}
