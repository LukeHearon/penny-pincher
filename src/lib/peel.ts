/**
 * Peeling a sheet off the sticky-note pad (components/WallNotes.tsx NotePad). The sheet is glued
 * along its far edge; the rest is a flap that bends up off the pad as the pointer pulls it. The
 * flap follows the pull on a spring, so it lags a little, overshoots, and wobbles flat again when
 * let go. Pulled far enough, the glue gives and the sheet comes away in the hand.
 */

/** How far (px) the pointer pulls before the glue gives. */
export const PEEL_TEAR = 46;
/** The flap's bend (degrees off the pad) just before it tears free. */
export const PEEL_MAX = 115;

/** The bend the flap is pulled toward, for a pull of `px` pixels: quick at first, then stiffer. */
export function peelTarget(px: number): number {
  const k = Math.max(0, Math.min(1, px / PEEL_TEAR));
  return PEEL_MAX * (1 - (1 - k) ** 2);
}

/** Whether a pull of `px` pixels tears the sheet off. */
export function peelTears(px: number): boolean {
  return px >= PEEL_TEAR;
}

export interface Spring {
  /** Bend, degrees. */
  x: number;
  /** Degrees per second. */
  v: number;
}

/** Paper is light and springy: a quick spring, a little under-damped. */
const STIFF = 520;
const DAMP = 22;

/** One step of `dt` seconds of the flap's spring toward `target`. */
export function stepSpring(s: Spring, target: number, dt: number): Spring {
  // Small fixed sub-steps keep it stable on a slow frame.
  let { x, v } = s;
  const n = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    v += (STIFF * (target - x) - DAMP * v) * h;
    x += v * h;
  }
  return { x, v };
}

/** Whether the spring has come to rest at `target`. */
export function springSettled(s: Spring, target: number): boolean {
  return Math.abs(s.x - target) < 0.2 && Math.abs(s.v) < 2;
}
