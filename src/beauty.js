import { uniform, mix } from 'three/tsl';

// Scene beauty pass toggles. Every effect can be switched on or off at runtime so the looks can be
// compared side by side:
//   URL      ?fx=all | ?fx=none | ?fx=light,grade,fog (only those) | ?fx=-motes (defaults minus motes)
//   Panel    press ` (backquote) to show the checkboxes, or open with ?fxpanel
//   Scripts  window.__zf.beauty.set('fog', false)
// Shader-side effects read a 0/1 uniform, so toggling them never recompiles a material.

export const EFFECTS = {
  light: 'Cauldron light (noise flicker, potion tint)',
  grade: 'night colour grade',
  fog: 'Height fog + aerial haze',
  rim: 'Moonlight rim',
  glow: 'Glowing mushrooms on paths',
  motes: 'Dust motes + fireflies in moonbeams',
  reflect: 'Moon reflection on water',
  slabs: 'Stone slab paths + fallen leaves (off = painted dirt)',
};
const DEFAULT_ON = Object.keys(EFFECTS);

function parseUrl() {
  const raw = new URLSearchParams(globalThis.location?.search ?? '').get('fx');
  if (raw === null || raw === '' || raw === 'all') return new Set(DEFAULT_ON);
  if (raw === 'none') return new Set();
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.every((p) => p.startsWith('-'))) {
    const on = new Set(DEFAULT_ON);
    for (const p of parts) on.delete(p.slice(1));
    return on;
  }
  return new Set(parts.filter((p) => p in EFFECTS));
}

const enabled = parseUrl();
const listeners = new Map();

/** 0/1 uniform per effect, for TSL materials and post nodes. */
export const fx = Object.fromEntries(Object.keys(EFFECTS).map((k) => [k, uniform(enabled.has(k) ? 1 : 0)]));

/** Hearth flicker multiplier (around 1.0) driven by the cauldron light each frame. */
export const hearthPulse = uniform(1);

/**
 * Fake hearth bounce in materials follows the real light's noise flicker when the cauldron
 * light effect is on, and keeps its original sine flicker otherwise.
 */
export const hearthFlicker = (legacy) => mix(legacy, hearthPulse, fx.light);

export const isOn = (name) => enabled.has(name);

/** Call `fn(on)` now and whenever the effect is toggled. */
export function onToggle(name, fn) {
  if (!listeners.has(name)) listeners.set(name, []);
  listeners.get(name).push(fn);
  fn(enabled.has(name));
}

export function setEffect(name, on) {
  if (!(name in EFFECTS)) return;
  if (on) enabled.add(name);
  else enabled.delete(name);
  fx[name].value = on ? 1 : 0;
  for (const fn of listeners.get(name) ?? []) fn(on);
  syncPanel();
}

export function setAll(on) {
  for (const name of Object.keys(EFFECTS)) setEffect(name, on);
}

// --- Debug panel --------------------------------------------------------------------------------
let panel = null;
function syncPanel() {
  if (!panel) return;
  for (const input of panel.querySelectorAll('input[data-fx]')) input.checked = enabled.has(input.dataset.fx);
}

function buildPanel() {
  panel = document.createElement('div');
  panel.id = 'fx-panel';
  panel.style.cssText =
    'position:fixed;right:12px;bottom:12px;z-index:50;padding:10px 12px;border-radius:8px;' +
    'background:rgba(8,14,28,.82);color:#dfe8ff;font:12px/1.6 system-ui,sans-serif;display:none;' +
    'user-select:none;backdrop-filter:blur(4px)';
  const rows = Object.entries(EFFECTS)
    .map(([k, label]) => `<label style="display:block;cursor:pointer"><input type="checkbox" data-fx="${k}"> ${label}</label>`)
    .join('');
  panel.innerHTML =
    `<b style="letter-spacing:.04em">Scene FX</b> <span style="opacity:.6">(\` to hide)</span>${rows}` +
    '<div style="margin-top:6px"><button data-all="1">All on</button> <button data-all="0">All off</button></div>';
  panel.addEventListener('change', (e) => {
    const k = e.target.dataset?.fx;
    if (k) setEffect(k, e.target.checked);
  });
  panel.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.dataset?.all) setAll(e.target.dataset.all === '1');
  });
  panel.addEventListener('mousedown', (e) => e.stopPropagation());
  document.body.appendChild(panel);
  syncPanel();
  if (new URLSearchParams(location.search).has('fxpanel')) panel.style.display = 'block';
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Backquote' || e.target?.tagName === 'INPUT') return;
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    if (panel.style.display === 'block') document.exitPointerLock?.();
  });
}
if (typeof document !== 'undefined') buildPanel();

export const beautyApi = { EFFECTS, isOn, set: setEffect, setAll, enabled: () => [...enabled] };
