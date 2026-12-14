import { DefaultLoadingManager } from 'three/webgpu';

// Real loading progress for the boot screen (the #boot markup and its small DOM API,
// window.bootScreen, are inline in index.html so they paint before this bundle runs).
//
// The screen stays up until the scene can actually be shown:
//   1. the renderer is initialised (WebGPU, or three's WebGL 2 fallback),
//   2. the required assets have resolved and every file the loaders asked for has arrived
//      (three's DefaultLoadingManager: every GLTFLoader without its own manager, their textures,
//      and the grimoire images, which report to it too),
//   3. the whole scene's shaders are compiled (the warm-up of src/main.js),
//   4. a few real frames have been drawn,
// then it fades out over the game. A failure at any step shows a readable error instead.

const WEIGHTS = { gpu: 0.08, assets: 0.67, warm: 0.17, frames: 0.08 };
const FRAMES = 3;
/** No progress at all for this long while booting: say so instead of spinning forever. */
const STALL_MS = 30_000;

const noop = { require() {}, frame() {}, start() {} };

/**
 * @param {{ renderer: import('three/webgpu').WebGPURenderer, warm: () => Promise<unknown> }} opts
 */
export function createBoot({ renderer, warm }) {
  const ui = window.bootScreen;
  if (!ui?.active) return noop;

  const files = { loaded: 0, total: 0, failed: [] };
  const required = [];
  let stage = 'gpu';
  let shown = 0;
  let framesLeft = -1;
  let onFrames = null;
  let lastMove = performance.now();

  const manager = DefaultLoadingManager;
  manager.onStart = (_url, loaded, total) => Object.assign(files, { loaded, total });
  manager.onProgress = (_url, loaded, total) => {
    Object.assign(files, { loaded, total });
    report();
  };
  manager.onError = (url) => files.failed.push(String(url).split('?')[0].split('/').pop());

  function statusLabel() {
    if (stage === 'gpu') return 'Waking the moonlit forest…';
    if (stage === 'assets') {
      return files.total > 0
        ? `Gathering forest ingredients (${Math.min(files.loaded, files.total)}/${files.total})…`
        : 'Gathering forest ingredients…';
    }
    if (stage === 'warm') return 'Lighting the cauldron…';
    if (stage === 'frames') return 'Unsealing the clearing…';
    if (stage === 'done') return 'Entering the clearing…';
    return '';
  }

  function report() {
    const order = Object.keys(WEIGHTS);
    let p = 0;
    for (const s of order) {
      if (s === stage) break;
      p += WEIGHTS[s];
    }
    if (stage === 'assets' && files.total) p += WEIGHTS.assets * (files.loaded / files.total);
    if (stage === 'frames') p += WEIGHTS.frames * (1 - framesLeft / FRAMES);
    // The file count grows as loads chain (a GLB, then its textures): never let the brew sink
    if (p > shown + 1e-4) lastMove = performance.now();
    shown = Math.max(shown, Math.min(p, 0.99));
    if (stage === 'failed') return;
    ui.progress(stage === 'done' ? 1 : shown, statusLabel());
  }

  const fail = (title, detail, canContinue = false) => {
    if (stage === 'failed') return;
    stage = 'failed';
    ui.fail(title, detail, canContinue ? () => ui.done() : null);
  };

  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
  /** Every file requested so far has arrived, and none started over two frames. */
  async function filesSettled() {
    for (let calm = 0; calm < 2; ) {
      await nextFrame();
      calm = files.loaded >= files.total ? calm + 1 : 0;
    }
  }

  async function run() {
    report();
    try {
      await renderer.init();
    } catch (err) {
      console.error('[boot] renderer failed:', err);
      fail(
        'Your browser cannot draw the forest',
        'Try an up-to-date Chrome, Edge or Safari with hardware acceleration turned on.'
      );
      return;
    }
    stage = 'assets';
    report();
    try {
      await Promise.all(required);
    } catch (err) {
      console.error('[boot] asset failed:', err);
      fail('A game file failed to load', 'Check your connection, then reload the page.');
      return;
    }
    await filesSettled();
    stage = 'warm';
    report();
    await warm().catch((err) => console.warn('shader warm-up:', err));
    stage = 'frames';
    framesLeft = FRAMES;
    report();
    await new Promise((r) => (onFrames = r));
    if (files.failed.length) {
      console.warn('[boot] missing assets:', [...new Set(files.failed)]);
      fail(
        'Some of the forest did not load',
        'The forest is missing a few pieces. Reload to try again, or keep playing.',
        true
      );
      return;
    }
    stage = 'done';
    report();
    ui.done();
  }

  const stallTimer = setInterval(() => {
    if (!ui.active || stage === 'failed') return clearInterval(stallTimer);
    if (performance.now() - lastMove > STALL_MS) {
      clearInterval(stallTimer);
      fail('Loading has stalled', 'Nothing has arrived for a while. Reload the page, or try to play anyway.', true);
    }
  }, 1000);

  return {
    /** A promise the scene cannot be shown without (a rejection is a load failure). */
    require(promise) {
      required.push(promise);
    },
    /** Call after every rendered frame. */
    frame() {
      if (framesLeft <= 0) return;
      framesLeft -= 1;
      report();
      if (framesLeft === 0) onFrames?.();
    },
    start() {
      run().catch((err) => {
        console.error('[boot] startup failed:', err);
        fail('Something broke while starting the game', 'Reload the page to try again.');
      });
    },
  };
}

/** Grimoire images and other plain <img> loads: report them to the same manager. */
export function trackImage(img, url) {
  DefaultLoadingManager.itemStart(url);
  const end = (ok) => () => {
    if (!ok) DefaultLoadingManager.itemError(url);
    DefaultLoadingManager.itemEnd(url);
  };
  img.addEventListener('load', end(true), { once: true });
  img.addEventListener('error', end(false), { once: true });
}
