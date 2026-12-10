import { describe, expect, it } from 'vitest';
import { buildPhrases, choiceTargets, decide, findWake, lastWords, matchTyped, phraseVariants, pickPart, similarity, stripAnnotations, spokenName, tagWords, voiceTargets, type VoiceTarget } from '../src/lib/voice';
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
    expect(t.find((x) => x.id === 'cmd:undo')?.bare).toBe(true);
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
    const { r, set } = reply(targets, undefined, { rent: -3, gas: -4 }, ' Car gas', -2);
    expect(decide(r, targets, set, opts)).toMatchObject({ id: 'gas', via: 'text' });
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

describe('commands without the keyword', () => {
  it('hears a lone "undo" while bins still need the keyword', () => {
    const targets = voiceTargets(BINS, true);
    const set = buildPhrases(targets, 'sort to');
    expect(set.phrases).toContain('Undo');
    expect(set.phrases).toContain('Sort to trash');
    const scores = set.phrases.map((p) => (p === 'Undo' ? -1 : -30));
    const d = decide({ text: ' Undo.', textLogprob: -1.2, noSpeech: 0, scores }, targets, set, { method: 'hybrid', minConfidence: 0.6, prior: 2, words: null });
    expect(d.id).toBe('cmd:undo');
  });
});

describe('which one?', () => {
  const nick = voiceTargets([bin('fb', 'Fun · Jane', ['Jane fun money']), bin('fl', 'Fun · John', ['John fun money']), bin('rent', 'Rent')], false);

  it('lets the answer be just the word that differs', () => {
    const ct = choiceTargets(nick, ['fb', 'fl']);
    expect(ct.map((t) => t.names)).toEqual([
      ['Fun Jane', 'Jane fun money', 'Jane'],
      ['Fun John', 'John fun money', 'John'],
    ]);
    const set = buildPhrases(ct);
    const scores = set.phrases.map((p) => (/^john$/i.test(p) ? -1.5 : -20));
    expect(decide({ text: ' John.', textLogprob: -1.4, noSpeech: 0, scores }, ct, set, { method: 'hybrid', minConfidence: 0.6, prior: 4 }).id).toBe('fl');
  });
});

describe('partOf', () => {
  it('spots part of a longer name, misheard words included', () => {
    const t = voiceTargets([bin('fb', 'Fun · Jane', ['Jane fun money']), bin('fl', 'Fun · John', ['John fun money']), bin('rent', 'Rent')], false);
    const set = buildPhrases(t, 'sort to');
    const r = { text: ' sort to fund money.', textLogprob: -2, noSpeech: 0, scores: set.phrases.map(() => -20) };
    const d = decide(r, t, set, { method: 'hybrid', minConfidence: 0.6, prior: 2, words: 'fund money.' });
    expect(d.id).toBeNull();
    expect(d.ambiguous.sort()).toEqual(['fb', 'fl']);
  });

  it('takes part of exactly one name as that bin, and asks when it is part of several', () => {
    const t = voiceTargets(BINS, true);
    const set = buildPhrases(t, 'sort to');
    const run = (w: string, lp: Record<string, number>) => {
      const scores = set.phrases.map((_, j) => lp[t[set.owner[j]].id] ?? -25);
      return decide({ text: ` sort to ${w}.`, textLogprob: -1.5, noSpeech: 0, scores }, t, set, { method: 'hybrid', minConfidence: 0.6, prior: 2, words: `${w}.` });
    };
    expect(run('gas', { gas: -6 }).id).toBe('gas');
    expect(run('insurance', { ins: -6 }).id).toBe('ins');
    const car = run('car', { gas: -6, ins: -6 });
    expect(car.id).toBeNull();
    expect(car.ambiguous.sort()).toEqual(['gas', 'ins']);
    const fun = run('fun', { fl: -6, fb: -6 });
    expect(fun.id).toBeNull();
    expect(fun.ambiguous.sort()).toEqual(['fb', 'fl']);
    // Words that are part of no name stay a miss.
    expect(run('lunch', {}).id).toBeNull();
  });
});

describe('pickPart', () => {
  const targets = voiceTargets(BINS, false);
  const set = buildPhrases(targets);
  const scores = (lp: Record<string, number>) => set.phrases.map((_, j) => lp[targets[set.owner[j]].id] ?? -30);

  it('takes a clear spelling, else the scores', () => {
    expect(pickPart(scores({}), targets, set, 'car insurance', 0.6).id).toBe('ins');
    expect(pickPart(scores({ tithe: -2, rent: -8 }), targets, set, 'tight', 0.6).id).toBe('tithe');
  });

  it('asks when two bins score alike', () => {
    const p = pickPart(scores({ fl: -3, fb: -3 }), targets, set, 'fun', 0.6);
    expect(p.id).toBeNull();
    expect(p.ambiguous.sort()).toEqual(['fb', 'fl']);
  });
});

describe('matchTyped', () => {
  const targets = voiceTargets(BINS, false);
  it('takes prefixes and near spellings, and says when unclear', () => {
    expect(matchTyped('groc', [...targets, { id: 'g', label: 'Groceries', names: ['Groceries'] }])).toEqual({ id: 'g' });
    expect(matchTyped('ins', targets)).toEqual({ id: 'ins' });
    expect(matchTyped('tith', targets)).toEqual({ id: 'tithe' });
    expect(matchTyped('jane', targets)).toEqual({ id: 'fb' });
    expect(matchTyped('car', targets)).toHaveProperty('error');
  });
});

describe('lastWords', () => {
  it('keeps the last n words and ignores extra spaces', () => {
    expect(lastWords('  sort   to groceries ', 8)).toEqual(['sort', 'to', 'groceries']);
    expect(lastWords('a b c d e f g h i j', 8)).toEqual(['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
    expect(lastWords('   ')).toEqual([]);
  });
});

describe('tagWords', () => {
  const keyed = { mode: 'continuous' as const, wake: true, wakePhrase: 'sort to', commands: true };
  const words = (s: string) => s.split(' ');
  it('tags the keyword phrase, split, and the commands', () => {
    expect(tagWords(words('okay sort to groceries'), keyed)).toEqual([null, 'wake', 'wake', null]);
    expect(tagWords(words('split half to rent'), keyed)).toEqual(['split', null, null, null]);
    expect(tagWords(words('undo'), keyed)).toEqual(['undo']);
    expect(tagWords(words('skip it'), keyed)).toEqual(['skip', null]);
  });
  it('trash counts only after the keyword when the keyword is needed', () => {
    expect(tagWords(words('trash'), keyed)).toEqual([null]);
    expect(tagWords(words('sort to trash'), keyed)).toEqual(['wake', 'wake', 'trash']);
    expect(tagWords(words('trash'), { ...keyed, wake: false })).toEqual(['trash']);
  });
  it('has no keyword or split in push to talk, and no commands when they are off', () => {
    expect(tagWords(words('sort to split undo'), { ...keyed, mode: 'push' })).toEqual([null, null, null, 'undo']);
    expect(tagWords(words('undo skip'), { ...keyed, commands: false })).toEqual([null, null]);
  });
});

describe('stripAnnotations', () => {
  it('removes sound notes in [] and ()', () => {
    expect(stripAnnotations(' [typing] sort to rent (keyboard clacking)')).toBe('sort to rent');
    expect(stripAnnotations('[sounds of water]')).toBe('');
    expect(stripAnnotations('a [x] b (y) c')).toBe('a b c');
  });
  it('removes a note still open at the end', () => {
    expect(stripAnnotations('sort to [typ')).toBe('sort to');
    expect(stripAnnotations('okay (key')).toBe('okay');
  });
});
