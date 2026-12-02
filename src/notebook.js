// The player's private notebook (recipes they brewed and what those potions did) and the
// end-of-game grimoire reveal, with the check of the reveal against the commitment the server
// published when the game started.

/** Human-readable effect. */
export function describeEffect(e) {
  if (!e) return '?';
  if (e.backfire) return 'EXPLOSION';
  const parts = [];
  if (e.scale !== 1) parts.push(e.scale < 1 ? `petit ×${e.scale}` : `géant ×${e.scale}`);
  if (e.gravity !== 1) parts.push(`gravité ×${e.gravity}`);
  if (e.speed !== 1) parts.push(`vitesse ×${e.speed}`);
  return parts.length ? parts.join(' · ') : 'aucun effet';
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class Notebook {
  /** @param {HTMLElement} el */
  constructor(el) {
    this.el = el;
    this.ingredients = new Map();
    this.entries = new Map(); // recipe key -> { recipe, effects: [], pending }
    this.mine = new Map(); // potion id -> recipe key (potions this player brewed)
    this.render();
  }

  setIngredients(list) {
    this.ingredients = new Map(list.map((i) => [i.id, i]));
    this.render();
  }

  clear() {
    this.entries.clear();
    this.mine.clear();
    this.render();
  }

  /** This player brewed potion `id` from `recipe`. */
  brewed(id, recipe) {
    const key = [...recipe].sort().join('+');
    if (!this.entries.has(key)) this.entries.set(key, { recipe: [...recipe].sort(), effects: [], pending: 0 });
    this.entries.get(key).pending += 1;
    this.mine.set(id, key);
    this.render();
  }

  /** Someone drank potion `id`; if this player brewed it, the effect is now known. */
  drank(id, effect) {
    const key = this.mine.get(id);
    if (!key) return null;
    this.mine.delete(id);
    const entry = this.entries.get(key);
    entry.pending -= 1;
    const text = describeEffect(effect);
    if (!entry.effects.includes(text)) entry.effects.push(text);
    this.render();
    return entry.recipe;
  }

  chips(recipe) {
    return recipe
      .map((id) => {
        const ing = this.ingredients.get(id);
        return `<span class="chip" style="--c:${esc(ing?.color ?? '#888')}">${esc(ing?.name ?? id)}</span>`;
      })
      .join('');
  }

  render() {
    const rows = [...this.entries.values()]
      .reverse() // newest first: the panel clips the oldest
      .map((e) => {
        const status = e.effects.length ? e.effects.map(esc).join(' / ') : '';
        const pending = e.pending ? `<span class="pending">${e.pending} potion${e.pending > 1 ? 's' : ''} pas encore bue${e.pending > 1 ? 's' : ''}</span>` : '';
        const cls = e.effects.includes('EXPLOSION') ? 'boom' : '';
        return `<li><div>${this.chips(e.recipe)}</div><div class="fx ${cls}">${status}${status && pending ? ' · ' : ''}${pending}</div></li>`;
      })
      .join('');
    this.el.innerHTML = `<h3>CARNET <small>privé</small></h3>${rows ? `<ul>${rows}</ul>` : '<p>Aucune recette essayée.<br>Mets 2-3 ingrédients dans le chaudron, [R] pour brasser.</p>'}`;
  }
}

async function sha256Hex(text) {
  if (!globalThis.crypto?.subtle) return null; // needs a secure context (https or localhost)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const PROPERTY_LABELS = { size: 'Taille', gravity: 'Gravité', speed: 'Vitesse', instability: 'Instabilité' };

/**
 * Fill `el` with the revealed grimoire and verify it against the commitment seen at the start.
 * @param {HTMLElement} el
 * @param {object} msg server 'victory' message
 * @param {string | null} commitmentSeen commitment received when the game started
 * @param {Map<string, object>} ingredients public catalogue
 */
export async function showReveal(el, msg, commitmentSeen, ingredients) {
  const hash = await sha256Hex(JSON.stringify(msg.reveal));
  let verdict;
  if (hash === null) verdict = '<span class="warn">Vérification indisponible (page non sécurisée : ouvre-la en https ou localhost)</span>';
  else if (hash === commitmentSeen && hash === msg.commitment) verdict = '<span class="ok">✓ Grimoire identique à celui scellé au début de la partie</span>';
  else verdict = '<span class="bad">✗ Le grimoire révélé ne correspond pas au sceau du début : triche du serveur !</span>';

  const props = Object.keys(PROPERTY_LABELS);
  const cell = (v) => `<td class="v${Math.sign(v) + 1}">${v > 0 ? '+' : ''}${v}</td>`;
  const rows = msg.reveal.table
    .map((row) => {
      const ing = ingredients.get(row.id);
      return `<tr><th><span class="chip" style="--c:${esc(ing?.color ?? '#888')}">${esc(ing?.name ?? row.id)}</span></th>${props.map((p) => cell(row[p])).join('')}</tr>`;
    })
    .join('');
  const minutes = Math.floor(msg.ms / 60000);
  const seconds = Math.floor((msg.ms % 60000) / 1000);
  el.innerHTML = `
    <h2>Évasion réussie !</h2>
    <p>${esc(msg.team.join(', '))} · ${minutes} min ${String(seconds).padStart(2, '0')} s · ${msg.brews} potions brassées · ${msg.drinks} bues</p>
    <h3>Le grimoire secret</h3>
    <table><tr><th></th>${props.map((p) => `<th>${PROPERTY_LABELS[p]}</th>`).join('')}</tr>${rows}</table>
    <p class="rule">Une potion additionne les propriétés de ses ingrédients · Taille → échelle 2^(T/3) · Gravité → ×(1 + 0,2 G) · Vitesse → ×(1 + 0,25 V) · Instabilité ≥ 3 → explosion</p>
    <p class="seal">Sceau publié au départ : <code>${esc(commitmentSeen ?? '?')}</code><br>SHA-256(grimoire révélé) : <code>${esc(hash ?? '?')}</code><br>${verdict}</p>
    <p class="restart">Nouvelle partie, nouveau grimoire dans <span id="restart-count">${Math.round(msg.restartIn / 1000)}</span> s</p>`;
  el.classList.add('visible');
  const end = performance.now() + msg.restartIn;
  const tick = setInterval(() => {
    const left = Math.max(0, Math.round((end - performance.now()) / 1000));
    const count = el.querySelector('#restart-count');
    if (count) count.textContent = left;
    if (!left) clearInterval(tick);
  }, 500);
}
