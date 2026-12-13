import { renderRevealLedger } from './ui/hud.js';

// The player's private notebook (recipes they brewed and what those potions did, written on the
// pages of the POV grimoire by grimoirePages.js) and the end-of-game grimoire reveal, with the
// check of the reveal against the commitment the server published when the game started.

/** Human-readable effect. */
export function describeEffect(e) {
  if (!e) return '?';
  if (e.backfire) return 'EXPLOSION';
  const parts = [];
  if (e.scale !== 1) parts.push(e.scale < 1 ? `small ×${e.scale}` : `giant ×${e.scale}`);
  if (e.gravity !== 1) parts.push(`gravity ×${e.gravity}`);
  if (e.speed !== 1) parts.push(`speed ×${e.speed}`);
  return parts.length ? parts.join(' · ') : 'no effect';
}

export class Notebook {
  /** @param {import('./grimoirePages.js').GrimoirePages} pages where the notebook is written */
  constructor(pages) {
    this.pages = pages;
    this.ingredients = new Map();
    this.entries = new Map(); // recipe key -> { recipe, effects: [], drinkers: [], pending }
    this.mine = new Map(); // potion id -> recipe key (potions this player brewed)
    /** potion id -> private tasting note (FHEVM): 'reading' | 'unstable' | 'stable' | 'unreadable' */
    this.notes = new Map();
    this.render();
  }

  setIngredients(list) {
    this.ingredients = new Map(list.map((i) => [i.id, i]));
    this.render();
  }

  clear() {
    this.entries.clear();
    this.mine.clear();
    this.notes.clear();
    this.render();
  }

  /** This player brewed potion `id` from `recipe`. */
  brewed(id, recipe) {
    const key = [...recipe].sort().join('+');
    if (!this.entries.has(key)) this.entries.set(key, { recipe: [...recipe].sort(), effects: [], drinkers: [], pending: 0 });
    this.entries.get(key).pending += 1;
    this.mine.set(id, key);
    this.render();
  }

  /** The private tasting note of potion `id`, which only this player can decrypt. */
  note(id, state) {
    this.notes.set(id, state);
  }

  /** `who` drank potion `id`; if this player brewed it, the effect is now known. */
  drank(id, effect, who) {
    const key = this.mine.get(id);
    if (!key) return null;
    this.mine.delete(id);
    this.notes.delete(id);
    const entry = this.entries.get(key);
    entry.pending -= 1;
    const text = describeEffect(effect);
    if (!entry.effects.includes(text)) entry.effects.push(text);
    if (who && !entry.drinkers.includes(who)) entry.drinkers.push(who);
    this.render();
    return entry.recipe;
  }

  render() {
    this.pages.update([...this.entries.values()], this.ingredients);
  }
}

async function sha256Hex(text) {
  if (!globalThis.crypto?.subtle) return null; // needs a secure context (https or localhost)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Fill `el` with the revealed grimoire and verify it against the commitment seen at the start.
 * @param {HTMLElement} el
 * @param {object} msg server 'victory' message
 * @param {string | null} commitmentSeen commitment received when the game started
 * @param {Map<string, object>} ingredients public catalogue
 * @param {import('./web3/verifyReveal.js').RoundSeen} [seen] what this browser saw of the round
 */
export async function showReveal(el, msg, commitmentSeen, ingredients, seen) {
  const chain = msg.reveal?.chain;
  const hash = chain || !msg.reveal ? null : await sha256Hex(JSON.stringify(msg.reveal));
  renderRevealLedger(el, { msg, hash, commitmentSeen, ingredients, verified: chain ? 'checking' : null });
  // FHEVM mode: the browser reads the chain itself rather than trusting the relay's strings
  if (chain) {
    const { verifyChainReveal } = await import('./web3/verifyReveal.js');
    const verified = await verifyChainReveal(msg, commitmentSeen, seen);
    if (msg.reveal?.chain === chain) renderRevealLedger(el, { msg, hash, commitmentSeen, ingredients, verified });
  }
  if (msg.restartIn == null) return; // still revealing: the countdown starts with the reveal
  const end = performance.now() + msg.restartIn;
  const tick = setInterval(() => {
    const left = Math.max(0, Math.round((end - performance.now()) / 1000));
    const count = el.querySelector('#restart-count');
    if (count) count.textContent = left;
    if (!left) clearInterval(tick);
  }, 500);
}
