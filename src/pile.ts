import { crumple, type Ball } from './lib/crumple';
import { ballSprite } from './paper';
import type { Model } from './scene/view';

/**
 * The paper balls lying in each bin: one per transaction, kept for good. Each bin is a small 3D
 * world: x runs across the bin, y from the back wall toward you, z is height above the floor
 * (all in the units of the bin's 3D model, see scene/view.ts). Balls fall under gravity, rest
 * on the floor and on each other (paper catches, so they stack into a mound), and stay inside
 * the sloped walls until the pile rises over the rim. A thrown ball drops in where it was aimed:
 * the middle of the bin for a key press, the release point for a drag.
 *
 * Positions live here (not in React) so they survive re-renders, month changes and the list
 * opening. The 3D scene (scene/renderer.ts) draws them and steps the live worlds while
 * anything is moving.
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
  /** Turn for the 2D sprite (the list fly-up), degrees. */
  rot: number;
  ball: Ball;
  credit: boolean;
  /** A sticky note (its paper color) rather than a receipt. */
  tint?: string;
  /** Sideways speed it had when it hit a wall of a moving bin (per step): it carries it over the rim. */
  fling?: { x: number; y: number };
}

export interface World {
  key: string;
  model: Model;
  bodies: Map<string, Body>;
  /** Steps since the last movement; -1 while asleep. */
  quiet: number;
  /** Seconds the pile has only crept (see SLEEP). */
  calm: number;
  /** Bodies being shown in the open list instead of the bin. */
  lifted: boolean;
  /** Time not yet simulated, seconds. */
  acc: number;
  /** Bumped whenever bodies are added or removed or shown/hidden, so the scene redraws. */
  rev: number;
  /** The bin is being carried (see moveBin): balls can slosh up the walls and fly out. */
  held: boolean;
  /** Seconds of simulation left after the bin was put down in which balls can still fly out. */
  loose: number;
  /** The bin's velocity as the balls feel it (units/s, in its own axes): follows `target` with at most ACCEL. */
  vel: { x: number; y: number };
  /** The bin's velocity as the pointer moves it. */
  target: { x: number; y: number };
  /** Balls that flew out of the bin while it moved; they come back when it's put down (spill.ts). */
  out: Map<string, Body>;
  /** Balls that came back since the bin was last picked up: they stay in, whatever the bin does. */
  captured: Set<string>;
}

/**
 * How a bin's world maps to the screen, set by the 3D scene for each live bin.
 * Screen points are client (CSS) pixels.
 */
export interface View {
  /** Screen point of a world point, and screen pixels per world unit there. */
  toScreen(x: number, y: number, z: number): { x: number; y: number; scale: number };
  /** World point at height z under a screen point (null if the view ray misses). */
  fromScreen(sx: number, sy: number, z: number): { x: number; y: number } | null;
  /** The bin's slot on screen. */
  rect(): DOMRect;
}

export const G = 1400;
/** The fixed simulation step, seconds. Frames of any length are cut into steps of this size. */
export const DT = 1 / 120;
/** Most simulated time per frame, seconds: after a long stall (a hidden tab) the rest is dropped. */
const MAX_FRAME = 0.1;
/** Fastest a ball moves relative to its bin, units/s. A fast drop lands at about 600. */
export const VMAX = 750;
/** Fastest the balls feel the bin move (units/s), and its sharpest change of speed (units/s²). */
export const BIN_VMAX = 700;
export const ACCEL = 3000;
/** Paper on the bin's floor: it slides once the bin pushes harder than this share of gravity. */
const FRICTION = 0.5;
/** Seconds after a bin is put down in which balls can still fly out over the rim. */
const LOOSE_AFTER = 0.3;

const worlds = new Map<string, World>();
/** Where a thrown ball comes in (world coordinates), by transaction. */
const landings = new Map<string, { x: number; y: number; z: number; t: number; vz: number }>();
/** The screen mapping of each live world. */
export const views = new Map<string, View>();
/** The live world of each bin (this month's), for aiming throws. */
export const liveKeys = new Map<string, string>();

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** How full a bin's pile is, 0 (empty) .. 1 (about 30 balls), for sounds. */
export function fillOf(binId: string): number {
  const key = liveKeys.get(binId);
  const w = key ? worlds.get(key) : undefined;
  return w ? Math.min(1, w.bodies.size / 30) : 0;
}

