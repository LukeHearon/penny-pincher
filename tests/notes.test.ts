import { describe, expect, it } from 'vitest';
import { cleanNote } from '../src/lib/notes';

describe('cleanNote', () => {
  it('keeps line breaks and collapses spaces within a line', () => {
    expect(cleanNote('  milk   eggs \n\n\n\n bread 🍞  ')).toBe('milk eggs\n\nbread 🍞');
  });
  it('turns CRLF into line breaks', () => {
    expect(cleanNote('a\r\nb')).toBe('a\nb');
  });
});
