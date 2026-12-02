import { crumple, type Ball } from './lib/crumple';
import { ballSprite } from './paper';

/**
 * The paper balls lying in each bin: one per transaction, kept for good. Each bin is a small 3D
 * world seen from the front and above: x runs across the bin, y runs from the back wall toward
 * you, z is height above the floor. Balls fall under gravity, rest on the floor and on each
 * other (paper catches, so they stack into a mound), and stay inside the walls until the pile
 * rises over the rim. A thrown ball drops in where it was aimed: the middle of the bin for a
 * key press, the release point for a drag.
 *
 * Positions live here (not in React) so they survive re-renders, month changes and the list
 * opening; a bin's canvas draws them and asks for steps while anything is still moving.
 */

export interface Body {
  id: string;
  x: number;
  y: number;
  z: number;
  /** Position one step ago (Verlet integration: velocity is the difference). */
  px: number;
  py: number;
  pz: number;
  r: number;
  /** Sprite angle on screen, degrees. */
  rot: number;
  ball: Ball;
  credit: boolean;
}

/** Shape of a bin's inside, in screen pixels of its canvas (before any zoom). */
export interface Geom {
  /** Interior width and height on screen. */
  w: number;
  h: number;
  /** Height of the visible inner face of the back wall at the top of the interior. */
  back: number;
  shape: 'box' | 'round';
  /** Height of the walls (world units). Defaults to the back wall's visible height. */
  rim?: number;
}

export interface World extends Geom {
  bodies: Map<string, Body>;
  /** Floor depth (world units, back to front). */
  depth: number;
  /** Steps since the last movement. */
  quiet: number;
  /** Bodies being shown in the open list instead of the bin. */
  lifted: boolean;
  /** Time not yet simulated, seconds. */
  acc: number;
}

/** Margin around the interior that balls may spill into. */
export const SPILL = 12;
/** Height on screen per unit of z. */
const HZ = 0.8;
/** Screen height per unit of depth. */
const KY = 0.6;
const G = 1400;
const DT = 1 / 120;

const worlds = new Map<string, World>();
/** Where a thrown ball comes in (world coordinates), by transaction. */
const landings = new Map<string, { x: number; y: number; z: number; t: number; vz: number }>();
/** Canvas of each bin, to convert between pile and screen coordinates. */
export const pileCanvases = new Map<string, HTMLCanvasElement>();
/** The live world of each bin (this month's), for aiming throws. */
export const liveKeys = new Map<string, string>();

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Bigger amounts make bigger balls (log scale), within reason. */
export function radiusFor(amount: number): number {
  const d = Math.abs(amount) / 100;
  return Math.max(5, Math.min(11, 5 + Math.log10(1 + d) * 2.2));
}

const rimOf = (w: World) => w.rim ?? w.back / HZ;

export function worldFor(key: string, geom?: Geom): World {
  let w = worlds.get(key);
  if (!w) {
    const g = geom ?? { w: 144, h: 90, back: 16, shape: 'box' as const };
    w = { ...g, depth: 1, bodies: new Map(), quiet: 0, lifted: false, acc: 0 };
    worlds.set(key, w);
  }
  if (geom) Object.assign(w, geom);
  w.depth = w.shape === 'round' ? w.w : (w.h - w.back) / KY;
  return w;
}

/** World point -> canvas point (CSS px inside the pile canvas, which starts SPILL before the interior). */
export function project(w: World, x: number, y: number, z: number): { x: number; y: number } {
  const k = w.shape === 'round' ? (w.h - w.back) / w.depth : KY;
  return { x: SPILL + x, y: SPILL + w.back + y * k - z * HZ };
}

/** Perspective: things higher up are a little closer, so a little bigger. */
const sizeAt = (z: number) => 1 + Math.max(0, z) / 260;

function inside(w: World, x: number, y: number, r: number): boolean {
  if (w.shape === 'round') return Math.hypot(x - w.w / 2, y - w.depth / 2) <= w.w / 2 - r * 0.5;
  return x >= 0 && x <= w.w && y >= 0 && y <= w.depth;
}

function canvasScale(key: string, w: World): { rect: DOMRect; s: number } | null {
  const canvas = pileCanvases.get(key);
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width) return null;
  return { rect, s: rect.width / (w.w + SPILL * 2) };
}