/** A sticky note's ball (pile ids "note:<id>"): a small sheet, but crumpled loosely. */
const NOTE_R = 10;
const radiusOf = (id: string, amount: number) => (id.startsWith('note:') ? NOTE_R : radiusFor(amount));

/** Bigger amounts make bigger balls (log scale), within reason. */
export function radiusFor(amount: number): number {
  const d = Math.abs(amount) / 100;
  return Math.max(7, Math.min(14, 7 + Math.log10(1 + d) * 2.6));
}

export function worldFor(key: string, model?: Model): World {
  let w = worlds.get(key);
  if (!w) {
    if (!model) throw new Error(`no world ${key}`);
    w = {
      key,
      model,
      bodies: new Map(),
      quiet: 0,
      calm: 0,
      lifted: false,
      acc: 0,
      rev: 0,
      held: false,
      loose: 0,
      vel: { x: 0, y: 0 },
      target: { x: 0, y: 0 },
      out: new Map(),
      captured: new Set(),
    };
    worlds.set(key, w);
  }
  if (model) w.model = model;
  return w;
}

export function getWorld(key: string): World | undefined {
  return worlds.get(key);
}

/** Half the inside width and depth at height z (the walls slope out toward the rim). */
function halfAt(m: Model, z: number): { hw: number; hd: number } {
  const k = Math.max(0, Math.min(1, z / m.rim));
  return { hw: (m.floorW + (m.topW - m.floorW) * k) / 2, hd: (m.floorD + (m.topD - m.floorD) * k) / 2 };
}

/** Is (x, y) over the opening? */
function overOpening(m: Model, x: number, y: number): boolean {
  const dx = x - m.topW / 2;
  const dy = y - m.topD / 2;
  if (m.shape === 'round') return Math.hypot(dx, dy) <= m.topW / 2;
  return Math.abs(dx) <= m.topW / 2 && Math.abs(dy) <= m.topD / 2;
}

/** Keep (x, y) within the floor, r in from the walls. */
function clampFloor(m: Model, x: number, y: number, r: number): { x: number; y: number } {
  const cx = m.topW / 2;
  const cy = m.topD / 2;
  if (m.shape === 'round') {
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.hypot(dx, dy);
    const max = m.floorW / 2 - r;
    return d > max ? { x: cx + (dx / d) * max, y: cy + (dy / d) * max } : { x, y };
  }
  return {
    x: Math.max(cx - m.floorW / 2 + r, Math.min(cx + m.floorW / 2 - r, x)),
    y: Math.max(cy - m.floorD / 2 + r, Math.min(cy + m.floorD / 2 - r, y)),
  };
}

/** Height a thrown ball comes in at, above the rim. */
const dropHeight = (m: Model) => m.rim + (m.shape === 'round' ? 34 : 44);

/**
 * Plan where a thrown ball comes in: above the middle of the bin, or above a release point.
 * Returns the screen point and radius it should arrive at; the pile picks it up from there.
 */
export function planDrop(binId: string, txnId: string, amount: number, release?: { x: number; y: number }): { x: number; y: number; r: number } | null {
  const key = liveKeys.get(binId);
  const w = key ? worlds.get(key) : undefined;
  const v = key ? views.get(key) : undefined;
  if (!key || !w || !v) return null;
  const m = w.model;
  const r = radiusOf(txnId, amount);
  const z = dropHeight(m);
  const seed = hash(txnId);
  // Not every throw lands dead centre.
  let x = m.topW / 2 + ((seed % 100) / 100 - 0.5) * m.floorW * 0.45;
  let y = m.topD / 2 + (((seed >> 8) % 100) / 100 - 0.5) * m.floorD * 0.45;
  if (release) {
    // The release point is where the ball is, high above its spot on the floor.
    const p = v.fromScreen(release.x, release.y, z);
    if (p) ({ x, y } = p);
  }
  ({ x, y } = clampFloor(m, x, y, r));
  landings.set(txnId, { x, y, z, t: performance.now(), vz: -260 });
  const pt = v.toScreen(x, y, z);
  return { x: pt.x, y: pt.y, r: r * pt.scale };
}

