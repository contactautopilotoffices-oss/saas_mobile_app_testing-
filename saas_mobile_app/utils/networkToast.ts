/**
 * Network messages. Owner 2026-11-20: the old dark top toasts ("Slow Network Detected",
 * "Network Connection Issue") covered the header; they now go to the small light pill
 * (components/shared/NetworkPill, mounted once in app/_layout). Same function names, so
 * every caller keeps working.
 */
import { showNetworkPill } from '@/components/shared/NetworkPill';

let lastErrorTime = 0;
const ERROR_THROTTLE_MS = 4000;

/** A request failed for a connection reason. */
export function showNetworkErrorToast(_detail?: string) {
  const now = Date.now();
  if (now - lastErrorTime < ERROR_THROTTLE_MS) return;
  lastErrorTime = now;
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
