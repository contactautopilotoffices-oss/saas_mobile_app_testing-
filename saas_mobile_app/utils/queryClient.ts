import { perfMark } from '@/lib/perf';
import { QueryClient } from '@tanstack/react-query';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';

// ── Safe MMKV initialization ───────────────────────────────────────────────
let mmkvStorage: any;
try {
  const { MMKV } = require('react-native-mmkv');
  mmkvStorage = new MMKV({ id: 'react-query-cache' });
} catch (e) {
  console.warn('[queryClient] MMKV not available, falling back to in-memory');
  const store = new Map<string, string>();
  mmkvStorage = {
    set: (key: string, value: string) => store.set(key, value),
    getString: (key: string) => store.get(key),
    delete: (key: string) => store.delete(key),
  };
}

const clientStorage = {
  setItem: (key: string, value: string) => {
    mmkvStorage.set(key, value);
  },
  getItem: (key: string) => {
    const t0 = Date.now();
    const value = mmkvStorage.getString(key);
    perfMark('cache read', `${Math.round((value?.length ?? 0) / 1024)} KB in ${Date.now() - t0}ms`);
    return value === undefined ? null : value;
  },
  removeItem: (key: string) => {
    mmkvStorage.delete(key);
  },
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // Data is fresh for 5 mins
      gcTime: 1000 * 60 * 60 * 24, // Keep for 1 day (was 7d — see PERSISTED_QUERY_PREFIXES)
      retry: 1,
      refetchOnWindowFocus: false, // Mobile uses AppState, not window focus
      // `true` (not 'always') so cached data paints instantly and we only hit the
      // network when the entry is actually stale. 'always' made staleTime a no-op
      // and meant every screen mount paid a full network round trip.
      refetchOnMount: true,
      networkMode: 'offlineFirst',
    },
    mutations: {
      // Never auto-replay a write. A timed-out mutation may well have landed, so
      // retrying risks duplicate inserts and double state transitions.
      retry: 0,
      networkMode: 'offlineFirst',
    },
  },
});

// ───────────────────────────────────────────────────────────────────────────
// Persistence allowlist
// ───────────────────────────────────────────────────────────────────────────
// The sync persister JSON.stringify's the WHOLE dehydrated cache on the JS
// thread every time it flushes. Persisting everything meant multi-megabyte
// stringify passes during normal use (the single biggest source of UI jank) and
// a large blocking JSON.parse at boot.
//
// Only cold-start-critical entries are worth persisting: the things a user sees
// first and that make the app feel instant on launch. Everything else is cheap
// to refetch and stays in memory only.
//
// These are the REAL key roots (see utils/queryKeys.ts and the call sites). The
// previous list named roots that no query uses ('mst-dashboard',
// 'staff-dashboard', 'property-dashboard', 'user-profile', 'memberships', …), so
// the MST / Staff / Soft-Service dashboards and the profile were never persisted,
// while every ticket-detail seed and every tickets filter/page combination was.
const PERSISTED_QUERY_ROOTS = new Set<string>([
  'mst-dashboard-lovable',       // MST, Staff and Soft-Service dashboards
  'mst-dashboard-ticket-counts', // the count tiles on those dashboards
  'dashboard',                   // property admin dashboard (useDashboardQuery)
  'dashboard-staff',             // useStaffDashboardQuery
  'super-admin',                 // org super admin dashboard
  'profile',                     // queryKeys.user.profile
  'property-access',             // property layout access gate (authorized only)
  'tickets',                     // default first page only, see isDefaultTicketsEntry
  'petty-cash',                  // petty cash wallet balances and claims
  'meetings',                    // meeting assistant notes and transcripts
  'assets',                      // fixed assets register and equipment health
  'ops',                         // Figma Ops home + property list (start-up audit 2026-11-22: home waited for the network)
  // Low-network work 2026-11-23: these opened on a skeleton every time on a slow connection.
  'ticket-detail',               // one ticket (details, timeline, chat)
  'ppm',                         // PPM schedules
  'procurement',                 // requests and activity
  'notifications',               // the notification list
  'mst-home',                    // the MST home (Figma 04_01)
  'mst-unread',                  // the MST home bell dot
  // Owner 2026-11-24: "if we visit one page, next time it should show the data directly" — also after
  // the app restarts. The field pages people open from the bar and the More drawer:
  'stock',                       // stock items, moves
  'checklist',                   // checklists list and today
  'electricity',                 // meters and readings
  'diesel',                      // generators and DG log
  'water',                       // water sources and readings
  'visitors',                    // property visitors
  'org_visitors',                // org visitor dashboard
  'tenant_visitors',             // tenant visitors
  'tenant_tickets',              // tenant home tickets
  'tenant_home',                 // tenant home dashboard (counts, needs-you, credits, visitors)
  'rooms',                       // meeting rooms (property)
  'meeting-rooms',               // meeting rooms browse / my bookings
  'tm',                          // task manager
  'hr',                          // HR tickets
  'settings',                    // property settings
  'security',                    // security home
  'vendor',                      // vendor home
  'cafeteria',                   // cafeteria
  'escalation',                  // escalation matrix
  'users',                       // property users
  'pending-actions',             // bell: approvals waiting on me (asked by the speed-pass session)
  'po-approvals',                // PO approvals queue
]);

