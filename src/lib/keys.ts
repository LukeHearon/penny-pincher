import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

const CODE_MAP: Record<string, string> = {
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', Backquote: '`', Backslash: '\\', Space: 'space',
};

/**
 * Layout-independent key name from a keyboard event. Uses the physical key so Shift+1 and
 * Option+1 (which type "!" and "¡" on a Mac) still read as "1".
 */
export function keyFromEvent(e: KeyboardEvent | ReactKeyboardEvent): string {
  const code = e.code || '';
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad') && /^\d$/.test(code.slice(6))) return code.slice(6);
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  if (CODE_MAP[code]) return CODE_MAP[code];
  return (e.key || '').toLowerCase();
}

/** Keys used by the app itself, which bins can't take. */
export const RESERVED_KEYS = new Set([
  'enter', 'space', 'backspace', 'escape', 'tab', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown',
  'e', 'n', 'u', 'i', 'm', '/', '[', ']', 'shift', 'alt', 'meta', 'control',
]);

export function keyLabel(k?: string): string {
  if (!k) return '';
  if (k === 'space') return '␣';
  return k.length === 1 ? k.toUpperCase() : k;
}

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}
