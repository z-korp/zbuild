import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { SKINS } from '../shared/skins.js';
import { createMushyMaterial } from '../src/mushy.js';
import {
  SKIN_MORPH_PALETTES,
  SkinMorphController,
  MORPH_DECOMPOSE_DURATION,
  MORPH_RECOMPOSE_DURATION,
  MORPH_POP_DURATION,
  MORPH_MAX_HOLD_DURATION,
  skinMorphPalette,
} from '../src/skinMorph.js';

function step(ctrl, seconds, dt = 1 / 60) {
  const frames = Math.ceil(seconds / dt);
  for (let i = 0; i < frames; i++) ctrl.update(dt);
}

test('createMushyMaterial attaches uniform-driven TSL morph nodes on 3P materials without breaking opaque rendering or POV', () => {
  const baseTex = new THREE.Texture();
  const mat3p = createMushyMaterial({ color: new THREE.Color(0xffffff), map: baseTex }, { pov: false, skin: null });
  assert.equal(mat3p.transparent, false, '3P Mushy material must stay opaque (maskNode clip, zero alpha-sorting glitches)');
  assert.ok(mat3p.positionNode, '3P Mushy material should define a TSL positionNode for edge burst');
  assert.ok(mat3p.maskNode, '3P Mushy material should define a TSL maskNode for dissolve clipping');
  assert.ok(mat3p.emissiveNode, '3P Mushy material should define a TSL emissiveNode for glowing dissolve rim');
  assert.ok(mat3p.colorNode, '3P Mushy material should keep faceInk + edge highlight colorNode');
  assert.ok(mat3p.userData.skinMorph, 'skinMorph uniform bundle must be attached at material creation (zero recompile)');
  assert.equal(mat3p.userData.skinMorph.dissolve.value, 0, 'idle dissolve starts at 0');
  assert.equal(mat3p.userData.skinMorph.dir.value, 1);

  const matPov = createMushyMaterial({ color: new THREE.Color(0xffffff), map: baseTex }, { pov: true, skin: null });
  assert.equal(matPov.userData.skinMorph, undefined, '1P POV arms should not carry lobby dissolve shader');
});

test('every skin in shared/skins.js has a dedicated morph rim palette with emerald-gold fallback', () => {
  for (const s of SKINS) {
    assert.ok(SKIN_MORPH_PALETTES[s.id], `missing signature morph palette for skin ${s.id}`);
    const pal = skinMorphPalette(s.id);
    assert.equal(typeof pal.primary, 'number');
    assert.equal(typeof pal.accent, 'number');
  }
  const fallback = skinMorphPalette('unknown_skin_id');
  assert.equal(fallback.primary, 0x45f5c6);
  assert.equal(fallback.accent, 0xffdf7a);
});

test('normal decompose -> peak swap -> recompose lifecycle with elastic squash/pop and cached sync texture', () => {
  const commits = [];
  const bursts = [];
  const sounds = [];
  const texLava = { id: 'lava-tex' };

  const ctrl = new SkinMorphController({
    initialSkin: 'golden',
    onRequestTexture: (id, gen) => {
      // Simulate synchronous IDLE_SKINS cache hit
      if (id === 'lava') ctrl.onTextureLoaded(id, texLava, gen);
    },
    onCommitTexture: (id, tex) => commits.push({ id, tex }),
    onBurst: (stage, pal) => bursts.push({ stage, primary: pal.primary }),
    onSound: (stage) => sounds.push(stage),
  });

  assert.equal(ctrl.phase, 'idle');
  assert.equal(ctrl.dissolve, 0);
  assert.equal(ctrl.trigger('lava'), true);
  assert.equal(ctrl.phase, 'decomposing', 'sync cache hit must not skip decompose phase');
  assert.equal(commits.length, 0, 'must keep old skin while decomposing');
  assert.deepEqual(sounds, ['decompose']);

  // Mid-decompose
  step(ctrl, MORPH_DECOMPOSE_DURATION * 0.5);
  assert.equal(ctrl.phase, 'decomposing');
  assert.ok(ctrl.dissolve > 0.3 && ctrl.dissolve < 0.7, `expected mid dissolve, got ${ctrl.dissolve}`);
  assert.equal(ctrl.dir, 1);
  assert.equal(commits.length, 0);

  // Reach peak -> commits immediately & enters recompose
  step(ctrl, MORPH_DECOMPOSE_DURATION * 0.6);
  assert.equal(commits.length, 1);
  assert.deepEqual(commits[0], { id: 'lava', tex: texLava });
  assert.equal(ctrl.shownSkin, 'lava');
  assert.equal(ctrl.phase, 'recomposing');
  assert.equal(ctrl.dir, -1);
  assert.deepEqual(sounds, ['decompose', 'recompose']);
  assert.equal(bursts.filter((b) => b.stage === 'recompose').length, 1);

  // Sample elastic squash/pop across recompose + settle
  let minScale = Infinity;
  let maxScale = -Infinity;
  const totalRem = MORPH_RECOMPOSE_DURATION + MORPH_POP_DURATION + 0.05;
  for (let t = 0; t < totalRem; t += 1 / 60) {
    ctrl.update(1 / 60);
    minScale = Math.min(minScale, ctrl.scaleX);
    maxScale = Math.max(maxScale, ctrl.scaleX);
  }
  assert.ok(minScale <= 0.96, `expected compression near 0.94, got ${minScale}`);
  assert.ok(maxScale >= 1.03, `expected pop overshoot near 1.045, got ${maxScale}`);
  assert.equal(ctrl.phase, 'idle');
  assert.equal(ctrl.dissolve, 0);
  assert.equal(ctrl.scaleX, 1);
  assert.equal(ctrl.scaleY, 1);
  assert.equal(ctrl.scaleZ, 1);
  assert.equal(ctrl.active, false);
});

