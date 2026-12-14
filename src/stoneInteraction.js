import { BURROW, inBurrow, inStoneReach } from '../shared/level.js';
import { opensStone } from '../shared/grimoire.js';

export const TINY_EXPIRED = 'Your Tiny potion wore off — head out and brew another!';
export const TINY_REQUIRED = 'Too big for the burrow — brew Tiny (small −3 or smaller).';

/** Persistent context while stuck at the entrance or crouching after the potion ends. */
export function burrowHint(feet, fx, deferred, carryingStone = false) {
  if (deferred && !opensStone('burrow', fx)) {
    if (carryingStone) return 'Tiny wore off — carry the stone out to grow back.';
    return fx ? 'This potion cannot open the burrow stone — head out and brew Tiny again!' : TINY_EXPIRED;
  }
  if (!inBurrow(feet) && Math.hypot(feet[0] - BURROW.mouth[0], feet[2] - BURROW.mouth[2]) < 2 && feet[1] < BURROW.roof.min[1] && !opensStone('burrow', fx)) return TINY_REQUIRED;
  return '';
}

/** The same reach as the relay, with a close-up fallback inside the narrow burrow. */
export function aimedStone(stones, eye, direction, feet) {
  let best = null;
  let bestScore = -Infinity;
  for (const { id, state, position } of stones) {
    if (!['home', 'ground'].includes(state.at) || !inStoneReach(feet, state.p)) continue;
    const delta = position.map((n, i) => n - eye[i]);
    const distance = Math.hypot(...delta);
    const dot = distance > 1e-6 ? delta.reduce((n, d, i) => n + d * direction[i], 0) / distance : 1;
    // At arm's length the bobbing crystal can cross a Tiny player's eye or sit underneath it.
    // Both feet and stone must be in the interior: this never reaches through an exterior wall.
    const closeInBurrow = inBurrow(feet) && inBurrow([state.p[0], 0, state.p[2]]) && Math.hypot(feet[0] - state.p[0], feet[2] - state.p[2]) <= 0.85;
    if (dot <= 0.8 && !closeInBurrow) continue;
    const score = dot > 0.8 ? dot : -distance;
    if (score > bestScore) { bestScore = score; best = id; }
  }
  return best;
}
