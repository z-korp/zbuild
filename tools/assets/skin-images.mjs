// The small pictures the game and the NFTs show for each Mushy skin, made from the Blender bot's
// renders (public/models/skins/previews/<id>.png, 1024 px, transparent, mostly empty margin):
//   - public/models/skins/thumbs/<id>.webp: trimmed, 192 px, for the lobby picker, the party list,
//     the tutorial and the reward card;
//   - public/models/skins/nft/<index>.webp: 512 px WebP on the night-sky card, for the MushySkins token
//     metadata (`image` is the contract's imageBaseURI + skin index + ".webp"), plus unrevealed.webp.
// Run after a skin is added (needs ImageMagick 7):  node tools/assets/skin-images.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { SKINS } from '../../shared/skins.js';

const DIR = 'public/models/skins';
mkdirSync(`${DIR}/thumbs`, { recursive: true });
mkdirSync(`${DIR}/nft`, { recursive: true });
const magick = (...args) => execFileSync('magick', args, { stdio: 'inherit' });
const BACKDROP = ['-size', '512x512', 'radial-gradient:#4a3a78-#17122b'];

for (const [i, s] of SKINS.entries()) {
  const src = `${DIR}/previews/${s.id}.png`;
  magick(src, '-trim', '+repage', '-resize', '192x192', '-background', 'none', '-gravity', 'center', '-extent', '192x192', '-quality', '82', `${DIR}/thumbs/${s.id}.webp`);
  magick(...BACKDROP, '(', src, '-trim', '+repage', '-resize', '430x430', ')', '-gravity', 'center', '-composite', '-strip', '-quality', '80', `${DIR}/nft/${i}.webp`);
}
// A sealed token: the first skin's silhouette, unlit
magick(...BACKDROP, '(', `${DIR}/previews/${SKINS[0].id}.png`, '-trim', '+repage', '-resize', '430x430', '-fill', '#0b0816', '-colorize', '100', ')', '-gravity', 'center', '-composite', '-strip', '-quality', '80', `${DIR}/nft/unrevealed.webp`);
console.log(`${SKINS.length} skins: thumbs and NFT images written`);