/**
 * Plan where a thrown ball comes in: above the middle of the bin, or above a release point.
 * Returns the screen point and radius it should arrive at; the pile picks it up from there.
 */
export function planDrop(binId: string, txnId: string, amount: number, release?: { x: number; y: number }): { x: number; y: number; r: number } | null {
  const key = liveKeys.get(binId);
  const w = key ? worlds.get(key) : undefined;
  const cs = key && w ? canvasScale(key, w) : null;
  if (!key || !w || !cs) return null;
  const r = radiusFor(amount);
  const z = rimOf(w) + 46;
  const seed = hash(txnId);
  let x = w.w / 2 + ((seed % 100) / 100 - 0.5) * 6;
  let y = w.depth / 2 + (((seed >> 8) % 100) / 100 - 0.5) * 6;
  if (release) {
    const k = w.shape === 'round' ? (w.h - w.back) / w.depth : KY;
    x = (release.x - cs.rect.left) / cs.s - SPILL;
    // The release point is where the ball is, high above its spot on the floor.
    y = ((release.y - cs.rect.top) / cs.s - SPILL - w.back + z * HZ) / k;
  }
  x = Math.max(r, Math.min(w.w - r, x));
  y = Math.max(r, Math.min(w.depth - r, y));
  if (w.shape === 'round') {
    const dx = x - w.w / 2;
    const dy = y - w.depth / 2;
    const d = Math.hypot(dx, dy);
    const max = w.w / 2 - r;
    if (d > max) {
      x = w.w / 2 + (dx / d) * max;
      y = w.depth / 2 + (dy / d) * max;
    }
  }
  landings.set(txnId, { x, y, z, t: performance.now(), vz: -260 });
  const pt = project(w, x, y, z);
  return { x: cs.rect.left + pt.x * cs.s, y: cs.rect.top + pt.y * cs.s, r: r * sizeAt(z) * cs.s };
}

/** A ball that touched down on its own (sport mode) at a screen point: it drops from just above. */
export function markLanding(txnId: string, x: number, y: number) {
  for (const [binId, key] of liveKeys) {
    const w = worlds.get(key);
    const cs = w ? canvasScale(key, w) : null;
    if (!w || !cs) continue;
    const lx = (x - cs.rect.left) / cs.s - SPILL;
    const ly = (y - cs.rect.top) / cs.s - SPILL;
    if (lx < -SPILL || ly < -SPILL || lx > w.w + SPILL || ly > w.h + SPILL) continue;
    const k = w.shape === 'round' ? (w.h - w.back) / w.depth : KY;
    const z = rimOf(w) + 10;
    landings.set(txnId, {
      x: Math.max(6, Math.min(w.w - 6, lx)),
      y: Math.max(6, Math.min(w.depth - 6, (ly - w.back + z * HZ) / k)),
      z,
      t: performance.now(),
      vz: -120,
    });
    void binId;
    return;
  }
}

/**
 * Match the world to the bin's transactions: new ones drop in (where they were aimed, or in
 * the middle), removed ones disappear. First-time contents are laid out already at rest.
 */
export function syncWorld(key: string, items: { id: string; amount: number }[], geom: Geom): boolean {
  const world = worldFor(key, geom);
  const ids = new Set(items.map((i) => i.id));
  let changed = false;
  for (const id of [...world.bodies.keys()]) {
    if (!ids.has(id)) {
      world.bodies.delete(id);
      changed = true;
    }
  }
  const fresh = world.bodies.size === 0 && items.length > 1;
  let n = 0;
  for (const it of items) {
    if (world.bodies.has(it.id)) continue;
    const seed = hash(it.id);
    const r = radiusFor(it.amount);
    const land = landings.get(it.id);
    let x: number, y: number, z: number, vz: number;
    if (land && performance.now() - land.t < 4000) {
      ({ x, y, z, vz } = land);
      landings.delete(it.id);
    } else if (fresh) {
      // Already lying here: scatter over the floor and let them settle (in the setup below).
      x = r + ((seed % 1000) / 1000) * (world.w - 2 * r);
      y = r + (((seed >> 10) % 1000) / 1000) * (world.depth - 2 * r);
      z = r + (n++ % 6) * r * 1.6;
      vz = 0;
    } else {
      x = world.w / 2 + ((seed % 100) / 100 - 0.5) * 8;
      y = world.depth / 2 + (((seed >> 8) % 100) / 100 - 0.5) * 8;
      z = rimOf(world) + 30;
      vz = -150;
    }
    world.bodies.set(it.id, {
      id: it.id,
      x,
      y,
      z,
      px: x,
      py: y,
      pz: z - vz * DT,
      r,
      rot: seed % 360,
      ball: crumple(seed),
      credit: it.amount < 0,
    });
    changed = true;
  }
  if (changed) world.quiet = 0;
  if (fresh) {
    for (let i = 0; i < 360; i++) substep(world);
    for (const b of world.bodies.values()) (b.px = b.x), (b.py = b.y), (b.pz = b.z);
  }
  return changed;
}

