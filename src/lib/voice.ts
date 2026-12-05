// Voice sorting: turn what the recognizer heard into a bin (or a command).
//
// The recognizer (voice/penny-voice.cpp, through /api/voice/recognize) returns two things:
//  - a log probability for every phrase we asked about: how likely the audio is to be exactly
//    that phrase. This works even when a free transcript would be spelled wrong ("Becky", "tide").
//  - a free transcript and its own log probability: the best guess at what was said, whatever it was.
//
// `decide` combines them. Each target (bin or command) collects the probability of its phrases.
// The free transcript counts for a target when it reads like that target's name, and counts as
// "something else" when it doesn't: that is what rejects ordinary conversation.

import type { Bin } from './types';

export type VoiceMode = 'push' | 'continuous';
/** score: phrase likelihoods; transcript: fuzzy text match; hybrid: text match when clear, else scores. */
export type VoiceMethod = 'hybrid' | 'score' | 'transcript';

export interface VoiceSettings {
  enabled: boolean;
  mode: VoiceMode;
  /** Hold this key (keyFromEvent name) to talk in push-to-talk mode. */
  pushKey: string;
  method: VoiceMethod;
  /** Continuous mode only: a phrase must start with the keyword ("sort to bills"). */
  wake: boolean;
  wakePhrase: string;
  /** Whisper model file name in whisper.cpp/models. Empty: the server picks one. */
  model: string;
  /** 0..1: below this the app says what it heard and does nothing. */
  minConfidence: number;
  /** Also listen for "trash", "skip" and "undo". */
  commands: boolean;
}

export function defaultVoiceSettings(): VoiceSettings {
  return {
    enabled: false,
    mode: 'push',
    pushKey: '`',
    method: 'hybrid',
    wake: true,
    wakePhrase: 'sort to',
    model: '',
    minConfidence: 0.6,
    commands: true,
  };
}

export type VoiceCommand = 'trash' | 'skip' | 'undo';

export interface VoiceTarget {
  /** Bin id, or `cmd:trash` / `cmd:skip` / `cmd:undo`. */
  id: string;
  label: string;
  /** What to say (without the keyword). */
  names: string[];
}

const COMMAND_WORDS: Record<VoiceCommand, string[]> = {
  trash: ['trash'],
  skip: ['skip'],
  undo: ['undo'],
};

export const commandOf = (id: string): VoiceCommand | null => (id.startsWith('cmd:') ? (id.slice(4) as VoiceCommand) : null);

/**
 * A bin name as it would be said: emoji and symbols dropped ("Fun · Jane" → "Fun Jane"),
 * "&" read as "and".
 */
