import { ICONS } from './icons.js';
import { INGREDIENTS, stoneRule } from '../../shared/grimoire.js';
import { normalizeCode, isCode } from '../../shared/party.js';
import { copyText } from './clipboard.js';

// Minimal fantasy HUD: one focal element at a time (the interaction prompt), everything else
// small, frameless and contextual. Secondary info (controls, seal, room) lives in the menus.

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Hand-inked HUD art (Nano Banana, keyed to alpha, WebP). */
const HUD_ART = '/ui/hud/';

const keycaps = (s) => esc(s).replace(/\[([^\]]+)\]/g, '<kbd class="keycap">$1</kbd>');

/** Keep even a full stack with a detailed potion banner inside the bottom 40% of the view.
 * Measure the untransformed flow, so fitting never feeds back into the observer's layout. */
export function fitBottomHud(el) {
  if (!el) return;
  const fit = () => {
    const available = Math.max(0, window.innerHeight * 0.4 - parseFloat(getComputedStyle(el).bottom));
    el.style.setProperty('--hud-fit', String(Math.min(1, available / Math.max(1, el.offsetHeight))));
  };
  new ResizeObserver(fit).observe(el);
  window.addEventListener('resize', fit);
  fit();
}

let toastTimer = null;

/** Show a brief toast notification in the bottom-center stack. */
export function showToast(message, durationMs = 2400) {
  const el = document.getElementById('ui-toast');
  if (!el) return;
  el.innerHTML = `${ICONS.check()}<span>${esc(message)}</span>`;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), durationMs);
}

/** Wire the title / pause overlay: enter, resume, return to clearing, controls, invite, party status. */
export function initOverlayUI({ overlay, onEnter, onReturnClearing, onOpenWeb3Lobby, onJoinCode, onTutorial }) {
  let room = new URLSearchParams(location.search).get('room') ?? 'lobby';
  let hasEntered = false;

  /** The relay room this tab plays in: shown in the pause menu and its invite link. */
  const setRoom = (code) => {
    room = code || 'lobby';
    overlay.querySelectorAll('.room-code').forEach((el) => {
      el.textContent = `#${room}`;
    });
  };
  setRoom(room);

  const copyInvite = async (e) => {
    e?.stopPropagation();
    if (await copyText(location.href)) showToast(`Invite link for #${room} copied`);
    else showToast(`Share this URL to invite friends to #${room}`);
  };
  overlay.querySelectorAll('[data-action="copy-room"]').forEach((btn) => btn.addEventListener('click', copyInvite));
  overlay.querySelectorAll('[data-action="open-web3-lobby"]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onOpenWeb3Lobby?.();
    })
  );

  // Title screen: join a friend's party by typing its code
  const joinForm = overlay.querySelector('[data-action="join-code"]');
  if (joinForm) {
    const input = joinForm.elements.code;
    input.addEventListener('keydown', (e) => e.stopPropagation()); // typing is not playing
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = normalizeCode(input.value);
      if (!isCode(code)) {
        input.setAttribute('aria-invalid', 'true');
        showToast('A party code has 5 letters or digits.');
        return;
      }
      onJoinCode?.(code);
    });
  }

  const triggerEnter = (e) => {
    e?.stopPropagation();
    hasEntered = true;
    onEnter();
  };
  overlay.querySelector('[data-action="enter"]')?.addEventListener('click', triggerEnter);
  overlay.querySelector('[data-action="resume"]')?.addEventListener('click', triggerEnter);
  overlay.querySelector('[data-action="clearing"]')?.addEventListener('click', (e) => {
    onReturnClearing?.();
    triggerEnter(e);
  });

  overlay.querySelectorAll('[data-action="tutorial"]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onTutorial?.();
    })
  );

  // Controls are shown on demand, folded by default in both menus
  const controls = overlay.querySelectorAll('.controls-wrap');
  overlay.querySelectorAll('[data-action="toggle-controls"]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      btn.closest('.menu')?.querySelector('.controls-wrap')?.classList.toggle('collapsed');
    })
  );

  // Clicks inside a menu never fall through to the backdrop (which enters the game)
  overlay.querySelectorAll('.menu').forEach((panel) => panel.addEventListener('click', (e) => e.stopPropagation()));
  overlay.addEventListener('click', () => {
    hasEntered = true;
    onEnter();
  });

  const setMode = (mode) => {
    overlay.dataset.mode = mode;
    controls.forEach((c) => c.classList.add('collapsed'));
  };
  setMode('title');

  const setPartyStatus = (text) => {
    const clean = String(text || 'offline');
    const isLocal = /^local\b/i.test(clean);
    const isOffline = !isLocal && /offline|full/i.test(clean);
    const isConnecting = !isLocal && /connect/i.test(clean);
    const netEl = document.getElementById('net-status');
    if (netEl) {
      netEl.classList.toggle('offline', isOffline);
      netEl.classList.toggle('connecting', isConnecting);
      // Alone and connected (or local solo): nothing worth showing during play
      netEl.classList.toggle('solo', /^1 player$|^local · solo$/i.test(clean));
      netEl.innerHTML = `<span class="net-dot"></span><span>${esc(clean)}</span>`;
    }
    overlay.querySelectorAll('.party-status-text').forEach((el) => {
      el.textContent = isLocal
        ? clean === 'local · solo'
          ? 'Local solo · no wallet needed'
          : `${clean} · no wallet needed`
        : isOffline
          ? 'Clearing offline'
          : isConnecting
            ? 'Joining clearing…'
            : `${clean} in clearing`;
    });
  };
  setPartyStatus('local · solo');

  return {
    setMode,
    setPartyStatus,
    setRoom,
    markEntered() {
      hasEntered = true;
    },
    onUnlock() {
      setMode(hasEntered ? 'pause' : 'title');
    },
  };
}

