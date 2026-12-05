import { describe, expect, it } from 'vitest';
import { parseSpokenSplit, parseTypedSplit, resolveSplit, type SplitSpec } from '../src/lib/quicksplit';

const spoken = (t: string) => parseSpokenSplit(t)?.specs.map((s) => [s.amount.kind === 'cents' ? s.amount.cents : s.amount.kind === 'share' ? +s.amount.fraction.toFixed(4) : 'rest', s.bin]);

describe('parseSpokenSplit', () => {
  it('reads shares, dollars and the rest', () => {
    expect(spoken('Half to groceries and half to rent.')).toEqual([[0.5, 'groceries'], [0.5, 'rent']]);
    expect(spoken('Split 30% in savings, the rest to Fun Jane.')).toEqual([[0.3, 'savings'], ['rest', 'fun jane']]);
    expect(spoken('$20 to car gas')).toEqual([[2000, 'car gas']]);
    expect(spoken('twenty five dollars and 50 cents into tithe then the rest to giving')).toEqual([[2550, 'tithe'], ['rest', 'giving']]);
    expect(spoken('a third to rent, two thirds to dining and coffee')).toEqual([[0.3333, 'rent'], [0.6667, 'dining and coffee']]);
    expect(spoken('forty percent to utilities and 60 percent to sundry needs')).toEqual([[0.4, 'utilities'], [0.6, 'sundry needs']]);
  });

  it('keeps the words before the first part and where each bin was said', () => {
    const p = parseSpokenSplit('Split half to groceries and half to rent')!;
    expect(p.before).toEqual(['split']);
    expect(p.specs.map((s) => s.binWords)).toEqual([[3, 4], [7, 8]]);
  });

  it('is not a split without an amount and a bin', () => {
    expect(parseSpokenSplit('Groceries')).toBeNull();
    expect(parseSpokenSplit('I paid half of it')).toBeNull();
    expect(parseSpokenSplit('the rest to rent')).toBeNull();
  });
});

describe('parseTypedSplit', () => {
  it('reads comma-separated amounts with optional bins', () => {
    const s = parseTypedSplit('30, 50%, rest to rent') as SplitSpec[];
    expect(s.map((x) => x.amount)).toEqual([{ kind: 'cents', cents: 3000 }, { kind: 'share', fraction: 0.5, text: '50%' }, { kind: 'rest' }]);
    expect(s.map((x) => x.bin)).toEqual([undefined, undefined, 'rent']);
    expect((parseTypedSplit('12.50 groceries, $5') as SplitSpec[])[0]).toEqual({ amount: { kind: 'cents', cents: 1250 }, bin: 'groceries' });
    expect(parseTypedSplit('lots, 5')).toEqual({ error: '“lots” isn\'t an amount' });
  });
});

describe('resolveSplit', () => {
  const specs = (t: string) => parseTypedSplit(t) as SplitSpec[];
  const amounts = (total: number, t: string) => {
    const r = resolveSplit(total, specs(t));
    return 'error' in r ? r.error : r.map((p) => p.amount);
  };

  it('adds the remainder as a last part', () => {
    expect(amounts(10000, '30, 50%')).toEqual([3000, 5000, 2000]);
    expect(amounts(10000, '25')).toEqual([2500, 7500]);
  });

  it('gives the rest to "rest"', () => {
    expect(amounts(10000, 'rest, 40')).toEqual([6000, 4000]);
  });

  it('keeps shares that cover the whole exact to the cent', () => {
    expect(amounts(1000, 'a third, a third, a third')).toEqual([333, 333, 334]);
    expect(amounts(999, 'half, half')).toEqual([500, 499]);
    expect(amounts(1000, '4, 50%, 10%')).toEqual([400, 500, 100]);
  });

  it('keeps money in negative', () => {
    expect(amounts(-1000, 'half, half')).toEqual([-500, -500]);
  });

  it('refuses parts that add up to too much, or one part', () => {
    expect(amounts(1000, '8, 5')).toMatch(/more than 10.00/);
    expect(amounts(1000, '10')).toMatch(/two parts/);
  });
});
