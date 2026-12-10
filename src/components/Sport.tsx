import { useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import { finishShot, useSport, type Shot } from '../sport';
import { BALL, binEls, emitCatch } from '../fx';
import { fileNote, fileTxn } from '../actions';
import { PaperBall } from './PaperBall';
import { markLanding } from '../pile';
import { TRASH } from '../lib/types';
import { setSettings } from '../actions';
import { useStore } from '../store';
import { sound } from '../lib/sound';

const G = 2300; // gravity, px/s²
const WIND = 950; // full-strength fan push, px/s²
const DRAG = 0.35; // air drag, 1/s

/** Balls in the air (sport mode). */
export function SportLayer() {
  const shots = useSport((s) => s.shots);
  const callouts = useSport((s) => s.callouts);
  return (
    <div className="sport-layer" aria-hidden>
      {shots.map((s) => (
        <FlyingBall key={s.id} shot={s} />
      ))}
      {callouts.map((c) => (
        <div key={c.id} className={`callout ${c.good ? 'good' : 'bad'}`} style={{ left: c.x, top: c.y }}>
          {c.text}
        </div>
      ))}
    </div>
  );
}

/** Where a ball touching down at (x, y) ends up: a bin, the trash, or nothing. */
function landedIn(x: number, y: number): string | null {
  for (const [id, el] of binEls) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    // Inside the rim.
    if (x >= r.left + 5 && x <= r.right - 5 && y >= r.top + 5 && y <= r.bottom - 5) return id;
  }
  return null;
}