/** A ball that touched down on its own (sport mode) at a screen point: it drops from just above. */
export function markLanding(txnId: string, x: number, y: number) {
  for (const key of liveKeys.values()) {
    const w = worlds.get(key);
    const v = views.get(key);
    if (!w || !v) continue;
    const rr = v.rect();
    const pad = rr.width * 0.08;
    if (x < rr.left - pad || x > rr.right + pad || y < rr.top - pad || y > rr.bottom + pad) continue;
    const z = w.model.rim + 10;
    const p = v.fromScreen(x, y, z) ?? { x: w.model.topW / 2, y: w.model.topD / 2 };
    const c = clampFloor(w.model, p.x, p.y, 6);
    landings.set(txnId, { x: c.x, y: c.y, z, t: performance.now(), vz: -120 });
    return;
  }
}

/**
 * Match the world to the bin's transactions: new ones drop in (where they were aimed, or in
 * the middle), removed ones disappear. First-time contents are laid out already at rest.
 */
/** What lies in a bin: a receipt (by transaction id), or a sticky note (`tint` is its color). */
export interface PileItem {
  id: string;
  amount: number;
  tint?: string;
}

export function syncWorld(key: string, items: PileItem[], model: Model): boolean {
  const world = worldFor(key, model);
  const m = world.model;
  const ids = new Set(items.map((i) => i.id));
  let changed = false;
  for (const id of [...world.bodies.keys()]) {
    if (!ids.has(id)) {
      world.bodies.delete(id);
      changed = true;
    }
  }
  for (const id of [...world.out.keys()]) if (!ids.has(id)) world.out.delete(id);
  for (const id of [...world.captured]) if (!ids.has(id)) world.captured.delete(id);
  const fresh = world.bodies.size === 0 && items.length > 1;
  let n = 0;
  for (const it of items) {
    if (world.bodies.has(it.id) || world.out.has(it.id)) continue;
    const seed = hash(it.id);
    const r = radiusOf(it.id, it.amount);
    const land = landings.get(it.id);
    let x: number, y: number, z: number, vz: number;
    if (land && performance.now() - land.t < 4000) {
      ({ x, y, z, vz } = land);
      landings.delete(it.id);
    } else if (fresh) {
      // Already lying here: scatter over the floor and let them settle (in the setup below).
      ({ x, y } = clampFloor(m, m.topW / 2 + ((seed % 1000) / 1000 - 0.5) * m.floorW, m.topD / 2 + (((seed >> 10) % 1000) / 1000 - 0.5) * m.floorD, r));
      z = r + (n++ % 6) * r * 1.6;
      vz = 0;
    } else {
      x = m.topW / 2 + ((seed % 100) / 100 - 0.5) * 8;
      y = m.topD / 2 + (((seed >> 8) % 100) / 100 - 0.5) * 8;
      z = dropHeight(m) - 10;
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
      tint: it.tint,
    });
    changed = true;
  }
  if (changed) {
    wakeWorld(world);
    world.rev++;
  }
  if (fresh) {
    for (let i = 0; i < 360; i++) substep(world, false, [], null);
    for (const b of world.bodies.values()) (b.px = b.x), (b.py = b.y), (b.pz = b.z);
  }
  return changed;
}

/** Speed (units/s) a ball must hit the wall of a moving bin with to slosh up it. */
const SLOSH = 220;

/** What a ball hit: the bin's floor, one of its walls, or another ball. */
export type Surface = 'floor' | 'wall' | 'ball';
/** The hardest hit of each ball over one frame: impact speed (units/s) and what it hit. */
type Hits = Map<Body, { speed: number; surface: Surface }>;