function substep(world: World) {
  const bodies = [...world.bodies.values()];
  const rim = rimOf(world);
  const { w, depth } = world;
  const cx = w / 2;
  const cy = depth / 2;
  const R = w / 2;
  // Integrate (Verlet, with a little air drag).
  for (const b of bodies) {
    const vx = (b.x - b.px) * 0.996;
    const vy = (b.y - b.py) * 0.996;
    const vz = (b.z - b.pz) * 0.996;
    b.px = b.x;
    b.py = b.y;
    b.pz = b.z;
    b.x += vx;
    b.y += vy;
    b.z += vz - G * DT * DT;
    b.rot += vx * 6;
  }
  for (let pass = 0; pass < 4; pass++) {
    // Balls push each other apart (paper squashes, so they may overlap a little), and the one
    // on top rides along with the one below instead of sliding off (friction).
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const c = bodies[j];
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        const dz = c.z - a.z;
        const min = (a.r + c.r) * 0.88;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.01;
        const push = (min - d) / 2;
        const nx = d2 ? dx / d : 0.3;
        const ny = d2 ? dy / d : 0.2;
        const nz = d2 ? dz / d : 1;
        a.x -= nx * push;
        a.y -= ny * push;
        a.z -= nz * push;
        c.x += nx * push;
        c.y += ny * push;
        c.z += nz * push;
        if (pass === 0) {
          // Friction: share sideways motion.
          const ax = a.x - a.px, ay = a.y - a.py;
          const bx = c.x - c.px, by = c.y - c.py;
          const mx = (ax + bx) / 2, my = (ay + by) / 2;
          const k = 0.55;
          a.x -= (ax - mx) * k;
          a.y -= (ay - my) * k;
          c.x -= (bx - mx) * k;
          c.y -= (by - my) * k;
        }
      }
    }
    for (const b of bodies) {
      const inIt = inside(world, b.x, b.y, b.r);
      const floor = (inIt ? 0 : rim) + b.r * 0.85;
      if (b.z < floor) {
        b.z = floor;
        // Paper doesn't bounce, and it catches on the floor.
        b.pz = Math.max(b.pz, b.z);
        b.x = b.px + (b.x - b.px) * 0.5;
        b.y = b.py + (b.y - b.py) * 0.5;
      }
      // Walls hold balls in until they're above the rim.
      const low = b.z - b.r * 0.6 < rim;
      const out = low ? 0 : SPILL * 0.8;
      if (world.shape === 'round') {
        const dx = b.x - cx;
        const dy = b.y - cy;
        const d = Math.hypot(dx, dy) || 0.01;
        const max = R - b.r + out;
        if (d > max) {
          b.x = cx + (dx / d) * max;
          b.y = cy + (dy / d) * max;
        }
      } else {
        b.x = Math.max(b.r - out, Math.min(w - b.r + out, b.x));
        b.y = Math.max(b.r - out, Math.min(depth - b.r + out, b.y));
      }
    }
  }
}

/** Advance by dt seconds. Returns true while anything is still moving. */
export function step(world: World, dt: number): boolean {
  world.acc = Math.min(0.1, world.acc + dt);
  let moved = 0;
  while (world.acc >= DT) {
    world.acc -= DT;
    substep(world);
    for (const b of world.bodies.values()) moved = Math.max(moved, Math.abs(b.x - b.px) + Math.abs(b.y - b.py) + Math.abs(b.z - b.pz));
  }
  const moving = moved > 0.02;
  world.quiet = moving ? 0 : world.quiet + 1;
  return moving || world.quiet < 10;
}

