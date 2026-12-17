import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { getWorld, liveKeys, step, views, type Body, type View } from '../pile';
import { FILL, TOTE, aimFlat, aimShared, eyeLens, fitOf, focal, outline, viewRect, type Eye, type Model, type Rect } from './view';
import { ballGeometry, ballMaterial, noteMaterial, buildCan, buildCloset, buildTote, onTextureLoad, type BinParts } from './models';
import { whenIdle, type Deadline } from '../lib/idle';

/**
 * The 3D bins. One WebGL canvas lies behind the board; every bin (a "slot") has its own small
 * scene and camera, drawn into the part of the canvas over its HTML box. The HTML box stays
 * the hit target and carries the text, so layout, zoom, hover and month slides all keep working:
 * the scene just follows where the boxes are. All cameras share one eye (see view.ts), so the
 * board is seen in true perspective.
 *
 * Drawing happens only when something changed: a box moved, a ball moved, a bin's look changed.
 * Only the changed bins' parts of the canvas are cleared and drawn again (with any neighbours
 * overlapping them). Otherwise each frame costs a few getBoundingClientRect calls.
 */

interface BallMesh {
  mesh: THREE.Mesh;
  last: THREE.Vector3;
}

export interface Slot {
  key: string;
  binId: string;
  el: HTMLElement;
  model: Model;
  live: boolean;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  parts: BinParts;
  light: THREE.DirectionalLight;
  balls: Map<string, BallMesh>;
  /** Last seen layout and look, to spot changes. */
  seen: string;
  rev: number;
  rect: Rect;
  /** Where its camera was last aimed (rect + eye), to aim only when that changes. */
  aimed: string;
  /** Last label placement written to the element. */
  face: string;
  /** Needs drawing again; `drawn` is the canvas area it covered last time. */
  dirty: boolean;
  drawn: Rect | null;
  clipEl: Element | null | undefined;
  glow: number;
  shadowDirty: boolean;
}

const slots = new Set<Slot>();
let canvas: HTMLCanvasElement | null = null;
let renderer: THREE.WebGLRenderer | null = null;
let env: THREE.Texture | null = null;
let raf = 0;
let last = 0;
let forced = true;
let failed = false;

const up = new THREE.Vector3(0, 1, 0);
const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

onTextureLoad(() => redraw());

function makeRenderer(c: HTMLCanvasElement) {
  try {
    // The canvas keeps its picture between frames, so a frame can redraw just the bins that changed.
    renderer = new THREE.WebGLRenderer({ canvas: c, alpha: true, antialias: true, powerPreference: 'low-power', preserveDrawingBuffer: true });
  } catch (e) {
    console.warn('3D bins unavailable:', e);
    failed = true;
    return;
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.autoClear = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const pm = new THREE.PMREMGenerator(renderer);
  env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  pm.dispose();
  for (const s of slots) s.scene.environment = env;
}

/** The canvas the bins are drawn on (SceneLayer mounts it). */
export function attachCanvas(c: HTMLCanvasElement | null) {
  if (c === canvas) return;
  if (renderer) {
    renderer.dispose();
    renderer = null;
  }
  canvas = c;
  if (c && !failed) makeRenderer(c);
  forced = true;
  wake();
}

function buildScene(model: Model): { scene: THREE.Scene; parts: BinParts; light: THREE.DirectionalLight } {
  const scene = new THREE.Scene();
  scene.environment = env;
  scene.environmentIntensity = 0.5;
  const closet = model.shape === 'closet';
  const parts = model.shape === 'round' ? buildCan(model) : closet ? buildCloset(model) : buildTote(model);
  scene.add(parts.group);
  // Light from the upper left, a little in front, like the rest of the UI.
  const light = new THREE.DirectionalLight('#fff3e2', 2.3);
  light.position.set(-140, 300, 170);
  light.castShadow = true;
  const size = Math.max(model.topW, model.topD, model.rim) * 1.1;
  Object.assign(light.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 50, far: 900 });
  if (closet) {
    // The same direction, from further off: the closet is taller than the light is high.
    light.position.multiplyScalar(3);
    light.target.position.set(0, model.rim * 0.4, 0);
    scene.add(light.target);
    Object.assign(light.shadow.camera, { near: 200, far: 2400 });
  }
  light.shadow.mapSize.set(closet ? 1024 : 512, closet ? 1024 : 512);
  light.shadow.bias = -0.0008;
  light.shadow.normalBias = 0.6;
  light.shadow.radius = 4;
  // Warm room light, with the oak floor bouncing a little brown light up into the bins.
  scene.add(light, new THREE.HemisphereLight('#fff1dc', '#5a3a22', closet ? 0.35 : 0.65));
  if (closet) return { scene, parts, light };
  // The floor under the bin (drawn by the page behind the canvas): invisible except for the
  // bin's shadow on it, and a soft dark patch where it stands, which no light reaches.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.ShadowMaterial({ opacity: 0.42 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.5;
  ground.receiveShadow = true;
  scene.add(ground, contactShadow(model));
  return { scene, parts, light };
}

