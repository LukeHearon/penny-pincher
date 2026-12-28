// The in-app guide: types, lookups and the inline-markup tokenizer. The pages themselves are in
// guidePages.ts. Everything here is pure, so tests/guide.test.ts can check the tree and every link.
//
// Inline markup in guide text:
//   **bold**   `key`   _emphasis_
//   [text](target)              hovering the text outlines every element with data-help-target="target"
//   [text](@page) or (@page#h)  clicking the text opens that guide page (and scrolls to heading h)
//   [text](target@page#h)       both

import { GUIDE } from './guidePages';

/** The app's tabs. Kept here (not imported from store.ts) so this module stays free of the app. */
export type GuideView = 'sort' | 'ledger' | 'statements' | 'calendar' | 'budget' | 'rules';

/** A working copy of one of the app's controls, embedded in a page. See components/guide/LiveControls.tsx. */
export type LiveControlId =
  | 'month'
  | 'rollover'
  | 'sport'
  | 'snap'
  | 'behavior'
  | 'budget-scope'
  | 'budget-settings'
  | 'income'
  | 'cards'
  | 'voice-settings'
  | 'sync'
  | 'updates'
  | 'backup'
  | 'data-folder'
  | 'shortcuts'
  | 'bin-keys';

export type Block =
  /** A paragraph. */
  | { kind: 'p'; text: string }
  /** An aside: smaller and dimmer than a paragraph. */
  | { kind: 'note'; text: string }
  /** A bulleted list. */
  | { kind: 'ul'; items: string[] }
  /** A numbered list. */
  | { kind: 'ol'; items: string[] }
  /** A subsection heading. `id` is its anchor for `@page#id` links. */
  | { kind: 'h'; id: string; text: string }
  /** A real control, wired to the open budget. */
  | { kind: 'live'; control: LiveControlId };

export interface Page {
  id: string;
  title: string;
  /** The tab this page is about: the page offers to open it. */
  view?: GuideView;
  /** Hovering the page title outlines this target. */
  target?: string;
  blocks: Block[];
}

export interface Part {
  id: string;
  title: string;
  pages: Page[];
}

/**
 * Targets that exist on one tab only. Clicking a dotted term whose target is not on screen opens
 * that tab, so the outline can show it. Targets in the header are always on screen.
 */
export const TARGET_VIEW: Record<string, GuideView> = {
  ...Object.fromEntries(
    ['calendar', 'note-pad', 'voice-sign', 'scoreboard', 'todo', 'new-bin', 'snap', 'board', 'bin', 'trash', 'hand', 'card-split', 'card-split-items', 'card-note', 'deck', 'sport', 'mic', 'accept-all', 'unsorted', 'rollover'].map((t) => [t, 'sort' as const]),
  ),
  ...Object.fromEntries(['budget-scope', 'budget-settings', 'budget-table', 'budget-foot', 'income'].map((t) => [t, 'budget' as const])),
  ...Object.fromEntries(['category-map', 'rule-list', 'rule-tester'].map((t) => [t, 'rules' as const])),
  ...Object.fromEntries(['cards', 'card-import', 'payments-check', 'amazon'].map((t) => [t, 'statements' as const])),
  ...Object.fromEntries(['calendar-legend', 'calendar-grid'].map((t) => [t, 'calendar' as const])),
  'ledger-export': 'ledger',
};

/** The app elements a live control stands for (space-separated): hovering the control in the guide outlines them. */
export const LIVE_TARGET: Partial<Record<LiveControlId, string>> = {
  month: 'month-picker calendar',
  rollover: 'rollover',
  sport: 'sport',
  snap: 'snap',
  'budget-scope': 'budget-scope',
  'budget-settings': 'budget-settings',
  income: 'income',
  cards: 'cards',
  'bin-keys': 'bin',
};

export function allPages(): Page[] {
  return GUIDE.flatMap((part) => part.pages);
}

export function findPage(id: string | null | undefined): Page | undefined {
  return id ? allPages().find((p) => p.id === id) : undefined;
}

export function partOfPage(pageId: string): Part | undefined {
  return GUIDE.find((part) => part.pages.some((p) => p.id === pageId));
}

export const DEFAULT_PAGE_ID = GUIDE[0].pages[0].id;

export function pageHeadings(page: Page): { id: string; text: string }[] {
  return page.blocks.filter((b): b is Extract<Block, { kind: 'h' }> => b.kind === 'h').map((b) => ({ id: b.id, text: b.text }));
}

/** Every piece of text on a page, in order. */
export function pageTexts(page: Page): string[] {
  const out = [page.title];
  for (const b of page.blocks) {
    if (b.kind === 'p' || b.kind === 'note' || b.kind === 'h') out.push(b.text);
    else if (b.kind === 'ul' || b.kind === 'ol') out.push(...b.items);
  }
  return out;
}

/** The page's text without markup, lowercased, for the guide's search. */
export function pageSearchText(page: Page): string {
  return pageTexts(page).map(plainText).join(' ').toLowerCase();
}

/** The first paragraph without markup, for a cross-reference's hover preview. */
export function pagePreview(page: Page): string {
  const first = page.blocks.find((b): b is Extract<Block, { kind: 'p' }> => b.kind === 'p');
  return first ? plainText(first.text) : '';
}

export type Token =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'key'; text: string }
  | { kind: 'em'; text: string }
  | { kind: 'link'; text: string; target?: string; page?: string; heading?: string };

const TOKEN_RE = /\*\*(.+?)\*\*|`(.+?)`|\[(.+?)\]\((.+?)\)|_(.+?)_/g;

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ kind: 'text', text: text.slice(last, i) });
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'key', text: m[2] });
    else if (m[3] !== undefined) out.push({ kind: 'link', text: m[3], ...parseLinkTarget(m[4]) });
    else out.push({ kind: 'em', text: m[5] });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

/** `target`, `@page`, `@page#heading` or `target@page#heading`. */
export function parseLinkTarget(raw: string): { target?: string; page?: string; heading?: string } {
  const at = raw.indexOf('@');
  if (at === -1) return { target: raw };
  const [page, heading] = raw.slice(at + 1).split('#');
  return { target: raw.slice(0, at) || undefined, page: page || undefined, heading: heading || undefined };
}

export function plainText(text: string): string {
  return tokenize(text)
    .map((t) => t.text)
    .join('');
}

/** Every link on every page, for the link checks in the tests. */
export function allLinks(): { page: string; target?: string; to?: string; heading?: string }[] {
  const out: { page: string; target?: string; to?: string; heading?: string }[] = [];
  for (const page of allPages()) {
    if (page.target) out.push({ page: page.id, target: page.target });
    for (const text of pageTexts(page))
      for (const t of tokenize(text)) if (t.kind === 'link') out.push({ page: page.id, target: t.target, to: t.page, heading: t.heading });
  }
  return out;
}
