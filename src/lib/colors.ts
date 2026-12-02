import type { Bin, Group } from './types';

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255];
}

/** Lighten (shade > 0) or darken (shade < 0) a color. shade is -1..1. */
export function shadeColor(hex: string, shade: number): string {
  const [h, s, l] = rgbToHsl(...hexToRgb(hex));
  const k = Math.max(-1, Math.min(1, shade));
  // Lighter shades move toward 0.86 lightness, darker toward 0.3, so text stays readable.
  const nl = k >= 0 ? l + (0.86 - l) * k * 0.85 : l + (0.3 - l) * -k * 0.85;
  const ns = k >= 0 ? s * (1 - k * 0.15) : Math.min(1, s * (1 + -k * 0.1));
  return rgbToHex(...hslToRgb(h, ns, Math.max(0.05, Math.min(0.95, nl))));
}

/** Automatic shade for the i-th of n bins in a category: spread evenly from lighter to darker. */
export function autoShade(i: number, n: number): number {
  if (n <= 1) return 0;
  const spread = Math.min(1.1, 0.42 * (n - 1));
  return spread / 2 - (spread * i) / (n - 1);
}

/** Resolved color of every bin, from its category color and shade. */
export function binColors(groups: Group[], bins: Bin[]): Map<string, string> {
  const out = new Map<string, string>();
  const gmap = new Map(groups.map((g) => [g.id, g]));
  const byGroup = new Map<string, Bin[]>();
  for (const b of bins) {
    if (b.archived) continue;
    const list = byGroup.get(b.groupId) ?? [];
    list.push(b);
    byGroup.set(b.groupId, list);
  }
  for (const b of bins) {
    const g = gmap.get(b.groupId);
    const base = g?.color ?? '#8a8699';
    const sibs = byGroup.get(b.groupId) ?? [b];
    const i = Math.max(0, sibs.indexOf(b));
    out.set(b.id, shadeColor(base, b.shade ?? autoShade(i, sibs.length)));
  }
  return out;
}

/** Relative luminance, to pick readable text on a color. */
export function isLight(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150;
}

export function withAlpha(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
