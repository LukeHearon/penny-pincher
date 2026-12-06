// Which daily backups to keep: the last 7 days, then one a week for 4 weeks, then one a month for
// 12 months. 23 files at most, reaching back about a year.

const DAY = 86_400_000;

/** `days` are YYYY-MM-DD strings. Returns the ones to keep. */
export function backupsToKeep(days: string[], daily = 7, weekly = 4, monthly = 12): Set<string> {
  const sorted = [...new Set(days)].sort().reverse();
  const keep = new Set(sorted.slice(0, daily));
  const pick = (bucket: (d: string) => string, n: number) => {
    const seen = new Set<string>();
    for (const d of sorted) {
      const b = bucket(d);
      if (seen.has(b)) continue;
      seen.add(b);
      if (seen.size > n) break;
      keep.add(d); // newest backup of that week or month
    }
  };
  pick((d) => String(Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY / 7)), weekly);
  pick((d) => d.slice(0, 7), monthly);
  return keep;
}