let blob: THREE.Texture | null = null;

/** A soft shadow right under the bin, where it meets the floor (ambient occlusion, faked). */
function contactShadow(m: Model): THREE.Mesh {
  if (!blob) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(0,0,0,1)');
    grd.addColorStop(0.55, 'rgba(0,0,0,0.75)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    blob = new THREE.CanvasTexture(c);
  }
  const round = m.shape === 'round';
  const w = (round ? m.floorW : m.floorW + m.wall * 2) * (round ? 1.5 : 1.35);
  const d = (round ? m.floorW : m.floorD + m.wall * 2) * (round ? 1.5 : 1.45);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map: blob, color: '#000', transparent: true, opacity: 0.55, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.3;
  mesh.renderOrder = -1;
  return mesh;
}

/** Scenes of removed slots, kept to reuse: building one and compiling its shaders is slow. */
const pool = new Map<Model, { scene: THREE.Scene; parts: BinParts; light: THREE.DirectionalLight; camera: THREE.PerspectiveCamera }[]>();
const POOL_MAX = 80;

export function addSlot(o: { key: string; binId: string; el: HTMLElement; model: Model; color: string; live: boolean }): Slot {
  const reused = pool.get(o.model)?.pop();
  const built = reused ?? { ...buildScene(o.model), camera: new THREE.PerspectiveCamera(30, 1, 10, 100000) };
  built.parts.setColor(o.color);
  const slot: Slot = {
    ...o,
    ...built,
    live: false,
    balls: new Map(),
    seen: '',
    rev: -1,
    rect: { left: 0, top: 0, width: 0, height: 0 },
    aimed: '',
    face: '',
    dirty: true,
    drawn: null,
    clipEl: undefined,
    glow: 0,
    shadowDirty: true,
  };
  slots.add(slot);
  setSlotLive(slot, o.live);
  forced = true;
  wake();
  schedulePrewarm();
  return slot;
}

let prewarmQueued = false;

/**
 * Changing months shows two boards at once, so it needs a second scene for every bin. Build
 * those while the app is idle, so the first month change is as quick as the rest.
 */
function schedulePrewarm() {
  if (prewarmQueued) return;
  prewarmQueued = true;
  const work = (deadline: Deadline) => {
    prewarmQueued = false;
    const want = new Map<Model, number>();
    for (const s of slots) want.set(s.model, (want.get(s.model) ?? 0) + 1);
    for (const [model, n] of want) {
      let list = pool.get(model);
      if (!list) pool.set(model, (list = []));
      while (list.length < Math.min(n, POOL_MAX)) {
        if (deadline.timeRemaining() < 4) return schedulePrewarm();
        const spare = { ...buildScene(model), camera: new THREE.PerspectiveCamera(30, 1, 10, 100000) };
        // Set up its materials on the GPU now too, not during the month change.
        renderer?.compile(spare.scene, spare.camera);
        list.push(spare);
      }
    }
  };
  whenIdle(work);
}

/** A month sliding out stops taking balls and simulating, without rebuilding its scene. */
export function setSlotLive(slot: Slot, live: boolean) {
  if (slot.live === live) return;
  slot.live = live;
  if (live) {
    liveKeys.set(slot.binId, slot.key);
    views.set(slot.key, viewOf(slot));
  } else {
    if (liveKeys.get(slot.binId) === slot.key) liveKeys.delete(slot.binId);
    if (views.get(slot.key) && ![...slots].some((s) => s.live && s.key === slot.key)) views.delete(slot.key);
  }
}

