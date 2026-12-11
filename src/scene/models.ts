import * as THREE from 'three';
import { COLS, ROWS, type Ball } from '../lib/crumple';
import { genericTexture } from '../lib/receiptTexture';
import type { Model } from './view';
import { noteTexture } from '../lib/notes';

/**
 * The 3D models: plastic totes, the mesh wastebasket, and crumpled paper balls.
 * Built once per bin; materials take the bin's colour.
 */

const DARK = new THREE.Color('#121019');

/**
 * The bin's category colour as dyed plastic. The UI's colours are light and bright for a dark
 * screen; real totes are a deeper, slightly richer shade of the same hue.
 */
export function plasticColor(color: string, out = new THREE.Color()): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  out.set(color).getHSL(hsl);
  const l = Math.min(hsl.l, 0.2 + hsl.l * 0.3);
  const s = hsl.s < 0.12 ? hsl.s : Math.min(0.9, hsl.s * 1.05);
  return out.setHSL(hsl.h, s, l);
}

function sheenOf(m: THREE.MeshPhysicalMaterial, base: THREE.Color) {
  m.sheenColor.copy(base).lerp(new THREE.Color('#ffffff'), 0.6);
}

/** Points around a rounded rectangle in the XZ plane, starting at the back left. */
function roundRect(w: number, d: number, r: number, seg = 6): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const hw = w / 2;
  const hd = d / 2;
  r = Math.min(r, hw, hd);
  const corners: [number, number, number][] = [
    [hw - r, hd - r, 0],
    [-hw + r, hd - r, Math.PI / 2],
    [-hw + r, -hd + r, Math.PI],
    [hw - r, -hd + r, (3 * Math.PI) / 2],
  ];
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cz + Math.sin(a) * r));
    }
  }
  return pts;
}

function circle(r: number, n = 56): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  return pts;
}

/** A sloped wall between a ring at the bottom and a ring at the top (same point count). */
function loft(bottom: THREE.Vector2[], top: THREE.Vector2[], h: number, bump?: (i: number) => number): THREE.BufferGeometry {
  const n = bottom.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const s = bump ? bump(k) : 1;
    pos.push(bottom[k].x * s, 0, bottom[k].y * s, top[k].x * s, h, top[k].y * s);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A flat shape lying in the XZ plane at height y. */
function flat(pts: THREE.Vector2[], y: number, holes: THREE.Vector2[][] = []): THREE.BufferGeometry {
  // Shape points are (x, z); lay the shape down with x → X and y → Z.
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.y)));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p.x, -p.y))));
  const g = new THREE.ShapeGeometry(shape, 8);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

/** The rolled rim: a ring with rounded edges lying on top of the walls. */
function rimRing(outer: THREE.Vector2[], inner: THREE.Vector2[], y: number, thick: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outer.map((p) => new THREE.Vector2(p.x, -p.y)));
  shape.holes.push(new THREE.Path(inner.map((p) => new THREE.Vector2(p.x, -p.y))));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thick,
    bevelEnabled: true,
    bevelThickness: thick * 0.6,
    bevelSize: thick * 0.55,
    bevelSegments: 3,
    curveSegments: 4,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y - thick, 0);
  return g;
}

export interface BinParts {
  group: THREE.Group;
  /** Materials that take the bin's colour. */
  setColor(color: string): void;
  /** Glow for hover / target / suggestion, 0..1. */
  setGlow(k: number): void;
}

