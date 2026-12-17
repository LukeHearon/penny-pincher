import { PerspectiveCamera, Vector3 } from 'three';

/**
 * The shape of a bin in world units, and the camera that looks into it.
 *
 * World axes (three.js): X runs across the bin, Y is up, Z points toward the viewer. The bin
 * stands on Y = 0 with its opening centred on X = Z = 0.
 *
 * One eye looks at the whole board (true perspective): it hangs over the middle of the board,
 * looking down at EYE.elevation through a lens of EYE.fov. Each bin still has its own small
 * scene, drawn into its HTML slot, but its camera looks along the eye's line of sight through
 * that slot. So a bin near the top is seen at a shallower angle, one to the left shows its right
 * side, and they all share one vanishing point. Each bin is scaled to fill its slot, so the
 * layout (and the hit targets) stay plain HTML boxes.
 */
export interface Model {
  /** A tote, a round basket, or the closet in the wall (an opening facing the viewer, +Z). */
  shape: 'box' | 'round' | 'closet';
  /** Inside of the opening at the top of the walls. A round bin uses topW as its diameter. */
  topW: number;
  topD: number;
  /** Inside of the floor (the walls slope in toward it). */
  floorW: number;
  floorD: number;
  /** Height of the walls. */
  rim: number;
  /** Wall thickness. */
  wall: number;
  /** How far the rolled rim sticks out past the wall. */
  lip: number;
}

/** A plastic storage tote. */
export const TOTE: Model = { shape: 'box', topW: 150, topD: 92, floorW: 132, floorD: 76, rim: 36, wall: 3, lip: 5 };
/** A mesh office wastebasket: taller than wide, tapered, with a thin wall and a rolled rim (`lip` is the rim tube's radius). */
export const CAN: Model = { shape: 'round', topW: 100, topD: 100, floorW: 78, floorD: 78, rim: 76, wall: 1.5, lip: 2.5 };

/**
 * The closet in the wall: an opening `topW` wide and `rim` tall, `topD` deep, in a casing `wall`
 * wide that stands `lip` proud of the wall. Its floor is the room's floor (Y = 0), its front
 * plane is Z = topD / 2. Spare and stowed totes (TOTE) stand nested in a stack inside.
 */
export const CLOSET: Model = { shape: 'closet', topW: 196, topD: 124, floorW: 196, floorD: 124, rim: 280, wall: 13, lip: 3 };

/** The shared eye: how steeply it looks down (degrees above the horizon) and its vertical field of view, over the canvas's height. */
export const EYE = { elevation: 45, fov: 30 };
/** For the slot's shape: a bin straight ahead of the eye. */
const ELEVATION = EYE.elevation;
const FOV = 24;
const DISTANCE = 560;
/** Size of the camera's full view, in its own pixels (only the ratios matter). */
const FULL = 1000;
/** Share of the slot's width the bin fills (a little room for the rim's shading). */
export const FILL = 0.94;

/**
 * The slot (the HTML box a bin is fitted into) has extra room around it for things drawn
 * outside the bin: its shadow, balls spilling over, balls dropping in from above.
 * Fractions of the slot's width.
 */
export const MARGIN = { side: 0.28, top: 1.2, bottom: 0.3 };

export function makeCamera(m: Model): PerspectiveCamera {
  const cam = new PerspectiveCamera(FOV, 1, 10, 4000);
  const target = new Vector3(0, m.rim * 0.4, 0);
  const el = (ELEVATION * Math.PI) / 180;
  cam.position.set(0, target.y + DISTANCE * Math.sin(el), DISTANCE * Math.cos(el));
  cam.lookAt(target);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

/** Outline points of the bin's outside, for fitting it to a slot. */
export function outline(m: Model): Vector3[] {
  const pts: Vector3[] = [];
  const tw = m.topW / 2 + m.wall + m.lip;
  const td = m.topD / 2 + m.wall + m.lip;
  const fw = m.floorW / 2 + m.wall;
  const fd = m.floorD / 2 + m.wall;
  if (m.shape === 'closet') {
    // The casing round the opening, in the wall's plane.
    const x = m.topW / 2 + m.wall;
    const z = m.topD / 2 + m.lip;
    for (const sx of [-1, 1]) pts.push(new Vector3(sx * x, 0, z), new Vector3(sx * x, m.rim + m.wall, z));
  } else if (m.shape === 'round') {
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      pts.push(new Vector3(Math.cos(a) * tw, m.rim, Math.sin(a) * tw), new Vector3(Math.cos(a) * fw, 0, Math.sin(a) * fw));
    }
  } else {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) pts.push(new Vector3(sx * tw, m.rim, sz * td), new Vector3(sx * fw, 0, sz * fd));
  }
  return pts;
}

