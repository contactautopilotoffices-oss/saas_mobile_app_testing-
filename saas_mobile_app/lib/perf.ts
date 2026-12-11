/**
 * Dev-only start-up timing (2026-11-22, owner: "how long does the app take to show data?").
 * `perfMark('fonts')` logs `[perf] fonts +812ms` = time since the JS bundle started (index.js).
 * Silent in release builds unless EXPO_PUBLIC_PERF_LOG=1 was set when the bundle was made.
 */
const g = globalThis as any;
if (g.__APP_T0 == null) g.__APP_T0 = Date.now();

const seen = new Set<string>();

export function perfSince(): number {
  return Date.now() - (g.__APP_T0 as number);
}

/** Log a start-up step once (`once: false` to log every time). */
export function perfMark(name: string, extra?: string, once = true) {
  // Dev builds, or a production bundle started with EXPO_PUBLIC_PERF_LOG=1 (measuring real speed).
  if (!__DEV__ && process.env.EXPO_PUBLIC_PERF_LOG !== '1') return;
  if (once) {
    if (seen.has(name)) return;
    seen.add(name);
  }
  const line = `[perf] ${name} +${perfSince()}ms${extra ? ` ${extra}` : ''}`;
  // Production bundles only pass warnings to logcat.
  if (__DEV__) console.log(line);
  else console.warn(line);
}

/**
 * Memory pass 2026-11-24: when perf logging is on, log the JS (Hermes) heap every 15 s, so native memory can be split
 * into "JS data" and "everything else" (decoded images, native views). Off in normal builds.
 */
let heapTimer: ReturnType<typeof setInterval> | null = null;
export function startHeapLog() {
  if (heapTimer || (!__DEV__ && process.env.EXPO_PUBLIC_PERF_LOG !== '1')) return;
  const stats = () => {
    try {
      const s = g.HermesInternal?.getInstrumentedStats?.();
      if (!s) return;
      const mb = (n: number) => `${Math.round((n || 0) / 1048576)}MB`;
      perfMark('heap', `js_heap=${mb(s.js_heapSize)} js_alloc=${mb(s.js_allocatedBytes)} js_ext=${mb(s.js_externalBytes)} gcs=${s.js_numGCs}`, false);
    } catch {
      /* not Hermes */
    }
  };
  stats();
  heapTimer = setInterval(stats, 15_000);
}
