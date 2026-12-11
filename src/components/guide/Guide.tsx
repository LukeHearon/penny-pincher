import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore, closeGuide, setView, type View } from '../../store';
import {
  allPages,
  DEFAULT_PAGE_ID,
  findPage,
  pagePreview,
  pageSearchText,
  partOfPage,
  TARGET_VIEW,
  tokenize,
  type Block,
  type Page,
  type Part,
} from '../../lib/guide';
import { GUIDE } from '../../lib/guidePages';
import { LiveControl } from './LiveControls';
import { findTargets, setHighlight } from './Highlight';

// The guide: a panel docked on the right of the window, next to the app rather than over it. It
// outlines the parts of the app it talks about, and some pages embed the app's real controls.
// Pages are data in lib/guidePages.ts.

const VIEW_NAMES: Record<View, string> = { sort: 'Sort', ledger: 'Ledger', statements: 'Statements', calendar: 'Calendar', budget: 'Budget', rules: 'Rules' };

const WIDTH_KEY = 'penny:guide-width';
const NAV_KEY = 'penny:guide-nav';
const MIN_WIDTH = 320;
const MAX_WIDTH = 760;

/** Where the guide was when it was last closed, so it opens there again. */
let lastPage = DEFAULT_PAGE_ID;

interface Entry {
  page: string;
  heading?: string;
}

export function Guide() {
  const request = useStore((s) => s.ui.guide);
  const [hist, setHist] = useState<{ entries: Entry[]; index: number }>(() => ({
    entries: [{ page: findPage(request?.page) ? request!.page! : lastPage, heading: request?.heading }],
    index: 0,
  }));
  const here = hist.entries[hist.index];
  const page = findPage(here.page) ?? findPage(DEFAULT_PAGE_ID)!;
  const [width, setWidth] = useState(() => clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || 520));
  const [navOpen, setNavOpen] = useState(() => localStorage.getItem(NAV_KEY) !== 'closed');
  const [query, setQuery] = useState('');
  const scroller = useRef<HTMLDivElement>(null);

  const navigate = (to: string, heading?: string) => {
    if (!findPage(to)) return;
    setQuery('');
    setHist((h) => {
      const entries = [...h.entries.slice(0, h.index + 1), { page: to, heading }];
      return { entries, index: entries.length - 1 };
    });
  };
  const go = (d: -1 | 1) => setHist((h) => ({ ...h, index: Math.max(0, Math.min(h.entries.length - 1, h.index + d)) }));

  // A new openGuide(page) call while the guide is open.
  const seq = request?.seq;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (request?.page) navigate(request.page, request.heading);
  }, [seq]);

  useEffect(() => {
    lastPage = page.id;
    const el = here.heading ? document.getElementById(`guide-${here.heading}`) : null;
    if (el) el.scrollIntoView({ block: 'start' });
    else scroller.current?.scrollTo({ top: 0 });
  }, [hist]);

  // Never leave an outline lit when the guide closes or the page changes under the pointer.
  useEffect(() => () => setHighlight(null), []);
  useEffect(() => setHighlight(null), [page.id]);

  useEffect(() => localStorage.setItem(NAV_KEY, navOpen ? 'open' : 'closed'), [navOpen]);
  useEffect(() => localStorage.setItem(WIDTH_KEY, String(width)), [width]);
  // Fixed-position things that belong to the app (toasts) keep clear of the panel.
  useEffect(() => {
    document.documentElement.style.setProperty('--guide-w', `${width}px`);
    return () => void document.documentElement.style.removeProperty('--guide-w');
  }, [width]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    const move = (ev: PointerEvent) => setWidth(clampWidth(w0 + (x0 - ev.clientX)));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (query) setQuery('');
      else closeGuide();
    } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.stopPropagation();
      e.preventDefault();
      go(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };

  return (
    <aside className="guide" style={{ width }} onKeyDown={onKeyDown} aria-label="Guide">
      <div className="guide-resize" onPointerDown={startResize} />
      <header className="guide-head">
        <button className="icon-btn" onClick={() => setNavOpen((o) => !o)} data-tip={navOpen ? 'Hide contents' : 'Show contents'} aria-pressed={navOpen}>
          ☰
        </button>
        <button className="icon-btn" onClick={() => go(-1)} disabled={hist.index === 0} data-tip="Back  ⌥←" aria-label="Back">
          ‹
        </button>
        <button className="icon-btn" onClick={() => go(1)} disabled={hist.index === hist.entries.length - 1} data-tip="Forward  ⌥→" aria-label="Forward">
          ›
        </button>
        <input className="guide-search" type="search" placeholder="Search the guide" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="icon-btn" onClick={closeGuide} data-tip="Close  Esc" aria-label="Close the guide">
          ×
        </button>
      </header>
      <div className="guide-body">
        {navOpen && !query && <GuideNav active={page.id} onSelect={(id) => navigate(id)} />}
        <div ref={scroller} className="guide-scroll">
          {query.trim() ? <SearchResults query={query} onSelect={(id) => navigate(id)} /> : <GuidePage page={page} onNavigate={navigate} />}
        </div>
      </div>
    </aside>
  );
}