/** A point in the camera's full view, in its pixels (y down). */
function toFull(cam: PerspectiveCamera, p: Vector3): { x: number; y: number } {
  const v = p.clone().project(cam);
  return { x: ((v.x + 1) / 2) * FULL, y: ((1 - v.y) / 2) * FULL };
}

export interface Fit {
  /** Bounding box of the bin in the full view. */
  x0: number;
  y0: number;
  y1: number;
  /** Slot width per full-view pixel, for a slot 1 wide. */
  s: number;
  /** Slot width / height. */
  aspect: number;
  /** Where the outside of the front wall shows, as fractions of the slot (for the label on it). */
  face: { top: number; bottom: number; left: number; right: number };
}

const fits = new Map<Model, Fit>();

export function fitOf(m: Model): Fit {
  const hit = fits.get(m);
  if (hit) return hit;
  const cam = makeCamera(m);
  const pts = outline(m).map((p) => toFull(cam, p));
  const x0 = Math.min(...pts.map((p) => p.x));
  const x1 = Math.max(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y));
  const y1 = Math.max(...pts.map((p) => p.y));
  const s = FILL / (x1 - x0);
  const h = (y1 - y0) * s;
  const front = (m.shape === 'round' ? m.topW : m.topD) / 2 + m.wall;
  const ffront = (m.shape === 'round' ? m.floorW : m.floorD) / 2 + m.wall;
  const top = toFull(cam, new Vector3(0, m.rim - 1, front + 1));
  const bot = toFull(cam, new Vector3(0, 0, ffront));
  const bl = toFull(cam, new Vector3(-m.floorW / 2, 0, ffront));
  const br = toFull(cam, new Vector3(m.floorW / 2, 0, ffront));
  const fx = (x: number) => (x - x0) * s + (1 - FILL) / 2;
  const fy = (y: number) => ((y - y0) * s) / h;
  const fit: Fit = {
    x0,
    y0,
    y1,
    s,
    aspect: 1 / h,
    face: { top: fy(top.y), bottom: fy(bot.y), left: fx(bl.x), right: fx(br.x) },
  };
  fits.set(m, fit);
  return fit;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The area drawn for a slot: the slot plus its margins. */
export function viewRect(slot: Rect): Rect {
  const w = slot.width;
  return {
    left: slot.left - w * MARGIN.side,
    top: slot.top - w * MARGIN.top,
    width: w * (1 + 2 * MARGIN.side),
    height: slot.height + w * (MARGIN.top + MARGIN.bottom),
  };
}

/** Point the camera so the bin fills `slot` exactly when drawing into viewRect(slot). */
export function aimCamera(cam: PerspectiveCamera, m: Model, slot: Rect) {
  const f = fitOf(m);
  const w = slot.width;
  const v = viewRect(slot);
  const px = w * f.s; // view pixels per full-view pixel
  const X0 = w * MARGIN.side + (w * (1 - FILL)) / 2;
  const Y0 = w * MARGIN.top;
  cam.setViewOffset(FULL, FULL, f.x0 - X0 / px, f.y0 - Y0 / px, v.width / px, v.height / px);
}

// ---- The shared eye ----------------------------------------------------------------

