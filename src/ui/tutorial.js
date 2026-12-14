import './tutorial.css';
import { GRIMOIRE_CONTRACT } from '../../shared/contract.js';
import { INGREDIENTS, MIN_INGREDIENTS, MAX_INGREDIENTS, UNSTABLE_AT } from '../../shared/grimoire.js';
import { NIGHT_MS, BELT_SIZE, CARRY_SIZE } from '../../shared/lab.js';
import { SKINS, skinOf, skinThumbUrl } from '../../shared/skins.js';

// The apprentice's primer: an open book shown over the title screen on a first visit, reopened
// from the menus ("How to play"). Click the right page (or →) to turn forward, the left page (or ←)
// to turn back; Esc or Skip closes it. Every technical claim on these pages is checked against
// contracts/contracts/BlindBrewGrimoire.sol, server/fhevmGrimoire.js and shared/*.js: change them
// together.

const SEEN_KEY = 'blindbrew-tutorial-seen';
const TURN_MS = 720;
const ETHERSCAN = `https://sepolia.etherscan.io/address/${GRIMOIRE_CONTRACT.address}#code`;
const shortAddr = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

const kbd = (k) => `<kbd class="keycap">${k}</kbd>`;
const ink = (id) => {
  const i = INGREDIENTS.find((x) => x.id === id);
  return `<span class="tut-ing" style="--c:${i.color}">${i.name}</span>`;
};

const ILLUSTRATIONS = [
  'cover-clearing',
  'sealed-grimoire',
  'oracle-brew',
  'private-note',
  'written-in-stone',
  'night-forest-spectre',
  'gather-brew-drink',
  'party-clues',
  'three-stones',
  'controls-grimoire',
  'portal-escape',
];

let preloaded = false;
function preloadIllustrations() {
  if (preloaded || typeof Image === 'undefined') return;
  preloaded = true;
  for (const id of ILLUSTRATIONS) {
    const img = new Image();
    img.decoding = 'async';
    img.src = `/ui/tutorial/${id}.webp`;
  }
}

const plate = (id, alt, mod = '') => `
  <figure class="tut-plate${mod ? ` tut-plate--${mod}` : ''}">
    <img src="/ui/tutorial/${id}.webp" alt="${alt}" width="960" height="540" decoding="async" draggable="false">
  </figure>`;

/** A few of the Mushy skins (shared/skins.js) shown in chapter III. */
const SHOWN_SKINS = ['golden', 'galaxy', 'lava', 'knight', 'pirate', 'robot', 'crystal', 'zama_hero'];

const mushroom = (id) => `
  <figure class="tut-skin">
    <img src="${skinThumbUrl(id)}" alt="" loading="lazy" decoding="async">
    <figcaption>${skinOf(id).name}</figcaption>
  </figure>`;

const nightMinutes = Math.round(NIGHT_MS / 60_000);

