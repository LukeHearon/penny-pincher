import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { getWorld, liveKeys, step, views, type Body, type View } from '../pile';
import { aimCamera, makeCamera, viewRect, type Model, type Rect } from './view';
import { ballGeometry, ballMaterial, noteMaterial, buildCan, buildTote, type BinParts } from './models';
import { landingAt } from '../fx';

/**
 * The 3D bins. One WebGL canvas lies behind the board; every bin (a "slot") has its own small
 * scene and camera, drawn into the part of the canvas over its HTML box. The HTML box stays
 * the hit target and carries the text, so layout, zoom, hover and month slides all keep working:
 * the scene just follows where the boxes are.
 *
 * Drawing happens only when something changed: a box moved, a ball moved, a bin's look changed.
 * Otherwise each frame costs a few getBoundingClientRect calls.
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
  glow: number;
  lid: number;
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

function makeRenderer(c: HTMLCanvasElement) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas: c, alpha: true, antialias: true, powerPreference: 'low-power' });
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
  const parts = model.shape === 'round' ? buildCan(model) : buildTote(model);
  scene.add(parts.group);
  // Light from the upper left, a little in front, like the rest of the UI.
  const light = new THREE.DirectionalLight('#fff3e2', 2.3);
  light.position.set(-140, 300, 170);
  light.castShadow = true;
  const size = Math.max(model.topW, model.topD, model.rim) * 1.1;
  Object.assign(light.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 50, far: 900 });
  light.shadow.mapSize.set(512, 512);
  light.shadow.bias = -0.0008;
  light.shadow.normalBias = 0.6;
  light.shadow.radius = 4;
  // Warm room light, with the oak floor bouncing a little brown light up into the bins.
  scene.add(light, new THREE.HemisphereLight('#fff1dc', '#5a3a22', 0.65));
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
  const built = reused ?? { ...buildScene(o.model), camera: makeCamera(o.model) };
  built.parts.setColor(o.color);
  const slot: Slot = {
    ...o,
    ...built,
    live: false,
    balls: new Map(),
    seen: '',
    rev: -1,
    rect: { left: 0, top: 0, width: 0, height: 0 },
    glow: 0,
    lid: 0,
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
  if (prewarmQueued || typeof requestIdleCallback === 'undefined') return;
  prewarmQueued = true;
  const work = (deadline: IdleDeadline) => {
    prewarmQueued = false;
    const want = new Map<Model, number>();
    for (const s of slots) want.set(s.model, (want.get(s.model) ?? 0) + 1);
    for (const [model, n] of want) {
      let list = pool.get(model);
      if (!list) pool.set(model, (list = []));
      while (list.length < Math.min(n, POOL_MAX)) {
        if (deadline.timeRemaining() < 4) return schedulePrewarm();
        list.push({ ...buildScene(model), camera: makeCamera(model) });
      }
    }
  };
  requestIdleCallback(work, { timeout: 2000 });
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
  if (slot.parts.lid) slot.parts.lid.rotation.x = 0;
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
  forced = true;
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

function viewOf(slot: Slot): View {
  const m = slot.model;
  const aim = () => {
    const r = slotRect(slot);
    aimCamera(slot.camera, m, r);
    return viewRect(r);
  };
  return {
    toScreen(x, y, z) {
      const v = aim();
      const p = tmpV.set(x - m.topW / 2, z, y - m.topD / 2).project(slot.camera);
      const sx = v.left + ((p.x + 1) / 2) * v.width;
      const sy = v.top + ((1 - p.y) / 2) * v.height;
      // Screen size of one unit across, at this depth.
      const q = new THREE.Vector3(x - m.topW / 2 + 1, z, y - m.topD / 2).project(slot.camera);
      const scale = Math.abs(((q.x - p.x) / 2) * v.width);
      return { x: sx, y: sy, scale };
    },
    fromScreen(sx, sy, z) {
      const v = aim();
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

/** How much a bin glows: targeted > hovered > suggested. */
function lookOf(slot: Slot): { glow: number; lid: number; sig: string } {
  const host = slot.el.closest<HTMLElement>('.bin, .can');
  if (!host) return { glow: 0, lid: 0, sig: '' };
  const c = host.classList;
  const targeted = c.contains('targeted');
  const hover = host.matches(':hover');
  const suggested = !!host.closest('.suggested');
  const glow = targeted ? 1 : hover ? 0.35 : suggested ? 0.55 : 0;
  // Lid: shut at rest (so the can takes no more room than a bin). It lifts a little under the
  // pointer and swings open while you drag or while a card is on its way (and as it drops in).
  const incoming = (landingAt.get(slot.binId) ?? 0) > performance.now() - 350;
  const lid = targeted ? 2.05 : c.contains('awake') || incoming ? 1.9 : hover ? 0.45 : 0;
  return { glow, lid, sig: `${targeted}${hover}${suggested}` };
}