/** Draw a world into its canvas: shadows on the floor, then balls from back to front. */
export function drawWorld(world: World, canvas: HTMLCanvasElement, dpr: number) {
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
  if (world.lifted) return;
  const rim = rimOf(world);
  const list = [...world.bodies.values()].sort((a, b) => a.y + a.z * 1.3 - (b.y + b.z * 1.3));
  const round = world.shape === 'round';
  const k = round ? (world.h - world.back) / world.depth : KY;
  const opening = () => {
    // The can's mouth, for balls still below the rim.
    g.beginPath();
    g.ellipse(SPILL + world.w / 2, SPILL + world.h / 2, world.w / 2, world.h / 2, 0, 0, Math.PI * 2);
  };
  if (round) {
    g.save();
    opening();
    g.clip();
  }
  for (const b of list) {
    const lift = Math.max(0, b.z - b.r);
    const s = project(world, b.x, b.y, 0);
    g.fillStyle = `rgba(0,0,0,${Math.max(0.05, 0.32 - lift / 220)})`;
    g.beginPath();
    g.ellipse(s.x + 1.5, s.y, b.r * (1 + lift / 120), b.r * k * (1 + lift / 120), 0, 0, Math.PI * 2);
    g.fill();
  }
  if (round) g.restore();
  for (const b of list) {
    const clip = round && b.z - b.r < rim;
    if (clip) {
      g.save();
      opening();
      g.clip();
    }
    const c = project(world, b.x, b.y, b.z);
    const r = b.r * sizeAt(b.z);
    const sp = ballSprite(b.ball, b.r, dpr);
    const d = r * 2.4;
    g.save();
    g.translate(c.x, c.y);
    g.rotate((b.rot * Math.PI) / 180);
    g.drawImage(sp, -d / 2, -d / 2, d, d);
    g.restore();
    if (clip) g.restore();
  }
}

/** Screen position and radius of a ball (for the fly-up into the list). */
export function ballOnScreen(key: string, txnId: string): { x: number; y: number; r: number; rot: number; ball: Ball; sr: number } | null {
  const world = worlds.get(key);
  const b = world?.bodies.get(txnId);
  const cs = world ? canvasScale(key, world) : null;
  if (!world || !cs || !b) return null;
  const c = project(world, b.x, b.y, b.z);
  return { x: cs.rect.left + c.x * cs.s, y: cs.rect.top + c.y * cs.s, r: b.r * sizeAt(b.z) * cs.s, rot: b.rot, ball: b.ball, sr: b.r };
}

export function setLifted(key: string, lifted: boolean) {
  const w = worldFor(key);
  w.lifted = lifted;
  pileRedraw.get(key)?.();
}

/** Each mounted pile registers a redraw function. */
export const pileRedraw = new Map<string, () => void>();

/** Nudge a world after balls come back from the list: they drop back in and settle. */
export function stir(key: string) {
  const w = worlds.get(key);
  if (!w) return;
  for (const b of w.bodies.values()) {
    b.z += 6 + Math.random() * 14;
    b.pz = b.z;
    b.px = b.x + (Math.random() - 0.5) * 0.4;
    b.py = b.y + (Math.random() - 0.5) * 0.4;
  }
  w.quiet = 0;
  pileRedraw.get(key)?.();
}

// ---------------------------------------------------------------------------
// Opening a bin: the balls fly up out of the pile and unfold into the list's rows; closing
// folds the rows back up and drops the balls into the pile.
// ---------------------------------------------------------------------------

function ghost(key: string, id: string): { el: HTMLElement; size: number } | null {
  const pos = ballOnScreen(key, id);
  if (!pos) return null;
  const dpr = window.devicePixelRatio || 1;
  const sprite = ballSprite(pos.ball, pos.r, dpr);
  const size = pos.r * 2.4;
  const c = document.createElement('canvas');
  c.width = sprite.width;
  c.height = sprite.height;
  c.getContext('2d')!.drawImage(sprite, 0, 0);
  c.style.cssText = `position:fixed;left:0;top:0;width:${size}px;height:${size}px;pointer-events:none;z-index:80;filter:drop-shadow(0 6px 6px rgba(0,0,0,.5));will-change:transform,opacity`;
  document.body.appendChild(c);
  return { el: c, size };
}