function record(hits: Hits | null, b: Body, speed: number, surface: Surface) {
  if (!hits || speed <= 0) return;
  const h = hits.get(b);
  if (!h || speed > h.speed) hits.set(b, { speed, surface });
}

/**
 * A ball hitting a wall of a moving bin rides up it, keeping some of its speed to carry it over.
 * `vn` is its speed into the wall (units/s) along the outward normal (nx, ny). The rise is a
 * fraction of the speed, so a hard stop slops the top of the pile over and a nudge does nothing.
 */
function slosh(b: Body, vn: number, nx: number, ny: number) {
  if (vn < SLOSH) return;
  const up = (vn - SLOSH / 2) * 0.35 * DT;
  b.pz = Math.min(b.pz, b.z) - up;
  b.fling = { x: nx * vn * 0.4 * DT, y: ny * vn * 0.4 * DT };
}

/**
 * One fixed step of DT seconds. `loose`: the bin is moving, so balls over the rim can fly out
 * (into `spilled`). `hits` collects each ball's hardest impact, for sounds (null: silent).
 */
function substep(world: World, loose: boolean, spilled: Body[], hits: Hits | null) {
  const bodies = [...world.bodies.values()];
  const m = world.model;
  const rim = m.rim;
  const cx = m.topW / 2;
  const cy = m.topD / 2;
  // The bin speeds up or slows down, at most ACCEL. Seen from the bin (the balls' frame), every
  // ball changes speed by the opposite amount: inertia. Spread over steps like this, a jerk of
  // the pointer is a push the walls can absorb, not a teleport that launches the pile.
  const tx = world.target.x - world.vel.x;
  const ty = world.target.y - world.vel.y;
  const tn = Math.hypot(tx, ty);
  const k = tn > ACCEL * DT ? (ACCEL * DT) / tn : 1;
  const ax = tx * k;
  const ay = ty * k;
  world.vel.x += ax;
  world.vel.y += ay;
  // Integrate (Verlet, with a little air drag), and no faster than VMAX.
  const lim = VMAX * DT;
  const v = new Float64Array(bodies.length * 3);
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    let vx = (b.x - b.px) * 0.996 - ax * DT;
    let vy = (b.y - b.py) * 0.996 - ay * DT;
    let vz = (b.z - b.pz) * 0.996 - G * DT * DT;
    const s = Math.hypot(vx, vy, vz);
    if (s > lim) {
      vx *= lim / s;
      vy *= lim / s;
      vz *= lim / s;
    }
    b.px = b.x;
    b.py = b.y;
    b.pz = b.z;
    b.x += vx;
    b.y += vy;
    b.z += vz;
    b.rot += vx * 6;
    // Velocity as it came into this step's contacts (units/s): what each impact is measured with.
    v[i * 3] = vx / DT;
    v[i * 3 + 1] = vy / DT;
    v[i * 3 + 2] = vz / DT;
  }
  const onFloor = new Uint8Array(bodies.length);
  const onWall = new Uint8Array(bodies.length);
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
          // How fast they came together.
          const vn = (v[i * 3] - v[j * 3]) * nx + (v[i * 3 + 1] - v[j * 3 + 1]) * ny + (v[i * 3 + 2] - v[j * 3 + 2]) * nz;
          record(hits, a, vn, 'ball');
          record(hits, c, vn, 'ball');
          // Friction: share sideways motion.
          const ax2 = a.x - a.px, ay2 = a.y - a.py;
          const bx = c.x - c.px, by = c.y - c.py;
          const mx = (ax2 + bx) / 2, my = (ay2 + by) / 2;
          const f = 0.55;
          a.x -= (ax2 - mx) * f;
          a.y -= (ay2 - my) * f;
          c.x -= (bx - mx) * f;
          c.y -= (by - my) * f;
        }
      }
    }
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const inIt = overOpening(m, b.x, b.y);
      const floor = (inIt ? 0 : rim + 2) + b.r * 0.85;
      if (b.z < floor) {
        b.z = floor;
        b.fling = undefined;
        // Paper doesn't bounce.
        b.pz = Math.max(b.pz, b.z);
        if (!onFloor[i]) record(hits, b, -v[i * 3 + 2], 'floor');
        onFloor[i] = 1;
      }
      // The sloped walls hold balls in. Above the rim the pile still keeps to the opening: it
      // mounds up rather than spilling off the bin. A ball that came back (captured) stays in.
      const free = loose && !world.captured.has(b.id);
      const above = b.z - b.r * 0.6 >= rim;
      if (above && free) {
        // Over the rim of a moving bin: nothing holds it in. A ball that slid up the wall flies on.
        if (b.fling) {
          b.px = b.x - b.fling.x;
          b.py = b.y - b.fling.y;
          b.fling = undefined;
        }
        const dx = Math.abs(b.x - cx) - (m.shape === 'round' ? 0 : m.topW / 2);
        const dy = Math.abs(b.y - cy) - (m.shape === 'round' ? 0 : m.topD / 2);
        const out = m.shape === 'round' ? Math.hypot(b.x - cx, b.y - cy) - m.topW / 2 : Math.max(dx, dy);
        if (out > m.lip + b.r * 0.4 && !spilled.includes(b)) spilled.push(b);
        continue;
      }
      const { hw, hd } = above ? { hw: m.topW / 2 + b.r * 0.5, hd: m.topD / 2 + b.r * 0.5 } : halfAt(m, Math.max(0, b.z - b.r * 0.5));
      // The wall's outward normal where the ball touches it, if it does.
      let nx = 0;
      let ny = 0;
      if (m.shape === 'round') {
        const dx = b.x - cx;
        const dy = b.y - cy;
        const d = Math.hypot(dx, dy) || 0.01;
        const max = hw - b.r * 0.9;
        if (d > max) {
          nx = dx / d;
          ny = dy / d;
          b.x = cx + nx * max;
          b.y = cy + ny * max;
        }
      } else {
        const x = Math.max(cx - hw + b.r * 0.9, Math.min(cx + hw - b.r * 0.9, b.x));
        const y = Math.max(cy - hd + b.r * 0.9, Math.min(cy + hd - b.r * 0.9, b.y));
        if (x !== b.x) nx = Math.sign(b.x - x);
        if (y !== b.y) ny = Math.sign(b.y - y);
        const n = Math.hypot(nx, ny);
        if (n > 1) (nx /= n), (ny /= n);
        b.x = x;
        b.y = y;
      }
      if (nx || ny) {
        // Paper doesn't bounce off the wall either: it loses its speed into the wall. (Moving
        // the ball back without this would leave that speed in, to hit the wall again next step.)
        const into = (b.x - b.px) * nx + (b.y - b.py) * ny;
        if (into > 0) {
          b.px += nx * into;
          b.py += ny * into;
        }
      }
      if ((nx || ny) && !onWall[i]) {
        onWall[i] = 1;
        const vn = v[i * 3] * nx + v[i * 3 + 1] * ny;
        record(hits, b, vn, 'wall');
        if (free) slosh(b, vn, nx, ny);
      }
    }
  }
  // Paper on the floor catches: it loses a fixed amount of sideways speed each step (dry
  // friction), so it holds still in a gently moved bin and slides when the bin is jerked.
  const fr = FRICTION * G * DT * DT;
  for (let i = 0; i < bodies.length; i++) {
    if (!onFloor[i]) continue;
    const b = bodies[i];
    const dx = b.x - b.px;
    const dy = b.y - b.py;
    const s = Math.hypot(dx, dy);
    // Taken off this step's move, so a held ball doesn't creep.
    if (s <= fr) {
      b.x = b.px;
      b.y = b.py;
    } else {
      b.x -= (dx / s) * fr;
      b.y -= (dy / s) * fr;
    }
  }
}