/** The pages, in reading order; `chapter` names the tab a page belongs to. */
const PAGES = [
  {
    chapter: null,
    html: `
      <div class="tut-cover">
        <div class="tut-eyebrow">Blind Brew</div>
        <h1>The Apprentice's Primer</h1>
        <div class="tut-rule"></div>
        ${plate('cover-clearing', 'Mushy standing in the moonlit clearing beside the campfire cauldron and stone portal', 'cover')}
        <ol class="tut-toc">
          <li><span>I</span> The sealed grimoire</li>
          <li><span>II</span> How to brew your way out</li>
          <li><span>III</span> Rewards</li>
        </ol>
        <p class="tut-howto">Click the right page or press ${kbd('→')} to turn it · Left page or ${kbd('←')} to go back.<br>${kbd('Esc')} or <em>Skip</em> closes the book; it waits in the menu under <em>How to play</em>.</p>
      </div>`,
  },
  {
    chapter: 'I',
    html: `
      <div class="tut-chapter">Chapter I</div>
      <h2>The sealed grimoire</h2>
      <p class="tut-drop">The old masters sealed their recipe book so no apprentice could peek. Ours is sealed for real: by <strong>Zama's FHEVM</strong>, fully homomorphic encryption, in a contract on the <strong>Ethereum Sepolia</strong> testnet. Encrypted numbers can be added and compared there without ever being opened.</p>
      <p>Each game the contract writes a fresh grimoire from <strong>encrypted randomness</strong>: it draws one of 32 fair recipe tables and shuffles which ingredient gets which row, all under the seal.</p>
      <p>${INGREDIENTS.length} ingredients, four hidden runes each: <em>size</em>, <em>gravity</em>, <em>speed</em> and <em>instability</em>.</p>
      ${plate('sealed-grimoire', 'The leather-bound grimoire sealed with glowing arcane threads beside the steaming cauldron')}`,
  },
  {
    chapter: 'I',
    html: `
      <h2>The oracle only answers for what you drink</h2>
      <p>No wallet holds a key to the table: not yours, not the game server's, not ours. When you brew, the contract adds the sealed runes of the ingredients without opening them. <strong>What went into the cauldron is public; what it does is not.</strong></p>
      <p>When a potion is drunk, and only then, the contract lets Zama's key-management network (the <strong>KMS</strong>) decrypt that potion's effect. A stable potion shows its size, gravity and speed; an unstable one shows only <em>backfire</em>. So each drink also tells whether the instability crossed the line, never its value, and never an ingredient's own runes.</p>
      <p>The KMS signs its answer, and the contract checks those signatures before it records the effect.</p>
      ${plate('oracle-brew', 'Bubbling campfire cauldron and a glowing corked potion flask resting on a clearing stone', 'compact')}`,
  },
  {
    chapter: 'I',
    html: `
      <h2>A note for the brewer alone</h2>
      <p>One secret is yours only. When you brew in a game on Sepolia, the contract checks under the seal whether your potion will backfire, and hands that answer to <strong>your session key alone</strong>. Your satchel shows it as a padlocked <em>private note</em>: <strong>only you can read this</strong>.</p>
      <p>Your browser decrypts it itself (Zama <em>user decryption</em>, signed by the key this tab made for you, so no wallet pops up). The other players cannot read it, nor can the game server that paid for the brew, and it is never published, even at the end.</p>
      <p class="tut-small">Drink the potion, hand a safe one to a friend, or bluff: what you know about your own brews is your edge.</p>
      ${plate('private-note', 'Mushy inspecting a glowing potion flask alongside a golden padlocked private note')}`,
  },
  {
    chapter: 'I',
    html: `
      <h2>Written in stone</h2>
      <p>The contract records the first taking of each portal stone, and checks that the drinker's proven effect really opens it. When all three are taken, the contract marks the room <strong>won</strong>.</p>
      <p>When the game ends, through the portal or at midnight, the seal is lifted: the whole table, every rune of every ingredient, instability included, is decrypted and published on-chain, so anyone can check every effect against it. Your browser then reads the room, each effect you saw and each stone again from Sepolia itself, and flags any lie from the server.</p>
      <p class="tut-small">A game that does not play on Sepolia keeps its grimoire where the room runs: in your own browser for a solo run, on the relay for a party without a chain. It is sealed by a SHA-256 commitment, published at the start and checked at the end. In a party, the pill at the top of the screen says which seal you play under.</p>
      <a class="tut-link" href="${ETHERSCAN}" target="_blank" rel="noopener">BlindBrewGrimoire on Etherscan · ${shortAddr(GRIMOIRE_CONTRACT.address)}</a>
      ${plate('written-in-stone', 'The ancient stone portal arch with three glowing rune sockets behind the clearing cauldron', 'compact')}`,
  },
  {
    chapter: 'II',
    html: `
      <div class="tut-chapter">Chapter II</div>
      <h2>The night forest</h2>
      <p class="tut-drop">You are a Mushy, a mushroom apprentice of the clearing. The stone portal beside the cauldron has lost its three rune stones, and the master is nowhere to be found.</p>
      <p>From ten o'clock to midnight (about ${nightMinutes} minutes) a giant <strong>spectre</strong> walks in from the north woods, closer and bigger every minute. At midnight it takes whoever is still in the clearing.</p>
      <p>Your one way out: find the stones, set them back in the portal, and walk through it together before the clock strikes twelve.</p>
      ${plate('night-forest-spectre', 'Mushy looking up from the firelit clearing as the towering antlered spectre looms above the pines')}`,
  },
  {
    chapter: 'II',
    html: `
      <h2>Gather, brew, drink</h2>
      <ol class="tut-steps">
        <li><strong>Gather.</strong> ${INGREDIENTS.length} ingredients grow in the four corners of the woods: ${INGREDIENTS.map((i) => ink(i.id)).join(', ')}. ${kbd('E')} picks one up, and you carry up to ${CARRY_SIZE}: a whole recipe in one trip.</li>
        <li><strong>Brew.</strong> Pour ${MIN_INGREDIENTS} or ${MAX_INGREDIENTS} into the cauldron with ${kbd('E')} (the same one twice is allowed), then ${kbd('R')}. ${kbd('X')} empties the pot.</li>
        <li><strong>Drink.</strong> You carry up to ${BELT_SIZE} potions. ${kbd('1–3')} selects one, a click drinks it, ${kbd('G')} throws it at a teammate. You may grow or shrink, float or run fast for a while. Too much instability (${UNSTABLE_AT} or more) and it <em>backfires</em>.</li>
      </ol>
      <p class="tut-small">An effect is told in steps, <em>small −3 · fast +1</em>: the sum of what each ingredient is worth. It also says which stone it opens and how far it is from the others. Every recipe and its effect is written in your in-game grimoire (${kbd('N')}): add and subtract recipes to learn the sealed table one drink at a time.</p>
      ${plate('gather-brew-drink', 'Forest ingredients gathered beside the bubbling cauldron and glowing potion flask', 'low')}`,
  },
  {
    chapter: 'II',
    html: `
      <h2>Each of you knows one thing</h2>
      <p>When the night begins, every apprentice is handed <strong>one private clue</strong>: one true rune of one ingredient, such as <em>${ink('marshfrog')} · Size −3: makes a potion smaller</em>. It sits padlocked at the top left of your screen: <strong>only you can read this</strong>.</p>
      <p>No two apprentices get the same clue. So talk: say yours aloud or in the chat (${kbd('Enter')}), and a party of four starts the night with four runes instead of none.</p>
      <p class="tut-small">On Sepolia the contract picks each clue and grants it to your session key alone; your browser decrypts it (Zama <em>user decryption</em>, no wallet pop-up). The game server never sees it. Without a chain, the server sends you yours and nobody else's.</p>
      ${plate('party-clues', 'Four Mushy apprentices gathered around the glowing clearing cauldron sharing their private clues')}`,
  },
  {
    chapter: 'II',
    html: `
      <h2>The three hidden stones</h2>
      <ul class="tut-stones">
        <li><span class="rune" style="--c:#4ea8e8"></span><strong>Acid Island</strong>, west: a rock in a pool of acid. Needs a <em>long leap</em>.</li>
        <li><span class="rune" style="--c:#7cc636"></span><strong>Sheer Ledge</strong>, east: on top of a crag too high to climb. Needs a <em>high reach</em>.</li>
        <li><span class="rune" style="--c:#d94898"></span><strong>Narrow Burrow</strong>, south: at the end of a low tunnel. Needs a <em>tiny form</em>.</li>
      </ul>
      <p>A stone only leaves its spot for someone whose potion effect fits it. Take it with ${kbd('E')}, aim and click (or ${kbd('G')}) to hurl it far to a teammate. Anyone can pick up an unlocked stone on the ground. ${kbd('E')} near the portal sets it in its socket; elsewhere it sets it down. Acid or an unsafe landing returns it to its pedestal.</p>
      <p><strong>Win:</strong> all three stones set, the portal opens, everyone walks through. <strong>Lose:</strong> midnight strikes first.</p>
      ${plate('three-stones', 'Night-forest panorama showing the glowing Acid Island, Sheer Ledge, and Narrow Burrow rune stones', 'compact')}`,
  },
  {
    chapter: 'II',
    html: `
      <h2>Controls</h2>
      <dl class="tut-keys">
        <dt>${kbd('W')}${kbd('A')}${kbd('S')}${kbd('D')} ${kbd('Shift')} ${kbd('Space')}</dt><dd>Walk, run, jump</dd>
        <dt>${kbd('E')}</dt><dd>Gather, pour, take or set a stone</dd>
        <dt>${kbd('R')} ${kbd('X')}</dt><dd>Brew / empty the cauldron</dd>
        <dt>${kbd('1–3')} Click</dt><dd>Select / drink a potion</dd>
        <dt>Click / ${kbd('G')}</dt><dd>Hurl the stone you are holding</dd>
        <dt>${kbd('G')} ${kbd('Q')}</dt><dd>Throw potion at a teammate / set down held item</dd>
        <dt>${kbd('N')}</dt><dd>Your grimoire of brews</dd>
        <dt>${kbd('K')}</dt><dd>Back to the clearing</dd>
        <dt>${kbd('Enter')}</dt><dd>Chat with the party</dd>
        <dt>${kbd('I')}</dt><dd>Encrypted state (on-chain games)</dd>
        <dt>${kbd('Esc')}</dt><dd>Pause menu</dd>
      </dl>
      ${plate('controls-grimoire', 'Apprentice hands holding the open grimoire before the campfire cauldron and stone portal', 'compact')}`,
  },
  {
    chapter: 'III',
    html: `
      <div class="tut-chapter">Chapter III</div>
      <h2>Rewards</h2>
      <p class="tut-drop">Apprentices who beat the spectre are remembered. Win a night and you will earn a random Mushy skin, minted to your wallet as an NFT.</p>
      <div class="tut-skins">${SHOWN_SKINS.map(mushroom).join('')}</div>
      <p class="tut-small tut-soon">All ${SKINS.length} painted skins are free to wear from the start; winning on chain mints a random one to your wallet as an NFT badge.</p>`,
  },
  {
    chapter: 'III',
    html: `
      <div class="tut-end">
        ${plate('portal-escape', 'Two Mushy apprentices stepping together toward the awakened glowing stone portal', 'finale')}
        <h2>The clock is ticking</h2>
        <p>Gather. Brew. Drink. Learn. Climb, leap, shrink. Bring the stones home.</p>
        <p>The seal keeps the recipes from everyone, so the only way to know is to taste.</p>
        <button type="button" class="btn btn-primary" data-tut="close">Into the forest</button>
      </div>`,
  },
];