const tiltOf = (id: string) => ((hash(id) % 1000) / 1000 - 0.5) * 16;
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function liftIntoList(key: string, list: HTMLElement | null) {
  if (!list || reduce()) return;
  const rows = [...list.querySelectorAll<HTMLElement>('.peek-row')];
  let any = false;
  rows.forEach((row, i) => {
    const id = row.dataset.id!;
    const from = ballOnScreen(key, id);
    const rr = row.getBoundingClientRect();
    const delay = Math.min(i, 16) * 26;
    const fly = 300;
    if (from && rr.bottom > 0 && rr.top < innerHeight) {
      any = true;
      const g = ghost(key, id);
      if (g) {
        const to = { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 };
        const mid = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 50 };
        const at = (p: { x: number; y: number }, s: number, rot: number) => `translate(${p.x - g.size / 2}px, ${p.y - g.size / 2}px) rotate(${rot}deg) scale(${s})`;
        g.el
          .animate(
            [
              { transform: at(from, 1, from.rot), opacity: 1 },
              { transform: at(mid, 1.5, from.rot + 160), opacity: 1, offset: 0.55 },
              { transform: at(to, 1.8, from.rot + 300), opacity: 1, offset: 0.9 },
              { transform: at(to, 2.2, from.rot + 320), opacity: 0 },
            ],
            { duration: fly, delay, easing: 'cubic-bezier(.3,.6,.35,1)', fill: 'backwards' },
          )
          .finished.then(() => g.el.remove(), () => g.el.remove());
      }
    }
    row.animate(
      [
        { transform: `scale(0.12, 0.45) rotate(${tiltOf(id)}deg)`, opacity: 0, filter: 'brightness(0.8)' },
        { transform: 'scale(1.04, 1.2) rotate(-0.6deg)', opacity: 1, offset: 0.6 },
        { transform: 'none', opacity: 1, filter: 'none' },
      ],
      { duration: 360, delay: delay + (from ? fly * 0.85 : 0), easing: 'cubic-bezier(.2,.9,.25,1)', fill: 'backwards' },
    );
  });
  if (any) setLifted(key, true);
}

export function dropBack(key: string, list: HTMLElement | null): Promise<void> {
  const world = worlds.get(key);
  if (!list || reduce() || !world?.lifted) {
    if (world?.lifted) {
      setLifted(key, false);
      stir(key);
    }
    return Promise.resolve();
  }
  const rows = [...list.querySelectorAll<HTMLElement>('.peek-row')];
  const done: Promise<unknown>[] = [];
  rows.forEach((row, i) => {
    const id = row.dataset.id!;
    const rr = row.getBoundingClientRect();
    const delay = Math.min(i, 16) * 14;
    const fold = row.animate(
      [
        { transform: 'none', opacity: 1 },
        { transform: `scale(0.12, 0.45) rotate(${tiltOf(id)}deg)`, opacity: 0 },
      ],
      { duration: 200, delay, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' },
    );
    done.push(fold.finished);
    world.lifted = false;
    const to = ballOnScreen(key, id);
    world.lifted = true;
    if (!to || rr.bottom < 0 || rr.top > innerHeight) return;
    const g = ghost(key, id);
    if (!g) return;
    const from = { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 };
    const at = (p: { x: number; y: number }, s: number, rot: number) => `translate(${p.x - g.size / 2}px, ${p.y - g.size / 2}px) rotate(${rot}deg) scale(${s})`;
    done.push(
      g.el
        .animate(
          [
            { transform: at(from, 2, to.rot - 200), opacity: 0 },
            { transform: at(from, 1.8, to.rot - 180), opacity: 1, offset: 0.15 },
            { transform: at({ x: to.x, y: to.y - 30 }, 1.25, to.rot - 30), opacity: 1, offset: 0.8 },
            { transform: at(to, 1, to.rot), opacity: 1 },
          ],
          // Falling: slow at the top, fast at the bottom.
          { duration: 330, delay: delay + 140, easing: 'cubic-bezier(.55,0,.85,.4)', fill: 'backwards' },
        )
        .finished.then(() => g.el.remove(), () => g.el.remove()),
    );
  });
  return Promise.all(done).then(() => {
    setLifted(key, false);
    stir(key);
  });
}