/** Where the eye is: its centre of view in canvas pixels, and the canvas size. */
export interface Eye {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Focal length of the eye in canvas pixels. */
export function focal(eye: Eye): number {
  return eye.h / 2 / Math.tan((EYE.fov * Math.PI) / 360);
}

/** Set a camera's lens and direction to the eye's (its position is set by aimShared). */
export function eyeLens(cam: PerspectiveCamera, eye: Eye) {
  cam.fov = EYE.fov;
  cam.aspect = eye.w / eye.h;
  // The view's centre is the eye's, not the canvas's.
  cam.setViewOffset(eye.w, eye.h, eye.w / 2 - eye.x, eye.h / 2 - eye.y, eye.w, eye.h);
  cam.rotation.set((-EYE.elevation * Math.PI) / 180, 0, 0);
  cam.updateProjectionMatrix();
}

const outlines = new Map<Model, Vector3[]>();
function outlineOf(m: Model): Vector3[] {
  let o = outlines.get(m);
  if (!o) {
    // A round bin needs fewer points here than for the exact fit.
    o = m.shape === 'round' ? outline(m).filter((_, i) => i % 4 < 2) : outline(m);
    outlines.set(m, o);
  }
  return o;
}

const tv = new Vector3();
const td = new Vector3();
const ref = new Vector3();

function toCanvas(cam: PerspectiveCamera, eye: Eye, p: Vector3, out: { x: number; y: number }) {
  tv.copy(p).project(cam);
  out.x = ((tv.x + 1) / 2) * eye.w;
  out.y = ((1 - tv.y) / 2) * eye.h;
  return out;
}

/** The front wall's outside, as fractions of the slot (for the label on it). */
export interface Face {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Point `cam` (already given eyeLens) at the bin so that, drawn over the whole canvas, the bin
 * stands in `slot` (canvas pixels): as wide as the slot allows, centred across it, its front
 * foot on the slot's bottom. Returns where its front wall shows, for the label.
 */
export function aimShared(cam: PerspectiveCamera, m: Model, slot: Rect, eye: Eye): Face {
  const pts = outlineOf(m);
  const wantW = slot.width * FILL;
  const wantX = slot.left + slot.width / 2;
  const wantY = slot.top + slot.height;
  ref.set(0, m.rim * 0.4, 0);
  let sx = wantX;
  let sy = slot.top + slot.height * 0.55;
  let t = 1000;
  const q = { x: 0, y: 0 };
  for (let i = 0; i < 3; i++) {
    // Line of sight through (sx, sy); the bin's middle sits on it, t units away.
    cam.position.set(0, 0, 0);
    cam.updateMatrixWorld(true);
    td.set((sx / eye.w) * 2 - 1, 1 - (sy / eye.h) * 2, 0.5).unproject(cam).normalize();
    cam.position.copy(ref).addScaledVector(td, -t);
    cam.updateMatrixWorld(true);
    let x0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of pts) {
      toCanvas(cam, eye, p, q);
      if (q.x < x0) x0 = q.x;
      if (q.x > x1) x1 = q.x;
      if (q.y > y1) y1 = q.y;
    }
    // Moving the camera along the line scales the picture about (sx, sy).
    const k = wantW / (x1 - x0);
    t /= k;
    sx += wantX - (sx + ((x0 + x1) / 2 - sx) * k);
    sy += wantY - (sy + (y1 - sy) * k);
  }
  cam.position.set(0, 0, 0);
  cam.updateMatrixWorld(true);
  td.set((sx / eye.w) * 2 - 1, 1 - (sy / eye.h) * 2, 0.5).unproject(cam).normalize();
  cam.position.copy(ref).addScaledVector(td, -t);
  cam.updateMatrixWorld(true);

  const front = (m.shape === 'round' ? m.topW : m.topD) / 2 + m.wall;
  const ffront = (m.shape === 'round' ? m.floorW : m.floorD) / 2 + m.wall;
  const top = toCanvas(cam, eye, ref.set(0, m.rim - 1, front + 1), { x: 0, y: 0 });
  const bot = toCanvas(cam, eye, ref.set(0, 0, ffront), { x: 0, y: 0 });
  const bl = toCanvas(cam, eye, ref.set(-m.floorW / 2, 0, ffront), { x: 0, y: 0 });
  const br = toCanvas(cam, eye, ref.set(m.floorW / 2, 0, ffront), { x: 0, y: 0 });
  return {
    top: (top.y - slot.top) / slot.height,
    bottom: (bot.y - slot.top) / slot.height,
    left: (bl.x - slot.left) / slot.width,
    right: (br.x - slot.left) / slot.width,
  };
}

/**
 * Point `cam` at something set in the back wall (the closet), drawn as the wall is: front-on, its
 * verticals upright, as through a shift lens. Its depth still runs to the room's vanishing point,
 * the one the floor and the bins recede to: the eye's horizon, focal·tan(elevation) above the
 * eye's centre. The front of the outline fills `slot` across, its foot on the slot's bottom.
 */
export function aimFlat(cam: PerspectiveCamera, m: Model, slot: Rect, eye: Eye) {
  const f = focal(eye);
  const vx = eye.x;
  const vy = eye.y - f * Math.tan((EYE.elevation * Math.PI) / 180);
  cam.fov = EYE.fov;
  cam.aspect = eye.w / eye.h;
  cam.setViewOffset(eye.w, eye.h, eye.w / 2 - vx, eye.h / 2 - vy, eye.w, eye.h);
  cam.rotation.set(0, 0, 0);
  cam.updateProjectionMatrix();
  const pts = outline(m);
  const x0 = Math.min(...pts.map((p) => p.x));
  const x1 = Math.max(...pts.map((p) => p.x));
  const z = Math.max(...pts.map((p) => p.z));
  // At distance d from the camera, a unit is f / d pixels.
  const d = (f * (x1 - x0)) / (slot.width * FILL);
  const cx = slot.left + slot.width / 2;
  const bottom = slot.top + slot.height;
  cam.position.set(((vx - cx) * d) / f + (x0 + x1) / 2, ((bottom - vy) * d) / f, z + d);
  cam.updateMatrixWorld(true);
}

/** Width / height of the box aimFlat fits `m` into (its front, seen front-on). */
export function flatAspect(m: Model): number {
  return (m.topW + 2 * m.wall) / (FILL * (m.rim + m.wall));
}
