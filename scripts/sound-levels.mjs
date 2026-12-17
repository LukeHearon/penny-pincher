// Measures how loud each feedback sound comes out (src/lib/sound.ts) and prints the CALIBRATION
// that brings each kind to its LEVEL. Renders offline with node-web-audio-api; no speakers needed.
// Run: npm run sound-levels
import { build } from 'esbuild';
import { OfflineAudioContext } from 'node-web-audio-api';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SR = 48000;
const RUNS = 21;
/** A typical paper-ball impact (strength 0.7, see HIT in sound.ts). */
const typical = (m) => m.HIT.min + 0.7 * (m.HIT.full - m.HIT.min);
/** One typical call per kind: a middling amount and fill. `m` is the module (for paperHit). */
const calls = {
  crumple: (s) => s.crumple(2500),
  land: (s, m) => m.paperHit(typical(m), 2500, 'tote', 0.3),
  trash: (s, m) => m.paperHit(typical(m), 2500, 'can'),
  bounce: (s, m) => m.paperHit(typical(m), 2500, 'board'),
  rustle: (s, m) => m.paperHit(typical(m), 2500, 'paper'),
  slide: (s) => s.slide(),
  tick: (s) => s.tick(true),
  knock: (s) => s.knock(true, 0.3),
  page: (s) => s.page(true),
  undo: (s) => s.undo(true),
  done: (s) => s.done(),
  nope: (s) => s.nope(),
  peel: (s) => s.peel(),
};

const dir = mkdtempSync(join(tmpdir(), 'sound-levels-'));
const file = join(dir, 'sound.mjs');
await build({ entryPoints: ['src/lib/sound.ts'], bundle: true, format: 'esm', outfile: file, logLevel: 'error' });

const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));
const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];
let n = 0;
const rows = [];
let mod;
for (const [kind, fn] of Object.entries(calls)) {
  const rms = [];
  const peak = [];
  for (let i = 0; i < RUNS; i++) {
    let ctx;
    globalThis.AudioContext = class {
      constructor() {
        ctx = new OfflineAudioContext(1, SR, SR);
        return ctx;
      }
    };
    // A fresh module each run: a fresh context, and no throttling from the run before.
    mod = await import(`${pathToFileURL(file)}?${n++}`);
    mod.setSoundVolume(1);
    fn(mod.sound, mod);
    const d = (await ctx.startRendering()).getChannelData(0);
    const w = SR * 0.05;
    let acc = 0;
    let best = 0;
    let p = 0;
    for (let j = 0; j < d.length; j++) {
      p = Math.max(p, Math.abs(d[j]));
      acc += d[j] * d[j];
      if (j >= w) acc -= d[j - w] * d[j - w];
      best = Math.max(best, acc);
    }
    rms.push(db(Math.sqrt(best / w)));
    peak.push(db(p));
  }
  const level = median(rms);
  const target = mod.LEVEL[kind];
  const cal = mod.CALIBRATION[kind] + target - level;
  rows.push({ kind, target, rms: level.toFixed(1), peak: median(peak).toFixed(1), calibration: Math.round(cal * 10) / 10 });
}
rmSync(dir, { recursive: true });
console.table(rows);
console.log('CALIBRATION = {', rows.map((r) => `${r.kind}: ${r.calibration}`).join(', '), '}');