/**
 * A pile can settle into a slow shuffle that never quite stops (balls nudging each other by a
 * hair each step). Once nothing has moved more than this (units per step) for 1.5 seconds, the pile
 * sleeps: it stops simulating, and its bin stops redrawing, until something wakes it.
 */
const SLEEP = { move: 0.08, after: 1.5 };

/** Start simulating a pile again: something was added, taken out or moved. */
function wakeWorld(w: World) {
  w.quiet = 0;
  w.calm = 0;
}

/** Is the bin moving, as the balls feel it? */
const binMoving = (w: World) => w.held || w.loose > 0 || Math.hypot(w.vel.x, w.vel.y) > 0.5 || Math.hypot(w.target.x, w.target.y) > 0.5;

/**
 * Advance by dt seconds, in fixed steps of DT whatever the frame rate (time left over carries to
 * the next frame). Returns true while anything is still moving.
 */
export function step(world: World, dt: number): boolean {
  if (world.quiet < 0) return false;
  world.acc = Math.min(MAX_FRAME, world.acc + dt);
  let moved = 0;
  const spilled: Body[] = [];
  const hits: Hits = new Map();
  // (A hair of slack, so float error in the sum of frame times never drops a step.)
  while (world.acc >= DT - 1e-9) {
    world.acc -= DT;
    // While the bin is carried and moving, balls can fly out; and for a moment after it stops.
    if (world.held && Math.hypot(world.vel.x, world.vel.y) > 30) world.loose = LOOSE_AFTER;
    const loose = world.loose > 0;
    world.loose = Math.max(0, world.loose - DT);
    substep(world, loose, spilled, hits);
    for (const b of spilled) {
      if (!world.bodies.delete(b.id)) continue;
      hits.delete(b);
      world.out.set(b.id, b);
      world.rev++;
      // Its speed over the ground: its speed in the bin plus the bin's.
      const v = { x: (b.x - b.px) / DT + world.vel.x, y: (b.y - b.py) / DT + world.vel.y, z: (b.z - b.pz) / DT };
      for (const fn of spillListeners) fn(world, b, v);
    }
    spilled.length = 0;
    for (const b of world.bodies.values()) moved = Math.max(moved, Math.abs(b.x - b.px) + Math.abs(b.y - b.py) + Math.abs(b.z - b.pz));
  }
  for (const [b, h] of hits) for (const fn of hitListeners) fn(world, b, h.speed, h.surface);
  const moving = moved > 0.02;
  const shaken = binMoving(world);
  world.calm = moved < SLEEP.move && !shaken ? world.calm + dt : 0;
  if (world.calm > SLEEP.after) {
    for (const b of world.bodies.values()) {
      b.px = b.x;
      b.py = b.y;
      b.pz = b.z;
    }
    world.quiet = -1;
    return true;
  }
  world.quiet = moving || shaken ? 0 : world.quiet + 1;
  return moving || world.quiet < 10;
}