function wake() {
  if (raf || !slots.size) return;
  last = performance.now();
  raf = requestAnimationFrame(frame);
}

function frame(now: number) {
  raf = 0;
  if (!slots.size) return;
  const dt = Math.min(1 / 30, (now - last) / 1000);
  last = now;
  let dirty = forced;
  forced = false;

  for (const slot of slots) {
    const r = slotRect(slot);
    const sig = `${r.left.toFixed(1)},${r.top.toFixed(1)},${r.width.toFixed(1)},${r.height.toFixed(1)}`;
    if (sig !== slot.seen) {
      slot.seen = sig;
      slot.rect = r;
      dirty = true;
    }
    const look = lookOf(slot);
    if (Math.abs(look.glow - slot.glow) > 0.01) {
      slot.glow += (look.glow - slot.glow) * Math.min(1, dt * 14);
      if (Math.abs(look.glow - slot.glow) <= 0.01) slot.glow = look.glow;
      slot.parts.setGlow(slot.glow);
      dirty = true;
    }
    if (slot.parts.lid && Math.abs(look.lid - slot.lid) > 0.002) {
      slot.lid += (look.lid - slot.lid) * Math.min(1, dt * 12);
      if (Math.abs(look.lid - slot.lid) <= 0.002) slot.lid = look.lid;
      slot.shadowDirty = true;
      dirty = true;
    }
    if (slot.parts.lid) slot.parts.lid.rotation.x = -slot.lid;
    const world = getWorld(slot.key);
    if (world && slot.live && step(world, dt)) dirty = true;
    if (syncBalls(slot)) {
      slot.shadowDirty = true;
      dirty = true;
    }
  }

  if (dirty && renderer && canvas) draw(renderer, canvas);
  raf = requestAnimationFrame(frame);
}

function draw(r: THREE.WebGLRenderer, c: HTMLCanvasElement) {
  const cr = c.getBoundingClientRect();
  const W = cr.width;
  const H = cr.height;
  const size = r.getSize(new THREE.Vector2());
  if (Math.abs(size.x - W) > 0.5 || Math.abs(size.y - H) > 0.5) {
    r.setSize(W, H, false);
    for (const s of slots) s.shadowDirty = true;
  }
  r.setScissorTest(false);
  r.setClearColor(0x000000, 0);
  r.clear();
  r.setScissorTest(true);
  for (const slot of slots) {
    const t = slot.rect;
    if (!t.width) continue;
    const v = viewRect(t);
    // Clip to the board's sides, so a month sliding out doesn't draw over its neighbours.
    // Not its bottom: the tub hangs below its HTML slot, and the bottom row's slots end at
    // the board's edge, which would cut their tubs off flat.
    const clipEl = slot.el.closest('.board') ?? slot.el.closest('.board-area');
    let x0 = v.left, y0 = v.top, x1 = v.left + v.width, y1 = v.top + v.height;
    if (clipEl && slot.model.shape === 'box') {
      const b = clipEl.getBoundingClientRect();
      x0 = Math.max(x0, b.left);
      y0 = Math.max(y0, b.top - t.width * 0.4);
      x1 = Math.min(x1, b.right);
    }
    x0 = Math.max(x0, cr.left);
    y0 = Math.max(y0, cr.top);
    x1 = Math.min(x1, cr.right);
    y1 = Math.min(y1, cr.bottom);
    if (x1 <= x0 || y1 <= y0) continue;
    aimCamera(slot.camera, slot.model, t);
    r.setViewport(v.left - cr.left, H - (v.top - cr.top) - v.height, v.width, v.height);
    r.setScissor(x0 - cr.left, H - (y1 - cr.top), x1 - x0, y1 - y0);
    r.clearDepth();
    r.shadowMap.needsUpdate = slot.shadowDirty;
    slot.shadowDirty = false;
    r.render(slot.scene, slot.camera);
  }
  r.setScissorTest(false);
}