/** The grimoire commitment, shown on demand in the pause menu. */
export function renderSeal(el, commitment) {
  if (!el || !commitment) return;
  // On chain the seal is the createRoom transaction (its encrypted table), else a SHA-256 commitment
  const onChain = /^0x[0-9a-f]{64}$/i.test(commitment);
  el.title = onChain ? `Grimoire sealed on Sepolia by the createRoom transaction ${commitment}` : `SHA-256 grimoire seal: ${commitment}`;
  el.innerHTML = `Grimoire sealed${onChain ? ' on chain' : ''} · <code>${esc(commitment.slice(0, 16))}…</code>`;
}

/** Night clock (top-right): time, time left, a pocket watch, and the 3 portal stone sockets. */
export function renderClock(el, { clock, countdown, placed, open, late }) {
  if (!el) return;
  const key = `${clock}|${countdown}|${placed}|${open ? 1 : 0}|${late ? 1 : 0}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.classList.toggle('late', !!late);
  el.classList.toggle('portal-open', !!open);

  const sockets = [0, 1, 2]
    .map((i) => `<span class="socket${i < placed ? ' lit' : ''}">${i < placed ? `<img class="hud-icon" src="${HUD_ART}crystal.webp" alt="" />` : ''}</span>`)
    .join('');
  el.innerHTML = `
    <div class="clock-row">
      <div class="clock-text">
        <div class="clock-time">${esc(clock)}</div>
        <div class="clock-sub">${late ? 'Midnight in ' : ''}${esc(countdown)}${late ? '' : ' left'}</div>
      </div>
      <img class="hud-icon clock-watch" src="${HUD_ART}watch.webp" alt="" />
    </div>
    <div class="clock-stones" title="Portal stones">${sockets}<span class="stones-count">${open ? 'Portal open' : `${placed}/3 stones`}</span></div>`;
}

/** What the player holds (top-left), one line: name and its key. */
export function renderHeldItem(el, { hand, pouch = [], stone, ingredients }) {
  if (!el) return;
  const key = stone !== null ? `stone:${stone}` : hand ? `hand:${[hand, ...pouch].join()}` : '';
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  if (!key) {
    el.className = '';
    el.innerHTML = '';
    return;
  }
  const ing = stone !== null ? null : ingredients.get(hand);
  const name = stone !== null ? 'Portal Rune Stone' : ing?.name ?? hand;
  const icon =
    stone !== null
      ? `<img class="hud-icon held-icon" src="${HUD_ART}crystal.webp" alt="" />`
      : `<img class="hud-icon held-icon" src="${HUD_ART}herb.webp" alt="" /><span class="held-dot" style="--item-color:${esc(ing?.color ?? '#d7a54c')}"></span>`;
  el.className = stone !== null ? 'is-stone' : '';
  el.title = stone !== null ? 'Click or G: hurl stone · E: set in portal · Q: put down' : '';
  // Every item is visible in the palms; show the same recipe/pour order here.
  const more = stone !== null ? '' : pouch.map((id) => `<span class="held-more"><span class="held-dot" style="--item-color:${esc(ingredients.get(id)?.color ?? '#d7a54c')}"></span>${esc(ingredients.get(id)?.name ?? id)}</span>`).join('');
  el.innerHTML = `${icon}<span class="held-name">${esc(name)}</span>${more}${pouch.length && stone === null ? `<span class="held-more">Holding ${1 + pouch.length} ingredients</span>` : ''}`;
}

/** Potion quick-slots (under the held item): number + recipe, the selected one highlighted. */
/** Padlock of the private tasting note: drawn inline so it takes the slot's ink colour. */
const LOCK_SVG =
  '<svg class="note-lock" viewBox="0 0 12 14" aria-hidden="true"><path d="M3 6V4.2a3 3 0 0 1 6 0V6" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="1.5" y="6" width="9" height="7" rx="1.4" fill="currentColor"/></svg>';
/** What the brewer's private note says, by its decryption state (notebook.notes). */
const NOTE_TEXT = { reading: 'Decrypting your private note…', unstable: 'Unstable: it will explode', stable: 'Stable: no explosion', unreadable: 'Private note unreadable' };

/** Display names of the public ingredient catalogue, used before `welcome` fills the room map. */
const INGREDIENT_NAMES = new Map(INGREDIENTS.map((i) => [i.id, i.name]));

const resolveIngredientName = (id, ingredientNames) => ingredientNames?.get(id) ?? INGREDIENT_NAMES.get(id) ?? id;

/** A clue's property in words: what a negative and a positive value do to the drinker. */
const CLUE_WORDS = {
  size: ['Size', 'smaller', 'bigger'],
  gravity: ['Gravity', 'lighter', 'heavier'],
  speed: ['Speed', 'slower', 'faster'],
  instability: ['Instability', 'steadier', 'more explosive'],
};

/** "Size -3: makes a potion smaller", the one fact a private clue states. */
export function describeClue({ property, value }) {
  const [label, less, more] = CLUE_WORDS[property];
  const signed = value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0';
  return `${label} ${signed}: ${value ? `makes a potion ${value < 0 ? less : more}` : `no effect on ${label.toLowerCase()}`}`;
}

/**
 * This player's private clue for the round (issue #86): one property of one ingredient, which no
 * other player holds. `clue`: null (none), or { state: 'reading' | 'unreadable' }, or
 * { state: 'ready', ingredient, property, value, sealed }; `sealed`: decrypted from the chain by
 * this browser (FHEVM) rather than sent by the relay (local grimoire).
 */
export function renderPrivateClue(el, clue, ingredientNames) {
  if (!el) return;
  if (!clue) {
    el.innerHTML = '';
    return;
  }
  const head = `<small class="clue-head">${LOCK_SVG}Your private clue<em>only you can read this</em></small>`;
  const body =
    clue.state === 'ready'
      ? `<b>${esc(resolveIngredientName(clue.ingredient, ingredientNames))}</b><span>${esc(describeClue(clue))}</span><small class="clue-foot">Each player holds a different one: tell your team (${'<kbd class="keycap">Enter</kbd>'})</small>`
      : `<span class="clue-wait">${clue.state === 'reading' ? 'Decrypting your private clue…' : 'Private clue unreadable'}</span>`;
  el.title = clue.sealed === false ? 'Sent to you alone by the game server (local grimoire).' : 'The contract granted this value to your session key alone; your browser decrypted it.';
  el.className = clue.state;
  el.innerHTML = head + body;
}

/**
 * Satchel slots: the recipe of a potion this player brewed, and under it their private tasting
 * note (FHEVM: decrypted in this browser only, "only you can read this").
 */
export function renderBeltSlots(el, { belt, selected, mine, notes = new Map(), ingredientNames }) {
  if (!el) return;
  el.innerHTML = belt
    .map((id, i) => {
      const key = mine.get(id);
      const label = key
        ? key
            .split('+')
            .map((k) => resolveIngredientName(k, ingredientNames))
            .join(' + ')
        : 'Mystery elixir';
      const state = key && notes.get(id);
      const note = state
        ? `<small class="private-note ${state}" title="Private tasting note: only you can read this. The contract granted it to your session key alone.">${LOCK_SVG}${esc(NOTE_TEXT[state])}<em>only you can read this</em></small>`
        : '';
      return `<div class="slot${i === selected ? ' sel' : ''}${key ? '' : ' mystery'}"><kbd class="keycap">${i + 1}</kbd><span>${esc(label)}${note}</span></div>`;
    })
    .join('');
}

/**
 * The grimoire key under the clock (top right). While the book is open it lists the book's
 * controls instead, so no prompt sits over the pages.
 */
export function renderBookHint(el, open) {
  if (!el) return;
  const key = open ? 'open' : 'closed';
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.classList.toggle('book-open', open);
  el.innerHTML = open
    ? ['[LMB / →] next page', '[RMB / ←] previous page', '[1–3] chapters', '[N] close'].map((l) => `<div>${keycaps(l)}</div>`).join('')
    : keycaps('[N] Grimoire');
}

/** Interaction prompt at the foot of the bottom-center stack. */
export function renderHint(el, parts) {
  if (!el) return;
  const raw = parts.join('   ');
  if (el.dataset.raw === raw) return;
  el.dataset.raw = raw;
  el.innerHTML = parts
    .map((p) => `<span class="hint-part">${p.split(' · ').map((c) => `<span>${keycaps(c)}</span>`).join('<span class="hint-sep">·</span>')}</span>`)
    .join('<span class="hint-sep">|</span>');
}

/** Active potion effect (bottom-center): a vial and a tag whose ink bar drains with the time left. */
export function renderEffect(el, { description, seconds, total = 0 }) {
  if (!el) return;
  const key = seconds > 0 ? `${description}|${seconds}` : '';
  if (el.dataset.key === key) return;
  const wasOn = !!el.dataset.key;
  el.dataset.key = key;
  if (!key) {
    el.innerHTML = '';
    return;
  }
  const p = total > 0 ? Math.max(0, Math.min(1, seconds / total)).toFixed(3) : 1;
  if (!wasOn || !el.querySelector('.fx-tag')) {
    el.innerHTML = `<img class="hud-icon fx-vial" src="${HUD_ART}vial.webp" alt="" /><div class="fx-tag"><span class="fx-name"></span><span class="fx-time"></span><span class="fx-bar"><i></i></span></div>`;
  }
  el.querySelector('.fx-name').textContent = description;
  el.querySelector('.fx-time').textContent = `${seconds}s`;
  el.querySelector('.fx-bar').style.setProperty('--p', p);
}

let bannerTimer = null;

function applyBanner(el, html) {
  const plain = html.replace(/<[^>]+>/g, '');
  el.classList.toggle('tone-danger', /midnight|trembles|explodes|acid burns/i.test(plain));
  el.classList.toggle('tone-portal', /portal awakens|went through/i.test(plain));
  el.innerHTML = html;
  el.classList.add('visible');
}

/** Short announcement in the bottom stack; danger and portal events get their own tone. */
export function showBanner(el, html, seconds = 5) {
  if (!el) return;
  applyBanner(el, html);
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.remove('visible'), seconds * 1000);
}

/**
 * Banner queue for `#hud-banner`.
 * - `defer: true` holds a banner until `canShow()` is true (boot screen gone, menus hidden) and
 *   `flush()` is called, so startup banners never expire unseen behind `#boot` or the title screen.
 * - `queue: true` waits behind any currently visible banner instead of overwriting it (e.g. a
 *   lower-priority off-chain notice after the private clue banner).
 * - `priority` orders queued banners (higher first); `key` deduplicates queued banners.
 */
export function createBannerController(
  el,
  { canShow = () => true, setTimeout: schedule = setTimeout, clearTimeout: cancel = clearTimeout } = {},
) {
  let active = null;
  const pending = [];

  const enqueue = (entry) => {
    if (entry.key) {
      const existing = pending.findIndex((p) => p.key === entry.key);
      if (existing !== -1) pending.splice(existing, 1);
    }
    const at = pending.findIndex((p) => p.priority < entry.priority);
    if (at === -1) pending.push(entry);
    else pending.splice(at, 0, entry);
  };

  const display = (entry) => {
    if (!el) return;
    if (active) cancel(active.timer);
    applyBanner(el, entry.html);
    const current = {
      key: entry.key,
      priority: entry.priority,
      timer: schedule(() => {
        if (active !== current) return;
        active = null;
        el.classList.remove('visible');
        flush();
      }, entry.seconds * 1000),
    };
    active = current;
  };

  const flush = () => {
    if (!el || active || !pending.length) return;
    const idx = pending.findIndex((p) => !p.defer || canShow());
    if (idx === -1) return;
    display(pending.splice(idx, 1)[0]);
  };

  const show = (html, seconds = 5, { defer = false, queue = false, priority = 0, key = null } = {}) => {
    if (!el) return;
    const entry = { html, seconds, key, priority, defer };
    if (defer && !canShow()) {
      enqueue(entry);
      return;
    }
    if (queue && (active || pending.length)) {
      enqueue(entry);
      return;
    }
    if (key) {
      const idx = pending.findIndex((p) => p.key === key);
      if (idx !== -1) pending.splice(idx, 1);
    }
    display(entry);
  };

  const drop = (key) => {
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].key === key) pending.splice(i, 1);
    }
  };

  const clear = () => {
    pending.length = 0;
    if (active) {
      cancel(active.timer);
      active = null;
    }
    el?.classList.remove('visible');
  };

  return { show, flush, drop, clear };
}

