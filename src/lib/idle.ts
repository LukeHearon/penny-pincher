/** How much of an idle slice is left, in milliseconds. */
export interface Deadline {
  timeRemaining(): number;
}

/** Length of a slice of work where the browser can't say when it is idle. */
const SLICE_MS = 8;

/**
 * Run `fn` when the app is idle. WebKit (Safari, and the desktop app's web view) has no
 * requestIdleCallback: there `fn` runs a moment later with a short slice of time, and work that
 * doesn't fit should call whenIdle again for the rest.
 */
export function whenIdle(fn: (deadline: Deadline) => void, timeout = 2000) {
  if (typeof requestIdleCallback !== 'undefined') {
    requestIdleCallback(fn, { timeout });
    return;
  }
  setTimeout(() => {
    const end = performance.now() + SLICE_MS;
    fn({ timeRemaining: () => Math.max(0, end - performance.now()) });
  }, 50);
}
