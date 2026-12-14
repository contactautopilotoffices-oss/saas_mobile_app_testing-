/**
 * Usage analytics (owner 2026-12-14: "nothing tracks how tenants use the app — which screens, where they
 * drop off"). Events go to our own server (POST /api/analytics/events → public.mobile_app_events), not to a third
 * party, so tenant data stays in the company's Supabase.
 *
 *   track('booking_confirmed', { hours: 1 })   a thing the person did
 *   trackScreen(pathname, segments)            called by app/_layout on every route change
 *
 * Privacy: never pass names, emails, phone numbers or free text. The person is identified by the login
 * token on the server; screens are route patterns ("/property/[propertyId]/tickets/[id]"), ids removed.
 * The server also drops any personal-looking prop key.
 *
 * Delivery: events queue in memory and in MMKV (survive the app being killed), flush every 20 s, at 20
 * queued events, and when the app goes to the background. A failed send keeps the queue (max 300 events)
 * for the next try. Dev builds send too, marked is_dev, so they can be filtered out of reports.
 * Turn off with EXPO_PUBLIC_ANALYTICS=0.
 */
import { AppState, Platform } from 'react-native';

type Props = Record<string, string | number | boolean | null | undefined>;
type Ev = { name: string; screen?: string | null; property_id?: string | null; props?: Props; ts: number };

const ENABLED = process.env.EXPO_PUBLIC_ANALYTICS !== '0' && Platform.OS !== 'web';
const STORE_KEY = 'analytics.queue.v1';
const MAX_QUEUE = 300;
const FLUSH_AT = 20;
const FLUSH_MS = 20_000;
const SESSION_GAP_MS = 30 * 60_000;
const UUID_IN_PATH = /\/property\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

let queue: Ev[] = [];
let sessionId = newSession();
let lastActive = Date.now();
let currentScreen: string | null = null;
let currentProperty: string | null = null;
let flushing = false;
let started = false;
let appVersion = 'dev';

function newSession() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function store(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const s = require('@/utils/storage');
    return s.isMMKVAvailable ? s.mmkvStorage : null;
  } catch {
    return null;
  }
}

function persist() {
  try {
    store()?.set(STORE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE)));
  } catch {
    // ignore
  }
}

let restored = false;
/** Load unsent events from the last run, once, before the first event is added or sent. */
function restore() {
  if (restored) return;
  restored = true;
  try {
    const raw = store()?.getString(STORE_KEY);
    if (raw) queue = [...(JSON.parse(raw) as Ev[]), ...queue].slice(-MAX_QUEUE);
  } catch {
    queue = queue.slice(-MAX_QUEUE);
  }
}

function cleanProps(props?: Props): Props | undefined {
  if (!props) return undefined;
  const out: Props = {};
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    out[k] = typeof v === 'string' ? v.slice(0, 80) : v;
  }
  return out;
}

/** Record something the person did. Cheap and safe to call anywhere; never throws. */
export function track(name: string, props?: Props) {
  if (!ENABLED) return;
  try {
    restore();
    queue.push({ name, screen: currentScreen, property_id: currentProperty, props: cleanProps(props), ts: Date.now() });
    if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
    persist();
    if (queue.length >= FLUSH_AT) void flush();
  } catch {
    // analytics must never break the app
  }
}

/** Route pattern without ids: '/property/[propertyId]/tickets/[id]'. Groups like '(tabs)' removed. */
export function screenName(segments: string[]): string {
  const parts = segments.filter((s) => !(s.startsWith('(') && s.endsWith(')')));
  return '/' + parts.join('/');
}

export function trackScreen(pathname: string, segments: string[]) {
  if (!ENABLED) return;
  const screen = screenName(segments);
  const pid = pathname.match(UUID_IN_PATH)?.[1] ?? null;
  if (pid) currentProperty = pid;
  if (screen === currentScreen) return;
  currentScreen = screen;
  track('screen_view');
}

export async function flush(): Promise<void> {
  if (!ENABLED || flushing) return;
  restore();
  if (!queue.length) return;
  flushing = true;
  const batch = queue.slice(0, 100);
  try {
    // Only send with a login session. Signed out (login screen), a request would come back 401 and the app's
    // session guard treats any 401 as "session expired" and signs out — which could cut into a sign-in in
    // progress. Events wait in the queue until the person is signed in.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { getAuthTokens } = require('@/utils/supabase/mobile-auth');
    const tokens = await getAuthTokens();
    if (!tokens?.accessToken) return;
    // Plain fetch, not serverApi: a failed analytics send must stay silent (serverApi shows the
    // connection pill and the 401 session guard; neither belongs to a background job).
    const base = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL;
    if (!base) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    let ok = false;
    try {
      const r = await fetch(`${base}/api/analytics/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.accessToken}` },
        body: JSON.stringify({
          session_id: sessionId,
          platform: Platform.OS,
          app_version: appVersion,
          is_dev: typeof __DEV__ !== 'undefined' && __DEV__,
          events: batch,
        }),
        signal: ctrl.signal,
      });
      ok = r.ok; // 200 stored, 202 table not created yet: both done
    } finally {
      clearTimeout(timer);
    }
    if (ok) {
      queue = queue.slice(batch.length);
      persist();
    }
  } catch {
    // offline or server down: keep the queue for the next flush
  } finally {
    flushing = false;
  }
}

/** Start once, after the splash (app/_layout). Restores unsent events, starts the timer and session logic. */
export function startAnalytics() {
  if (!ENABLED || started) return;
  started = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Constants = require('expo-constants').default;
    const v = Constants?.expoConfig?.version ?? Constants?.nativeApplicationVersion ?? 'dev';
    const b = Constants?.nativeBuildVersion;
    appVersion = b ? `${v}+${b}` : String(v);
  } catch {
    // keep 'dev'
  }
  track('app_open');
  setInterval(() => void flush(), FLUSH_MS);
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      if (Date.now() - lastActive > SESSION_GAP_MS) {
        sessionId = newSession();
        track('app_open', { resumed: true });
      }
      lastActive = Date.now();
    } else if (state === 'background') {
      lastActive = Date.now();
      track('app_background');
      void flush();
    }
  });
}
