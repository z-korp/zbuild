// Mushy skins: the painted textures a player's mushroom wears, picked in the party lobby (issue #64).
// Each skin is one 1024 px WebP on the UV layout of mushy_33anims.glb, public/models/skins/<id>.webp,
// loaded only when someone in the room wears it (src/mushy.js); the eyes and mouth stay black
// whatever the texture (markMushyFaceInk). public/models/skins/manifest.json is the Blender bot's
// list of the same skins, and tools/assets/skin-images.mjs makes each skin's thumbnail and NFT image.
//
// Adding a skin is one line at the end of the list, then node tools/assets/skin-images.mjs: a skin's
// index is its id in the MushySkins NFT (contracts/), so never reorder or remove one (the
// contract's owner then raises skinCount with setSkinCount). `starter` skins are free to wear;
// the others are worn once the player's wallet holds them as MushySkins tokens (the relay checks,
// server/skinOwnership.js). `ink: 'light'` paints the eyes and mouth cream instead of black, for
// a skin whose face is too dark for black ink to read.

export const SKINS = [
  { id: 'swamp', name: 'Swamp', starter: true },
  { id: 'yellow', name: 'Yellow', starter: true },
  { id: 'poison', name: 'Poison', starter: true },
  { id: 'frost', name: 'Frost', starter: true },
  { id: 'golden', name: 'Golden', starter: true },
  { id: 'shadow', name: 'Shadow', starter: true, ink: 'light' },
  { id: 'zombie', name: 'Zombie' },
  { id: 'lava', name: 'Lava' },
  { id: 'moss', name: 'Moss', starter: true },
  { id: 'candy', name: 'Candy', starter: true },
  { id: 'galaxy', name: 'Galaxy', ink: 'light' },
  { id: 'knight', name: 'Knight', ink: 'light' },
  { id: 'tribal', name: 'Tribal' },
  { id: 'crystal', name: 'Crystal' },
  { id: 'pirate', name: 'Pirate' },
  { id: 'robot', name: 'Robot' },
  { id: 'pumpkin', name: 'Pumpkin', ink: 'light' },
  { id: 'christmas', name: 'Christmas' },
  { id: 'ninja', name: 'Ninja', ink: 'light' },
  { id: 'coral', name: 'Coral' },
  { id: 'cactus', name: 'Cactus' },
  { id: 'steampunk', name: 'Steampunk' },
  { id: 'neon', name: 'Neon', ink: 'light' },
  { id: 'king', name: 'King' },
  { id: 'graffiti', name: 'Graffiti' },
  { id: 'bee', name: 'Bee' },
  { id: 'zama_hero', name: 'Zama Hero' },
  { id: 'zkorp', name: 'zKorp', ink: 'light' },
  { id: 'hairless_cat', name: 'Hairless Cat' },
  { id: 'zama_ceo', name: 'Zama CEO', ink: 'light' },
  { id: 'post_quantum', name: 'Post-Quantum' },
  { id: 'miami', name: 'Miami Vice' },
  { id: 'zama_x_zkorp', name: 'Zama x zKorp' },
  { id: 'bitcoin', name: 'Bitcoin' },
  { id: 'ethereum', name: 'Ethereum', ink: 'light' },
  { id: 'lords', name: 'Lords', ink: 'light' },
  { id: 'eternum', name: 'Eternum' },
  { id: 'starknet', name: 'Starknet' },
];

export const DEFAULT_SKIN = SKINS[0].id;

export const STARTER_SKINS = SKINS.filter((s) => s.starter).map((s) => s.id);

export const isSkin = (id) => SKINS.some((s) => s.id === id);

/** The skin `id` names, or the default one. */
export const skinOf = (id) => SKINS.find((s) => s.id === id) ?? SKINS[0];

/** URL of skin `id`'s texture (1024 px WebP, the GLB's UV layout). */
export const skinTextureUrl = (id) => `/models/skins/${skinOf(id).id}.webp`;

/** URL of skin `id`'s 192 px thumbnail (a render of Mushy wearing it). */
export const skinThumbUrl = (id) => `/models/skins/thumbs/${skinOf(id).id}.webp`;

/**
 * A random starter skin nobody in `taken` wears (any starter once all are worn): each player
 * starts different, in a skin they may wear without owning it.
 */
export function freeSkin(taken, random = Math.random) {
  const list = [...taken];
  const free = STARTER_SKINS.filter((id) => !list.includes(id));
  const from = free.length ? free : STARTER_SKINS;
  return from[Math.floor(random() * from.length) % from.length];
}
