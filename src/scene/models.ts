import * as THREE from 'three';
import { COLS, ROWS, type Ball } from '../lib/crumple';
import { genericTexture } from '../lib/receiptTexture';
import type { Model } from './view';
import { noteTexture } from '../lib/notes';

/**
 * The 3D models: plastic totes, the metal garbage can, and crumpled paper balls.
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
  /** The can's lid, opened by an angle in radians (cans only). */
  lid?: THREE.Object3D;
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

export function buildCan(m: Model): BinParts {
  const group = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: '#a19eb0', metalness: 0.85, roughness: 0.34, side: THREE.DoubleSide });
  const inside = new THREE.MeshStandardMaterial({ color: '#2b2935', metalness: 0.6, roughness: 0.6, side: THREE.DoubleSide });
  const R = m.topW / 2;
  const r = m.floorW / 2;
  // Corrugated sides: the radius ripples around the can.
  const ribs = (i: number) => 1 + 0.022 * Math.max(0, Math.cos((i / 56) * Math.PI * 2 * 14)) ** 2;
  const outer = new THREE.Mesh(loft(circle(r + m.wall), circle(R + m.wall), m.rim, ribs), metal);
  outer.castShadow = true;
  const inner = new THREE.Mesh(loft(circle(r), circle(R), m.rim), inside);
  inner.receiveShadow = true;
  const floor = new THREE.Mesh(flat(circle(r), 0.4), inside);
  floor.receiveShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R + m.wall * 0.6, 3.2, 10, 72), metal);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = m.rim;
  rim.castShadow = true;
  const band = new THREE.Mesh(new THREE.TorusGeometry(r + m.wall + 0.5, 2.4, 8, 64), metal);
  band.rotation.x = Math.PI / 2;
  band.position.y = 3;
  for (const y of [0.36, 0.72]) {
    const b = new THREE.Mesh(new THREE.TorusGeometry(r + (R - r) * y + m.wall + 1.6, 1.4, 6, 64), metal);
    b.rotation.x = Math.PI / 2;
    b.position.y = m.rim * y;
    group.add(b);
  }
  group.add(outer, inner, floor, rim, band);

  // Lid, hinged at the back of the rim.
  const lid = new THREE.Group();
  lid.position.set(0, m.rim + 1, -(R + m.wall));
  const LR = R + m.wall + 4;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(LR, LR, 3, 72), metal);
  disc.position.set(0, 1.5, LR - 4);
  disc.castShadow = true;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(LR * 0.92, 48, 12, 0, Math.PI * 2, 0, Math.PI * 0.18), metal);
  dome.scale.set(1, 0.9, 1);
  dome.position.set(0, 3 - LR * 0.92 * 0.9 * Math.cos(Math.PI * 0.18), LR - 4);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(10, 2, 8, 24, Math.PI), new THREE.MeshStandardMaterial({ color: '#3a3846', metalness: 0.7, roughness: 0.4 }));
  handle.position.set(0, 3 + LR * 0.92 * 0.9 * (1 - Math.cos(Math.PI * 0.18)) + 0.5, LR - 4);
  // The underside (what you see of a propped-open lid): a rolled edge and a darker pressed centre.
  const edge = new THREE.Mesh(new THREE.TorusGeometry(LR - 1, 2.2, 8, 72), metal);
  edge.rotation.x = Math.PI / 2;
  edge.position.set(0, 0.2, LR - 4);
  const under = new THREE.Mesh(
    new THREE.CircleGeometry(LR * 0.78, 64),
    new THREE.MeshStandardMaterial({ color: '#55525f', metalness: 0.75, roughness: 0.45 }),
  );
  under.rotation.x = Math.PI / 2;
  under.position.set(0, -0.15, LR - 4);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(LR * 0.78, 1.1, 6, 64), metal);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, -0.2, LR - 4);
  lid.add(disc, dome, handle, edge, under, ring);
  group.add(lid);

  return {
    group,
    lid,
    setColor() {},
    setGlow(k) {
      metal.emissive.set('#ffffff').multiplyScalar(k * 0.08);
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
