/**
 * Crumpled paper. A receipt is a grid of points (a mesh). Crumpling moves every point from its
 * place on the flat sheet to a place on a lumpy ball, each on its own schedule and with some
 * wobble on the way, so the sheet folds up irregularly instead of shrinking. The sheet's texture
 * (the printed receipt) is mapped onto the mesh's triangles, and each triangle is shaded by how
 * it faces the light. The back of a triangle that flipped over shows blank paper.
 *
 * Also: wrinkleUrl(), the texture of a sheet that was crumpled and flattened out again.
 */

/** Mesh resolution (points across and down the sheet). */
export const COLS = 8;
export const ROWS = 12;

export interface Ball {
  seed: number;
  /** Where each point ends up on the ball (unit radius, x right, y down, z toward the viewer). */
  target: Float32Array;
  /** Wobble in the middle of crumpling (fractions of the sheet size). */
  jitter: Float32Array;
  /** When each point starts to move, 0..DELAY. */
  delay: Float32Array;
}

const DELAY = 0.3;

function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


export function crumple(seed = Math.floor(Math.random() * 2 ** 31)): Ball {
  const r = rng(seed);
  const n = COLS * ROWS;
  const target = new Float32Array(n * 3);
  const jitter = new Float32Array(n * 3);
  const delay = new Float32Array(n);
  // The sheet wraps around the ball a little more than once, so it overlaps itself.
  const wrap = 1.05 + r() * 0.45;
  const phase = r() * Math.PI * 2;
  const tiltA = (r() - 0.5) * 1.2;
  const ca = Math.cos(tiltA);
  const sa = Math.sin(tiltA);
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const k = j * COLS + i;
      const u = i / (COLS - 1);
      const v = j / (ROWS - 1);
      const theta = phase + (u - 0.5) * Math.PI * 2 * wrap + (r() - 0.5) * 0.7;
      const phi = 0.2 + v * (Math.PI - 0.4) + (r() - 0.5) * 0.5;
      // Lumps and folds: most points sit on the surface, some are pushed in (creases).
      const rad = r() < 0.22 ? 0.55 + r() * 0.2 : 0.8 + r() * 0.28;
      let x = Math.sin(phi) * Math.cos(theta) * rad;
      let y = -Math.cos(phi) * rad;
      const z = Math.sin(phi) * Math.sin(theta) * rad;
      // Tilt the whole wrap so the seams don't line up with the screen.
      [x, y] = [x * ca - y * sa, x * sa + y * ca];
      target[k * 3] = x;
      target[k * 3 + 1] = y;
      target[k * 3 + 2] = z;
      jitter[k * 3] = (r() - 0.5) * 0.5;
      jitter[k * 3 + 1] = (r() - 0.5) * 0.5;
      jitter[k * 3 + 2] = (r() - 0.5) * 0.9;
      // Corners and edges give first; the middle follows.
      const edge = Math.min(u, 1 - u, v, 1 - v) * 2;
      delay[k] = Math.min(DELAY, (edge * 0.6 + r() * 0.4) * DELAY);
    }
  }
  return { seed, target, jitter, delay };
}

export interface PaperPose {
  /** The flat sheet: center, size and rotation (radians) on screen. */
  flat: { cx: number; cy: number; w: number; h: number; rot: number };
  /** The ball: center and radius on screen. */
  center: { x: number; y: number };
  radius: number;
  /** Ball orientation, a 3×3 rotation matrix (row-major). */
  orient: number[];
  /** 0 = flat sheet, 1 = crumpled ball. */
  p: number;
  /** Color of the sheet's back (default: white paper). A sticky note is colored through. */
  back?: string;
}

export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

const smooth = (q: number) => q * q * (3 - 2 * q);
const PAPER_BACK = '#efeee8';

// Light from the upper left, in front. Shading is relative to a flat sheet (which stays as is).
const L = (() => {
  const v = [-0.45, -0.65, 0.9];
  const l = Math.hypot(v[0], v[1], v[2]);
  return v.map((x) => x / l);
})();
const FLAT_LIGHT = 0.5 + 0.55 * L[2];

const px = new Float32Array(COLS * ROWS);
const py = new Float32Array(COLS * ROWS);
const pz = new Float32Array(COLS * ROWS);
const tris: { a: number; b: number; c: number; z: number }[] = [];
for (let j = 0; j < ROWS - 1; j++) {
  for (let i = 0; i < COLS - 1; i++) {
    const k = j * COLS + i;
    tris.push({ a: k, b: k + 1, c: k + COLS + 1, z: 0 }, { a: k, b: k + COLS + 1, c: k + COLS, z: 0 });
  }
}