function clampWidth(w: number) {
  const max = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, (typeof window !== 'undefined' ? window.innerWidth : 1200) * 0.6));
  return Math.round(Math.max(MIN_WIDTH, Math.min(max, w)));
}

function GuideNav({ active, onSelect }: { active: string; onSelect: (id: string) => void }) {
  const activePart = partOfPage(active)?.id;
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setClosed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <nav className="guide-nav" aria-label="Guide contents">
      {GUIDE.map((part) => {
        const open = !closed.has(part.id);
        return (
          <div key={part.id} className="gn-part">
            <button className={`gn-part-title ${part.id === activePart ? 'here' : ''}`} onClick={() => toggle(part.id)} aria-expanded={open}>
              <span className={`gn-caret ${open ? 'open' : ''}`}>▸</span>
              {part.title}
            </button>
            {open && (
              <ul>
                {part.pages.map((p) => (
                  <li key={p.id}>
                    <button className={`gn-page ${p.id === active ? 'active' : ''}`} aria-current={p.id === active ? 'page' : undefined} onClick={() => onSelect(p.id)}>
                      {p.title}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}

function SearchResults({ query, onSelect }: { query: string; onSelect: (id: string) => void }) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits: { part: Part; page: Page }[] = useMemo(
    () => GUIDE.flatMap((part) => part.pages.filter((p) => words.every((w) => pageSearchText(p).includes(w))).map((page) => ({ part, page }))),
    [query],
  );
  if (!hits.length) return <p className="muted guide-empty">Nothing in the guide matches “{query.trim()}”.</p>;
  return (
    <ul className="guide-results">
      {hits.map(({ part, page }) => (
        <li key={page.id}>
          <button onClick={() => onSelect(page.id)}>
            <small>{part.title}</small>
            <strong>{page.title}</strong>
            <span>{pagePreview(page)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function GuidePage({ page, onNavigate }: { page: Page; onNavigate: (page: string, heading?: string) => void }) {
  const view = useStore((s) => s.ui.view);
  const pages = allPages();
  const i = pages.findIndex((p) => p.id === page.id);
  const prev = pages[i - 1];
  const next = pages[i + 1];
  const md = (text: string) => <Inline text={text} onNavigate={onNavigate} />;
  return (
    <article className="guide-page" key={page.id}>
      <small className="guide-crumb">{partOfPage(page.id)?.title}</small>
      <h1>{page.target ? <Anchor target={page.target}>{page.title}</Anchor> : page.title}</h1>
      {page.view && page.view !== view && (
        <button className="btn small guide-open-tab" onClick={() => setView(page.view!)}>
          Open the {VIEW_NAMES[page.view]} tab
        </button>
      )}
      {page.blocks.map((b, k) => (
        <BlockView key={k} b={b} md={md} />
      ))}
      <footer className="guide-foot">
        {prev ? (
          <button className="guide-step" onClick={() => onNavigate(prev.id)}>
            <small>Previous</small>‹ {prev.title}
          </button>
        ) : (
          <span />
        )}
        {next && (
          <button className="guide-step next" onClick={() => onNavigate(next.id)}>
            <small>Next</small>
            {next.title} ›
          </button>
        )}
      </footer>
    </article>
  );
}

function BlockView({ b, md }: { b: Block; md: (text: string) => ReactNode }) {
  switch (b.kind) {
    case 'p':
      return <p>{md(b.text)}</p>;
    case 'note':
      return <p className="guide-note">{md(b.text)}</p>;
    case 'h':
      return <h2 id={`guide-${b.id}`}>{b.text}</h2>;
    case 'ul':
      return (
        <ul>
          {b.items.map((t, i) => (
            <li key={i}>{md(t)}</li>
          ))}
        </ul>
      );
    case 'ol':
      return (
        <ol>
          {b.items.map((t, i) => (
            <li key={i}>{md(t)}</li>
          ))}
        </ol>
      );
    case 'live':
      return <LiveControl id={b.control} />;
  }
}

function Inline({ text, onNavigate }: { text: string; onNavigate: (page: string, heading?: string) => void }) {
  return (
    <>
      {tokenize(text).map((t, i) => {
        switch (t.kind) {
          case 'text':
            return t.text;
          case 'bold':
            return <strong key={i}>{t.text}</strong>;
          case 'em':
            return <em key={i}>{t.text}</em>;
          case 'key':
            return <kbd key={i}>{t.text}</kbd>;
          case 'link':
            return (
              <Anchor key={i} target={t.target} page={t.page} heading={t.heading} onNavigate={onNavigate}>
                {t.text}
              </Anchor>
            );
        }
      })}
    </>
  );
}

const PREVIEW_DELAY = 450;

/**
 * A term in the guide. With `target`, hovering outlines that part of the app, and clicking opens the
 * tab it is on if it isn't on screen. With `page`, clicking opens that guide page, and a longer
 * hover previews it.
 */
function Anchor({
  target,
  page,
  heading,
  onNavigate,
  children,
}: {
  target?: string;
  page?: string;
  heading?: string;
  onNavigate?: (page: string, heading?: string) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [preview, setPreview] = useState<DOMRect | null>(null);
  const to = page ? findPage(page) : undefined;
  useEffect(() => () => clearTimeout(timer.current), []);

  const enter = () => {
    if (target) setHighlight(target);
    if (to) timer.current = setTimeout(() => ref.current && setPreview(ref.current.getBoundingClientRect()), PREVIEW_DELAY);
  };
  const leave = () => {
    if (target) setHighlight(null);
    clearTimeout(timer.current);
    setPreview(null);
  };
  const click = () => {
    if (to) {
      leave();
      onNavigate?.(to.id, heading);
    } else if (target && !findTargets(target).length) {
      const v = TARGET_VIEW[target];
      if (v) setView(v);
    }
  };

  const cls = ['guide-anchor', target ? 'points' : '', to ? 'xref' : ''].filter(Boolean).join(' ');
  return (
    <span ref={ref} className={cls} onPointerEnter={enter} onPointerLeave={leave} onClick={click} role={to ? 'link' : undefined}>
      {children}
      {preview && to && <Preview page={to} rect={preview} />}
    </span>
  );
}

function Preview({ page, rect }: { page: Page; rect: DOMRect }) {
  const w = 280;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.left));
  const below = rect.bottom + 140 < window.innerHeight;
  return createPortal(
    <div className="guide-preview" style={{ left, width: w, ...(below ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }) }}>
      <strong>{page.title}</strong>
      <p>{pagePreview(page)}</p>
    </div>,
    document.body,
  );
}
