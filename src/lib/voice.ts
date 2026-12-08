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
  /** Works without the keyword too ("undo", "skip"): said alone, it's hardly conversation. */
  bare?: boolean;
}

const COMMAND_WORDS: Record<VoiceCommand, string[]> = {
  trash: ['trash'],
  skip: ['skip'],
  undo: ['undo'],
};
const BARE_COMMANDS = new Set<VoiceCommand>(['skip', 'undo']);

/** Said before a split when the keyword is on: "split half to groceries and half to rent". */
export const SPLIT_WORD = 'split';

/** The last `n` words of a transcript, for the live strip. */
export const lastWords = (text: string, n = 8): string[] => text.split(/\s+/).filter(Boolean).slice(-n);

export type WordTag = 'wake' | 'split' | 'undo' | 'skip' | 'trash';

/**
 * Which of the words just heard are keywords, for coloring the live strip: the keyword phrase and
 * "split" (only when listening needs the keyword), and the commands. Same rules as the sorting:
 * the keyword phrase is matched by sound-alike, "skip" and "undo" count alone, and "trash" counts
 * only after the keyword when the keyword is needed.
 */
export function tagWords(words: string[], v: Pick<VoiceSettings, 'mode' | 'wake' | 'wakePhrase' | 'commands'>): (WordTag | null)[] {
  const tags: (WordTag | null)[] = words.map(() => null);
  const norm = words.map(normalize);
  const keyed = v.mode === 'continuous' && v.wake;
  let wakeEnd = -1;
  if (keyed) {
    const want = normalize(v.wakePhrase);
    const n = want ? want.split(' ').length : 0;
    for (let i = 0; n && i + n <= words.length; i++) {
      if (similarity(norm.slice(i, i + n).join(' '), want) < 0.7) continue;
      for (let j = i; j < i + n; j++) tags[j] = 'wake';
      wakeEnd = i + n - 1;
    }
    norm.forEach((w, i) => {
      if (w === SPLIT_WORD && !tags[i]) tags[i] = 'split';
    });
  }
  if (v.commands) {
    norm.forEach((w, i) => {
      if (tags[i]) return;
      if (w === 'undo' || w === 'skip') tags[i] = w;
      else if (w === 'trash' && (!keyed || (wakeEnd >= 0 && wakeEnd < i))) tags[i] = 'trash';
    });
  }
  return tags;
}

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
      if (free.length)
        out.push({ id: `cmd:${cmd}`, label: cmd[0].toUpperCase() + cmd.slice(1), names: free, bare: BARE_COMMANDS.has(cmd as VoiceCommand) });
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
      for (const v of phraseVariants(n, t.bare ? undefined : wake)) {
        phrases.push(v);
        owner.push(i);
      }
    }
  });
  return { phrases, owner, spoken };
}

/**
 * Targets for answering "which one?": only the confused ones, each also known by the words that
 * set it apart. "Fun John" / "John fun money" against "Fun Jane" / "Jane fun money" adds
 * "John" and "Jane", so the answer can be one word.
 */
