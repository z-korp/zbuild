// Public inventory/quest state and confirmed protocol events only: shared by offline and Sepolia.
export const initialObjectiveProgress = () => ({ drank: false, reading: false, stone: false, drinking: false, ended: false, complete: false });

export function objectiveEvent(progress, msg, myId) {
  if (msg.t === 'restart' || (msg.t === 'welcome' && !msg.resumed)) return initialObjectiveProgress();
  if (msg.t === 'welcome' && msg.resumed) {
    return { ...progress, drank: progress.drank || !!msg.you?.drunk?.length, stone: progress.stone || msg.you?.stone != null };
  }
  if (msg.t === 'victory' || msg.t === 'midnight' || (msg.t === 'lab' && msg.over)) return { ...progress, ended: true };
  if (msg.target === myId && myId != null) {
    if (msg.t === 'drinking') return { ...progress, drinking: true };
    if (msg.t === 'drank') return { ...progress, drank: true, drinking: false };
    if (msg.t === 'fizzled') return { ...progress, drinking: false };
  }
  return progress;
}

/** Pure, contextual state machine. Recompute reversible tasks if ingredients/potions are lost. */
export function advanceObjective(progress, state) {
  const { active = false, carried = 0, cauldron = 0, brewing = false, potions = 0,
    potionReady = true, availablePotion = false, bookOpen = false, stone = null, placed = 0 } = state;
  if (!active) return { progress, hint: null };
  const next = {
    ...progress,
    reading: progress.reading || (progress.drank && active && bookOpen),
    stone: progress.stone || stone != null || placed > 0,
    complete: progress.complete || placed >= 3,
  };
  const hint = (id, step, text) => ({ progress: next, hint: { id, step, text } });
  if (next.ended || next.complete) return { progress: next, hint: null };
  if (next.stone || (next.drank && next.reading)) {
    return hint('stones', 6, `Use potion powers to slot all 3 runestones in the portal before midnight (${Math.min(3, placed)}/3)`);
  }
  if (next.drank) return hint('grimoire', 5, 'Press [N] to check discovered recipes in your Grimoire');
  if (next.drinking) return hint('revealing', 4, 'Your potion is revealing its secret effect…');
  if (potions > 0) {
    if (!potionReady) return hint('sealing', 4, 'Your mystery potion is brewing…');
    // Click only drinks with empty hands; E pours or drops each carried ingredient first.
    if (carried > 0) return hint('free-hands', 4, 'Put down your ingredients [E], then drink the potion [Left click]');
    return hint('drink', 4, 'Drink the potion [Left click] to reveal its secret effect');
  }
  if (availablePotion) {
    return hint('pickup', 3, carried > 0
      ? 'Put down your ingredients [E], then pick up a mystery potion [E]'
      : 'Pick up a mystery potion by the cauldron [E]');
  }
  if (brewing) return hint('brewing', 3, 'The cauldron is brewing a mystery potion…');
  if (cauldron >= 2) return hint('brew', 3, 'Stir the cauldron [R] to brew a mystery potion');
  const collected = Math.min(2, carried + cauldron);
  if (carried > 0) return hint('cauldron', 2, `Drop your ingredients into the cauldron [E] (${collected}/2 collected)`);
  return hint('forage', 1, `Forage 2 glowing ingredients in the forest [E] (${collected}/2)`);
}

/** Small DOM adapter; main.js supplies the existing visibility gate and live game objects. */
export function initObjectiveHint({ lab, quest, canShow, isBookOpen }) {
  const root = document.createElement('aside');
  root.id = 'objective-hint';
  root.hidden = true;
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.setAttribute('aria-atomic', 'true');
  root.innerHTML = '<span class="objective-indicator" aria-hidden="true"><span class="objective-number"></span><span class="objective-check">✓</span></span><div><div class="objective-label">Your next step</div><div class="objective-text"></div></div>';
  document.body.append(root);
  const number = root.querySelector('.objective-number');
  const text = root.querySelector('.objective-text');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let progress = initialObjectiveProgress();
  let previous = null;
  let highestStep = 1;
  let placedBefore = 0;
  let roundReady = false;
  let flashTimer;

  function reset() {
    progress = initialObjectiveProgress();
    previous = null;
    highestStep = 1;
    placedBefore = 0;
    roundReady = false;
    clearTimeout(flashTimer);
    root.classList.remove('visible', 'completed');
    root.hidden = true;
    text.textContent = '';
  }

  return {
    reset,
    receive(msg) {
      if (msg.t === 'restart' || (msg.t === 'welcome' && !msg.resumed)) reset();
      progress = objectiveEvent(progress, msg, lab.myId);
      if (msg.t === 'lab') roundReady = true;
    },
    update() {
      // A restart/welcome can precede its lab snapshot by a frame: ignore the previous round.
      if (!roundReady) return;
      const active = canShow();
      const selected = lab.potions.get(lab.belt[lab.selected])?.state;
      const result = advanceObjective(progress, {
        active, carried: lab.carried, cauldron: lab.cauldron?.length, brewing: lab.brewing,
        potions: lab.belt.length, potionReady: !!selected && selected.ready !== false,
        availablePotion: [...lab.potions.values()].some(({ state }) => state.holder === null && state.fresh && state.ready !== false),
        bookOpen: isBookOpen(), stone: lab.stone, placed: quest.placed,
      });
      progress = result.progress;
      const hint = result.hint;
      // Menus/end screens hide immediately; finishing the portal fades the card away.
      root.hidden = !active || progress.ended;
      root.classList.toggle('visible', !!hint);
      root.setAttribute('aria-hidden', String(!hint));
      if (!hint) return;
      if (hint.text !== previous?.text) {
        text.replaceChildren(...hint.text.split(/(\[[^\]]+\])/g).map((part) => {
          if (!part.startsWith('[')) return document.createTextNode(part);
          const key = document.createElement('kbd');
          key.textContent = part.slice(1, -1);
          return key;
        }));
        number.textContent = String(hint.step);
        root.dataset.step = hint.id;
        if (previous && hint.id !== previous.id && !reduced.matches) {
          text.getAnimations().forEach((a) => a.cancel());
          text.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 260 });
        }
        if (previous && (hint.step > highestStep || quest.placed > placedBefore)) {
          clearTimeout(flashTimer);
          root.classList.add('completed');
          flashTimer = setTimeout(() => root.classList.remove('completed'), 700);
        }
        highestStep = Math.max(highestStep, hint.step);
        placedBefore = quest.placed;
        previous = hint;
      }
    },
  };
}
