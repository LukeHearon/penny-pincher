let counter = 0;
/** Short unique id; doesn't rely on crypto.randomUUID (not available in every context). */
export function uid(prefix = ''): string {
  counter = (counter + 1) % 1679616;
  return (
    prefix +
    Date.now().toString(36) +
    counter.toString(36).padStart(4, '0') +
    Math.random().toString(36).slice(2, 7)
  );
}