/** Rotate a ball orientation by a roll: the ball moved (dx, dy) screen pixels at radius r. */
export function rollOrient(m: number[], dx: number, dy: number, r: number): number[] {
  const d = Math.hypot(dx, dy);
  if (d < 1e-3 || r <= 0) return m;
  // Rolling along the screen: the axis lies in the screen plane, perpendicular to the motion.
  const ax = -dy / d;
  const ay = dx / d;
  const a = d / r;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  // Rotation about (ax, ay, 0).
  const R = [t * ax * ax + c, t * ax * ay, s * ay, t * ax * ay, t * ay * ay + c, -s * ax, -s * ay, s * ax, c];
  const out = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] = R[i * 3] * m[j] + R[i * 3 + 1] * m[3 + j] + R[i * 3 + 2] * m[6 + j];
  return out;
}

/**
 * Draw a sheet of paper somewhere between flat and crumpled. `tex` is the printed sheet
 * (any size; it's stretched over the whole sheet).
 */
export function drawPaper(g: CanvasRenderingContext2D, ball: Ball, tex: HTMLCanvasElement | null, pose: PaperPose) {
  const { flat, center, radius, orient: m, p } = pose;
  const cr = Math.cos(flat.rot);
  const sr = Math.sin(flat.rot);
  const wob = Math.max(flat.w, flat.h) * 0.16 * (1 - p * 0.5);
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const k = j * COLS + i;
      const lx = (i / (COLS - 1) - 0.5) * flat.w;
      const ly = (j / (ROWS - 1) - 0.5) * flat.h;
      const fx = flat.cx + lx * cr - ly * sr;
      const fy = flat.cy + lx * sr + ly * cr;
      const tx = ball.target[k * 3];
      const ty = ball.target[k * 3 + 1];
      const tz = ball.target[k * 3 + 2];
      const bx = center.x + (m[0] * tx + m[1] * ty + m[2] * tz) * radius;
      const by = center.y + (m[3] * tx + m[4] * ty + m[5] * tz) * radius;
      const bz = (m[6] * tx + m[7] * ty + m[8] * tz) * radius;
      const q = smooth(Math.max(0, Math.min(1, (p - ball.delay[k]) / (1 - DELAY))));
      const w = Math.sin(Math.PI * q) * wob;
      px[k] = fx + (bx - fx) * q + ball.jitter[k * 3] * w;
      py[k] = fy + (by - fy) * q + ball.jitter[k * 3 + 1] * w;
      pz[k] = bz * q + ball.jitter[k * 3 + 2] * w;
    }
  }
  for (const t of tris) t.z = pz[t.a] + pz[t.b] + pz[t.c];
  const order = p > 0 ? [...tris].sort((a, b) => a.z - b.z) : tris;
  const tw = tex?.width ?? 1;
  const th = tex?.height ?? 1;
  for (const t of order) {
    const { a, b, c } = t;
    const x0 = px[a], y0 = py[a], x1 = px[b], y1 = py[b], x2 = px[c], y2 = py[c];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 0.05) continue;
    // Clip a little past the edges so neighbouring triangles don't leave hairline seams.
    const mx = (x0 + x1 + x2) / 3;
    const my = (y0 + y1 + y2) / 3;
    const grow = (x: number, y: number): [number, number] => {
      const dx = x - mx;
      const dy = y - my;
      const d = Math.hypot(dx, dy) || 1;
      return [x + (dx / d) * 0.7, y + (dy / d) * 0.7];
    };
    const [ex0, ey0] = grow(x0, y0);
    const [ex1, ey1] = grow(x1, y1);
    const [ex2, ey2] = grow(x2, y2);
    g.save();
    g.beginPath();
    g.moveTo(ex0, ey0);
    g.lineTo(ex1, ey1);
    g.lineTo(ex2, ey2);
    g.closePath();
    g.clip();
    // Facing us (same winding as the flat sheet) shows the print; flipped shows the blank back.
    if (area > 0 && tex) {
      const ia = a % COLS, ja = (a / COLS) | 0;
      const ib = b % COLS, jb = (b / COLS) | 0;
      const ic = c % COLS, jc = (c / COLS) | 0;
      const u0 = (ia / (COLS - 1)) * tw, v0 = (ja / (ROWS - 1)) * th;
      const u1 = (ib / (COLS - 1)) * tw, v1 = (jb / (ROWS - 1)) * th;
      const u2 = (ic / (COLS - 1)) * tw, v2 = (jc / (ROWS - 1)) * th;
      // Affine map from texture (u, v) to screen (x, y) through the three corners.
      const det = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
      if (Math.abs(det) > 1e-6) {
        const A = ((x1 - x0) * (v2 - v0) - (x2 - x0) * (v1 - v0)) / det;
        const B = ((y1 - y0) * (v2 - v0) - (y2 - y0) * (v1 - v0)) / det;
        const C = ((x2 - x0) * (u1 - u0) - (x1 - x0) * (u2 - u0)) / det;
        const D = ((y2 - y0) * (u1 - u0) - (y1 - y0) * (u2 - u0)) / det;
        const cur = g.getTransform();
        g.transform(A, B, C, D, x0 - A * u0 - C * v0, y0 - B * u0 - D * v0);
        g.drawImage(tex, 0, 0);
        g.setTransform(cur);
      }
    } else {
      g.fillStyle = pose.back ?? PAPER_BACK;
      g.fill();
    }
    if (p > 0) {
      // Shade by the facet's angle to the light.
      const ux = x1 - x0, uy = y1 - y0, uz = pz[b] - pz[a];
      const vx = x2 - x0, vy = y2 - y0, vz = pz[c] - pz[a];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      if (nz < 0) [nx, ny, nz] = [-nx, -ny, -nz];
      const l = Math.hypot(nx, ny, nz) || 1;
      const lit = (0.5 + 0.55 * Math.max(0, (nx * L[0] + ny * L[1] + nz * L[2]) / l)) / FLAT_LIGHT;
      g.fillStyle = lit < 1 ? `rgba(28,22,36,${Math.min(0.6, (1 - lit) * 0.85)})` : `rgba(255,255,255,${Math.min(0.35, (lit - 1) * 0.8)})`;
      g.fill();
      if (p > 0.35) {
        // Creases along the facet edges.
        g.strokeStyle = `rgba(60,52,64,${0.18 * Math.min(1, (p - 0.35) * 2)})`;
        g.lineWidth = 0.6;
        g.stroke();
      }
    }
    g.restore();
  }
}

