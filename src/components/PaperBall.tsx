import { memo, useLayoutEffect, useRef } from 'react';
import type { Ball } from '../lib/crumple';
import { ballSprite } from '../paper';

/** A crumpled receipt ball (sport mode), drawn from the same mesh as everything else. */
export const PaperBall = memo(function PaperBall({ ball, size, tint }: { ball: Ball; size: number; tint?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const sprite = ballSprite(ball, size / 2.4, dpr, tint);
    c.width = sprite.width;
    c.height = sprite.height;
    c.getContext('2d')!.drawImage(sprite, 0, 0);
  }, [ball, size, tint]);
  return <canvas ref={ref} className="paper-ball" style={{ width: size, height: size }} aria-hidden />;
});