/** Append a chat line to the bottom-left log; lines fade after 12 s. */
export function pushChatLine(chatLog, name, text) {
  const line = document.createElement('div');
  line.className = 'chat-line';
  const author = document.createElement('span');
  author.className = 'chat-author';
  author.textContent = `${name}:`;
  line.append(author, document.createTextNode(` ${text}`));
  chatLog.append(line);
  while (chatLog.children.length > 7) chatLog.firstChild.remove();
  setTimeout(() => line.classList.add('old'), 12000);
}

/**
 * Midnight game over: a plain card over black, after the spectre's bite. Time of the night, the
 * stones found, and Play again (once the grimoire is revealed: the next night starts only when a
 * player asks for it). The grimoire stays one click away.
 */
export function renderGameOver(el, { msg }) {
  if (!el) return;
  const s = Math.floor((msg.ms ?? 0) / 1000);
  const time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const found = Math.max(0, Math.min(3, msg.stones ?? 0));
  const runes = [0, 1, 2].map((i) => `<span class="rune${i < found ? ' lit' : ''}">${ICONS.runeGlyph(i)}</span>`).join('');
  el.innerHTML = `
    <div class="gameover-card" role="dialog" aria-labelledby="gameover-title">
      <h2 id="gameover-title">Game Over</h2>
      <p class="gameover-sub">Midnight struck before the portal opened. The spectre ate you.</p>
      <dl class="gameover-stats">
        <div><dt>Time</dt><dd>${esc(time)}</dd></div>
        <div><dt>Stones found</dt><dd><span class="gameover-runes">${runes}</span>${found}/3</dd></div>
      </dl>
      <div class="gameover-actions">
        ${againButton(msg)}
        <button class="btn btn-link" data-action="grimoire">The unsealed grimoire</button>
      </div>
    </div>`;
  el.classList.add('visible');
}