const SPREADS = Math.ceil(PAGES.length / 2);
const pageHtml = (i) => (PAGES[i] ? `${PAGES[i].html}<div class="tut-folio">${i + 1}</div>` : '');

/**
 * Build the primer. It opens by itself on a first visit once the boot screen is gone (not under
 * automation, so the capture scripts keep a clear screen, unless the URL says ?tutorial=1), and
 * `open()` reopens it.
 * @param {{ onClose?: () => void }} [opts]
 */
export function initTutorial({ onClose } = {}) {
  const root = document.createElement('div');
  root.id = 'tutorial';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', "The Apprentice's Primer");
  root.innerHTML = `
    <div class="tut-book">
      <section class="tut-page left" aria-live="polite"></section>
      <section class="tut-page right" aria-live="polite"></section>
      <div class="tut-leaf" hidden><div class="tut-face front"></div><div class="tut-face back"></div></div>
    </div>
    <nav class="tut-nav">
      <button type="button" class="btn-link" data-tut="prev" aria-label="Previous page">‹ Back</button>
      <div class="tut-tabs">
        ${['I', 'II', 'III'].map((c) => `<button type="button" class="btn-link" data-tut="chapter" data-chapter="${c}">${c}</button>`).join('')}
      </div>
      <button type="button" class="btn-link" data-tut="next" aria-label="Next page">Next ›</button>
      <button type="button" class="btn-link tut-skip" data-tut="close">Skip</button>
    </nav>`;
  document.body.append(root);

  const $ = (s) => root.querySelector(s);
  const left = $('.tut-page.left');
  const right = $('.tut-page.right');
  const leaf = $('.tut-leaf');
  const front = $('.tut-face.front');
  const back = $('.tut-face.back');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let spread = 0;
  let turning = false;

  function render() {
    left.innerHTML = pageHtml(spread * 2);
    right.innerHTML = pageHtml(spread * 2 + 1);
    $('[data-tut="prev"]').disabled = spread === 0;
    $('[data-tut="next"]').disabled = spread === SPREADS - 1;
    const chapters = new Set([PAGES[spread * 2]?.chapter, PAGES[spread * 2 + 1]?.chapter]);
    root.querySelectorAll('[data-tut="chapter"]').forEach((b) => b.classList.toggle('on', chapters.has(b.dataset.chapter)));
  }

  /** Turn to spread `to`: one leaf flips over the spine, whatever the distance. */
  function turnTo(to) {
    to = Math.max(0, Math.min(SPREADS - 1, to));
    if (turning || to === spread) return;
    if (reduced.matches) {
      spread = to;
      return render();
    }
    turning = true;
    const forward = to > spread;
    // The leaf carries the page being turned on its front and the page it uncovers on its back;
    // under it, the side it leaves already shows the destination spread.
    front.innerHTML = pageHtml(forward ? spread * 2 + 1 : spread * 2);
    back.innerHTML = pageHtml(forward ? to * 2 : to * 2 + 1);
    (forward ? right : left).innerHTML = pageHtml(forward ? to * 2 + 1 : to * 2);
    leaf.className = `tut-leaf ${forward ? 'fwd' : 'bwd'}`;
    leaf.hidden = false;
    leaf.getBoundingClientRect(); // start from the flat pose
    leaf.classList.add('turn');
    setTimeout(() => {
      spread = to;
      leaf.hidden = true;
      leaf.className = 'tut-leaf';
      turning = false;
      render();
    }, TURN_MS);
  }

  const isOpen = () => !root.hidden;

  function open(at = 0) {
    preloadIllustrations();
    spread = at;
    render();
    root.hidden = false;
    document.body.classList.add('tutorial-open');
    $('[data-tut="next"]').focus({ preventScroll: true });
  }

  function close() {
    if (!isOpen()) return;
    root.hidden = true;
    document.body.classList.remove('tutorial-open');
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* private mode: it shows again next time */
    }
    onClose?.();
  }

  root.addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = e.target.closest('[data-tut]');
    if (btn) {
      const what = btn.dataset.tut;
      if (what === 'close') close();
      else if (what === 'next') turnTo(spread + 1);
      else if (what === 'prev') turnTo(spread - 1);
      else if (what === 'chapter') turnTo(Math.floor(PAGES.findIndex((p) => p.chapter === btn.dataset.chapter) / 2));
      return;
    }
    if (e.target.closest('a')) return;
    if (e.target.closest('.tut-page.right')) turnTo(spread + 1);
    else if (e.target.closest('.tut-page.left')) turnTo(spread - 1);
  });

  // While the book is open it owns the keyboard: the game's own keys (N, E, Enter...) wait
  window.addEventListener(
    'keydown',
    (e) => {
      if (!isOpen()) return;
      e.stopImmediatePropagation(); // Tab, Enter and Space keep their default action on the buttons
      const to = { ArrowRight: spread + 1, PageDown: spread + 1, ArrowLeft: spread - 1, PageUp: spread - 1, Home: 0, End: SPREADS - 1 }[e.code];
      if (to !== undefined) turnTo(to);
      else if (e.code === 'Escape') close();
      else return;
      e.preventDefault();
    },
    true
  );

  // First visit: open once the boot screen has faded
  const params = new URLSearchParams(location.search);
  let seen = false;
  try {
    seen = localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    /* no storage: treat as a first visit */
  }
  const auto = params.get('tutorial') === '1' || (!seen && !navigator.webdriver && params.get('tutorial') !== '0');
  if (auto) {
    if (window.bootScreen?.active) window.addEventListener('bootdone', () => open(), { once: true });
    else open();
  }

  return { open, close, isOpen };
}
