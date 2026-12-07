import { PerspectiveCamera, Vector3 } from 'three';

/**
 * The shape of a bin in world units, and the camera that looks into it.
 *
 * World axes (three.js): X runs across the bin, Y is up, Z points toward the viewer. The bin
 * stands on Y = 0 with its opening centred on X = Z = 0. Every bin has its own camera, but they
 * all look from the same angle, so the whole board reads as one scene.
 */
export interface Model {
  shape: 'box' | 'round';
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
/** A metal garbage can. */
export const CAN: Model = { shape: 'round', topW: 104, topD: 104, floorW: 84, floorD: 84, rim: 60, wall: 3, lip: 3 };

/** How steeply the camera looks down (degrees above the horizon). The room's floor (.floor-boards in styles/room.css) leans back to match. */
const ELEVATION = 60;
const FOV = 24;
const DISTANCE = 560;
/** Size of the camera's full view, in its own pixels (only the ratios matter). */
const FULL = 1000;
/** Share of the slot's width the bin fills (a little room for the rim's shading). */
const FILL = 0.94;

/**
 * The slot (the HTML box a bin is fitted into) has extra room around it for things drawn
 * outside the bin: its shadow, balls spilling over, balls dropping in from above, the can's lid.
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
function outline(m: Model): Vector3[] {
  const pts: Vector3[] = [];
  const tw = m.topW / 2 + m.wall + m.lip;
  const td = m.topD / 2 + m.wall + m.lip;
  const fw = m.floorW / 2 + m.wall;
  const fd = m.floorD / 2 + m.wall;
  if (m.shape === 'round') {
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
