const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
};

/** Decode the HTML entities banks like to leave in descriptions ("HOPS &amp; BARRELS"). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    const lc = code.toLowerCase();
    if (lc.startsWith('#x')) return String.fromCodePoint(parseInt(lc.slice(2), 16));
    if (lc.startsWith('#')) return String.fromCodePoint(parseInt(lc.slice(1), 10));
    return NAMED[lc] ?? whole;
  });
}

export function cleanText(s: string | undefined | null): string {
  if (!s) return '';
  return decodeEntities(String(s)).replace(/\s+/g, ' ').trim();
}

/** Normalize a header / category for comparison. */
export function norm(s: string | undefined | null): string {
  return cleanText(s).toLowerCase();
}

/** Letters and digits only, for comparing names ("Capital One" = "CapitalOne"). */
export const squash = (s: string) => norm(s).replace(/[^a-z0-9]/g, '');

export function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s\-/&+(])([a-z])/g, (_, p, c) => p + c.toUpperCase());
}