test('rapid-click 10 skins in a row with out-of-order async textures always lands cleanly on the latest skin', () => {
  const pending = [];
  const commits = [];
  const ctrl = new SkinMorphController({
    initialSkin: 'swamp',
    onRequestTexture: (id, gen) => pending.push({ id, gen }),
    onCommitTexture: (id, tex) => commits.push({ id, tex }),
  });

  const picks = ['lava', 'galaxy', 'frost', 'neon', 'pirate', 'robot', 'candy', 'shadow', 'crystal', 'zama_hero'];
  for (const [i, id] of picks.entries()) {
    ctrl.trigger(id);
    // Advance slightly between rapid clicks so some happen during decompose, peak, or recompose
    ctrl.update(0.03);
    // Deliver an earlier stale texture out of order
    if (i === 5) ctrl.onTextureLoaded(pending[0].id, { id: 'stale-0' }, pending[0].gen);
  }

  assert.equal(ctrl.targetSkin, 'zama_hero');
  assert.equal(commits.length, 0, 'stale out-of-order texture must never commit');

  // Reach peak -> waits in holding for latest skin
  step(ctrl, MORPH_DECOMPOSE_DURATION + 0.05);
  assert.equal(ctrl.phase, 'holding');
  assert.equal(ctrl.dissolve, 1);

  // Deliver stale textures from clicks 2 and 8: ignored!
  ctrl.onTextureLoaded(pending[2].id, { id: 'stale-2' }, pending[2].gen);
  ctrl.onTextureLoaded(pending[8].id, { id: 'stale-8' }, pending[8].gen);
  assert.equal(ctrl.phase, 'holding');
  assert.equal(commits.length, 0);

  // Deliver latest texture -> commits immediately and recomposes to solid
  const latest = pending.at(-1);
  ctrl.onTextureLoaded(latest.id, { id: 'tex-zama_hero' }, latest.gen);
  assert.equal(ctrl.phase, 'recomposing');
  assert.equal(ctrl.shownSkin, 'zama_hero');
  assert.deepEqual(commits, [{ id: 'zama_hero', tex: { id: 'tex-zama_hero' } }]);

  step(ctrl, MORPH_RECOMPOSE_DURATION + MORPH_POP_DURATION + 0.05);
  assert.equal(ctrl.phase, 'idle');
  assert.equal(ctrl.dissolve, 0);
  assert.equal(ctrl.shownSkin, 'zama_hero');
});

test('mid-recompose interruption reverses continuously and clicking back to shownSkin reverses immediately', () => {
  const cancelled = [];
  const ctrl = new SkinMorphController({
    initialSkin: 'golden',
    onRequestTexture: (id, gen) => {
      if (id === 'frost') ctrl.onTextureLoaded(id, { id: 'tex-frost' }, gen);
    },
    onCancelPending: (shown) => cancelled.push(shown),
  });

  // Start morph to lava (async, not yet resolved), then click back to golden mid-decompose
  ctrl.trigger('lava');
  step(ctrl, MORPH_DECOMPOSE_DURATION * 0.5);
  const dMid = ctrl.dissolve;
  assert.ok(dMid > 0.25 && dMid < 0.75);

  ctrl.trigger('golden');
  assert.deepEqual(cancelled, ['golden']);
  assert.equal(ctrl.phase, 'recomposing', 'clicking shownSkin mid-decompose reverses straight to recomposing');
  assert.equal(ctrl.dir, -1);
  assert.equal(ctrl.dissolve, dMid, 'dissolve level stays continuous with zero visual pop');

  // Now interrupt THAT recompose with frost -> reverses back to decomposing continuously
  ctrl.update(0.05);
  const dBeforeInterrupt = ctrl.dissolve;
  ctrl.trigger('frost');
  assert.equal(ctrl.phase, 'decomposing');
  assert.equal(ctrl.dir, 1);
  assert.equal(ctrl.dissolve, dBeforeInterrupt, 'reversing mid-recompose preserves exact dissolve level');

  step(ctrl, MORPH_DECOMPOSE_DURATION + MORPH_RECOMPOSE_DURATION + MORPH_POP_DURATION + 0.1);
  assert.equal(ctrl.phase, 'idle');
  assert.equal(ctrl.dissolve, 0);
  assert.equal(ctrl.shownSkin, 'frost');
});

