import * as THREE from 'three/webgpu';
import { Fn, uv, vec2, vec3, float, sin, cos, fract, floor, dot, length, step, smoothstep, mix, time, uniform, positionLocal, max, min, abs, PI } from 'three/tsl';

// Toon liquids in TSL: the cauldron brew (colour of what's inside, bubbles, a vortex that follows
// the ladle while stirring) and the acid pit (bubbles, sizzling edge, light smoke). Flat colour
// bands rather than lighting, to match the cartoon look of the apprentice.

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
 * Cauldron surface: a disc of radius `radius` lying flat. Drive it with the returned uniforms:
 * colour (mix of the ingredients' colours), murk (0 clear - 1 cloudy), swirl (0 still - 1 stirred)
 * and vortex (centre of the swirl in disc space, -1..1).
 */
export function cauldronLiquid(radius) {
  const u = {
    colour: uniform(new THREE.Color(0x5e4b7a)),
    murk: uniform(0),
    swirl: uniform(0),
    vortex: uniform(new THREE.Vector2()),
  };
  const material = new THREE.MeshBasicNodeMaterial();
  const disc = uv().sub(0.5).mul(2); // -1..1
  const toVortex = disc.sub(u.vortex);
  const dv = length(toVortex);
  // Vortex: points closer to the ladle turn faster, the whole pot drifts round with the stir
  const angle = u.swirl.mul(time.mul(5).add(float(1.6).div(dv.add(0.25))));
  const p = rotate(toVortex, angle).add(u.vortex);
  const r = length(disc);

  const ripple = noise(p.mul(3.2).add(vec2(time.mul(0.35), time.mul(-0.27))));
  const spiral = sin(dv.mul(16).sub(angle.mul(2)).add(time)).mul(0.5).add(0.5).mul(u.swirl);
  const level = ripple.add(spiral.mul(0.6));
  const base = vec3(u.colour);
  const murky = mix(base, base.mul(0.45).add(vec3(0.16, 0.12, 0.08)), u.murk.mul(noise(p.mul(1.6).add(time.mul(0.1))).mul(0.6).add(0.4)));
  const dark = murky.mul(0.62);
  const light = murky.mul(1.35).add(0.06);
  let c = mix(dark, murky, step(0.38, level));
  c = mix(c, light, step(0.72, level));
  // Bubbles: more of them as the brew fills and while stirring
  const active = float(0.22).add(u.murk.mul(0.25)).add(u.swirl.mul(0.25));
  const b = bubbles(p.add(vec2(0, 0)), float(5.5), active, float(0.55));
  const rim = bubbleRim(p, float(5.5), active, float(0.55));
  c = mix(c, light.mul(1.15), b);
  c = mix(c, vec3(1, 1, 1), rim.mul(0.85));
  // Darker meniscus against the iron wall, light glow from the fire below
  c = mix(c, dark.mul(0.7), smoothstep(0.86, 0.98, r));
  material.colorNode = c.mul(sin(time.mul(2.3)).mul(0.05).add(1.08));
  // Dip in the middle of the vortex
  const dip = u.swirl.mul(smoothstep(0.7, 0, dv)).mul(0.07);
  material.positionNode = positionLocal.sub(vec3(0, 0, dip.div(radius)));
  return { material, uniforms: u };
}

/** Acid pit surface on a `width` x `depth` plane (metres). */
export function acidMaterial(width, depth) {
  const material = new THREE.MeshBasicNodeMaterial();
  const p = uv().mul(vec2(width, depth));
  const flow = noise(p.mul(1.3).add(vec2(time.mul(0.4), time.mul(0.25))));
  const ripple = sin(p.x.mul(3).add(time.mul(2))).mul(sin(p.y.mul(4).sub(time.mul(1.5)))).mul(0.25);
  const level = flow.add(ripple);
  const deep = vec3(0.09, 0.42, 0.12);
  const mid = vec3(0.36, 0.78, 0.12);
  const light = vec3(0.75, 1.0, 0.35);
  let c = mix(deep, mid, step(0.42, level));
  c = mix(c, light, step(0.78, level));
  const b = bubbles(p, float(2.2), float(0.35), float(0.7));
  const rim = bubbleRim(p, float(2.2), float(0.35), float(0.7));
  c = mix(c, light, b);
  c = mix(c, vec3(0.95, 1, 0.8), rim);
  // Sizzling edge: a flickering bright band where the acid meets the floor
  const edge = min(min(uv().x, uv().x.oneMinus()).mul(width), min(uv().y, uv().y.oneMinus()).mul(depth));
  const fizz = noise(p.mul(9).add(vec2(time.mul(3.1), time.mul(-2.3))));
  const band = step(edge, fizz.mul(0.18).add(0.06));
  c = mix(c, vec3(0.92, 1, 0.55), band);
  material.colorNode = c;
  return material;
}

/** A few soft puffs rising and fading above the acid (no per-frame code: all in TSL). */
export function acidSmoke(scene, area, count = 14) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(220,255,200,0.9)');
  g.addColorStop(1, 'rgba(220,255,200,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  for (let i = 0; i < count; i++) {
    const seed = Math.random() * 10;
    const speed = 0.12 + Math.random() * 0.1;
    const material = new THREE.SpriteNodeMaterial({ map: texture, transparent: true, depthWrite: false });
    const phase = fract(time.mul(speed).add(seed));
    material.positionNode = vec3(sin(time.mul(0.7).add(seed)).mul(0.25), phase.mul(1.8), 0);
    material.opacityNode = sin(phase.mul(PI)).mul(0.13);
    material.scaleNode = vec2(phase.mul(0.7).add(0.3));
    const puff = new THREE.Sprite(material);
    puff.position.set(THREE.MathUtils.lerp(area.minX + 0.5, area.maxX - 0.5, Math.random()), 0.1, THREE.MathUtils.lerp(area.minZ + 0.4, area.maxZ - 0.4, Math.random()));
    puff.raycast = () => {};
    scene.add(puff);
  }
}