/** Play again, for every player of the room: disabled while the grimoire is being revealed. */
const againButton = (msg) =>
  msg.revealing
    ? '<button class="btn btn-primary" data-action="again" disabled>Play again once the grimoire is revealed</button>'
    : '<button class="btn btn-primary" data-action="again">Play again</button>';

/** Victory / midnight game over: the unsealed grimoire, with the seal proof folded on demand. */
export function renderRevealLedger(el, { msg, hash, commitmentSeen, ingredients, verified = null }) {
  const PROPERTY_LABELS = { size: 'Size', gravity: 'Gravity', speed: 'Speed', instability: 'Instability' };
  const LOCK_LABELS = { leap: 'a long leap', giant: 'a high reach', tiny: 'a tiny form' };
  const SPOT_LABELS = { island: 'Acid island', ledge: 'Sheer ledge', burrow: 'Narrow burrow' };

  const chain = msg.reveal?.chain;
  const tx = (h) => (h ? `<a href="https://sepolia.etherscan.io/tx/${esc(h)}" target="_blank" rel="noopener"><code>${esc(h.slice(0, 18))}…</code></a>` : '<i>verified on chain</i>');
  let verdict;
  let seal;
  if (msg.revealing) verdict = `<span class="warn">Decrypting the grimoire on Sepolia, the Zama KMS proof is checked on chain…</span>`;
  else if (!msg.reveal) verdict = `<span class="bad">The grimoire could not be decrypted on chain this time</span>`;
  else if (chain) {
    // FHEVM mode: the table was encrypted on Sepolia from the start; finalizeReveal checked the KMS proof
    // `verified`: this browser's own reads of Sepolia (src/web3/verifyReveal.js), not the relay's word
    if (verified === 'checking') verdict = `<span class="warn">Checking the reveal on Sepolia…</span>`;
    else if (verified?.ok)
      verdict = `<span class="ok">${ICONS.check()} Checked on Sepolia by this browser: the room sealed at the start, ${verified.effects} effect(s) you saw, each proven by the Zama KMS, ${verified.stones} stone(s) opened by the contract${verified.won ? ' and its RoomWon' : ''}, and a grimoire revealed after the contract verified its KMS proof, exactly this one</span>`;
    else verdict = `<span class="bad">Not verified: ${esc(verified?.reason ?? 'no check ran')}</span>`;
    seal = `
            <div class="seal-row"><span>Sealed on Sepolia (room ${esc(chain.roomId)})</span>${tx(chain.createTx)}</div>
            <div class="seal-row"><span>Contract</span><code>${esc(chain.contract)}</code></div>
            <div class="seal-row"><span>Revealed</span>${tx(chain.revealTx)}</div>
            <div class="seal-row"><span>Proof checked</span>${tx(chain.finalizeTx)}</div>`;
  } else if (hash === null) verdict = `<span class="warn">Seal check unavailable (open over https or localhost to verify SHA-256)</span>`;
  else if (hash === commitmentSeen && hash === msg.commitment)
    verdict = `<span class="ok">${ICONS.check()} Grimoire seal verified — matches the night's starting commitment</span>`;
  else verdict = `<span class="bad">Seal broken — revealed grimoire does not match starting commitment</span>`;

  const props = Object.keys(PROPERTY_LABELS);
  const cell = (v) => `<td class="v${Math.sign(v) + 1}">${v > 0 ? '+' : ''}${v}</td>`;
  const rows = (msg.reveal?.table ?? [])
    .map((row) => {
      const ing = ingredients.get(row.id);
      return `<tr><th><span class="chip" style="--c:${esc(ing?.color ?? '#888')}">${esc(ing?.name ?? row.id)}</span></th>${props.map((p) => cell(row[p])).join('')}</tr>`;
    })
    .join('');
  // The stone rule is public: listed from the game's own copy, not from the relay's reveal
  const trials = stoneRule()
    .map((l, i) => `<li>${ICONS.runeGlyph(i)}<span><b>${esc(SPOT_LABELS[l.spot] ?? l.spot)}:</b> ${esc(LOCK_LABELS[l.goal] ?? l.goal)}</span></li>`)
    .join('');

  const lost = msg.t === 'midnight';
  const minutes = Math.floor(msg.ms / 60000);
  const seconds = Math.floor((msg.ms % 60000) / 1000);
  // Keep the live reward node (and its handlers) through asynchronous proof-ledger refreshes.
  const reward = el.ownerDocument?.getElementById('skin-reward');

  el.classList.toggle('is-lost', lost);
  el.innerHTML = `
    <div class="reveal-sheet">
      <header>
        <h2>${lost ? 'Midnight. The monster devoured you all.' : 'The portal is open: you escaped the night!'}</h2>
        <p class="reveal-stats">${esc(msg.team.join(', '))} · ${minutes}m ${String(seconds).padStart(2, '0')}s · ${msg.stones ?? 0}/3 stones · ${msg.brews} brewed · ${msg.drinks} drunk</p>
      </header>
      ${lost ? '' : `<div data-reward-slot></div>
      <div class="restart">
        ${againButton(msg)}
        <a class="btn btn-link" href="?web3=1">Lobby</a><span class="reward-pending-hint">NFT still in progress · keep this page open.</span>
      </div>`}
      <div class="reveal-body">
        <section>
          <h3>The Unsealed Grimoire</h3>
          <table>
            <thead><tr><th>Reagent</th>${props.map((p) => `<th>${PROPERTY_LABELS[p]}</th>`).join('')}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
          <p class="rule">A potion sums its reagents' values · Size → scale 2^(S/3) · Gravity → ×(1 + 0.2 G) · Speed → ×(1 + 0.25 V) · Instability ≥ 3 → explosion</p>
        </section>
        <aside>
          <h3>Runestone Trials</h3><ul class="locks">${trials}</ul>
          <details class="seal">
            <summary>${verdict}</summary>
${seal ?? `
            <div class="seal-row"><span>Seal published at start</span><code>${esc(commitmentSeen ?? '?')}</code></div>
            <div class="seal-row"><span>SHA-256 (revealed grimoire)</span><code>${esc(hash ?? '?')}</code></div>`}
          </details>
        </aside>
      </div>
      ${lost ? `<p class="restart">${againButton(msg)}</p>` : ''}
    </div>`;
  if (reward) {
    const slot = el.querySelector('[data-reward-slot]');
    (slot ?? el.ownerDocument.body).append(reward);
  }
  el.classList.add('visible');
}

/**
 * Victory: a burst of gold and rune-blue stars from the middle of the screen, drawn above the
 * reveal panel (the 3D burst at the portal sits behind it). Removes itself once played.
 */
export function celebrateVictory() {
  const burst = document.createElement('div');
  burst.className = 'victory-burst';
  burst.setAttribute('aria-hidden', 'true');
  const n = 28;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
    const r = 34 + Math.random() * 22; // vmin
    const s = document.createElement('span');
    s.style.setProperty('--x', `${Math.cos(a) * r}vmin`);
    s.style.setProperty('--y', `${Math.sin(a) * r * 0.8}vmin`);
    s.style.setProperty('--d', `${Math.random() * 0.25}s`);
    s.style.setProperty('--s', (0.6 + Math.random() * 0.8).toFixed(2));
    if (i % 2) s.classList.add('rune');
    burst.appendChild(s);
  }
  document.body.appendChild(burst);
  setTimeout(() => burst.remove(), 2600);
}
