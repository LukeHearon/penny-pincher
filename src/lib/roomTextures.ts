/**
 * Textures for the room the bins stand in (Sort view): oak floorboards, the painted drywall of the
 * back wall, and chalk dust for the chalkboards on it.
 * Drawn once on a canvas with a fixed seed, so they look the same on every load, and tile
 * seamlessly up and down (the floor) or both ways (the wall).
 */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cache = new Map<string, string>();

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

/** Floorboards running away from the viewer: 8 boards across, staggered end joints. */
export function woodTexture(): string {
  const hit = cache.get('wood');
  if (hit) return hit;
  const W = 512;
  const H = 1536;
  const BOARDS = 8;
  const bw = W / BOARDS;
  const { c, g } = canvas(W, H);
  const r = rng(7);
  g.fillStyle = '#3a2414';
  g.fillRect(0, 0, W, H);

  for (let b = 0; b < BOARDS; b++) {
    const x0 = b * bw;
    // Boards of random length; the column wraps around, so the texture tiles vertically.
    const joints: number[] = [];
    let y = r() * H;
    const start = y;
    while (y < start + H) {
      joints.push(y);
      y += 260 + r() * 520;
    }
    for (let j = 0; j < joints.length; j++) {
      const a = joints[j];
      const z = j + 1 < joints.length ? joints[j + 1] : start + H;
      const hue = 25 + r() * 6;
      const sat = 40 + r() * 10;
      const lit = 33 + r() * 8;
      for (const off of [0, -H]) {
        const top = a + off;
        const bot = z + off;
        if (bot < 0 || top > H) continue;
        const grad = g.createLinearGradient(x0, 0, x0 + bw, 0);
        grad.addColorStop(0, `hsl(${hue} ${sat}% ${lit - 3}%)`);
        grad.addColorStop(0.5, `hsl(${hue + 1} ${sat}% ${lit + 2}%)`);
        grad.addColorStop(1, `hsl(${hue} ${sat}% ${lit - 4}%)`);
        g.fillStyle = grad;
        g.fillRect(x0 + 1, top + 1, bw - 2, bot - top - 2);
        g.save();
        g.beginPath();
        g.rect(x0 + 1, top + 1, bw - 2, bot - top - 2);
        g.clip();
        // Grain: long wavy lines along the board.
        const lines = 16 + Math.floor(r() * 10);
        for (let i = 0; i < lines; i++) {
          const gx = x0 + 3 + r() * (bw - 6);
          const amp = 1 + r() * 4;
          const freq = 0.004 + r() * 0.01;
          const ph = r() * 6.28;
          const dark = r() < 0.7;
          g.strokeStyle = dark ? `rgba(40, 20, 8, ${0.12 + r() * 0.22})` : `rgba(255, 220, 170, ${0.05 + r() * 0.08})`;
          g.lineWidth = 0.6 + r() * 1.4;
          g.beginPath();
          for (let yy = top; yy <= bot; yy += 6) {
            const xx = gx + Math.sin(yy * freq + ph) * amp + Math.sin(yy * freq * 3.1 + ph) * amp * 0.3;
            if (yy === top) g.moveTo(xx, yy);
            else g.lineTo(xx, yy);
          }
          g.stroke();
        }
        // Now and then a knot, with the grain bent round it.
        if (r() < 0.35) {
          const kx = x0 + bw * (0.3 + r() * 0.4);
          const ky = top + (bot - top) * (0.2 + r() * 0.6);
          for (let k = 5; k > 0; k--) {
            g.strokeStyle = `rgba(50, 24, 8, ${0.12 + 0.06 * (5 - k)})`;
            g.lineWidth = 1;
            g.beginPath();
            g.ellipse(kx, ky, k * 2.2, k * 5.5, 0, 0, Math.PI * 2);
            g.stroke();
          }
          g.fillStyle = 'rgba(45, 22, 8, 0.55)';
          g.beginPath();
          g.ellipse(kx, ky, 2.2, 4.2, 0, 0, Math.PI * 2);
          g.fill();
        }
        g.restore();
        // The end joint: a dark seam with a lit edge.
        g.fillStyle = 'rgba(20, 10, 4, 0.75)';
        g.fillRect(x0, top - 1, bw, 2);
        g.fillStyle = 'rgba(255, 220, 170, 0.08)';
        g.fillRect(x0, top + 1, bw, 1);
      }
    }
    // The long seam between boards.
    g.fillStyle = 'rgba(15, 8, 3, 0.85)';
    g.fillRect(x0, 0, 1.5, H);
    g.fillStyle = 'rgba(255, 220, 170, 0.07)';
    g.fillRect(x0 + 1.5, 0, 1, H);
  }
  // A worn satin finish: faint mottling.
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.035)' : 'rgba(255,240,210,0.03)';
    const s = 1 + r() * 3;
    g.fillRect(r() * W, r() * H, s, s * (2 + r() * 6));
  }
  const url = c.toDataURL('image/jpeg', 0.86);
  cache.set('wood', url);
  return url;
}

/** Chalk dust: coarse grain and smudges for a chalkboard (laid over the board's colour). */
export function plasterTexture(): string {
  const hit = cache.get('plaster');
  if (hit) return hit;
  const S = 256;
  const { c, g } = canvas(S, S);
  const r = rng(11);
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = r();
    const a = v < 0.5 ? (0.5 - v) * 34 : (v - 0.5) * 26;
    img.data[i * 4] = v < 0.5 ? 0 : 255;
    img.data[i * 4 + 1] = v < 0.5 ? 0 : 250;
    img.data[i * 4 + 2] = v < 0.5 ? 0 : 240;
    img.data[i * 4 + 3] = a;
  }
  g.putImageData(img, 0, 0);
  // Soft blotches, as in hand-rolled paint.
  for (let i = 0; i < 60; i++) {
    const x = r() * S;
    const y = r() * S;
    const rad = 10 + r() * 30;
    for (const [dx, dy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) {
      const grd = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
      const dark = r() < 0.5;
      grd.addColorStop(0, dark ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.03)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
    }
  }
  const url = c.toDataURL('image/png');
  cache.set('plaster', url);
  return url;
}

/**
 * Painted drywall in eggshell: the faint orange-peel stipple a paint roller leaves, and almost no
 * colour variation (laid over the wall's colour). Much finer and fainter than the chalk dust.
 */
export function paintTexture(): string {
  const hit = cache.get('paint');
  if (hit) return hit;
  const S = 256;
  const { c, g } = canvas(S, S);
  const r = rng(23);
  // Stipple: many soft dots, each lit on its upper left and shaded on its lower right.
  for (let i = 0; i < 1800; i++) {
    const x = r() * S;
    const y = r() * S;
    const rad = 0.6 + r() * 1.1;
    for (const [dx, dy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) {
      g.fillStyle = 'rgba(255,248,235,0.03)';
      g.beginPath();
      g.arc(x + dx - 0.4, y + dy - 0.4, rad, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(40,25,10,0.028)';
      g.beginPath();
      g.arc(x + dx + 0.5, y + dy + 0.5, rad, 0, Math.PI * 2);
      g.fill();
    }
  }
  const url = c.toDataURL('image/png');
  cache.set('paint', url);
  return url;
}
