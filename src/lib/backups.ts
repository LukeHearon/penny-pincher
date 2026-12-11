// Which daily backups to keep: the last 7 days, then one a week for 4 weeks, then one a month for
// 12 months. 23 files at most, reaching back about a year.

import type { FileStore } from './files';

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

/**
 * Before the first change of a day, copies `src` to `<dir>/<name>-<day>.<ext>`, then drops the
 * copies backupsToKeep doesn't keep. Does nothing if `src` doesn't exist or today's copy does.
 */
export async function dailyCopy(files: FileStore, dir: string, src: string, name: string, ext: string, day: string) {
  const pattern = new RegExp(`^${name}-(\\d{4}-\\d{2}-\\d{2})\\.${ext}$`);
  const existing = (await files.list(dir)).map((e) => pattern.exec(e.name)?.[1]).filter((d): d is string => !!d);
  if (!existing.includes(day)) {
    const text = await files.read(src);
    if (text === null) return;
    await files.write(`${dir}/${name}-${day}.${ext}`, text);
    existing.push(day);
  }
  const keep = backupsToKeep(existing);
  for (const d of existing) if (!keep.has(d)) await files.remove(`${dir}/${name}-${d}.${ext}`);
}

/** Today as YYYY-MM-DD (UTC), the day of a daily backup. */
export const backupDay = () => new Date().toISOString().slice(0, 10);