function FlyingBall({ shot }: { shot: Shot }) {
  const ballRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const ball = ballRef.current!;
    const shadow = shadowRef.current!;
    const speed = Math.min(3200, Math.hypot(shot.vel.x, shot.vel.y));
    const k = speed ? (speed * 0.72) / Math.hypot(shot.vel.x, shot.vel.y) : 0;
    let x = shot.from.x;
    let y = shot.from.y;
    let vx = shot.vel.x * k;
    let vy = shot.vel.y * k;
    let z = 30;
    let vz = 520 + 0.16 * speed;
    const ax = Math.cos(shot.wind.angle) * shot.wind.strength * WIND;
    const ay = Math.sin(shot.wind.angle) * shot.wind.strength * WIND;
    let spin = 0;
    const spinRate = (vx >= 0 ? 1 : -1) * (300 + speed * 0.25);
    let bounces = 0;
    let rolling = 0;
    let fading = -1;
    let sink: { binId: string; t: number; x: number; y: number } | null = null;
    let last = performance.now();
    const born = last;
    let raf = 0;
    let landed: { hit: boolean; label: string; x: number; y: number } | null = null;
    // The back wall of the room stands along the top of the board: the ball bounces off it.
    const wallY = document.querySelector('.sort-view .board-area')?.getBoundingClientRect().top ?? null;
    let wallHit = 0;
    let completed = false;

    /** The ball came down: file it (on a hit) right away. */
    const land = (binId: string | null) => {
      if (landed) return;
      let label = 'Miss';
      if (binId) {
        const st = useSport.getState();
        label = binId === TRASH ? 'Trashed' : st.streak >= 1 ? `Swish! ×${st.streak + 1}` : 'Swish!';
        markLanding(shot.txn.id, x, y);
        if (shot.note) fileNote(shot.note.id, binId, useStore.getState().ui.month);
        else fileTxn(shot.txn.id, binId, binId === TRASH ? undefined : shot.learn);
        emitCatch(binId, shot.txn.amount, !!shot.note);
      }
      landed = { hit: !!binId, label, x, y: y - 30 };
    };
    /** Its animation is over: score it and let a missed card back into the hand. */
    const complete = () => {
      if (completed) return;
      completed = true;
      land(null);
      finishShot(shot.id, shot.txn.id, landed!);
    };
    const finish = (_hit: boolean, binId: string | null) => {
      land(binId);
      complete();
    };

    const draw = (scale: number, opacity: number) => {
      const lift = Math.max(0, z);
      // A brief squash where it met the wall.
      const sq = wallHit ? Math.max(0, 1 - (performance.now() - wallHit) / 90) * 0.18 : 0;
      ball.style.transform = `translate(${x - BALL / 2}px, ${y - lift - BALL / 2}px) scale(${scale * (1 + lift / 420) * (1 + sq)}, ${scale * (1 + lift / 420) * (1 - sq)}) rotate(${spin}deg)`;
      ball.style.opacity = String(opacity);
      const sh = Math.max(0.25, 1 - lift / 500);
      shadow.style.transform = `translate(${x - BALL / 2}px, ${y - BALL * 0.1}px) scale(${sh * scale}, ${sh * 0.35 * scale})`;
      shadow.style.opacity = String(opacity * (0.55 - Math.min(0.4, lift / 900)));
    };

    const step = (now: number) => {
      const dt = Math.min(0.033, (now - last) / 1000);
      last = now;
      if (sink) {
        // Dropping into the bin.
        const t = Math.min(1, (now - sink.t) / 180);
        x += (sink.x - x) * 0.3;
        y += (sink.y - y) * 0.3;
        z = 0;
        draw(1 - 0.6 * t, 1 - t);
        if (t >= 1) {
          complete();
          return;
        }
        raf = requestAnimationFrame(step);
        return;
      }
      if (fading >= 0) {
        const t = Math.min(1, (now - fading) / 260);
        draw(1 - 0.2 * t, 1 - t);
        if (t >= 1) {
          finish(false, null);
          return;
        }
        raf = requestAnimationFrame(step);
        return;
      }
      // Air: wind, drag and gravity (the fan only matters while it's off the ground).
      if (z > 0) {
        vx += ax * dt;
        vy += ay * dt;
      }
      const d = Math.exp(-DRAG * dt);
      vx *= d;
      vy *= d;
      x += vx * dt;
      y += vy * dt;
      vz -= G * dt;
      z += vz * dt;
      spin += spinRate * dt * (z > 0 ? 1 : 0.5);
      if (wallY !== null && y < wallY && vy < 0) {
        // Off the wall: it loses most of its speed into the wall and some along it.
        const hit = -vy;
        y = wallY + (wallY - y) * 0.4;
        vy = hit * 0.42;
        vx *= 0.75;
        wallHit = now;
        if (hit > 90) sound.bounce(Math.min(1, hit / 1400), shot.txn.amount);
      }
      if (z <= 0 && vz < 0) {
        z = 0;
        const bin = landedIn(x, y);
        if (bin) {
          land(bin);
          const r = binEls.get(bin)?.getBoundingClientRect();
          sink = { binId: bin, t: now, x: r ? r.left + r.width / 2 : x, y: r ? r.top + r.height * 0.55 : y };
          raf = requestAnimationFrame(step);
          return;
        }
        if (vz < -160 && bounces < 3) {
          bounces++;
          vz = -vz * 0.38;
          vx *= 0.55;
          vy *= 0.55;
        } else {
          vz = 0;
          rolling += dt;
          vx *= Math.exp(-6 * dt);
          vy *= Math.exp(-6 * dt);
          if (rolling > 0.35 || Math.hypot(vx, vy) < 20) fading = now;
        }
      }
      const off = x < -BALL || x > innerWidth + BALL || y < -BALL * 2 || y > innerHeight + BALL;
      if (off || now - born > 5000) {
        finish(false, null);
        return;
      }
      draw(1, 1);
      raf = requestAnimationFrame(step);
    };
    draw(1, 1);
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      complete();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div ref={shadowRef} className="sport-shadow" />
      <div ref={ballRef} className="sport-ball">
        <PaperBall ball={shot.ball} size={BALL} tint={shot.note?.color} />
      </div>
    </>
  );
}