export function buildTote(m: Model): BinParts {
  const group = new THREE.Group();
  // Moulded polypropylene: one colour throughout, a soft satin sheen, glossier on the rolled rim.
  const plastic = { roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.4, sheen: 0.12, sheenRoughness: 0.6 };
  const rimMat = new THREE.MeshPhysicalMaterial({ ...plastic, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.25 });
  const outMat = new THREE.MeshPhysicalMaterial({ ...plastic, side: THREE.DoubleSide });
  const inMat = new THREE.MeshPhysicalMaterial({ ...plastic, roughness: 0.55, side: THREE.DoubleSide });
  const floorMat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
  const panelMat = new THREE.MeshStandardMaterial({ roughness: 0.8 });

  const R = 12;
  const inTop = roundRect(m.topW, m.topD, R);
  const inBot = roundRect(m.floorW, m.floorD, R * 0.8);
  const outTop = roundRect(m.topW + m.wall * 2, m.topD + m.wall * 2, R + m.wall);
  const outBot = roundRect(m.floorW + m.wall * 2, m.floorD + m.wall * 2, R * 0.8 + m.wall);

  const inner = new THREE.Mesh(loft(inBot, inTop, m.rim), inMat);
  inner.receiveShadow = true;
  const outer = new THREE.Mesh(loft(outBot, outTop, m.rim), outMat);
  outer.castShadow = true;
  const floor = new THREE.Mesh(flat(inBot, 0.3), floorMat);
  floor.receiveShadow = true;
  const panel = new THREE.Mesh(flat(roundRect(m.floorW - 22, m.floorD - 22, 7), 0.6), panelMat);
  panel.receiveShadow = true;
  const rimOuter = roundRect(m.topW + (m.wall + m.lip) * 2, m.topD + (m.wall + m.lip) * 2, R + m.wall + m.lip);
  const rim = new THREE.Mesh(rimRing(rimOuter, roundRect(m.topW + 1, m.topD + 1, R), m.rim + 1.5, 2.5), rimMat);
  rim.castShadow = true;
  rim.receiveShadow = true;
  group.add(inner, outer, floor, panel, rim);

  // Ribs moulded into the front and sides of the outside.
  const ribGeo = new THREE.BoxGeometry(2.2, 1, 1.6);
  const slope = Math.atan2((m.topD - m.floorD) / 2, m.rim);
  const ribs = new THREE.InstancedMesh(ribGeo, outMat, 9 + 6);
  const tmp = new THREE.Object3D();
  let n = 0;
  for (let i = 0; i < 9; i++) {
    const x = (i / 8 - 0.5) * (m.floorW - 28);
    tmp.position.set(x, m.rim * 0.45, (m.topD + m.floorD) / 4 + m.wall + 0.6);
    tmp.rotation.set(slope, 0, 0);
    tmp.scale.set(1, m.rim * 0.82, 1);
    tmp.updateMatrix();
    ribs.setMatrixAt(n++, tmp.matrix);
  }
  const sideSlope = Math.atan2((m.topW - m.floorW) / 2, m.rim);
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = (i / 2 - 0.5) * (m.floorD - 30);
      tmp.position.set(sx * ((m.topW + m.floorW) / 4 + m.wall + 0.6), m.rim * 0.45, z);
      tmp.rotation.set(0, 0, -sx * sideSlope);
      tmp.scale.set(1, m.rim * 0.82, 1);
      tmp.updateMatrix();
      ribs.setMatrixAt(n++, tmp.matrix);
    }
  }
  ribs.castShadow = true;
  group.add(ribs);

  // Handle slots in the rim at the short ends.
  const slotMat = new THREE.MeshStandardMaterial({ color: '#07060b', roughness: 0.9 });
  for (const sx of [-1, 1]) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(m.lip * 0.9, 1, m.topD * 0.32), slotMat);
    s.position.set(sx * (m.topW / 2 + m.wall + m.lip * 0.45), m.rim + 2.6, 0);
    group.add(s);
  }

  const base = new THREE.Color();
  return {
    group,
    setColor(color) {
      plasticColor(color, base);
      rimMat.color.copy(base);
      outMat.color.copy(base);
      // The inside gets less light than the lighting alone shows (no ambient occlusion here).
      inMat.color.copy(base).lerp(DARK, 0.18);
      floorMat.color.copy(base).lerp(DARK, 0.32);
      panelMat.color.copy(base).lerp(DARK, 0.4);
      sheenOf(outMat, base);
      sheenOf(rimMat, base);
      sheenOf(inMat, base);
    },
    setGlow(k) {
      rimMat.emissive.copy(base).multiplyScalar(k * 0.4);
      inMat.emissive.copy(base).multiplyScalar(k * 0.1);
    },
  };
}

let meshTex: THREE.Texture | null = null;

/**
 * One cell of the wastebasket's steel mesh: a diamond made by two diagonal wires, white on
 * black (an alpha map: white is wire, black is a hole). It tiles in both directions.
 */
function meshTexture(): THREE.Texture {
  if (meshTex) return meshTex;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  g.strokeStyle = '#fff';
  g.lineWidth = S * 0.15;
  g.lineCap = 'butt';
  g.beginPath();
  // Each diagonal also drawn one tile to each side, so the wires meet across the tile's edges.
  for (const k of [-1, 0, 1]) {
    g.moveTo(k * S, 0);
    g.lineTo(k * S + S, S);
    g.moveTo(k * S + S, 0);
    g.lineTo(k * S, S);
  }
  g.stroke();
  meshTex = new THREE.CanvasTexture(c);
  meshTex.wrapS = meshTex.wrapT = THREE.RepeatWrapping;
  meshTex.anisotropy = 8;
  return meshTex;
}

/**
 * A mesh home-office wastebasket: a round, open-top basket of dark gunmetal steel mesh, wider at
 * the top, with a solid rolled rim and a solid band around the foot. The mesh is one see-through
 * wall (an alpha-mapped cone, drawn from both sides), so the paper balls inside show through it.
 */
