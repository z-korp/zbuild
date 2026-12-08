import * as THREE from 'three/webgpu';
import { Fn, uv, vec2, vec3, float, sin, cos, fract, floor, dot, length, step, smoothstep, mix, time, uniform, positionLocal, modelPosition, max, min, abs, PI, texture } from 'three/tsl';

// Toon liquids in TSL: the cauldron brew (colour of what's inside, simmering waves, bubbles,
// reactive glow and a vortex that follows the ladle while stirring) and the acid pit
// (gentle 3D wave bobbing on Acid_Surface, cel-banded toxic currents, popping bubbles, sizzling
// shoreline foam, and soft rising vapour).

const hash2 = Fn(([c]) => fract(sin(dot(c, vec2(127.1, 311.7))).mul(43758.5453)));

/** Smooth value noise in [0, 1]. */
const noise = Fn(([p]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  const a = hash2(i);
  const b = hash2(i.add(vec2(1, 0)));
  const c = hash2(i.add(vec2(0, 1)));
  const d = hash2(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
});

/**
 * Popping bubbles on a grid: 1 inside a bubble, else 0.
 * @param p position (any scale), density cells per unit, active share of cells (0-1), speed
 */
const bubbles = Fn(([p, density, active, speed]) => {
  const g = p.mul(density);
  const cell = floor(g);
  const f = fract(g);
  const h = hash2(cell);
  const phase = fract(time.mul(speed).add(h.mul(13.7)));
  const centre = vec2(hash2(cell.add(7.3)), hash2(cell.add(1.9))).mul(0.5).add(0.25);
  const radius = phase.mul(0.28);
  const on = step(h, active).mul(step(phase, 0.92));
  const d = length(f.sub(centre));
  return step(d, radius).mul(on);
});

/** Bubble rim highlight (thin ring inside the bubble). */
const bubbleRim = Fn(([p, density, active, speed]) => {
  const inner = bubbles(p.mul(1.0), density, active, speed);
  const g = p.mul(density);
  const cell = floor(g);
  const f = fract(g);
  const h = hash2(cell);
  const phase = fract(time.mul(speed).add(h.mul(13.7)));
  const centre = vec2(hash2(cell.add(7.3)), hash2(cell.add(1.9))).mul(0.5).add(0.25);
  const d = length(f.sub(centre).add(vec2(0.06, -0.06).mul(phase)));
  return inner.mul(step(phase.mul(0.16), d).oneMinus());
});

const rotate = (p, a) => vec2(p.x.mul(cos(a)).sub(p.y.mul(sin(a))), p.x.mul(sin(a)).add(p.y.mul(cos(a))));

/**
 * Cauldron surface: a disc of radius `radius` lying flat (local +Z is world +Y).
 * Drive it with the returned uniforms:
 * colour (mix of the ingredients' colours), murk (0 clear - 1 cloudy), swirl (0 still - 1 stirred)
 * and vortex (centre of the swirl in disc space, -1..1).
 */
export function cauldronLiquid(radius) {
  const u = {
    colour: uniform(new THREE.Color(0x6e53a8)),
    murk: uniform(0),
    swirl: uniform(0),
    vortex: uniform(new THREE.Vector2()),
  };
  const material = new THREE.MeshBasicNodeMaterial();
  const disc = uv().sub(0.5).mul(2); // -1..1
  const toVortex = disc.sub(u.vortex);
  const dv = length(toVortex);
  // Vortex: points closer to the ladle turn faster, the whole pot drifts round with the stir
  const angle = u.swirl.mul(time.mul(5.4).add(float(1.7).div(dv.add(0.24)))).add(time.mul(0.18));
  const p = rotate(toVortex, angle).add(u.vortex);
  const r = length(disc);

  // Simmering cellular ripples + radial wave rings + active stirring spiral
  const rippleA = noise(p.mul(3.4).add(vec2(time.mul(0.42), time.mul(-0.31))));
  const rippleB = noise(p.mul(6.2).add(vec2(time.mul(-0.28), time.mul(0.36)))).mul(0.35);
  const rings = sin(r.mul(13.0).sub(time.mul(2.8))).mul(0.12);
  const spiral = sin(dv.mul(16).sub(angle.mul(2)).add(time.mul(1.5))).mul(0.5).add(0.5).mul(u.swirl);
  const level = rippleA.mul(0.75).add(rippleB).add(rings).add(spiral.mul(0.65));

  const base = vec3(u.colour);
  const cloudNoise = noise(p.mul(1.8).add(vec2(time.mul(0.12), time.mul(-0.09))));
  const murky = mix(base, base.mul(0.62).add(vec3(0.2, 0.15, 0.12)), u.murk.mul(cloudNoise.mul(0.55).add(0.35)));
  const deep = murky.mul(0.55);
  const mid = murky.mul(0.95);
  const bright = murky.mul(1.38).add(vec3(0.08, 0.08, 0.06));

  let c = mix(deep, mid, step(0.36, level));
  c = mix(c, bright, step(0.74, level));

  // Subtle warm core glow from the hearth fire beneath + magic sheen when filled
  const coreWarmth = smoothstep(0.85, 0.0, r).mul(float(0.16).add(u.murk.mul(0.14)));
  c = c.add(mix(vec3(0.32, 0.16, 0.06), base.mul(0.45), u.murk).mul(coreWarmth));

  // Popping bubbles (two scales for lively readability)
  const active = float(0.26).add(u.murk.mul(0.28)).add(u.swirl.mul(0.28));
  const bBig = bubbles(p, float(4.8), active, float(0.55));
  const bSmall = bubbles(p.add(vec2(3.1, -1.7)), float(8.5), active.mul(0.7), float(0.82));
  const rim = max(bubbleRim(p, float(4.8), active, float(0.55)), bubbleRim(p.add(vec2(3.1, -1.7)), float(8.5), active.mul(0.7), float(0.82)));
  c = mix(c, bright.mul(1.12), max(bBig, bSmall.mul(0.85)));
  c = mix(c, vec3(1.0, 0.98, 0.92), rim.mul(0.9));

  // Frothy bright rim foam ring while stirring + dark meniscus right against the iron rim
  const foamNoise = noise(p.mul(7.0).add(time.mul(0.9)));
  const edgeFoam = smoothstep(0.74, 0.88, r).mul(smoothstep(0.97, 0.9, r)).mul(step(0.48, foamNoise)).mul(float(0.35).add(u.swirl.mul(0.55)));
  c = mix(c, vec3(1.0, 0.97, 0.88), edgeFoam);
  c = mix(c, deep.mul(0.55), smoothstep(0.88, 0.99, r));

  // Reactive simmering pulse
  const glowPulse = sin(time.mul(2.6)).mul(0.06).add(1.08).add(u.murk.mul(0.08)).add(u.swirl.mul(0.1));
  material.colorNode = c.mul(glowPulse);

  // Subtle idle simmer wave + deeper vortex funnel when stirring (in disc local Z = world Y)
  const simmer = sin(r.mul(10.0).sub(time.mul(3.0))).mul(0.008).add(cos(p.x.mul(5.0).add(time.mul(2.1))).mul(0.005));
  const dip = u.swirl.mul(smoothstep(0.72, 0, dv)).mul(0.075);
  material.positionNode = positionLocal.add(vec3(0, 0, simmer.sub(dip).div(radius)));
  return { material, uniforms: u };
}

/**
 * Acid pit surface on a `width` x `depth` horizontal mesh (metres).
 * Used on `obstacle_acid_pit.glb`'s subdivided `Acid_Surface` mesh (local Y is up).
 */
export function acidMaterial(width, depth, { displaceY = true } = {}) {
  const material = new THREE.MeshBasicNodeMaterial();
  const p = uv().mul(vec2(width, depth));
  const flow1 = noise(p.mul(1.15).add(vec2(time.mul(0.38), time.mul(0.22))));
  const flow2 = noise(p.mul(2.6).add(vec2(time.mul(-0.28), time.mul(0.31)))).mul(0.32);
  const ripple = sin(p.x.mul(2.6).add(time.mul(2.1))).mul(sin(p.y.mul(3.4).sub(time.mul(1.6)))).mul(0.22);
  const level = flow1.mul(0.8).add(flow2).add(ripple);

  // Rich Peak-style toxic emerald -> vivid acid green -> bright chartreuse highlight
  const deep = vec3(0.05, 0.32, 0.11);
  const mid = vec3(0.18, 0.68, 0.13);
  const bright = vec3(0.54, 0.94, 0.18);
  const hot = vec3(0.84, 1.0, 0.38);

  let c = mix(deep, mid, step(0.38, level));
  c = mix(c, bright, step(0.74, level));
  c = mix(c, hot, step(0.95, level));

  // Two layers of lively popping acid bubbles
  const b1 = bubbles(p, float(1.7), float(0.38), float(0.68));
  const b2 = bubbles(p.add(vec2(4.2, 2.7)), float(3.4), float(0.28), float(0.95));
  const rim1 = bubbleRim(p, float(1.7), float(0.38), float(0.68));
  const rim2 = bubbleRim(p.add(vec2(4.2, 2.7)), float(3.4), float(0.28), float(0.95));
  c = mix(c, bright, max(b1, b2.mul(0.8)));
  c = mix(c, vec3(0.96, 1.0, 0.78), max(rim1, rim2));

  // Sizzling glowing shoreline band where the acid meets the stone basin walls
  const edge = min(min(uv().x, uv().x.oneMinus()).mul(width), min(uv().y, uv().y.oneMinus()).mul(depth));
  const fizz = noise(p.mul(6.5).add(vec2(time.mul(2.6), time.mul(-1.9))));
  const shoreFoam = step(edge, fizz.mul(0.22).add(0.08));
  const shoreHalo = smoothstep(0.55, 0.08, edge).mul(0.22);
  c = c.add(vec3(0.25, 0.45, 0.08).mul(shoreHalo));
  c = mix(c, vec3(0.9, 1.0, 0.52), shoreFoam);

  const pulse = sin(time.mul(2.2)).mul(0.05).add(1.06);
  material.colorNode = c.mul(pulse);

  if (displaceY) {
    // Gentle undulating toxic swells across the 697-vertex Acid_Surface grid
    const wave = sin(positionLocal.x.mul(1.8).add(time.mul(2.0)))
      .mul(0.022)
      .add(cos(positionLocal.z.mul(2.4).sub(time.mul(1.6))).mul(0.018));
    // Pin the very outer edge vertices gently so the acid never detaches from the stone rim
    const edgePin = smoothstep(0.0, 0.35, edge);
    material.positionNode = positionLocal.add(vec3(0, wave.mul(edgePin), 0));
  }

  return material;
}

/** Animated glowing toxic stream pouring out of the carved pit spouts (UV + world-Y scroll in TSL). */
export function acidStreamMaterial() {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const flow = uv().y.mul(3.5).add(time.mul(3.2));
  const n1 = noise(vec2(uv().x.mul(4.0), flow));
  const n2 = noise(vec2(uv().x.mul(7.0).add(1.7), flow.mul(1.45))).mul(0.35);
  const streak = n1.mul(0.75).add(n2);

  const deep = vec3(0.08, 0.44, 0.12);
  const mid = vec3(0.24, 0.82, 0.16);
  const bright = vec3(0.68, 1.0, 0.28);
  const foam = vec3(0.92, 1.0, 0.62);

  let c = mix(deep, mid, step(0.32, streak));
  c = mix(c, bright, step(0.66, streak));
  c = mix(c, foam, step(0.88, streak));

  // Frothy bright splash where the stream meets the acid pool at the bottom
  const splashBand = smoothstep(0.28, 0.0, uv().y);
  c = mix(c, foam, splashBand.mul(0.55));
  const pulse = sin(time.mul(3.4)).mul(0.06).add(1.14);
  material.colorNode = c.mul(pulse);
  return material;
}

/** Soft stylized puffs rising and fading above the recessed acid pit (single shared TSL shader). */
export function acidSmoke(scene, area, count = 12) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(195, 255, 130, 0.85)');
  g.addColorStop(0.55, 'rgba(130, 235, 110, 0.45)');
  g.addColorStop(1, 'rgba(130, 235, 110, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const smokeTexture = new THREE.CanvasTexture(canvas);
  smokeTexture.colorSpace = THREE.SRGBColorSpace;

  const material = new THREE.SpriteNodeMaterial({ map: smokeTexture, transparent: true, depthWrite: false });
  const seed = modelPosition.x.mul(2.71).add(modelPosition.z.mul(4.19));
  const speed = float(0.14).add(fract(seed.mul(0.31)).mul(0.09));
  const phase = fract(time.mul(speed).add(seed));
  material.positionNode = vec3(sin(time.mul(0.8).add(seed)).mul(0.28), phase.mul(2.1), cos(time.mul(0.6).add(seed)).mul(0.15));
  // opacityNode replaces the map's alpha: multiply it back in, or the sprite draws as a square
  material.opacityNode = texture(smokeTexture).a.mul(sin(phase.mul(PI)).mul(0.2));
  material.scaleNode = vec2(phase.mul(0.65).add(0.32));

  for (let i = 0; i < count; i++) {
    const puff = new THREE.Sprite(material);
    const rx = ((i * 37) % 100) / 100;
    const rz = ((i * 61 + 17) % 100) / 100;
    puff.position.set(
      THREE.MathUtils.lerp(area.minX + 0.6, area.maxX - 0.6, rx),
      -0.55,
      THREE.MathUtils.lerp(area.minZ + 0.45, area.maxZ - 0.45, rz)
    );
    puff.raycast = () => {};
    scene.add(puff);
  }
}

/**
 * Stylized rising steam & alchemy wisps curling up from the cauldron brew (single shared TSL shader).
 * Tints dynamically with `brewUniforms.colour` and rises faster when stirring.
 */
export function cauldronSteam(scene, [cx, cy, cz], brewUniforms, count = 6) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  g.addColorStop(0.55, 'rgba(255, 255, 255, 0.42)');
  g.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const steamTexture = new THREE.CanvasTexture(canvas);
  steamTexture.colorSpace = THREE.SRGBColorSpace;

  const material = new THREE.SpriteNodeMaterial({ map: steamTexture, transparent: true, depthWrite: false });
  const seed = modelPosition.x.mul(13.7).add(modelPosition.z.mul(19.3));
  const speed = float(0.24).add(fract(seed.mul(0.27)).mul(0.11));
  const phase = fract(time.mul(speed).add(seed));
  const swirlWobble = float(0.12).add(brewUniforms.swirl.mul(0.08));
  material.positionNode = vec3(
    sin(time.mul(1.3).add(seed)).mul(swirlWobble),
    phase.mul(1.25),
    cos(time.mul(1.1).add(seed)).mul(swirlWobble)
  );
  // colorNode and opacityNode replace the map: sample it back in, or the wisp draws as a square
  const sprite = texture(steamTexture);
  material.colorNode = sprite.rgb.mul(mix(vec3(1.0, 0.98, 0.94), vec3(brewUniforms.colour), float(0.42).add(brewUniforms.murk.mul(0.25))));
  material.opacityNode = sprite.a.mul(sin(phase.mul(PI)).mul(float(0.18).add(brewUniforms.murk.mul(0.08)).add(brewUniforms.swirl.mul(0.1))));
  material.scaleNode = vec2(phase.mul(0.45).add(0.18));

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const rad = 0.08 + (i % 3) * 0.085;
    const wisp = new THREE.Sprite(material);
    wisp.position.set(cx + Math.cos(angle) * rad, cy + 0.06, cz + Math.sin(angle) * rad);
    wisp.raycast = () => {};
    scene.add(wisp);
  }
}