/** Values the ticket list uses for "no filter" (tickets/index.tsx defaults). */
const DEFAULT_TICKET_KEY_SEGMENTS = new Set<unknown>([
  // 'open': the list opens on the Opened tab, so without it the default page was never persisted.
  '', 'all', 'open', 'newest', 'false', '20', 'null', 'undefined', null, undefined,
]);

/**
 * Upper bound on rows in one persisted entry. Counting rows is O(keys), unlike
 * the JSON.stringify size probe it replaces, which serialised every candidate
 * entry a second time on every 5 s flush.
 */
const MAX_PERSISTED_ROWS = 300;

/** Rough row count: array lengths at the top level and one level down. */
function approxRowCount(data: unknown): number {
  if (Array.isArray(data)) return data.length;
  if (!data || typeof data !== 'object') return 0;
  let rows = 0;
  for (const value of Object.values(data as Record<string, unknown>)) {
    if (Array.isArray(value)) {
      rows += value.length;
    } else if (value && typeof value === 'object') {
      for (const inner of Object.values(value as Record<string, unknown>)) {
        if (Array.isArray(inner)) rows += inner.length;
      }
    }
  }
  return rows;
}

function isInfiniteData(data: unknown): data is { pages: unknown[]; pageParams: unknown[] } {
  return !!data && typeof data === 'object' && Array.isArray((data as any).pages) && Array.isArray((data as any).pageParams);
}

/**
 * Only the unfiltered, first-page ticket list is worth restoring on a cold start.
 * Filter / search / "load more" variants are excluded, as is anything with more
 * than one loaded page (works for both the current useQuery list and a
 * useInfiniteQuery list under the same 'tickets' root).
 */
function isDefaultTicketsEntry(queryKey: readonly unknown[], data: unknown): boolean {
  // ['tickets', propertyId, ...segments]
  const segments = queryKey.slice(2);
  // Tab counts: ['tickets', pid, 'status-counts', dateRange, customRange, userId]. Persist the default
  // range only; the trailing user id is fine on-device (cleared on sign-out). Without this the tabs
  // showed "Loading counts…" after every cold start.
  if (segments[0] === 'status-counts') {
    return segments[1] === 'all' && segments[2] === '';
  }
  for (const seg of segments) {
    if (seg !== null && typeof seg === 'object') {
      // Infinite/filter objects: every value must be a default.
      if (!Object.values(seg as Record<string, unknown>).every((v) => DEFAULT_TICKET_KEY_SEGMENTS.has(v))) {
        return false;
      }
    } else if (!DEFAULT_TICKET_KEY_SEGMENTS.has(seg)) {
      return false;
    }
  }
  if (isInfiniteData(data)) return data.pages.length === 1;
  return true;
}

export const mmkvPersister = createSyncStoragePersister({
  storage: clientStorage,
  key: 'autopilot-react-query-cache',
  // 1s meant a full-cache stringify up to once a second during any activity.
  throttleTime: 5000,
});

/** Bump when the persisted shape or the allowlist rules change. */
const PERSIST_SCHEMA_VERSION = '3'; // 3: field pages added to the allowlist (2026-11-24)

/**
 * Persisted caches from another app version are discarded on restore, so a
 * release that changes a payload shape can never hydrate old data into new code.
 */
export const PERSIST_BUSTER = (() => {
  let version = 'dev';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Constants = require('expo-constants').default;
    version =
      Constants?.expoConfig?.version ??
      Constants?.nativeApplicationVersion ??
      'dev';
    const build = Constants?.nativeBuildVersion;
    if (build) version = `${version}+${build}`;
  } catch {
    // expo-constants unavailable (tests): fall back to the schema version alone.
  }
  return `${version}:${PERSIST_SCHEMA_VERSION}`;
})();

/** A persisted cache older than this is dropped on restore instead of hydrated. */
export const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Decides whether a query is written to disk.
 *
 * Passed to PersistQueryClientProvider's `dehydrateOptions`. Keep this in sync
 * with PERSISTED_QUERY_ROOTS rather than inlining the rule at the call site.
 */
export function shouldPersistQuery(query: any): boolean {
  if (query?.state?.status !== 'success') return false;

  const key = Array.isArray(query.queryKey) ? query.queryKey : [query.queryKey];
  const root = key[0];
  if (typeof root !== 'string' || !PERSISTED_QUERY_ROOTS.has(root)) return false;

  const data = query.state.data;
  if (data === undefined) return false;

  if (root === 'tickets' && !isDefaultTicketsEntry(key, data)) return false;

  // Only positive access decisions are persisted; a denial must be re-checked.
  if (root === 'property-access' && (data as any)?.authorized !== true) return false;

  // Guard against one oversized entry (a long list) bloating the whole persisted
  // payload and slowing every future flush and the next boot.
  const rows = isInfiniteData(data)
    ? data.pages.reduce<number>((n, page) => n + approxRowCount(page), 0)
    : approxRowCount(data);
  return rows <= MAX_PERSISTED_ROWS;
}
