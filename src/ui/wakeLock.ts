/**
 * Keeps the screen on while both hands are busy with the cube. Browsers drop
 * the lock whenever the page is hidden, so it is requested again on return.
 * Returns a function that lets the screen sleep again.
 */
export function keepScreenOn(): () => void {
  let lock: WakeLockSentinel | undefined;
  let released = false;
  const request = async () => {
    if (released || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
    try {
      const next = await navigator.wakeLock.request('screen');
      if (released) void next.release();
      else lock = next;
    } catch {
      /* not allowed, e.g. in battery saver mode: then the screen just dims as usual */
    }
  };
  const onVisible = () => void request();
  document.addEventListener('visibilitychange', onVisible);
  void request();
  return () => {
    released = true;
    document.removeEventListener('visibilitychange', onVisible);
    void lock?.release().catch(() => {});
  };
}
