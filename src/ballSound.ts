import { onHit } from './pile';
import { paperHit } from './lib/sound';

/**
 * Sounds for the paper balls in the bins: every hit the pile reports (pile.ts onHit) goes to
 * `paperHit`, which ignores slow ones (resting balls) and limits how many play at once.
 */

/** The amount a ball of radius r stands for (the inverse of pile.ts radiusFor), for its sound. */
export const centsFor = (r: number) => Math.max(0, 10 ** ((r - 7) / 2.6) - 1) * 100;

onHit((world, b, speed, surface) => {
  const surf = surface === 'ball' ? 'paper' : world.model.shape === 'round' ? 'can' : 'tote';
  paperHit(speed, centsFor(b.r), surf, Math.min(1, world.bodies.size / 30));
});
