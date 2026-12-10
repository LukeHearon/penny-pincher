import { describe, expect, test } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { aimCamera, aimShared, CAN, eyeLens, fitOf, makeCamera, TOTE, viewRect } from '../src/scene/view';

describe('3D bin camera fit', () => {
  for (const [name, m, w] of [
    ['tote', TOTE, 160],
    ['can', CAN, 140],
  ] as const) {
    test(`${name}: the bin's outline lands inside its slot`, () => {
      const f = fitOf(m);
      const slot = { left: 100, top: 200, width: w, height: w / f.aspect };
      const cam: PerspectiveCamera = makeCamera(m);
      aimCamera(cam, m, slot);
      const v = viewRect(slot);
      const toScreen = (p: Vector3) => {
        const n = p.clone().project(cam);
        return { x: v.left + ((n.x + 1) / 2) * v.width, y: v.top + ((1 - n.y) / 2) * v.height };
      };
      const R = m.topW / 2 + m.wall + m.lip;
      const backTop = toScreen(new Vector3(0, m.rim, -(m.shape === 'round' ? R : m.topD / 2 + m.wall + m.lip)));
      const frontBottom = toScreen(new Vector3(0, 0, (m.shape === 'round' ? m.floorW : m.floorD) / 2 + m.wall));
      expect(backTop.y).toBeGreaterThanOrEqual(slot.top - 1);
      expect(frontBottom.y).toBeLessThanOrEqual(slot.top + slot.height + 1);
      expect(frontBottom.y).toBeGreaterThan(slot.top + slot.height - 3);
      // The front face is a visible band near the bottom (room for the meter strip).
      expect(f.face.bottom - f.face.top).toBeGreaterThan(0.05);
    });
  }
});

describe('shared eye', () => {
  const eye = { x: 700, y: 450, w: 1400, h: 900 };
  for (const [name, m, w] of [
    ['tote', TOTE, 160],
    ['can', CAN, 140],
  ] as const) {
    for (const [where, left, top] of [
      ['middle', 620, 380],
      ['top left', 80, 60],
      ['bottom right', 1150, 700],
    ] as const) {
      test(`${name} at the ${where}: fills its slot's width and stands on its bottom`, () => {
        const f = fitOf(m);
        const slot = { left, top, width: w, height: w / f.aspect };
        const cam = new PerspectiveCamera();
        eyeLens(cam, eye);
        const face = aimShared(cam, m, slot, eye);
        const pts: Vector3[] = [];
        const R = m.topW / 2 + m.wall + m.lip;
        const D = (m.shape === 'round' ? m.topW : m.topD) / 2 + m.wall + m.lip;
        if (m.shape === 'round') for (let i = 0; i < 64; i++) pts.push(new Vector3(Math.cos((i / 32) * Math.PI) * R, m.rim, Math.sin((i / 32) * Math.PI) * R));
        else for (const sx of [-1, 1]) for (const sz of [-1, 1]) pts.push(new Vector3(sx * R, m.rim, sz * D));
        const xs = pts.map((p) => ((p.clone().project(cam).x + 1) / 2) * eye.w);
        const front = new Vector3(0, 0, (m.shape === 'round' ? m.floorW : m.floorD) / 2 + m.wall).project(cam);
        const fy = ((1 - front.y) / 2) * eye.h;
        expect(Math.min(...xs)).toBeGreaterThan(left - 2);
        expect(Math.max(...xs)).toBeLessThan(left + w + 2);
        expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - (left + w / 2))).toBeLessThan(w * 0.1);
        expect(fy).toBeLessThan(top + slot.height + 2);
        expect(fy).toBeGreaterThan(top + slot.height * 0.85);
        expect(face.bottom - face.top).toBeGreaterThan(0.05);
      });
    }
  }

  test('one eye: a bin left of the middle is seen from its right', () => {
    const m = TOTE;
    const f = fitOf(m);
    const cam = new PerspectiveCamera();
    eyeLens(cam, eye);
    aimShared(cam, m, { left: 80, top: 380, width: 160, height: 160 / f.aspect }, eye);
    // The camera sits to the bin's right.
    expect(cam.position.x).toBeGreaterThan(0);
  });
});
