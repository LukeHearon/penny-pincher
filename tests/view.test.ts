import { describe, expect, test } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { aimCamera, CAN, fitOf, makeCamera, TOTE, viewRect } from '../src/scene/view';

describe('3D bin camera fit', () => {
  for (const [name, m, w] of [
    ['tote', TOTE, 160],
    ['can', CAN, 132],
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