export function buildCan(m: Model): BinParts {
  const group = new THREE.Group();
  const R = m.topW / 2;
  const r = m.floorW / 2;
  /** Radius of the wall's middle at height y. */
  const at = (y: number) => r + (R - r) * (y / m.rim) + m.wall / 2;
  const BAND = m.rim * 0.11;

  // Painted gunmetal steel: dark, metallic enough to pick up the room's light on the wires and rim.
  const steel = { color: '#3d3e46', metalness: 0.75, roughness: 0.42 };
  const tex = meshTexture().clone();
  // About 7 units a diamond around the middle, a little taller than wide.
  const around = 44;
  const cell = (Math.PI * 2 * at(m.rim / 2)) / around;
  tex.repeat.set(around, Math.round((m.rim - BAND) / (cell * 1.25)));
  tex.needsUpdate = true;
  const meshMat = new THREE.MeshStandardMaterial({
    ...steel,
    alphaMap: tex,
    // Smooth wire edges with the canvas's antialiasing; the small test drops the empty holes
    // (and makes the shadow show the mesh pattern).
    alphaToCoverage: true,
    alphaTest: 0.05,
    side: THREE.DoubleSide,
    shadowSide: THREE.DoubleSide,
  });
  const solid = new THREE.MeshStandardMaterial({ ...steel, side: THREE.DoubleSide });
  const rimMat = new THREE.MeshStandardMaterial({ ...steel, color: '#4a4b54', roughness: 0.3 });
  const floorMat = new THREE.MeshStandardMaterial({ color: '#1d1d23', metalness: 0.55, roughness: 0.6 });

  const wall = new THREE.Mesh(new THREE.CylinderGeometry(at(m.rim), at(BAND), m.rim - BAND, 88, 1, true), meshMat);
  wall.position.y = (m.rim + BAND) / 2;
  wall.castShadow = true;
  wall.receiveShadow = true;

  // The solid foot: a short band of sheet steel with a rolled edge on top, and the bottom inside.
  const band = new THREE.Mesh(new THREE.CylinderGeometry(at(BAND), at(0), BAND, 72, 1, true), solid);
  band.position.y = BAND / 2;
  band.castShadow = true;
  band.receiveShadow = true;
  const bandEdge = new THREE.Mesh(new THREE.TorusGeometry(at(BAND), 1.1, 6, 72), rimMat);
  bandEdge.rotation.x = Math.PI / 2;
  bandEdge.position.y = BAND;
  const floor = new THREE.Mesh(flat(circle(r + m.wall / 2), 0.4), floorMat);
  floor.receiveShadow = true;

  // The rolled rim: a solid steel tube around the top of the mesh.
  const rim = new THREE.Mesh(new THREE.TorusGeometry(at(m.rim), m.lip, 12, 88), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = m.rim;
  rim.castShadow = true;
  rim.receiveShadow = true;
  group.add(wall, band, bandEdge, floor, rim);

  return {
    group,
    setColor() {},
    setGlow(k) {
      for (const mat of [meshMat, solid, rimMat]) mat.emissive.set('#ffffff').multiplyScalar(k * 0.08);
    },
  };
}

// ---------------------------------------------------------------------------
// Paper balls
// ---------------------------------------------------------------------------

const ballGeos = new Map<number, THREE.BufferGeometry>();
const ballMats = new Map<number, THREE.Material>();

/** The crumpled sheet as a mesh of unit radius (the same shape the 2D drawing uses). */
export function ballGeometry(ball: Ball): THREE.BufferGeometry {
  const hit = ballGeos.get(ball.seed);
  if (hit) return hit;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const k = j * COLS + i;
      // crumple.ts has y pointing down the screen; three.js has it up.
      pos.push(ball.target[k * 3], -ball.target[k * 3 + 1], ball.target[k * 3 + 2]);
      uv.push(i / (COLS - 1), 1 - j / (ROWS - 1));
    }
  }
  for (let j = 0; j < ROWS - 1; j++) {
    for (let i = 0; i < COLS - 1; i++) {
      const k = j * COLS + i;
      idx.push(k, k + COLS + 1, k + 1, k, k + COLS, k + COLS + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (ballGeos.size > 4000) ballGeos.clear();
  ballGeos.set(ball.seed, g);
  return g;
}

const noteMats = new Map<string, THREE.Material>();

/** Sticky-note paper of one color, with a few scribbled lines (the same as its 2D sprite). */
export function noteMaterial(color: string): THREE.Material {
  let m = noteMats.get(color);
  if (!m) {
    const tex = new THREE.CanvasTexture(noteTexture(color, null));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, flatShading: true, side: THREE.DoubleSide });
    noteMats.set(color, m);
  }
  return m;
}

/** Paper with one of the generic receipt prints (the same four the 2D sprites use). */
export function ballMaterial(seed: number): THREE.Material {
  const i = seed % 4;
  let m = ballMats.get(i);
  if (!m) {
    const tex = new THREE.CanvasTexture(genericTexture(i));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, flatShading: true, side: THREE.DoubleSide });
    ballMats.set(i, m);
  }
  return m;
}
