import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  allLinks,
  allPages,
  DEFAULT_PAGE_ID,
  findPage,
  LIVE_TARGET,
  pageHeadings,
  pagePreview,
  pageSearchText,
  parseLinkTarget,
  partOfPage,
  plainText,
  TARGET_VIEW,
  tokenize,
} from '../src/lib/guide';
import { GUIDE } from '../src/lib/guidePages';

// A wrong target name fails silently in the app (nothing lights up), so every target the guide
// names is checked against the data-help-target attributes in the source.
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

function helpTargets(): Set<string> {
  const found = new Set<string>();
  for (const file of sourceFiles(join(__dirname, '../src/components'))) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/data-help-target="([a-z0-9-]+)"/g)) found.add(m[1]);
    // The header tabs: data-help-target={`tab-${t.id}`}
    if (src.includes('data-help-target={`tab-${t.id}`}')) for (const v of ['sort', 'ledger', 'statements', 'calendar', 'budget', 'rules']) found.add(`tab-${v}`);
  }
  return found;
}

const targets = helpTargets();
const split = (t: string) => t.split(/\s+/).filter(Boolean);

describe('guide structure', () => {
  it('has unique part and page ids', () => {
    const parts = GUIDE.map((p) => p.id);
    const pages = allPages().map((p) => p.id);
    expect(new Set(parts).size).toBe(parts.length);
    expect(new Set(pages).size).toBe(pages.length);
  });

  it('gives every part pages and every page a title and a body', () => {
    for (const part of GUIDE) expect(part.pages.length).toBeGreaterThan(0);
    for (const page of allPages()) {
      expect(page.title.trim()).not.toBe('');
      expect(page.blocks.length).toBeGreaterThan(0);
    }
  });

  it('has unique headings within each page', () => {
    for (const page of allPages()) {
      const ids = pageHeadings(page).map((h) => h.id);
      expect(new Set(ids).size, page.id).toBe(ids.length);
    }
  });

  it('finds pages and their parts', () => {
    expect(findPage(DEFAULT_PAGE_ID)?.id).toBe(DEFAULT_PAGE_ID);
    expect(findPage('nope')).toBeUndefined();
    expect(findPage(null)).toBeUndefined();
    for (const page of allPages()) expect(partOfPage(page.id)?.pages).toContain(page);
  });

  it('has no unclosed markup', () => {
    for (const page of allPages())
      for (const b of page.blocks) {
        const texts = b.kind === 'ul' || b.kind === 'ol' ? b.items : 'text' in b ? [b.text] : [];
        for (const t of texts) {
          const left = plainText(t);
          expect(left.includes('**') || /\]\(/.test(left), `${page.id}: ${t}`).toBe(false);
        }
      }
  });
});

describe('guide links', () => {
  it('points only at targets that exist in the UI', () => {
    for (const l of allLinks()) if (l.target) for (const t of split(l.target)) expect(targets, `${l.page} → ${t}`).toContain(t);
  });

  it('links only to pages and headings that exist', () => {
    for (const l of allLinks()) {
      if (!l.to) continue;
      const to = findPage(l.to);
      expect(to, `${l.page} → @${l.to}`).toBeDefined();
      if (l.heading) expect(pageHeadings(to!).map((h) => h.id), `${l.page} → @${l.to}#${l.heading}`).toContain(l.heading);
    }
  });

  it('maps tabs and live controls to real targets', () => {
    for (const t of Object.keys(TARGET_VIEW)) expect(targets, t).toContain(t);
    for (const t of Object.values(LIVE_TARGET)) for (const x of split(t!)) expect(targets, x).toContain(x);
  });

  it('knows the tab of every target outside the header', () => {
    const header = readFileSync(join(__dirname, '../src/components/Header.tsx'), 'utf8');
    for (const t of targets) {
      if (t.startsWith('tab-') || header.includes(`data-help-target="${t}"`)) continue;
      expect(TARGET_VIEW[t], t).toBeDefined();
    }
  });
});

describe('guide text', () => {
  it('tokenizes inline markup', () => {
    expect(tokenize('Press `Enter` to **throw** into [a bin](bin), see [rules](@rules#learn) or _this_.')).toEqual([
      { kind: 'text', text: 'Press ' },
      { kind: 'key', text: 'Enter' },
      { kind: 'text', text: ' to ' },
      { kind: 'bold', text: 'throw' },
      { kind: 'text', text: ' into ' },
      { kind: 'link', text: 'a bin', target: 'bin' },
      { kind: 'text', text: ', see ' },
      { kind: 'link', text: 'rules', page: 'rules', heading: 'learn', target: undefined },
      { kind: 'text', text: ' or ' },
      { kind: 'em', text: 'this' },
      { kind: 'text', text: '.' },
    ]);
  });

  it('parses link targets', () => {
    expect(parseLinkTarget('bin')).toEqual({ target: 'bin' });
    expect(parseLinkTarget('@rules')).toEqual({ target: undefined, page: 'rules', heading: undefined });
    expect(parseLinkTarget('rollover@rollover#bins')).toEqual({ target: 'rollover', page: 'rollover', heading: 'bins' });
  });

  it('strips markup for search and previews', () => {
    const page = findPage('throwing')!;
    expect(pagePreview(page)).not.toMatch(/[[\]*`]/);
    expect(pageSearchText(page)).toContain('aim assist');
  });
});
