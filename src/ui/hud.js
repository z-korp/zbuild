import { ICONS } from './icons.js';

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

let toastTimer = null;

/** Show a brief bottom-right parchment toast notification. */
export function showToast(message, durationMs = 2400) {
  const el = document.getElementById('ui-toast');
  if (!el) return;
  el.innerHTML = `${ICONS.check()}<span>${esc(message)}</span>`;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), durationMs);
}

/**
 * Initialize the Illuminated Field Grimoire title/lobby & pause overlay, custom SVG ornaments,
 * room invite copying, and party status synchronization.
 */
export function initOverlayUI({ overlay, onEnter, onReturnClearing }) {
  const room = new URLSearchParams(location.search).get('room') ?? 'lobby';
  let hasEntered = false;

  // Populate decorative SVG ornaments & button icons
  const mossSlot = overlay.querySelector('.binding-moss');
  if (mossSlot) mossSlot.innerHTML = ICONS.mossCorner();
  overlay.querySelectorAll('[data-icon]').forEach((node) => {
    const fn = ICONS[node.dataset.icon];
    if (fn) node.innerHTML = fn();
  });
  const bookHint = document.getElementById('book-hint');
  if (bookHint) {
    bookHint.innerHTML = `${ICONS.grimoire()}<kbd class="keycap keycap-dark">N</kbd><span>Grimoire</span>`;
  }

  // Room invite code tags
  overlay.querySelectorAll('.room-code').forEach((el) => {
    el.textContent = `#${room}`;
  });

  const copyInvite = async (e) => {
    e?.stopPropagation();
    const url = location.href;
    try {
      await navigator.clipboard.writeText(url);
      showToast(`Room #${room} invite copied`);
    } catch {
      showToast(`Share this URL to join #${room}`);
    }
  };

  overlay.querySelectorAll('[data-action="copy-room"]').forEach((btn) => {
    btn.addEventListener('click', copyInvite);
  });

  const enterBtn = overlay.querySelector('[data-action="enter"]');
  const resumeBtn = overlay.querySelector('[data-action="resume"]');
  const clearingBtn = overlay.querySelector('[data-action="clearing"]');
  const controlsBtn = overlay.querySelector('[data-action="toggle-controls"]');
  const pauseControls = overlay.querySelector('.pause-controls-wrap');

  const triggerEnter = (e) => {
    e?.stopPropagation();
    hasEntered = true;
    onEnter();
  };

  enterBtn?.addEventListener('click', triggerEnter);
  resumeBtn?.addEventListener('click', triggerEnter);
  clearingBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    onReturnClearing?.();
    hasEntered = true;
    onEnter();
  });
  controlsBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    pauseControls?.classList.toggle('collapsed');
  });

  // Prevent clicking inside the grimoire card itself from accidentally starting while editing/clicking
  const card = overlay.querySelector('.grimoire-binding');
  card?.addEventListener('click', (e) => e.stopPropagation());

  // Clicking the dark forest backdrop outside the folio also enters/resumes cleanly
  overlay.addEventListener('click', () => {
    hasEntered = true;
    onEnter();
  });

  const setMode = (mode) => {
    overlay.dataset.mode = mode;
    if (mode === 'pause') pauseControls?.classList.add('collapsed');
  };
  setMode('title');

  const setPartyStatus = (text) => {
    const netEl = document.getElementById('net-status');
    const clean = String(text || 'offline');
    const isOffline = /offline|full/i.test(clean);
    const isConnecting = /connect/i.test(clean);
    if (netEl) {
      netEl.classList.toggle('offline', isOffline);
      netEl.classList.toggle('connecting', isConnecting);
      netEl.innerHTML = `<span class="net-dot"></span>${ICONS.lantern()}<span>${esc(clean)}</span>`;
    }
    overlay.querySelectorAll('.party-status-text').forEach((el) => {
      el.textContent = isOffline ? 'Clearing offline' : isConnecting ? 'Joining clearing…' : `${clean} in clearing`;
    });
  };

  // Seed initial state before first net callback fires
  setPartyStatus('connecting…');

  return {
    setMode,
    setPartyStatus,
    markEntered() {
      hasEntered = true;
    },
    onUnlock() {
      setMode(hasEntered ? 'pause' : 'title');
    },
  };
}