export function removeSlot(slot: Slot) {
  setSlotLive(slot, false);
  slots.delete(slot);
  forced = true;
  // Ball geometry and materials are shared caches: just take the meshes out.
  for (const bm of slot.balls.values()) slot.scene.remove(bm.mesh);
  slot.balls.clear();
  slot.parts.setGlow(0);
  let list = pool.get(slot.model);
  if (!list) pool.set(slot.model, (list = []));
  if (list.length < POOL_MAX) {
    list.push({ scene: slot.scene, parts: slot.parts, light: slot.light, camera: slot.camera });
    return;
  }
  slot.scene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => m.dispose());
    }
  });
  slot.light.shadow.map?.dispose();
}

export function setSlotColor(slot: Slot, color: string) {
  slot.parts.setColor(color);
  slot.dirty = true;
  wake();
}

/** The closet's stack: the stowed totes' colours (bottom first) and whether the spare is in it. */
export function setSlotStack(slot: Slot, colors: string[], spare: boolean) {
  slot.parts.setStack?.(colors, spare);
  slot.dirty = true;
  slot.shadowDirty = true;
  wake();
}

/**
 * The box (screen px) a tote standing at the closet's top-of-stack spot would be fitted to, as a
 * BinPile's box: so a tote taken out starts exactly where it stood, and one put away ends there.
 */
export function closetToteRect(slot: Slot): DOMRect | null {
  const at = slot.parts.topAt?.();
  if (!at) return null;
  if (!eye.key) updateEye();
  aim(slot, slotRect(slot));
  const cr = canvasRect();
  let x0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of outline(TOTE)) {
    tmpV.copy(p).add(at).project(slot.camera);
    const x = cr.left + ((tmpV.x + 1) / 2) * cr.width;
    const y = cr.top + ((1 - tmpV.y) / 2) * cr.height;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const w = (x1 - x0) / FILL;
  const h = w / fitOf(TOTE).aspect;
  return new DOMRect(x0 - (w * (1 - FILL)) / 2, y1 - h, w, h);
}

/** Ask for a redraw (for example after the list closed and the balls are back). */
export function redraw() {
  forced = true;
  wake();
}

