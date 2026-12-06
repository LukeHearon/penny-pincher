import { G, dropIn, entryPoint, fillOf, getWorld, liveKeys, onSpill, shove, views, type Body, type World } from './pile';

/** The amount a ball of radius r stands for (the inverse of radiusFor), for its sound. */
const centsFor = (r: number) => Math.max(0, 10 ** ((r - 7) / 2.6) - 1) * 100;
import { sound } from './lib/sound';
import { ballSprite } from './paper';

/**
 * Moving a bin. While you drag a bin across the board, its balls feel the moves: a jolt sends
 * them sliding, a hard stop slops them up the walls, and some may fly out. Balls that fly out are
 * drawn in 2D on the page, fall onto the board and roll to a stop. When the bin is put down they
 * fly back to it and drop in from above the middle.
 */

/** How the camera looks at the board: up in the world shows this much shorter on screen. */
const UP = 0.5;
/** And depth (toward the viewer). */
const DEPTH = 0.87;

interface Loose {
  world: World;
  id: string;
  r: number;
  el: HTMLCanvasElement;
  /** Point on the board under the ball, and the ball's height above it, in screen px. */
  gx: number;
  gy: number;
  h: number;
  vx: number;
  vy: number;
  vh: number;
  /** Screen px per world unit where it fell out (for gravity and size). */
  scale: number;
  rot: number;
  age: number;
  /** Flying back to the bin: start time, and where it started. */
  home?: { t: number; x: number; y: number; size: number };
}

const loose: Loose[] = [];
/** Bins being moved (world keys): their balls wait on the board until the bin is put down. */
const held = new Set<string>();
/** Each moving bin's speed on screen (px/s) and in its world (units/s), for jolts and throws. */
const motion = new Map<string, { sx: number; sy: number; wx: number; wy: number }>();
let raf = 0;
let last = 0;

function sprite(b: Body, rPx: number): HTMLCanvasElement {
  const src = ballSprite(b.ball, rPx);
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d')!.drawImage(src, 0, 0);
  const size = rPx * 2.4;
  c.style.cssText = `position:fixed;left:0;top:0;width:${size}px;height:${size}px;pointer-events:none;z-index:60;filter:drop-shadow(0 5px 4px rgba(0,0,0,.45));will-change:transform`;
  document.body.appendChild(c);
  return c;
}

onSpill((world, b, v) => {
  const view = views.get(world.key);
  if (!view) {
    queueMicrotask(() => dropIn(world.key, b.id));
    return;
  }
  const p = view.toScreen(b.x, b.y, b.z);
  const ground = view.toScreen(b.x, b.y, 0);
  const s = p.scale;
  const m = motion.get(world.key);
  const el = sprite(b, b.r * s);
  loose.push({
    world,
    id: b.id,
    r: b.r,
    el,
    gx: ground.x,
    gy: ground.y,
    h: Math.max(0, ground.y - p.y),
    // Its speed in the bin, plus the bin's own speed across the screen.
    vx: v.x * s + (m?.sx ?? 0),
    vy: v.y * s * DEPTH + (m?.sy ?? 0),
    vh: v.z * s * UP,
    scale: s,
    rot: b.rot,
    age: 0,
  });
  wake();
});

function wake() {
  if (raf) return;
  last = performance.now();
  raf = requestAnimationFrame(tick);
}

const ease = (k: number) => 1 - (1 - k) ** 2;