const wrinkleCache = new Map<string, string>();

/**
 * A sheet of paper that was crumpled and flattened out again: a jittered grid of facets with
 * gentle shading and a few creases, as an SVG data URL for a CSS background.
 */
export function wrinkleUrl(seed: number, w = 360, h = 160): string {
  const key = `${seed}:${w}x${h}`;
  const hit = wrinkleCache.get(key);
  if (hit) return hit;
  const r = rng(seed);
  const cols = 9;
  const rows = 5;
  const pts: { x: number; y: number; z: number }[][] = [];
  for (let j = 0; j <= rows; j++) {
    const row: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i <= cols; i++) {
      const edgeX = i === 0 || i === cols;
      const edgeY = j === 0 || j === rows;
      row.push({
        x: (i / cols) * w + (edgeX ? 0 : (r() - 0.5) * (w / cols) * 0.8),
        y: (j / rows) * h + (edgeY ? 0 : (r() - 0.5) * (h / rows) * 0.8),
        z: (r() - 0.5) * 14,
      });
    }
    pts.push(row);
  }
  const L = { x: -0.5, y: -0.6, z: 0.62 };
  let paths = '';
  const tri = (a: { x: number; y: number; z: number }, b: typeof a, c: typeof a) => {
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    if (nz < 0) [nx, ny, nz] = [-nx, -ny, -nz];
    const l = Math.hypot(nx, ny, nz) || 1;
    const k = 0.9 + 0.13 * ((nx * L.x + ny * L.y + nz * L.z) / l);
    const col = [246, 243, 235].map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
    paths += `<path d="M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}L${c.x.toFixed(1)} ${c.y.toFixed(1)}Z" fill="rgb(${col.join(',')})" stroke="rgb(${col.join(',')})" stroke-width="0.6"/>`;
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i], d = pts[j + 1][i + 1];
      if (r() < 0.5) {
        tri(a, b, d);
        tri(a, d, c);
      } else {
        tri(a, b, c);
        tri(b, d, c);
      }
    }
  }
  let creases = '';
  for (let k = 0; k < 7; k++) {
    const j = 1 + Math.floor(r() * (rows - 1));
    const i = Math.floor(r() * cols);
    const a = pts[j][i];
    const b = pts[j + (r() < 0.5 ? -1 : 1)]?.[i + 1] ?? pts[j][i + 1];
    creases += `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">` +
    paths +
    `<path d="${creases}" stroke="rgba(255,255,255,0.7)" stroke-width="0.8" fill="none"/>` +
    `<path d="${creases}" transform="translate(0.8 0.8)" stroke="rgba(90,80,70,0.18)" stroke-width="0.8" fill="none"/>` +
    `</svg>`;
  const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  wrinkleCache.set(key, url);
  return url;
}