test('stalled network & failed texture loads NEVER leave Mushy stuck invisible', () => {
  const pending = [];
  const commits = [];
  const ctrl = new SkinMorphController({
    initialSkin: 'swamp',
    onRequestTexture: (id, gen) => pending.push({ id, gen }),
    onCommitTexture: (id, tex) => commits.push({ id, tex }),
  });

  // Case 1: Texture load fails (null) while holding at peak
  ctrl.trigger('shadow');
  step(ctrl, MORPH_DECOMPOSE_DURATION + 0.05);
  assert.equal(ctrl.phase, 'holding');
  ctrl.onTextureLoaded(pending[0].id, null, pending[0].gen);
  assert.equal(ctrl.phase, 'recomposing', 'failed load must recover immediately into recompose');
  assert.equal(ctrl.shownSkin, 'swamp');
  step(ctrl, MORPH_RECOMPOSE_DURATION + MORPH_POP_DURATION + 0.05);
  assert.equal(ctrl.phase, 'idle');
  assert.equal(ctrl.dissolve, 0);

  // Case 2: Hanging network hits maxHoldDuration cap -> safely recomposes back visible, then morphs if texture arrives later
  ctrl.trigger('galaxy');
  step(ctrl, MORPH_DECOMPOSE_DURATION + 0.02);
  assert.equal(ctrl.phase, 'holding');
  step(ctrl, MORPH_MAX_HOLD_DURATION + 0.05);
  assert.equal(ctrl.phase, 'recomposing', 'must exit holding at maxHoldDuration so avatar never stays invisible');
  step(ctrl, MORPH_RECOMPOSE_DURATION + MORPH_POP_DURATION + 0.05);
  assert.equal(ctrl.phase, 'idle');
  assert.equal(ctrl.dissolve, 0);

  // Late texture finally arrives for the still-selected skin -> morphs cleanly onto it!
  const late = pending.at(-1);
  ctrl.onTextureLoaded(late.id, { id: 'late-galaxy' }, late.gen);
  assert.equal(ctrl.phase, 'decomposing');
  step(ctrl, MORPH_DECOMPOSE_DURATION + MORPH_RECOMPOSE_DURATION + MORPH_POP_DURATION + 0.1);
  assert.equal(ctrl.phase, 'idle');
  assert.equal(ctrl.dissolve, 0);
  assert.equal(ctrl.shownSkin, 'galaxy');
  assert.deepEqual(commits, [{ id: 'galaxy', tex: { id: 'late-galaxy' } }]);
});

test('applyToUniforms updates material uniforms cleanly and dispose cancels in-flight morphs', () => {
  const mat = createMushyMaterial({ color: new THREE.Color(0xffffff), map: new THREE.Texture() }, { pov: false, skin: null });
  const pending = [];
  const commits = [];
  const ctrl = new SkinMorphController({
    initialSkin: 'swamp',
    onRequestTexture: (id, gen) => pending.push({ id, gen }),
    onCommitTexture: (id, tex) => commits.push({ id, tex }),
  });

  ctrl.trigger('neon');
  step(ctrl, MORPH_DECOMPOSE_DURATION * 0.5);
  ctrl.applyToUniforms([mat.userData.skinMorph]);
  assert.ok(mat.userData.skinMorph.dissolve.value > 0.3);
  assert.equal(mat.userData.skinMorph.edgeColor.value.getHex(), SKIN_MORPH_PALETTES.neon.primary);

  ctrl.dispose();
  ctrl.applyToUniforms([mat.userData.skinMorph]);
  assert.equal(mat.userData.skinMorph.dissolve.value, 0);
  ctrl.onTextureLoaded(pending[0].id, { id: 'late-after-dispose' }, pending[0].gen);
  assert.equal(commits.length, 0, 'disposed controller must ignore late texture callbacks');
});