/**
 * The desk fan at the edge of the board, blowing across it. It moves, turns and changes speed
 * after every throw; streaks of air show which way it blows.
 */
export function Fan() {
  const wind = useSport((s) => s.wind);
  const dx = Math.cos(wind.angle);
  const dy = Math.sin(wind.angle);
  // The fan sits upwind, near the edge of the board.
  const pos = { left: `${50 - dx * 44}%`, top: `${50 - dy * 38}%` };
  const level = wind.strength < 0.45 ? 1 : wind.strength < 0.75 ? 2 : 3;
  const streaks = useMemo(
    () => Array.from({ length: 18 }, (_, i) => ({ top: Math.random() * 100, delay: -Math.random() * 3, len: 60 + Math.random() * 120, i })),
    [],
  );
  const period = 2.6 - wind.strength * 1.7;
  return (
    <>
      <div className="wind" aria-hidden>
        <div className="wind-field" style={{ transform: `translate(-50%, -50%) rotate(${wind.angle}rad)` }}>
          {streaks.map((s) => (
            <span
              key={s.i}
              style={
                {
                  top: `${s.top}%`,
                  width: s.len,
                  animationDuration: `${period}s`,
                  animationDelay: `${s.delay * period}s`,
                  opacity: 0.06 + wind.strength * 0.16,
                } as CSSProperties
              }
            />
          ))}
        </div>
      </div>
      <div className="fan" style={pos} data-tip={`Fan: wind ${'●'.repeat(level)}${'○'.repeat(3 - level)}\nIt pushes the ball while it's in the air. It changes after every throw.`}>
        <div key={wind.n} className="fan-body">
          <svg viewBox="-40 -40 80 96" width="64" height="77" aria-hidden>
            <rect x="-4" y="22" width="8" height="20" rx="3" fill="#4a4560" />
            <ellipse cx="0" cy="46" rx="20" ry="6" fill="#3a3550" />
            <circle r="31" fill="#1c1a29" stroke="#6d6788" strokeWidth="2.5" />
            <g className="fan-blades" style={{ animationDuration: `${0.9 - wind.strength * 0.75}s` }}>
              {[0, 120, 240].map((a) => (
                <path key={a} transform={`rotate(${a})`} d="M0 0 C 6 -8 20 -26 8 -28 C -2 -29 -6 -16 0 0Z" fill="#fb8761" fillOpacity="0.85" />
              ))}
            </g>
            <circle r="31" fill="none" stroke="#8d88a2" strokeOpacity="0.35" strokeWidth="1" strokeDasharray="2 4" />
            <circle r="5" fill="#cfcbe0" />
          </svg>
          <div className="fan-arrow" style={{ transform: `rotate(${wind.angle}rad)` }}>
            <span />
          </div>
        </div>
        <div className="fan-level">
          {[1, 2, 3].map((l) => (
            <i key={l} className={l <= level ? 'on' : ''} />
          ))}
        </div>
      </div>
    </>
  );
}

/** Sport toggle and score, beside the hand. */
export function SportToggle() {
  const on = useStore((s) => s.state.settings.sportMode);
  const { streak, best, made, taken } = useSport();
  return (
    <div className="sport-box">
      <button
        className={`sport-toggle ${on ? 'on' : ''}`}
        data-help-target="sport"
        onClick={() => setSettings({ sportMode: !on })}
        data-tip={on ? 'Sport mode: throw for real. Click to turn it off.' : 'Sport mode: no aim assist, and a desk fan blows the ball'}
      >
        <span className="st-ball" />
        Sport
      </button>
      {on && taken > 0 && (
        <div className="sport-score" data-tip={`Best streak ${best}`}>
          <span key={streak} className={`streak ${streak >= 3 ? 'hot' : ''}`}>
            {streak >= 3 ? '🔥' : ''}
            {streak}
          </span>
          <small>
            {made}/{taken}
          </small>
        </div>
      )}
    </div>
  );
}
