import { useEffect, useLayoutEffect, useRef } from 'react';
import { inFlight, BALL, binEls, emitCatch, flightDuration, removeFlight, useFlights, type Flight } from '../fx';
import { planDrop } from '../pile';
import { addPaper, drawPapers, papers, removePaper, setPaperWake, tickPapers } from '../paper';
import { RH, RW } from '../lib/receiptTexture';

/** Overlay where thrown receipts crumple and fly into their bins. */
export function FlightLayer() {
  const flights = useFlights((s) => s.flights);
  return (
    <>
      <PaperCanvas />
      {flights.map((f) => (
        <FlyingCard key={f.id} f={f} />
      ))}
    </>
  );
}

/** One full-screen canvas for every sheet being dragged or thrown. Runs only while there are any. */
function PaperCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    let raf = 0;
    let running = false;
    let last = 0;
    let dpr = 1;
    const size = () => {
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(innerWidth * dpr);
      canvas.height = Math.round(innerHeight * dpr);
    };
    size();
    const frame = (now: number) => {
      const dt = Math.min(1 / 20, (now - last) / 1000);
      last = now;
      tickPapers(dt);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawPapers(g);
      if (papers.size) raf = requestAnimationFrame(frame);
      else running = false;
    };
    const wake = () => {
      if (running) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    setPaperWake(wake);
    if (papers.size) wake();
    window.addEventListener('resize', size);
    return () => {
      setPaperWake(null);
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', size);
    };
  }, []);
  return <canvas ref={ref} className="paper-layer" aria-hidden />;
}

const quad = (a: number, c: number, b: number, t: number) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;

/**
 * A throw: the sheet crumples (if it isn't a ball yet) while it arcs to a point above the bin,
 * then the bin's pile takes the ball over and lets it fall in.
 */
function FlyingCard({ f }: { f: Flight }) {
  useLayoutEffect(() => {
    const target = binEls.get(f.binId);
    const finish = () => {
      if (f.txnId) inFlight.delete(f.txnId);
      emitCatch(f.binId, f.amount, f.note);
    };
    if (!target) {
      removePaper(f.paper);
      removeFlight(f.id);
      finish();
      return;
    }
    // A thin row (dragged out of a bin's list) is a folded receipt: it starts half crumpled.
    const strip = f.from.h < 80;
    const rect = strip ? { x: f.from.x + f.from.w / 2 - RW / 2, y: f.from.y + f.from.h / 2 - RH / 2, w: RW, h: RH } : f.from;
    const paper = f.paper ?? addPaper(f.txn, rect, { p: strip ? 0.55 : 0, radius: BALL * 0.42 });
    paper.hidden = f.delay > 0;
    paper.pTarget = undefined;
    paper.onFlat = undefined;
    const p0 = { ...paper.center };
    const startP = paper.p;
    const r0 = paper.radius;
    const dur = flightDuration(f.from, f.binId) + 60;
    const tr = target.getBoundingClientRect();
    const drop = (f.txnId && planDrop(f.binId, f.txnId, f.amount, f.release)) || { x: tr.left + tr.width / 2, y: tr.top + tr.height * 0.4, r: 10 };
    const vlen = Math.hypot(f.vel.x, f.vel.y) || 1;
    const ux = f.vel.x / vlen;
    const uy = f.vel.y / vlen;
    const dist = Math.hypot(drop.x - p0.x, drop.y - p0.y);
    // Leans toward the direction it was actually thrown, and arcs up.
    const lean = Math.min(1, vlen / 2500) * dist * 0.35;
    const ctrl = { x: (p0.x + drop.x) / 2 + ux * lean, y: (p0.y + drop.y) / 2 + uy * lean - dist * 0.25 - 30 };
    const start = performance.now() + f.delay;
    let raf = 0;
    let done = false;

    const frame = (now: number) => {
      const t = now - start;
      if (t < 0) {
        raf = requestAnimationFrame(frame);
        return;
      }
      paper.hidden = false;
      const k = Math.min(1, t / dur);
      const e = 1 - (1 - k) ** 2;
      const x = quad(p0.x, ctrl.x, drop.x, e);
      const y = quad(p0.y, ctrl.y, drop.y, e);
      paper.center = { x, y };
      paper.flat = { ...paper.flat, cx: x, cy: y, rot: paper.flat.rot * (1 - k) };
      // Crumple on the way up (done by about two thirds of the flight).
      paper.p = Math.min(1, startP + k / 0.6);
      // Shrinks with distance into the bin, a little bigger at the top of the arc.
      paper.radius = r0 + (drop.r - r0) * e + Math.sin(Math.PI * e) * 4;
      if (k >= 1) {
        done = true;
        finish();
        removeFlight(f.id);
        // The pile draws the ball from the next frame on; keep this one until then.
        requestAnimationFrame(() => requestAnimationFrame(() => removePaper(paper)));
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      if (!done) {
        removePaper(paper);
        finish();
      }
    };
  }, [f]);
  return null;
}