export function spokenName(name: string): string {
  return name
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Split a comma-separated alias field into names. */
export function parseAliases(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function voiceTargets(bins: Bin[], withCommands: boolean): VoiceTarget[] {
  const out: VoiceTarget[] = bins.map((b) => ({
    id: b.id,
    label: b.name,
    names: [...new Set([spokenName(b.name), ...(b.voice ?? []).map(spokenName)].filter(Boolean))],
  }));
  if (withCommands) {
    for (const [cmd, words] of Object.entries(COMMAND_WORDS)) {
      // A bin with the same spoken name wins over the command.
      const taken = new Set(out.flatMap((t) => t.names.map(normalize)));
      const free = words.filter((w) => !taken.has(normalize(w)));
      if (free.length) out.push({ id: `cmd:${cmd}`, label: cmd[0].toUpperCase() + cmd.slice(1), names: free });
    }
  }
  return out;
}

const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The exact strings to score for one name. Whisper's spelling of a short utterance varies in
 * case, and each spelling is a different token sequence, so a few likely ones are scored.
 */
export function phraseVariants(name: string, wake?: string): string[] {
  const w = wake?.trim();
  const full = w ? `${w} ${name}` : name;
  const lowerFirstOfName = w ? `${w} ${name.charAt(0).toLowerCase()}${name.slice(1)}` : full;
  return [...new Set([capFirst(full), full.toLowerCase(), capFirst(lowerFirstOfName)])];
}

export interface PhraseSet {
  phrases: string[];
  /** Index into targets for each phrase. */
  owner: number[];
  /** Plain spoken names per target (without the keyword), for text matching. */
  spoken: string[][];
}

export function buildPhrases(targets: VoiceTarget[], wake?: string): PhraseSet {
  const phrases: string[] = [];
  const owner: number[] = [];
  const spoken: string[][] = [];
  targets.forEach((t, i) => {
    spoken.push(t.names);
    for (const n of t.names) {
      for (const v of phraseVariants(n, wake)) {
        phrases.push(v);
        owner.push(i);
      }
    }
  });
  return { phrases, owner, spoken };
}

/** The words to prime the free transcript with, so it spells bin names the way they are written. */
export function transcriptPrompt(targets: VoiceTarget[]): string {
  return targets.flatMap((t) => t.names).join(', ') + '.';
}

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * A rough sound key: consonants only, with letters that sound alike merged. "tithe" and "tight"
 * both become "tt", "Jane" and "Jain" "jn", "rent" and "rant" "rnt".
 */
export function soundKey(s: string): string {
  return normalize(s)
    .replace(/ /g, '')
    .replace(/ght/g, 't')
    .replace(/ph/g, 'f')
    .replace(/th/g, 't')
    .replace(/[dt]/g, 't')
    .replace(/ck|[cqkg]/g, 'k')
    .replace(/[zs]/g, 's')
    .replace(/[bp]/g, 'b')
    .replace(/[vf]/g, 'f')
    .replace(/(?!^)[aeiouyhw]/g, '')
    .replace(/[aeiouy]/g, 'a')
    .replace(/(.)\1+/g, '$1');
}

const ratio = (p: string, q: string) => (p || q ? 1 - levenshtein(p, q) / Math.max(p.length, q.length) : 0);

/** 0..1 likeness of two phrases as spelled. Spaces are ignored too ("funjane" = "fun jane"). */
export function textSimilarity(a: string, b: string): number {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return 0;
  return Math.max(ratio(x, y), ratio(x.replace(/ /g, ''), y.replace(/ /g, '')));
}

/**
 * 0..1 likeness of two phrases as spelled or as said: spellings that sound the same count
 * ("tight" ≈ "tithe"), as long as they share some letters too.
 */
export function similarity(a: string, b: string): number {
  const t = textSimilarity(a, b);
  return t < 0.4 ? t : Math.max(t, ratio(soundKey(a), soundKey(b)));
}

/**
 * Where the keyword was said in a transcript. Words before it ("okay so…") become the `lead`,
 * which the recognizer forces before each phrase, so the keyword doesn't have to open the
 * utterance. `tail` is the transcript from the keyword on, `after` what follows it. `end` is true when the transcript
 * ends with the keyword (the bin name may come in the next utterance).
 */
export function findWake(text: string, wake: string): { lead: string; tail: string; after: string; end: boolean } | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const want = normalize(wake);
  const n = want.split(' ').length;
  if (!want || !words.length) return null;
  let best = -1;
  let bestSim = 0;
  for (let i = 0; i + n <= words.length; i++) {
    const sim = similarity(words.slice(i, i + n).join(' '), want);
    // The last match wins: "sort to… no, sort to rent" means rent.
    if (sim >= 0.7 && sim >= bestSim - 0.05) {
      best = i;
      bestSim = sim;
    }
  }
  if (best < 0) return null;
  return {
    lead: words.slice(0, best).join(' '),
    tail: words.slice(best).join(' '),
    after: words.slice(best + n).join(' '),
    end: best + n >= words.length,
  };
}

export interface RecognizeResult {
  text: string;
  /** Log probability of the free transcript; null when it was empty. */
  textLogprob: number | null;
  /** Probability that there was no speech at all. */
  noSpeech: number;
  /** Log probability per phrase, in the order sent. */
  scores: number[];
}

export interface Decision {
  /** Target id to act on, or null when nothing was clear enough. */
  id: string | null;
  /** Best guess even when rejected, for feedback. */
  best: string | null;
  confidence: number;
  /** How the best guess was found. */
  via: 'score' | 'text';
  text: string;
  /** Probability per target id (and 'other'), highest first. */
  ranking: { id: string; p: number }[];
  /** When nothing was picked because two or more targets were about as likely: their ids. */
  ambiguous: string[];
}

/** Transcript at least this like a target's name counts as that target (rather than chatter). */
export const NEAR = 0.8;
/** Transcript at least this like a target's name picks it outright in hybrid mode. */
export const TEXT_MATCH = 0.85;
/** The transcript only counts for one target when it is this much more like it than any other. */
const TEXT_MARGIN = 0.1;

const lse = (xs: number[]) => {
  const m = Math.max(...xs);
  if (!Number.isFinite(m)) return -Infinity;
  return m + Math.log(xs.reduce((a, x) => a + Math.exp(x - m), 0));
};

export function decide(
  r: RecognizeResult,
  targets: VoiceTarget[],
  set: PhraseSet,
  opts: {
    method: VoiceMethod;
    minConfidence: number;
    /**
     * Log odds in favour of the targets over "something else". Pressing the talk key says a bin
     * name is coming, so push-to-talk can trust a misheard transcript less than open listening.
     */
    prior?: number;
    /**
     * The words to compare with the names as text (default: the transcript). With a keyword, the
     * words after it; null when the keyword was required but not heard, so only scores count.
     */
    words?: string | null;
  },
): Decision {
  const text = r.text.trim();
  const words = opts.words === undefined ? text : (opts.words ?? '');
  // Best text likeness per target.
  // Sounds-like for counting the transcript toward a target; spelling for picking it outright.
  const sims = set.spoken.map((names) => Math.max(0, ...names.map((n) => similarity(words, n))));
  const spelled = set.spoken.map((names) => Math.max(0, ...names.map((n) => textSimilarity(words, n))));
  let textBest = -1;
  sims.forEach((s, i) => {
    if (textBest < 0 || s > sims[textBest]) textBest = i;
  });
  // "Fun money" is as like "Jane fun money" as "John fun money": it is no one target's.
  const textRunnerUp = Math.max(0, ...sims.filter((_, i) => i !== textBest));
  const textClear = textBest >= 0 && sims[textBest] - textRunnerUp >= TEXT_MARGIN;

  // Acoustic: each target's phrases, plus the transcript where it reads like the target.
  const prior = opts.prior ?? 0;
  const mass = targets.map((_, i) => lse(r.scores.filter((_, j) => set.owner[j] === i)) + prior);
  let other = -Infinity;
  if (r.textLogprob != null) {
    if (textClear && sims[textBest] >= NEAR) mass[textBest] = lse([mass[textBest], r.textLogprob + prior]);
    else other = r.textLogprob;
  }
  const z = lse([...mass, other]);
  const post = mass.map((m) => (Number.isFinite(z) ? Math.exp(m - z) : 0));
  const ranking = [
    ...targets.map((t, i) => ({ id: t.id, p: post[i] })),
    { id: 'other', p: Number.isFinite(z) ? Math.exp(other - z) : 0 },
  ].sort((a, b) => b.p - a.p);
  const scoreBest = post.indexOf(Math.max(...post));

  let pick = scoreBest;
  let confidence = post[scoreBest] ?? 0;
  let via: Decision['via'] = 'score';
  if (opts.method === 'transcript') {
    pick = textBest;
    confidence = sims[textBest] ?? 0;
    via = 'text';
  } else if (opts.method === 'hybrid' && textClear && spelled[textBest] >= TEXT_MATCH) {
    pick = textBest;
    confidence = Math.max(spelled[textBest], post[textBest]);
    via = 'text';
  }
  if (opts.method === 'transcript' && !textClear) confidence = Math.min(confidence, opts.minConfidence - 0.01);
  if (!text || r.noSpeech > 0.8) confidence = 0;
  const best = targets[pick]?.id ?? null;
  const id = confidence >= opts.minConfidence ? best : null;
  // Rejected, and the top targets are close to each other: say which ones were confused.
  let ambiguous: string[] = [];
  if (!id && text) {
    const top = sims[textBest] ?? 0;
    // Looser than NEAR: "fun money" is only part of "Jane fun money", but clearly about it.
    const byText = top >= 0.6 ? targets.filter((_, i) => sims[i] >= 0.6 && top - sims[i] < TEXT_MARGIN).map((t) => t.id) : [];
    const byScore = ranking.filter((x) => x.id !== 'other' && x.p >= 0.2).map((x) => x.id);
    ambiguous = (byText.length > 1 ? byText : byScore.length > 1 ? byScore : []).slice(0, 3);
  }
  return { id, best, confidence, via, text, ranking, ambiguous };
}