export function choiceTargets(targets: VoiceTarget[], ids: string[]): VoiceTarget[] {
  const chosen = ids.map((id) => targets.find((t) => t.id === id)).filter((t): t is VoiceTarget => !!t);
  const wordsOf = (t: VoiceTarget) => new Set(t.names.flatMap((n) => normalize(n).split(' ')));
  return chosen.map((t) => {
    const others = new Set(chosen.filter((o) => o !== t).flatMap((o) => [...wordsOf(o)]));
    const own = t.names.map((n) => n.split(' ').filter((w) => !others.has(normalize(w))).join(' ')).filter(Boolean);
    return { ...t, bare: true, names: [...new Set([...t.names, ...own])] };
  });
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

/**
 * True when every word heard is (about) a word of the name, and the name has more: "fund money"
 * is part of "Jane fun money". Used to ask "which one?" when part of several names was said.
 */
export function partOf(heard: string, name: string): boolean {
  const h = normalize(heard).split(' ').filter(Boolean);
  const n = normalize(name).split(' ');
  if (!h.length || h.length >= n.length) return false;
  return h.every((w) => n.some((x) => similarity(w, x) >= 0.75));
}

/**
 * Whisper writes non-speech sounds as notes: "[typing]", "(keyboard clacking)". They are not
 * words, so they are removed. A note still open at the end ("[typ") is a live partial.
 */
export function stripAnnotations(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/[[(][^\])]*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface RecognizeResult {
  text: string;
  /** Only sound notes were heard ("[typing]"): nothing to act on or show. */
  silent?: boolean;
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
  // Targets that need no keyword compare with the whole transcript.
  const said = (i: number) => (targets[i].bare ? text : words);
  const sims = set.spoken.map((names, i) => Math.max(0, ...names.map((n) => similarity(said(i), n))));
  const spelled = set.spoken.map((names, i) => Math.max(0, ...names.map((n) => textSimilarity(said(i), n))));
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
  let best = targets[pick]?.id ?? null;
  let id = confidence >= opts.minConfidence ? best : null;
  // Rejected, and the top targets are close to each other: say which ones were confused.
  let ambiguous: string[] = [];
  if (!id && text && r.noSpeech <= 0.8) {
    const top = sims[textBest] ?? 0;
    // Looser than NEAR: "fun money" is only part of "Jane fun money", but clearly about it.
    const byText = top >= 0.6 ? targets.filter((_, i) => sims[i] >= 0.6 && top - sims[i] < TEXT_MARGIN).map((t) => t.id) : [];
    const byScore = ranking.filter((x) => x.id !== 'other' && x.p >= 0.2).map((x) => x.id);
    const partIdx = targets.flatMap((t, i) => (!t.id.startsWith('cmd:') && t.names.some((n) => partOf(said(i), n)) ? [i] : []));
    const byPart = partIdx.map((i) => targets[i].id);
    ambiguous = (byText.length > 1 ? byText : byScore.length > 1 ? byScore : byPart.length > 1 ? byPart : []).slice(0, 3);
    // Part of exactly one bin's name ("gas" for "Car gas"): that bin, unless the scores favor
    // another one. The full phrase scores low because it wasn't said, so "something else" wins
    // the scores; the words themselves are clear.
    const only = partIdx.length === 1 ? partIdx[0] : -1;
    if (!ambiguous.length && only >= 0 && post.every((p, i) => i === only || p < post[only])) {
      id = best = targets[only].id;
      confidence = Math.max(post[only], sims[only]);
      via = 'text';
    }
  }
  return { id, best, confidence, via, text, ranking, ambiguous };
}

/**
 * Which bin a split part names ("half to <groceries>"), from the scores of each bin's names said
 * at that point and the transcript's words there. A bin was surely meant, so there is no
 * "something else" here: only which bin, and whether it's clear.
 */
export function pickPart(
  scores: number[],
  targets: VoiceTarget[],
  set: PhraseSet,
  heard: string,
  minConfidence: number,
): { id: string | null; best: string | null; confidence: number; ambiguous: string[] } {
  const spelled = set.spoken.map((names) => Math.max(0, ...names.map((n) => textSimilarity(heard, n))));
  const order = spelled.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]);
  if (order[0] && order[0][0] >= TEXT_MATCH && order[0][0] - (order[1]?.[0] ?? 0) >= TEXT_MARGIN) {
    const id = targets[order[0][1]].id;
    return { id, best: id, confidence: order[0][0], ambiguous: [] };
  }
  const mass = targets.map((_, i) => lse(scores.filter((_, j) => set.owner[j] === i)));
  const z = lse(mass);
  const post = mass.map((m) => Math.exp(m - z)).map((p, i) => [p, i] as const).sort((a, b) => b[0] - a[0]);
  const best = targets[post[0][1]].id;
  const confidence = post[0][0];
  if (confidence >= minConfidence) return { id: best, best, confidence, ambiguous: [] };
  const close = post.filter(([p]) => p >= 0.15).map(([, i]) => targets[i].id).slice(0, 3);
  return { id: null, best, confidence, ambiguous: close.length > 1 ? close : [best] };
}

/** The bin a typed name means: a name that starts with it, else the closest name by spelling or sound. */
export function matchTyped(text: string, targets: VoiceTarget[]): { id: string } | { error: string } {
  const q = normalize(text);
  const starts = targets.filter((t) => t.names.some((n) => normalize(n).startsWith(q) || normalize(n).split(' ').some((w) => w.startsWith(q))));
  if (starts.length === 1) return { id: starts[0].id };
  const pool = starts.length ? starts : targets;
  const ranked = pool.map((t) => ({ t, s: Math.max(...t.names.map((n) => similarity(q, n))) })).sort((a, b) => b.s - a.s);
  if (ranked[0] && ranked[0].s >= 0.6 && ranked[0].s - (ranked[1]?.s ?? 0) >= TEXT_MARGIN) return { id: ranked[0].t.id };
  const close = ranked.filter((r) => r.s >= 0.5).slice(0, 3).map((r) => r.t.label);
  return { error: close.length > 1 ? `“${text}”: ${close.join(' or ')}?` : `No bin called “${text}”` };
}
