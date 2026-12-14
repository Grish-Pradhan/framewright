/** Wrap a function so it runs at most once per animation frame, always using the
 *  most recent arguments it was called with. Use this for any store commit driven
 *  by pointermove/mousemove, which can fire far more often than the screen refreshes
 *  (especially on high-polling-rate mice/trackpads) — without throttling, each event
 *  triggers a full app re-render, and a fast drag can flood the main thread enough
 *  to make the tab unresponsive. */
export function rafThrottle<Args extends unknown[]>(fn: (...args: Args) => void) {
  let scheduled = false;
  let pendingArgs: Args | null = null;

  function flush() {
    scheduled = false;
    if (pendingArgs) fn(...pendingArgs);
    pendingArgs = null;
  }

  function throttled(...args: Args) {
    pendingArgs = args;
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(flush);
    }
  }

  throttled.cancel = () => {
    scheduled = false;
    pendingArgs = null;
  };

  return throttled;
}
