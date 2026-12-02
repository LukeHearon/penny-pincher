import { useEffect, useRef } from 'react';
import { attachCanvas } from '../scene/renderer';

/** The WebGL canvas the 3D bins are drawn on. It lies behind the board's HTML. */
export function SceneLayer() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    attachCanvas(ref.current);
    return () => attachCanvas(null);
  }, []);
  return <canvas ref={ref} className="scene-layer" aria-hidden />;
}
