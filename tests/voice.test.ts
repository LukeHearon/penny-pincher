import { describe, expect, it } from 'vitest';
import { buildPhrases, decide, findWake, phraseVariants, similarity, spokenName, voiceTargets, type VoiceTarget } from '../src/lib/voice';
import type { Bin } from '../src/lib/types';

const bin = (id: string, name: string, voice?: string[]): Bin => ({ id, name, groupId: 'g', budget: 0, kind: 'spend', voice });

const BINS = [
  bin('rent', 'Rent'),
  bin('tithe', 'Tithe'),
  bin('fl', 'Fun · John'),
  bin('fb', 'Fun · Jane'),
  bin('gas', 'Car gas'),
  bin('ins', 'Car insurance'),
];

/** A recognizer reply: `lp` gives each target's best phrase log probability (others very unlikely). */
function reply(targets: VoiceTarget[], wake: string | undefined, lp: Record<string, number>, text: string, textLogprob: number | null = -1) {
  const set = buildPhrases(targets, wake);
  const scores = set.phrases.map((_, j) => lp[targets[set.owner[j]].id] ?? -40);
  return { set, r: { text, textLogprob, noSpeech: 0, scores } };
}

describe('spoken names', () => {
  it('drops symbols and reads & as and', () => {
    expect(spokenName('Fun · Jane')).toBe('Fun Jane');
    expect(spokenName('Dining & Coffee')).toBe('Dining and Coffee');
    expect(spokenName('🛒 Groceries')).toBe('Groceries');
  });

  it('adds nicknames and commands, and a bin named like a command wins', () => {
    const t = voiceTargets([bin('fb', 'Fun · Jane', ['Jane fun money']), bin('x', 'Skip')], true);
    expect(t[0].names).toEqual(['Fun Jane', 'Jane fun money']);
    expect(t.map((x) => x.id)).toEqual(['fb', 'x', 'cmd:trash', 'cmd:undo']);
  });

  it('scores a few spellings, with the keyword in front', () => {
    expect(phraseVariants('Fun Jane', 'sort to')).toEqual(['Sort to Fun Jane', 'sort to fun jane', 'Sort to fun Jane']);
    expect(phraseVariants('Rent')).toEqual(['Rent', 'rent']);
  });
});

describe('similarity', () => {
  it('ignores case, punctuation and word breaks', () => {
    expect(similarity(' Funjane.', 'Fun Jane')).toBe(1);
    expect(similarity('Sore to car gas', 'sort to car gas')).toBeGreaterThan(0.9);
    expect(similarity('what time is dinner', 'Tithe')).toBeLessThan(0.5);
  });
});

describe('findWake', () => {
  it('finds the keyword anywhere and keeps the words before it', () => {
    expect(findWake('Okay so, sort to groceries.', 'sort to')).toEqual({ lead: 'Okay so,', tail: 'sort to groceries.', after: 'groceries.', end: false });
    expect(findWake('Sore to rent', 'sort to')?.lead).toBe('');
    expect(findWake('Sort to', 'sort to')?.end).toBe(true);
    expect(findWake('what time is dinner', 'sort to')).toBeNull();
  });
});

describe('decide', () => {
  const targets = voiceTargets(BINS, true);
  const opts = { method: 'hybrid' as const, minConfidence: 0.6 };

  it('picks the likeliest bin even when the transcript is misspelled', () => {
    const { r, set } = reply(targets, undefined, { tithe: -2, rent: -9 }, ' Tight.', -1.5);
    const d = decide(r, targets, set, opts);
    expect(d.id).toBe('tithe');
    expect(d.via).toBe('score');
  });

  it('takes a clear text match in hybrid mode', () => {
    const { r, set } = reply(targets, undefined, { rent: -3, fb: -4 }, ' Fun Jane', -2);
    expect(decide(r, targets, set, opts)).toMatchObject({ id: 'fb', via: 'text' });
  });

  it('rejects conversation', () => {
    const { r, set } = reply(targets, undefined, { rent: -20, tithe: -22 }, ' What time is dinner?', -3);
    const d = decide(r, targets, set, opts);
    expect(d.id).toBeNull();
    expect(d.ranking[0].id).toBe('other');
  });

  it('needs the keyword when the phrases carry it', () => {
    // Heard "car gas" with no keyword: only the scores (which include the keyword) count.
    const { r, set } = reply(targets, 'sort to', { gas: -18 }, ' Car gas.', -1);
    expect(decide(r, targets, set, { ...opts, prior: 2, words: findWake(r.text, 'sort to')?.after ?? null }).id).toBeNull();
    const ok = reply(targets, 'sort to', { gas: -2 }, ' Sore to car gas.', -2.5);
    const w = findWake(ok.r.text, 'sort to');
    expect(w?.after).toBe('car gas.');
    expect(decide(ok.r, targets, ok.set, { ...opts, prior: 2, words: w?.after }).id).toBe('gas');
  });

  it('push to talk trusts the bin names over a misheard transcript', () => {
    const { r, set } = reply(targets, undefined, { tithe: -10 }, ' ties.', -7);
    expect(decide(r, targets, set, opts).id).toBeNull();
    expect(decide(r, targets, set, { ...opts, prior: 4 }).id).toBe('tithe');
  });

  it('reports two nicknames that both fit instead of guessing', () => {
    const nick = voiceTargets([bin('fb', 'Fun · Jane', ['Jane fun money']), bin('fl', 'Fun · John', ['John fun money'])], false);
    const { r, set } = reply(nick, undefined, { fb: -12, fl: -12 }, ' Fun money.', -1);
    const d = decide(r, nick, set, opts);
    expect(d.id).toBeNull();
    expect(d.ambiguous.sort()).toEqual(['fb', 'fl']);
    const clear = reply(nick, undefined, { fb: -1.5, fl: -9 }, ' Jane fun money.', -1.2);
    expect(decide(clear.r, nick, clear.set, opts).id).toBe('fb');
  });

  it('transcript mode matches text only', () => {
    const { r, set } = reply(targets, undefined, { rent: -1 }, ' Car insurance', -1);
    expect(decide(r, targets, set, { method: 'transcript', minConfidence: 0.6 }).id).toBe('ins');
  });

  it('ignores silence', () => {
    const { r, set } = reply(targets, undefined, { rent: -1 }, '', null);
    expect(decide({ ...r, noSpeech: 0.95 }, targets, set, opts).id).toBeNull();
  });
});
