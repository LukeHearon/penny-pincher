import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';

// ---------------------------------------------------------------------------
// Tooltips: any element with data-tip="..." gets a styled tooltip after a short hover.
// ---------------------------------------------------------------------------

export function TooltipHost() {
  const [tip, setTip] = useState<{ text: string; rect: DOMRect } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let current: HTMLElement | null = null;
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      current = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || document.body.classList.contains('is-dragging')) return;
      const el = (e.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null;
      if (el === current) return;
      clear();
      if (!el || !el.dataset.tip) return;
      current = el;
      timer = setTimeout(() => {
        if (current === el && el.isConnected) setTip({ text: el.dataset.tip!, rect: el.getBoundingClientRect() });
      }, 420);
    };
    window.addEventListener('pointerover', over);
    window.addEventListener('pointerdown', clear, true);
    window.addEventListener('keydown', clear, true);
    window.addEventListener('wheel', clear, { passive: true });
    return () => {
      window.removeEventListener('pointerover', over);
      window.removeEventListener('pointerdown', clear, true);
      window.removeEventListener('keydown', clear, true);
      window.removeEventListener('wheel', clear);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip || !ref.current) return setPos(null);
    const t = ref.current.getBoundingClientRect();
    const { rect } = tip;
    const below = rect.top - t.height - 10 < 4;
    const x = Math.max(6, Math.min(window.innerWidth - t.width - 6, rect.left + rect.width / 2 - t.width / 2));
    const y = below ? rect.bottom + 8 : rect.top - t.height - 8;
    setPos({ x, y, below });
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={ref}
      className="tooltip"
      style={{ left: pos ? pos.x : -9999, top: pos ? pos.y : 0, opacity: pos ? 1 : 0 }}
    >
      {tip.text.split('\n').map((line, i) => (
        <div key={i} className={i === 0 && tip.text.includes('\n') ? 'tip-title' : ''}>
          {line}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Context menu (right-click).
// ---------------------------------------------------------------------------

export interface MenuItem {
  label: string;
  run?: () => void;
  danger?: boolean;
  disabled?: boolean;
  shortcut?: string;
  checked?: boolean;
  separator?: boolean;
}

const useMenu = create<{ menu: { x: number; y: number; items: MenuItem[] } | null }>(() => ({ menu: null }));

export function openMenu(e: { clientX: number; clientY: number; preventDefault?: () => void }, items: MenuItem[]) {
  e.preventDefault?.();
  useMenu.setState({ menu: { x: e.clientX, y: e.clientY, items } });
}

export function closeMenu() {
  useMenu.setState({ menu: null });
}

export function ContextMenuHost() {
  const menu = useMenu((s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    if (!menu || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    setPos({
      x: Math.min(menu.x, window.innerWidth - r.width - 6),
      y: menu.y + r.height > window.innerHeight - 6 ? Math.max(6, menu.y - r.height) : menu.y,
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
      if (e.type === 'pointerdown' && ref.current?.contains(e.target as Node)) return;
      closeMenu();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  if (!menu) return null;
  return (
    <div
      ref={ref}
      className="context-menu"
      style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, opacity: pos ? 1 : 0 }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.items.map((it, i) =>
        it.separator ? (
          <div key={i} className="cm-sep" />
        ) : (
          <button
            key={i}
            className={`cm-item ${it.danger ? 'danger' : ''}`}
            disabled={it.disabled}
            onClick={() => {
              closeMenu();
              it.run?.();
            }}
          >
            <span className="cm-check">{it.checked ? '✓' : ''}</span>
            <span className="cm-label">{it.label}</span>
            {it.shortcut && <span className="cm-shortcut">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Anchored popovers (bin contents, quick add, notes).
// ---------------------------------------------------------------------------

/**
 * Open/close state for a popover that a button toggles. `toggle` is the button's onClick; `close` is
 * the Popover's onClose. The button's box is read during the click: React clears the event's
 * currentTarget afterwards, and a state updater can run later, during render (reading it there
 * threw and blanked the app). A click right after the Popover closed itself (its outside
 * pointerdown fires first) leaves it closed, so clicking the button again closes the popover.
 */
export function usePopoverToggle() {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const closedAt = useRef(0);
  const toggle = (e: { currentTarget: Element }) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (performance.now() - closedAt.current < 400) return;
    setAnchor((a) => (a ? null : rect));
  };
  const close = useCallback(() => {
    closedAt.current = performance.now();
    setAnchor(null);
  }, []);
  return { anchor, toggle, close };
}

export function Popover({
  anchor,
  onClose,
  children,
  className = '',
  width = 300,
  closeOnOutside = true,
}: {
  anchor: DOMRect | null;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  width?: number;
  closeOnOutside?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; origin: string } | null>(null);

  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const h = ref.current.offsetHeight;
    const spaceBelow = window.innerHeight - anchor.bottom;
    const below = spaceBelow > h + 12 || spaceBelow > anchor.top;
    const x = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.left + anchor.width / 2 - width / 2));
    const y = below ? anchor.bottom + 8 : Math.max(8, anchor.top - h - 8);
    setPos({ x, y, origin: below ? 'top center' : 'bottom center' });
  }, [anchor, width, children]);

  useEffect(() => {
    if (!closeOnOutside) return;
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current?.contains(t) || t.closest?.('.context-menu')) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    // Defer so the click that opened it doesn't close it.
    const id = setTimeout(() => window.addEventListener('pointerdown', down, true));
    window.addEventListener('keydown', key);
    return () => {
      clearTimeout(id);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [onClose, closeOnOutside]);

  if (!anchor) return null;
  return (
    <div
      ref={ref}
      className={`popover-panel ${className}`}
      style={{
        width,
        left: pos?.x ?? -9999,
        top: pos?.y ?? 0,
        transformOrigin: pos?.origin,
        // Not visibility:hidden while measuring, so inputs inside can take focus right away.
        opacity: pos ? undefined : 0,
      }}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}
