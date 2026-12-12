// How a drunk potion's effect is told to the player: in the whole steps the hidden table counts in,
// and against what each portal stone asks. Everything here is public: the effect is what the
// drink revealed, the stone rule and its thresholds are fixed by the level (shared/level.js
// POTION_GOALS, shared/grimoire.js STONE_RULE). Pure, shared by the HUD, the notebook and
// tools/qa/pacing-bench.mjs.

import { reach, NEUTRAL } from './physics.js';
import { POTION_GOALS, STONE_SPOTS } from './level.js';
import { STONE_RULE } from './grimoire.js';

/**
 * The three visible properties: how effectOf() (shared/grimoire.js) turns a sum into a factor,
 * inverted, the factor at which it clamps, and the word for each direction.
 */
const AXES = [
  { id: 'size', key: 'scale', steps: (f) => 3 * Math.log2(f), min: 0.4, max: 2.5, less: 'small', more: 'giant' },
  { id: 'gravity', key: 'gravity', steps: (f) => (f - 1) / 0.2, min: 0.3, max: 2, less: 'light', more: 'heavy' },
  { id: 'speed', key: 'speed', steps: (f) => (f - 1) / 0.25, min: 0.5, max: 2.5, less: 'slow', more: 'fast' },
];

/**
 * The sum of ingredient values behind each factor of `effect`. `beyond` is set where the factor
 * sits on its clamp: the sum is that many steps or further.
 * @returns {{ id: string, steps: number, beyond: boolean, word: string }[]}
 */
export function stepsOf(effect) {
  return AXES.map((a) => {
    const f = effect[a.key];
    // The clamps fall between two sums (gravity 0.3, speed 0.5 and 2.5 sit on one): away from zero
    const raw = a.steps(f);
    const steps = f <= a.min ? Math.floor(raw + 1e-9) : f >= a.max ? Math.ceil(raw - 1e-9) : Math.round(raw);
    return { id: a.id, steps, beyond: f <= a.min || f >= a.max, word: steps < 0 ? a.less : a.more };
  });
}

/** "small −3 · light −2 · fast +1", "no effect" or "EXPLOSION" ("?" for a potion not drunk yet). */
export function describeEffect(effect) {
  if (!effect) return '?';
  if (effect.backfire) return 'EXPLOSION';
  const parts = stepsOf(effect)
    .filter((s) => s.steps !== 0)
    .map((s) => `${s.word} ${s.beyond ? (s.steps < 0 ? '≤' : '≥') : ''}${s.steps < 0 ? '−' : '+'}${Math.abs(s.steps)}`);
  return parts.length ? parts.join(' · ') : 'no effect';
}

const GOALS = new Map(POTION_GOALS.map((g) => [g.id, g]));
/** What the player calls each stone's spot. */
export const SPOT_NAMES = { island: 'acid island', ledge: 'ledge', burrow: 'burrow' };

/**
 * A drinker under `fx` (null: no potion) against each stone: what the body can do, what the stone
 * needs, and whether it comes away. `atMost`: the stone needs `need` or less (the burrow).
 * @returns {{ spot: string, name: string, gauge: string, value: number, need: number, atMost: boolean, opens: boolean }[]}
 */
export function stoneGauges(fx) {
  const r = reach(fx ?? NEUTRAL);
  return STONE_SPOTS.map(({ id }) => {
    const goal = GOALS.get(STONE_RULE[id]);
    return {
      spot: id,
      name: SPOT_NAMES[id] ?? id,
      gauge: goal.gauge,
      value: r[goal.metric],
      need: goal.need,
      atMost: !!goal.atMost,
      opens: goal.passes(r),
    };
  });
}

/** The spots whose stone a drinker under `fx` can take. */
export const opened = (fx) => stoneGauges(fx).filter((g) => g.opens).map((g) => g.spot);

const num = (v) => v.toFixed(v < 10 ? 2 : 1).replace(/\.?0+$/, '');
const metres = (v) => `${num(v)} m`;
/** One gauge as text: "leap 3.4 of 6.25 m", "height 1.27 m, needs 0.95 m or less". */
export const gaugeText = (g) =>
  g.atMost ? `${g.gauge} ${metres(g.value)}, needs ${metres(g.need)} or less` : `${g.gauge} ${metres(g.value)} of ${metres(g.need)}`;

/** Compact gauge for a notebook row: "leap 2.22/6.25 m", "✓ height 0.8 ≤ 0.95 m". */
export const shortGauge = (g) =>
  `${g.opens ? '✓ ' : ''}${g.gauge} ${num(g.value)}${g.atMost ? ` ≤ ${metres(g.need)}` : `/${metres(g.need)}`}`;

/** All three stone gauges on one line for the notebook, or "" for an explosion / unknown effect. */
export const gaugesLine = (fx) => (!fx || fx.backfire ? '' : stoneGauges(fx).map(shortGauge).join(' · '));

/** "opens the burrow", "opens the ledge and the acid island" or "opens no stone". */
export function opensText(fx) {
  const names = stoneGauges(fx)
    .filter((g) => g.opens)
    .map((g) => `the ${g.name}`);
  return names.length ? `opens ${names.join(' and ')}` : 'opens no stone';
}