/** Render the top-center wax-sealed grimoire commitment pill. */
export function renderSeal(el, commitment) {
  if (!el || !commitment) return;
  el.title = `SHA-256 Grimoire Seal: ${commitment}`;
  el.innerHTML = `<span class="seal-medallion">${ICONS.waxSeal()}</span><span class="seal-label">Grimoire Sealed</span><span class="seal-hash">${esc(commitment.slice(0, 14))}…</span>`;
}

/** Render the carved-wood & brass night timepiece + 3 portal rune socket pips. */
export function renderClock(el, { clock, countdown, progress, placed, open, late }) {
  if (!el) return;
  const key = `${clock}|${countdown}|${placed}|${open ? 1 : 0}|${late ? 1 : 0}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.classList.toggle('late', !!late);
  el.classList.toggle('portal-open', !!open);

  const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
  const pips = [0, 1, 2]
    .map((i) => `<span class="stone-pip${i < placed ? ' lit' : ''}">${ICONS.stone()}</span>`)
    .join('');
  const stonesLabel = open ? `${ICONS.portal()} Portal Open!` : `Portal Stones ${placed}/3`;

  el.innerHTML = `
    <div class="clock-top">
      <div class="clock-dial">${late ? ICONS.midnight() : ICONS.moon()}</div>
      <div class="clock-readout">
        <b>${esc(clock)}</b>
        <span class="clock-sub">${late ? 'Midnight approaches · ' : 'Midnight in '}${esc(countdown)}</span>
      </div>
    </div>
    <div class="clock-bar"><div class="clock-fill" style="width:${pct}%"></div></div>
    <div class="stones">
      <span>${stonesLabel}</span>
      <span class="stone-pips">${pips}</span>
    </div>`;
}

/** Render the top-left Held Item apothecary luggage tag (foraged ingredient or portal stone). */
export function renderHeldItem(el, { hand, stone, ingredients }) {
  if (!el) return;
  const key = stone !== null ? `stone:${stone}` : hand ? `hand:${hand}` : '';
  if (el.dataset.key === key) return;
  el.dataset.key = key;

  if (!key) {
    el.className = '';
    el.innerHTML = '';
    return;
  }

  if (stone !== null) {
    el.className = 'is-stone';
    el.innerHTML = `
      <div class="held-eyebrow">${ICONS.stone()}<span>Carrying Relic</span></div>
      <div class="held-row">
        <div class="held-swatch" style="--item-color:#67ddf0">${ICONS.stone()}</div>
        <div>
          <div class="held-name">Portal Rune Stone</div>
          <div class="held-sub">Set in matching pillar with <kbd class="keycap keycap-dark">E</kbd></div>
        </div>
      </div>`;
    return;
  }

  const ing = ingredients.get(hand);
  const name = ing?.name ?? hand;
  const color = ing?.color ?? '#cca052';
  el.className = '';
  el.innerHTML = `
    <div class="held-eyebrow">${ICONS.herb()}<span>In Hand</span></div>
    <div class="held-row">
      <div class="held-swatch" style="--item-color:${esc(color)}">${ICONS.herb()}</div>
      <div>
        <div class="held-name">${esc(name)}</div>
        <div class="held-sub">Pour in cauldron or drop with <kbd class="keycap">E</kbd></div>
      </div>
    </div>`;
}

/** Render the stitched potion satchel slots on the left HUD rail. */
export function renderBeltSlots(el, { belt, selected, mine, ingredientNames }) {
  if (!el) return;
  if (!belt.length) {
    el.innerHTML = '';
    return;
  }
  const slots = belt
    .map((id, i) => {
      const key = mine.get(id);
      const isMystery = !key;
      const label = key
        ? key
            .split('+')
            .map((k) => ingredientNames.get(k) ?? k)
            .join(' + ')
        : 'Mystery brew';
      return `<div class="slot${i === selected ? ' sel' : ''}">
        <kbd class="keycap${i === selected ? '' : ' keycap-dark'}">${i + 1}</kbd>
        <span class="slot-flask">${ICONS.flask()}</span>
        <span class="slot-label${isMystery ? ' mystery' : ''}">${esc(label)}</span>
      </div>`;
    })
    .join('');

  el.innerHTML = `<div class="belt-title">${ICONS.flask()}<span>Potion Satchel</span></div>${slots}`;
}

/** Format interaction hint text cleanly with engraved keycap chips while keeping textContent intact. */
export function renderHint(el, parts, low) {
  if (!el) return;
  const raw = parts.join('   ');
  el.classList.toggle('low', !!low);
  if (el.dataset.raw === raw) return;
  el.dataset.raw = raw;
  if (!raw) {
    el.innerHTML = '';
    return;
  }
  const formatted = parts
    .map((p) => {
      const chunks = p
        .split(' · ')
        .map((c) => `<span class="hint-chunk">${esc(c).replace(/\[([^\]]+)\]/g, '<kbd class="keycap keycap-dark">$1</kbd>')}</span>`)
        .join('<span class="hint-sep">·</span>');
      return `<span class="hint-part">${chunks}</span>`;
    })
    .join('<span class="hint-sep">|</span>');
  el.innerHTML = formatted;
}

/** Render the bottom-center active potion elixir pill. */
export function renderEffect(el, { description, seconds }) {
  if (!el) return;
  const key = seconds > 0 ? `${description}|${seconds}` : '';
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  if (!key) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML = `<span class="fx-icon">${ICONS.sparkle()}</span><span class="fx-tag">Elixir</span><span>${esc(description)}</span><span class="fx-time">${seconds}s</span>`;
}

let bannerTimer = null;

/** Show a contextual parchment toast banner near the top of the viewport. */
export function showBanner(el, html, seconds = 5) {
  if (!el) return;
  const plain = html.replace(/<[^>]+>/g, '');
  let icon = ICONS.cauldron();
  let tone = '';
  if (/midnight|trembles|explodes|acid burns/i.test(plain)) {
    icon = /explodes|acid/i.test(plain) ? ICONS.sparkle() : ICONS.midnight();
    tone = 'tone-danger';
  } else if (/portal awakens|went through/i.test(plain)) {
    icon = ICONS.portal();
    tone = 'tone-portal';
  } else if (/stone/i.test(plain)) {
    icon = ICONS.stone();
  } else if (/wears off|new game/i.test(plain)) {
    icon = ICONS.grimoire();
  }

  el.classList.remove('tone-danger', 'tone-portal');
  if (tone) el.classList.add(tone);
  el.innerHTML = `<span class="banner-icon">${icon}</span><div class="banner-body">${html}</div>`;
  el.classList.add('visible');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.remove('visible'), seconds * 1000);
}

/** Append a crafted chat line to the bottom-left team log. */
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

/** Render the Victory / Midnight Game Over Unsealed Alchemist's Ledger into `#reveal`. */
export function renderRevealLedger(el, { msg, hash, commitmentSeen, ingredients }) {
  const PROPERTY_LABELS = { size: 'Size', gravity: 'Gravity', speed: 'Speed', instability: 'Instability' };
  const LOCK_LABELS = { leap: 'a long leap', giant: 'a high reach', tiny: 'a tiny form' };
  const SPOT_LABELS = { island: 'Acid island', ledge: 'Sheer ledge', burrow: 'Narrow burrow' };

  let verdict;
  if (hash === null) {
    verdict = `<div class="verdict-badge warn">${ICONS.waxSeal()}<span>Check unavailable (open over https or localhost to verify SHA-256)</span></div>`;
  } else if (hash === commitmentSeen && hash === msg.commitment) {
    verdict = `<div class="verdict-badge ok">${ICONS.sealOk()}<span>Verified — same grimoire as sealed when the night began</span></div>`;
  } else {
    verdict = `<div class="verdict-badge bad">${ICONS.sealBad()}<span>Seal mismatch — the revealed grimoire does not match the starting seal</span></div>`;
  }

  const props = Object.keys(PROPERTY_LABELS);
  const cell = (v) => `<td class="v${Math.sign(v) + 1}">${v > 0 ? '+' : ''}${v}</td>`;
  const rows = msg.reveal.table
    .map((row) => {
      const ing = ingredients.get(row.id);
      return `<tr><th><span class="chip" style="--c:${esc(ing?.color ?? '#888')}">${esc(ing?.name ?? row.id)}</span></th>${props.map((p) => cell(row[p])).join('')}</tr>`;
    })
    .join('');

  const locks = (msg.reveal.locks ?? [])
    .map(
      (l) =>
        `<li><span class="lock-rune">${ICONS.stone()}</span><span><span class="lock-spot">${esc(SPOT_LABELS[l.spot] ?? l.spot)}:</span> <span class="lock-goal">${esc(LOCK_LABELS[l.goal] ?? l.goal)}</span></span></li>`
    )
    .join('');

  const lost = msg.t === 'midnight';
  const minutes = Math.floor(msg.ms / 60000);
  const seconds = Math.floor((msg.ms % 60000) / 1000);

  el.classList.toggle('is-lost', lost);
  el.innerHTML = `
    <div class="ledger-binding">
      ${lost ? '' : `<div class="binding-moss" aria-hidden="true">${ICONS.mossCorner()}</div>`}
      <div class="ledger-page">
        <div class="ledger-header">
          <div class="ledger-crest">${lost ? ICONS.midnight() : ICONS.portal()}</div>
          <h2${lost ? ' class="lost"' : ''}>${lost ? 'Midnight. The monster devoured you all.' : 'The portal is open: you escaped the night!'}</h2>
          <p class="ledger-stats">${esc(msg.team.join(', '))} · ${minutes} min ${String(seconds).padStart(2, '0')} s · ${msg.stones ?? 0}/3 portal stones · ${msg.brews} brewed · ${msg.drinks} drunk</p>
        </div>

        <div class="ledger-columns">
          <div class="ledger-panel">
            <h3>${ICONS.grimoire()}<span>The Secret Grimoire</span></h3>
            <table>
              <thead><tr><th>Ingredient</th>${props.map((p) => `<th>${PROPERTY_LABELS[p]}</th>`).join('')}</tr></thead>
              <tbody>${rows}</tbody>
            </table>
            <p class="rule">A potion sums its ingredients' properties · Size → scale 2^(S/3) · Gravity → ×(1 + 0.2 G) · Speed → ×(1 + 0.25 V) · Instability ≥ 3 → explosion</p>
          </div>

          <div class="ledger-side">
            ${locks ? `<div class="ledger-panel"><h3>${ICONS.stone()}<span>What Opened Each Stone</span></h3><ul class="locks">${locks}</ul></div>` : ''}
            <div class="ledger-panel">
              <h3>${ICONS.waxSeal()}<span>Grimoire Seal Proof</span></h3>
              <div class="seal">
                <div class="seal-row"><span class="seal-label">Seal published at start</span><code>${esc(commitmentSeen ?? '?')}</code></div>
                <div class="seal-row"><span class="seal-label">SHA-256 (revealed grimoire)</span><code>${esc(hash ?? '?')}</code></div>
                ${verdict}
              </div>
            </div>
          </div>
        </div>

        <p class="restart">${ICONS.moon()}<span>New night, new grimoire in <span id="restart-count">${Math.round(msg.restartIn / 1000)}</span> s</span></p>
      </div>
    </div>`;

  el.classList.add('visible');
}
