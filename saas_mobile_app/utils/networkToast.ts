/**
 * Network messages. Owner 2026-11-20: the old dark top toasts ("Slow Network Detected",
 * "Network Connection Issue") covered the header; they now go to the small light pill
 * (components/shared/NetworkPill, mounted once in app/_layout). Same function names, so
 * every caller keeps working.
 */
import { showNetworkPill } from '@/components/shared/NetworkPill';

let lastShown = 0;
let recentFailures: number[] = [];
/** Owner 2026-12-14: the pill popped up for single background blips (a 15 s refresh timing out) and looked
 *  broken. It now needs FAILURES_TO_SHOW failures within WINDOW_MS (a real connection problem, not one slow
 *  request), and shows at most once per QUIET_MS. Screens still show their own inline errors. */
const FAILURES_TO_SHOW = 2;
const WINDOW_MS = 15_000;
const QUIET_MS = 30_000;

/** A request failed for a connection reason. */
export function showNetworkErrorToast(_detail?: string) {
  const now = Date.now();
  recentFailures = [...recentFailures.filter((t) => now - t < WINDOW_MS), now];
  if (recentFailures.length < FAILURES_TO_SHOW) return;
  if (now - lastShown < QUIET_MS) return;
  lastShown = now;
  recentFailures = [];
  showNetworkPill('error');
}

/** A request is taking longer than usual. */
export function showSlowNetworkToast() {
  showNetworkPill('slow');
}

/** The device went offline. */
export function showOfflineToast() {
  showNetworkPill('offline');
}

/** The device is back online. */
export function showOnlineToast() {
  showNetworkPill('online');
}