type SpillListener = (world: World, b: Body, v: { x: number; y: number; z: number }) => void;
const spillListeners = new Set<SpillListener>();

/** Hear about balls flying out of a moving bin (velocity in units/s over the ground, in the bin's axes). */
export function onSpill(fn: SpillListener): () => void {
  spillListeners.add(fn);
  return () => spillListeners.delete(fn);
}

type HitListener = (world: World, b: Body, speed: number, surface: Surface) => void;
const hitListeners = new Set<HitListener>();

/**
 * Hear about balls hitting the bin or each other: at most once per ball per frame, its hardest
 * impact (speed in units/s along the contact). Resting contacts report a few units/s, so a
 * listener should ignore slow ones.
 */
export function onHit(fn: HitListener): () => void {
  hitListeners.add(fn);
  return () => hitListeners.delete(fn);
}

/** The bin was picked up: from now on its moves are felt (moveBin), and returned balls may spill again. */
export function pickUpBin(key: string) {
  const w = worlds.get(key);
  if (!w) return;
  w.held = true;
  w.captured.clear();
  wakeWorld(w);
}

/** The carried bin moves at velocity v (units/s, in its own axes). The balls feel it through ACCEL. */
export function moveBin(key: string, v: { x: number; y: number }) {
  const w = worlds.get(key);
  if (!w || !w.held) return;
  const n = Math.hypot(v.x, v.y);
  const k = n > BIN_VMAX ? BIN_VMAX / n : 1;
  w.target = { x: v.x * k, y: v.y * k };
  wakeWorld(w);
}