function slotRect(slot: Slot): Rect {
  const r = slot.el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

// ---- The eye --------------------------------------------------------------------

/** The shared eye, over the middle of the board, in canvas pixels; `key` changes when it moves. */
const eye: Eye & { key: string } = { x: 0, y: 0, w: 1, h: 1, key: '' };
let boardArea: Element | null = null;
let boardSig = '';
let floorEl: HTMLElement | null = null;

/** Where the canvas is on screen (it covers the window). */
function canvasRect(): Rect {
  if (canvas) {
    const r = canvas.getBoundingClientRect();
    if (r.width) return { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}

/** Find the eye again; true if it moved. Also leans the room's floor to match. */
function updateEye(): boolean {
  const cr = canvasRect();
  if (!boardArea?.isConnected) boardArea = document.querySelector('.board-area');
  const b = boardArea?.getBoundingClientRect();
  const x = (b && b.width ? b.left + b.width / 2 : cr.left + cr.width / 2) - cr.left;
  const y = (b && b.height ? b.top + b.height / 2 : cr.top + cr.height / 2) - cr.top;
  const key = `${x.toFixed(1)},${y.toFixed(1)},${cr.width},${cr.height}`;
  if (key === eye.key) return false;
  Object.assign(eye, { x, y, w: cr.width, h: cr.height, key });
  for (const s of slots) eyeLens(s.camera, eye);
  if (!floorEl?.isConnected) floorEl = document.querySelector<HTMLElement>('.room-floor');
  if (floorEl) {
    // The floor is a CSS plane leaned back under the same eye: perspective from the eye's
    // centre, at its focal length.
    const fr = floorEl.getBoundingClientRect();
    floorEl.style.perspective = `${focal(eye).toFixed(0)}px`;
    floorEl.style.perspectiveOrigin = `${(x + cr.left - fr.left).toFixed(1)}px ${(y + cr.top - fr.top).toFixed(1)}px`;
  }
  return true;
}

/** Aim the slot's camera for its box `r` (screen pixels), if the box or the eye moved. */
function aim(slot: Slot, r: Rect) {
  const key = `${r.left.toFixed(1)},${r.top.toFixed(1)},${r.width.toFixed(1)},${r.height.toFixed(1)}|${eye.key}`;
  if (key === slot.aimed) return;
  if (!slot.aimed.endsWith(eye.key)) eyeLens(slot.camera, eye);
  slot.aimed = key;
  const cr = canvasRect();
  const box = { left: r.left - cr.left, top: r.top - cr.top, width: r.width, height: r.height };
  if (slot.model.shape === 'closet') return aimFlat(slot.camera, slot.model, box, eye);
  const f = aimShared(slot.camera, slot.model, box, eye);
  // The label on the front wall follows the wall.
  const face = `${(f.top * 100).toFixed(1)}%|${((1 - f.bottom) * 100).toFixed(1)}%|${(f.left * 100).toFixed(1)}%|${((1 - f.right) * 100).toFixed(1)}%`;
  if (face !== slot.face) {
    slot.face = face;
    const [t, b, l, rr] = face.split('|');
    const st = slot.el.style;
    st.setProperty('--face-top', t);
    st.setProperty('--face-bottom', b);
    st.setProperty('--face-left', l);
    st.setProperty('--face-right', rr);
  }
}

function viewOf(slot: Slot): View {
  const m = slot.model;
  const aim_ = () => {
    if (!eye.key) updateEye();
    aim(slot, slotRect(slot));
    return canvasRect();
  };
  return {
    toScreen(x, y, z) {
      const v = aim_();
      const p = tmpV.set(x - m.topW / 2, z, y - m.topD / 2).project(slot.camera);
      const sx = v.left + ((p.x + 1) / 2) * v.width;
      const sy = v.top + ((1 - p.y) / 2) * v.height;
      // Screen size of one unit across, at this depth.
      const q = new THREE.Vector3(x - m.topW / 2 + 1, z, y - m.topD / 2).project(slot.camera);
      const scale = Math.abs(((q.x - p.x) / 2) * v.width);
      return { x: sx, y: sy, scale };
    },
    fromScreen(sx, sy, z) {
      const v = aim_();
      const nx = ((sx - v.left) / v.width) * 2 - 1;
      const ny = 1 - ((sy - v.top) / v.height) * 2;
      const o = slot.camera.position.clone();
      const dir = new THREE.Vector3(nx, ny, 0.5).unproject(slot.camera).sub(o).normalize();
      if (Math.abs(dir.y) < 1e-4) return null;
      const t = (z - o.y) / dir.y;
      if (t <= 0) return null;
      const p = o.addScaledVector(dir, t);
      return { x: p.x + m.topW / 2, y: p.z + m.topD / 2 };
    },
    rect: () => slot.el.getBoundingClientRect(),
  };
}

/** Bring the ball meshes in line with the world's bodies; true if anything changed. */
function syncBalls(slot: Slot): boolean {
  const world = getWorld(slot.key);
  if (!world) return false;
  let moved = false;
  if (world.rev !== slot.rev) {
    slot.rev = world.rev;
    moved = true;
    for (const [id, bm] of slot.balls) {
      if (!world.bodies.has(id)) {
        slot.scene.remove(bm.mesh);
        slot.balls.delete(id);
      }
    }
    for (const b of world.bodies.values()) if (!slot.balls.has(b.id)) slot.balls.set(b.id, makeBall(slot, b));
    for (const bm of slot.balls.values()) bm.mesh.visible = !world.lifted;
  }
  const m = slot.model;
  for (const b of world.bodies.values()) {
    const bm = slot.balls.get(b.id);
    if (!bm) continue;
    tmpV.set(b.x - m.topW / 2, b.z, b.y - m.topD / 2);
    const d = tmpV.clone().sub(bm.last);
    if (d.lengthSq() < 1e-6) continue;
    moved = true;
    // Roll: turn about the horizontal axis across the motion, by distance / radius.
    const horiz = Math.hypot(d.x, d.z);
    if (horiz > 1e-4) {
      const axis = new THREE.Vector3().crossVectors(up, d.setY(0)).normalize();
      tmpQ.setFromAxisAngle(axis, horiz / b.r);
      bm.mesh.quaternion.premultiply(tmpQ);
    }
    bm.mesh.position.copy(tmpV);
    bm.last.copy(tmpV);
  }
  return moved;
}

function makeBall(slot: Slot, b: Body): BallMesh {
  const m = slot.model;
  const mesh = new THREE.Mesh(ballGeometry(b.ball), b.tint ? noteMaterial(b.tint) : ballMaterial(b.ball.seed));
  mesh.name = b.id;
  mesh.scale.setScalar(b.r);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const s = b.ball.seed;
  mesh.rotation.set(((s % 628) / 100) * 1.0, (((s >> 8) % 628) / 100) * 1.0, (((s >> 16) % 628) / 100) * 1.0);
  const pos = new THREE.Vector3(b.x - m.topW / 2, b.z, b.y - m.topD / 2);
  mesh.position.copy(pos);
  slot.scene.add(mesh);
  return { mesh, last: pos.clone() };
}

/** How much a bin glows: targeted > hovered > suggested. The closet: a bin held over it, or hovered. */
function lookOf(slot: Slot): { glow: number; sig: string } {
  const host = slot.el.closest<HTMLElement>('.bin, .can, .bin-closet');
  if (!host) return { glow: 0, sig: '' };
  const c = host.classList;
  if (c.contains('bin-closet')) {
    const glow = c.contains('receiving') ? 1 : c.contains('emptied') ? 0 : host.matches(':hover') ? 0.6 : 0;
    return { glow, sig: '' };
  }
  const targeted = c.contains('targeted');
  const hover = host.matches(':hover');
  const suggested = !!host.closest('.suggested');
  const glow = targeted ? 1 : hover ? 0.35 : suggested ? 0.55 : 0;
  return { glow, sig: `${targeted}${hover}${suggested}` };
}

function wake() {
  if (raf || !slots.size) return;
  last = performance.now();
  raf = requestAnimationFrame(frame);
}

function frame(now: number) {
  raf = 0;
  if (!slots.size) return;
  // The piles get the real frame time (pile.ts cuts it into fixed steps and drops long stalls);
  // the glow eases with a clamped one.
  const frameDt = Math.max(0, (now - last) / 1000);
  const dt = Math.min(1 / 30, frameDt);
  last = now;
  const eyeMoved = updateEye();
  let full = forced || eyeMoved;
  forced = false;
  // The boards the bins are clipped to: if one moved or grew, draw everything again.
  const clipEls = new Set<Element>();
  for (const slot of slots) {
    if (slot.clipEl === undefined) slot.clipEl = slot.el.closest('.board') ?? slot.el.closest('.board-area');
    if (slot.clipEl) clipEls.add(slot.clipEl);
  }
  let bsig = '';
  for (const el of clipEls) {
    const b = el.getBoundingClientRect();
    bsig += `${b.left.toFixed(1)},${b.top.toFixed(1)},${b.width.toFixed(1)};`;
  }
  if (bsig !== boardSig) {
    boardSig = bsig;
    full = true;
  }

  for (const slot of slots) {
    const r = slotRect(slot);
    const sig = `${r.left.toFixed(1)},${r.top.toFixed(1)},${r.width.toFixed(1)},${r.height.toFixed(1)}`;
    if (sig !== slot.seen) {
      slot.seen = sig;
      slot.rect = r;
      slot.dirty = true;
    }
    if (slot.dirty || full) aim(slot, r);
    const look = lookOf(slot);
    if (Math.abs(look.glow - slot.glow) > 0.01) {
      slot.glow += (look.glow - slot.glow) * Math.min(1, dt * 14);
      if (Math.abs(look.glow - slot.glow) <= 0.01) slot.glow = look.glow;
      slot.parts.setGlow(slot.glow);
      slot.dirty = true;
      // The closet's spare tote moves when it glows.
      if (slot.model.shape === 'closet') slot.shadowDirty = true;
    }
    const world = getWorld(slot.key);
    if (world && slot.live && step(world, frameDt)) slot.dirty = true;
    if (syncBalls(slot)) {
      slot.shadowDirty = true;
      slot.dirty = true;
    }
  }

  if (renderer && canvas) {
    let n = 0;
    for (const s of slots) if (s.dirty) n++;
    // Most of the board changed (a month slide, a resize): one clear and draw is cheaper.
    if (n > slots.size / 2) full = true;
    if (full || n) draw(renderer, canvas, full);
    for (const s of slots) s.dirty = false;
  } else if (full) {
    // Nothing to draw on yet: draw everything once there is.
    forced = true;
  }
  raf = requestAnimationFrame(frame);
}

/** The canvas area a slot draws in (canvas pixels): its view, clipped to the board's sides and the canvas. */
function clipOf(slot: Slot, cr: Rect, boards: Map<Element, DOMRect>): Rect | null {
  const t = slot.rect;
  if (!t.width) return null;
  const v = viewRect(t);
  // Clip to the board's sides, so a month sliding out doesn't draw over its neighbours.
  // Not its bottom: the tub hangs below its HTML slot, and the bottom row's slots end at
  // the board's edge, which would cut their tubs off flat.
  if (slot.clipEl === undefined) slot.clipEl = slot.el.closest('.board') ?? slot.el.closest('.board-area');
  let x0 = v.left, y0 = v.top, x1 = v.left + v.width, y1 = v.top + v.height;
  const clipEl = slot.clipEl;
  // Not a bin being carried: it may be lifted off the floor, up to the closet in the wall.
  if (clipEl && slot.model.shape === 'box' && !slot.el.closest('.moving')) {
    let b = boards.get(clipEl);
    if (!b) boards.set(clipEl, (b = clipEl.getBoundingClientRect()));
    x0 = Math.max(x0, b.left);
    y0 = Math.max(y0, b.top - t.width * 0.4);
    x1 = Math.min(x1, b.right);
  }
  x0 = Math.max(x0, cr.left);
  y0 = Math.max(y0, cr.top);
  x1 = Math.min(x1, cr.left + cr.width);
  y1 = Math.min(y1, cr.top + cr.height);
  if (x1 <= x0 || y1 <= y0) return null;
  return { left: x0 - cr.left, top: y0 - cr.top, width: x1 - x0, height: y1 - y0 };
}

function overlap(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.left, b.left);
  const y0 = Math.max(a.top, b.top);
  const x1 = Math.min(a.left + a.width, b.left + b.width);
  const y1 = Math.min(a.top + a.height, b.top + b.height);
  return x1 > x0 && y1 > y0 ? { left: x0, top: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/**
 * Draw the bins. `full` clears and draws the whole canvas; otherwise each changed bin's area
 * (where it is now and where it was) is cleared and every bin reaching into it drawn again there.
 */
function draw(r: THREE.WebGLRenderer, c: HTMLCanvasElement, full: boolean) {
  const cr = canvasRect();
  const W = cr.width;
  const H = cr.height;
  const size = r.getSize(new THREE.Vector2());
  if (Math.abs(size.x - W) > 0.5 || Math.abs(size.y - H) > 0.5) {
    r.setSize(W, H, false);
    for (const s of slots) s.shadowDirty = true;
    full = true;
  }
  void c;
  const boards = new Map<Element, DOMRect>();
  const clips = new Map<Slot, Rect | null>();
  for (const s of slots) clips.set(s, clipOf(s, cr, boards));

  const areas: Rect[] = [];
  if (full) areas.push({ left: 0, top: 0, width: W, height: H });
  else
    for (const s of slots) {
      if (!s.dirty) continue;
      const now = clips.get(s);
      if (now) areas.push(now);
      if (s.drawn && (!now || s.drawn.left !== now.left || s.drawn.top !== now.top || s.drawn.width !== now.width || s.drawn.height !== now.height)) areas.push(s.drawn);
    }
  for (const s of slots) s.drawn = clips.get(s) ?? null;

  r.setViewport(0, 0, W, H);
  r.setScissorTest(true);
  r.setClearColor(0x000000, 0);
  for (const area of areas) {
    r.setScissor(area.left, H - area.top - area.height, area.width, area.height);
    r.clear();
    for (const slot of slots) {
      const clip = clips.get(slot);
      const part = clip && overlap(clip, area);
      if (!part) continue;
      r.setScissor(part.left, H - part.top - part.height, part.width, part.height);
      r.clearDepth();
      r.shadowMap.needsUpdate = slot.shadowDirty;
      slot.shadowDirty = false;
      r.render(slot.scene, slot.camera);
    }
  }
  r.setScissorTest(false);
}
