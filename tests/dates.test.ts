import { describe, expect, it } from 'vitest';
import { weekdayOrdinal } from '../src/lib/dates';

describe('weekdayOrdinal', () => {
  it('names the weekday and the day with its suffix', () => {
    expect(weekdayOrdinal('2026-11-28')).toBe('Saturday, 28th');
    expect(weekdayOrdinal('2026-12-01')).toBe('Tuesday, 1st');
    expect(weekdayOrdinal('2026-12-02')).toBe('Wednesday, 2nd');
    expect(weekdayOrdinal('2026-12-03')).toBe('Thursday, 3rd');
    expect(weekdayOrdinal('2026-12-11')).toBe('Friday, 11th');
    expect(weekdayOrdinal('2026-12-12')).toBe('Saturday, 12th');
    expect(weekdayOrdinal('2026-12-13')).toBe('Sunday, 13th');
    expect(weekdayOrdinal('2026-12-21')).toBe('Monday, 21st');
    expect(weekdayOrdinal('2026-12-23')).toBe('Wednesday, 23rd');
  });
});