/** The bin was put down: it stops (the balls lurch on and settle), and can spill only until they catch up. */
export function putDownBin(key: string) {
  const w = worlds.get(key);
  if (!w) return;
  w.held = false;
  w.target = { x: 0, y: 0 };
  w.loose = LOOSE_AFTER + Math.hypot(w.vel.x, w.vel.y) / ACCEL;
  wakeWorld(w);
}

/** A small jolt to every ball (units/s, in the bin's axes): a bin set down with a thump. */
export function shove(key: string, dv: { x: number; y: number; z?: number }) {
  const w = worlds.get(key);
  if (!w) return;
  for (const b of w.bodies.values()) {
    b.px += dv.x * DT;
    b.py += dv.y * DT;
    b.pz += (dv.z ?? 0) * DT;
  }
  wakeWorld(w);
}

/** Screen point above the middle of the bin where a returning ball comes in, and px per unit there. */
export function entryPoint(key: string): { x: number; y: number; scale: number } | null {
  const w = worlds.get(key);
  const v = views.get(key);
  if (!w || !v) return null;
  return v.toScreen(w.model.topW / 2, w.model.topD / 2, dropHeight(w.model));
}

/**
 * Where a returning ball comes in (the bin's own coordinates): above the middle of the opening,
 * a little off centre so returns don't stack, and inside the floor, so it falls straight in. It
 * starts falling at `vz` (units/s, negative is down) with no sideways speed.
 */
export function returnSpot(m: Model, id: string, r: number): { x: number; y: number; z: number; vz: number } {
  const seed = hash(id);
  const p = clampFloor(m, m.topW / 2 + ((seed % 100) / 100 - 0.5) * 10, m.topD / 2 + (((seed >> 8) % 100) / 100 - 0.5) * 10, r);
  return { ...p, z: dropHeight(m), vz: -200 };
}

/**
 * A ball that flew out comes back: it drops in from above the middle of the bin, wherever the
 * bin is now. It counts as captured: it can't fly out again until the bin is next picked up.
 */
export function dropIn(key: string, id: string) {
  const w = worlds.get(key);
  const b = w?.out.get(id);
  if (!w || !b) return;
  w.out.delete(id);
  const s = returnSpot(w.model, id, b.r);
  b.x = b.px = s.x;
  b.y = b.py = s.y;
  b.z = s.z;
  b.pz = b.z - s.vz * DT;
  b.fling = undefined;
  w.bodies.set(id, b);
  w.captured.add(id);
  wakeWorld(w);
  w.rev++;
}

/** Screen position and radius of a ball (for the fly-up into the list). */
export function ballOnScreen(key: string, txnId: string): { x: number; y: number; r: number; rot: number; ball: Ball; sr: number; tint?: string } | null {
  const world = worlds.get(key);
  const b = world?.bodies.get(txnId);
  const v = views.get(key);
  if (!world || !v || !b) return null;
  const c = v.toScreen(b.x, b.y, b.z);
  return { x: c.x, y: c.y, r: b.r * c.scale, rot: b.rot, ball: b.ball, sr: b.r, tint: b.tint };
}

export function setLifted(key: string, lifted: boolean) {
  const w = worlds.get(key);
  if (!w || w.lifted === lifted) return;
  w.lifted = lifted;
  w.rev++;
}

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
  wakeWorld(w);
  w.rev++;
}

// ---------------------------------------------------------------------------
// Opening a bin: the balls fly up out of the pile and unfold into the list's rows; closing
// folds the rows back up and drops the balls into the pile.
// ---------------------------------------------------------------------------

function ghost(key: string, id: string): { el: HTMLElement; size: number } | null {
  const pos = ballOnScreen(key, id);
  if (!pos) return null;
  const dpr = window.devicePixelRatio || 1;
  const sprite = ballSprite(pos.ball, pos.r, dpr, pos.tint);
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