function tick(now: number) {
  raf = 0;
  const dt = Math.min(1 / 30, (now - last) / 1000);
  last = now;
  for (let i = loose.length - 1; i >= 0; i--) {
    const l = loose[i];
    const key = l.world.key;
    // Gone from the bin meanwhile (moved, deleted, undone), or the bin is gone: drop the sprite.
    const gone = !l.world.out.has(l.id) || getWorld(key) !== l.world;
    const away = !views.has(key);
    if (gone || away) {
      if (!gone) dropIn(key, l.id);
      l.el.remove();
      loose.splice(i, 1);
      continue;
    }
    l.age += dt;
    const size = l.r * l.scale * 2.4;
    if (!l.home) {
      // Fall, bounce a little, roll to a stop on the board.
      l.vh -= G * l.scale * UP * dt;
      l.h += l.vh * dt;
      if (l.h <= 0) {
        if (l.vh < -60) sound.bounce(-l.vh / 900, centsFor(l.r));
        l.h = 0;
        l.vh = Math.abs(l.vh) > 60 ? -l.vh * 0.3 : 0;
        const f = Math.exp(-5 * dt);
        l.vx *= f;
        l.vy *= f;
      }
      l.gx += l.vx * dt;
      l.gy += l.vy * dt;
      l.rot += (l.vx * dt * 180) / (Math.PI * l.r * l.scale);
      l.el.style.transform = `translate(${l.gx - size / 2}px, ${l.gy - l.h - size / 2}px) rotate(${l.rot}deg)`;
      const settled = l.h === 0 && Math.hypot(l.vx, l.vy) < 40;
      if (!held.has(key) && (settled || l.age > 1.4) && l.age > 0.5) l.home = { t: now, x: l.gx, y: l.gy - l.h, size };
      continue;
    }
    // Fly back: an arc to above the middle of the bin (which may still be settling), then drop in.
    const to = entryPoint(key);
    const k = Math.min(1, (now - l.home.t) / 460);
    if (!to || k >= 1) {
      dropIn(key, l.id);
      l.el.remove();
      loose.splice(i, 1);
      continue;
    }
    const e = ease(k);
    const x = l.home.x + (to.x - l.home.x) * e;
    const y = l.home.y + (to.y - l.home.y) * e - Math.sin(k * Math.PI) * 90;
    const sz = l.home.size + (l.r * to.scale * 2.4 - l.home.size) * e;
    l.rot += dt * 540;
    l.el.style.width = l.el.style.height = `${sz}px`;
    l.el.style.transform = `translate(${x - sz / 2}px, ${y - sz / 2}px) rotate(${l.rot}deg)`;
  }
  if (loose.length) raf = requestAnimationFrame(tick);
}

/** Pixels on screen per world unit for a bin, at the middle of its opening. */
function scaleOf(key: string): number {
  const w = getWorld(key);
  const v = views.get(key);
  if (!w || !v) return 0;
  return v.toScreen(w.model.topW / 2, w.model.topD / 2, w.model.rim / 2).scale;
}

/** Largest jolt in one frame (units/s), so a stutter in the pointer doesn't fire the whole pile. */
const MAX_JOLT = 1100;

/** A bin started moving (by its bin id, TRASH for the can). */
export function beginMove(binId: string) {
  const key = liveKeys.get(binId);
  if (!key) return;
  held.add(key);
  motion.set(key, { sx: 0, sy: 0, wx: 0, wy: 0 });
  sound.knock(false, fillOf(binId));
}

/** The bin moved by (dx, dy) screen px over dt seconds. */
export function moveBy(binId: string, dx: number, dy: number, dt: number) {
  const key = liveKeys.get(binId);
  const m = key && motion.get(key);
  const s = key ? scaleOf(key) : 0;
  if (!key || !m || !s || dt <= 0) return;
  // Smooth the pointer a little: its speed arrives in uneven steps.
  const a = Math.min(1, dt * 22);
  m.sx += (dx / dt - m.sx) * a;
  m.sy += (dy / dt - m.sy) * a;
  const wx = m.sx / s;
  const wy = m.sy / (s * DEPTH);
  jolt(key, wx - m.wx, wy - m.wy);
  m.wx = wx;
  m.wy = wy;
}

function jolt(key: string, dx: number, dy: number) {
  const n = Math.hypot(dx, dy);
  const k = n > MAX_JOLT ? MAX_JOLT / n : 1;
  if (n > 1) shove(key, { x: dx * k, y: dy * k });
}

/** The bin was put down: it stops (the balls lurch on), lands with a small thump, and spilled balls come home. */
export function endMove(binId: string) {
  const key = liveKeys.get(binId);
  if (!key) return;
  const m = motion.get(key);
  if (m) jolt(key, -m.wx, -m.wy);
  shove(key, { x: 0, y: 0, z: -90 });
  sound.knock(true, fillOf(binId));
  motion.delete(key);
  held.delete(key);
  if (loose.length) wake();
}
