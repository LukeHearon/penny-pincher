import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { binEls, emitCatch, flightDuration, removeFlight, useFlights, type Flight } from '../fx';
import { money } from '../lib/money';

/** Overlay where thrown cards fly into their bins. */
export function FlightLayer() {
  const flights = useFlights((s) => s.flights);
  return (
    <div className="flight-layer" aria-hidden>
      {flights.map((f) => (
        <FlyingCard key={f.id} f={f} />
      ))}
    </div>
  );
}

const quad = (a: number, c: number, b: number, t: number) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;

function FlyingCard({ f }: { f: Flight }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current!;
    const target = binEls.get(f.binId);
    if (!target) {
      removeFlight(f.id);
      emitCatch(f.binId, f.amount);
      return;
    }
    const dur = flightDuration(f.from, f.binId);
    const tr = target.getBoundingClientRect();
    const p0 = { x: f.from.x + f.from.w / 2, y: f.from.y + f.from.h / 2 };
    const end = { x: tr.left + tr.width / 2, y: tr.top + tr.height / 2 };
    const vlen = Math.hypot(f.vel.x, f.vel.y) || 1;
    const ux = f.vel.x / vlen;
    const uy = f.vel.y / vlen;
    const dist = Math.hypot(end.x - p0.x, end.y - p0.y);
    // Control point leans toward the direction the card was actually thrown.
    const lean = Math.min(1, vlen / 2500) * dist * 0.35;
    const ctrl = { x: (p0.x + end.x) / 2 + ux * lean, y: (p0.y + end.y) / 2 + uy * lean - dist * 0.12 };
    const spin = Math.max(-28, Math.min(28, f.vel.x / 60));
    const endScale = Math.max(0.16, Math.min(0.5, (tr.height * 0.6) / f.from.h));
    const start = performance.now() + f.delay;
    let raf = 0;
    let done = false;

    const frame = (now: number) => {
      const t = now - start;
      if (t < 0) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const k = Math.min(1, t / dur);
      const p = 1 - (1 - k) ** 2.2;
      const x = quad(p0.x, ctrl.x, end.x, p);
      const y = quad(p0.y, ctrl.y, end.y, p);
      const s = 1 + (endScale - 1) * p;
      el.style.opacity = k < 0.72 ? '1' : String(1 - (k - 0.72) / 0.28);
      el.style.transform = `translate(${x - f.from.w / 2}px, ${y - f.from.h / 2}px) rotate(${spin * (1 - p * 0.6)}deg) scale(${s})`;
      if (k >= 1) {
        done = true;
        emitCatch(f.binId, f.amount);
        removeFlight(f.id);
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      if (!done) emitCatch(f.binId, f.amount);
    };
  }, [f]);

  return (
    <div
      ref={ref}
      className="flying-card"
      style={
        {
          width: f.from.w,
          height: f.from.h,
          transform: `translate(${f.from.x}px, ${f.from.y}px)`,
          opacity: f.delay ? 0 : 1,
          '--c': f.color,
        } as CSSProperties
      }
    >
      <div className="fc-title">{f.title}</div>
      <div className="fc-amt">{money(f.amount)}</div>
    </div>
  );
}
