/**
 * friendlyError — turn any thrown value into one short, human sentence.
 *
 *   - network / offline / timeout          → connection message
 *   - 401 / 403 / RLS / permission denied  → "You don't have access…"
 *   - short, readable server `error` text  → passed through as-is
 *   - anything long or technical           → `fallback`
 *
 * The raw error is never shown, so log it yourself if you need it.
 *
 * Usage:
 *   import { friendlyError } from '@/lib/errors';
 *   catch (e) { toast.error(friendlyError(e, "Couldn't save the reading.")); }
 *   <ErrorState error={query.error} onRetry={query.refetch} />   // uses it for you
 */

export const CONNECTION_MESSAGE = "Can't reach the server. Check your connection and try again.";
export const ACCESS_MESSAGE = "You don't have access to do that. Ask your administrator if you need it.";
export const DEFAULT_FALLBACK = 'Something went wrong. Please try again.';

const NETWORK_RE =
  /network request failed|network error|failed to fetch|fetch failed|networkerror|timed? ?out|timeout|aborted|abort ?error|offline|no internet|internet connection|econn(refused|reset|aborted)|enotfound|ehostunreach|socket hang up|load failed/i;

const ACCESS_RE =
  /\b(401|403)\b|unauthori[sz]ed|forbidden|permission denied|not (authorized|allowed)|row[- ]level security|jwt (expired|invalid|malformed)|invalid jwt|access denied/i;

// Markers that a message is a developer-facing / technical string.
const TECHNICAL_RE =
  /\b(TypeError|ReferenceError|SyntaxError|RangeError|undefined is not|null is not|cannot read propert|is not a function|stack|exception|PGRST\d*|sqlstate|relation "|column "|violates|constraint|duplicate key|syntax error|invalid input syntax|function .*\(|rpc|supabase|postgres|uuid|json|unexpected token|status code|ERR_|at \w+ \()/i;

function pickMessage(err: any): string {
  if (err == null) return '';
  if (typeof err === 'string') return err;
  const candidates = [
    err?.response?.data?.error,
    err?.response?.data?.message,
    err?.data?.error,
    err?.data?.message,
    err?.error_description,
    typeof err?.error === 'string' ? err.error : err?.error?.message,
    err?.message,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

function pickStatus(err: any): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const s = err.status ?? err.statusCode ?? err?.response?.status ?? err?.data?.status;
  const n = typeof s === 'string' ? parseInt(s, 10) : s;
  return typeof n === 'number' && !Number.isNaN(n) ? n : undefined;
}

/** True when the error looks like a connectivity problem (offline, DNS, timeout). */
export function isNetworkError(err: unknown): boolean {
  const msg = pickMessage(err as any);
  const name = (err as any)?.name;
  return NETWORK_RE.test(msg) || name === 'AbortError' || name === 'TimeoutError';
}

/** True when the error is an auth / permission failure. */
export function isAccessError(err: unknown): boolean {
  const status = pickStatus(err as any);
  if (status === 401 || status === 403) return true;
  return ACCESS_RE.test(pickMessage(err as any));
}

function isReadable(msg: string): boolean {
  if (!msg || msg.length > 120) return false;
  if (TECHNICAL_RE.test(msg)) return false;
  if (/[{}<>\[\]]|\n|https?:\/\//.test(msg)) return false;
  // Mostly an error code (e.g. "E_UNKNOWN", "23505")
  if (!/[a-z]{3,}/.test(msg)) return false;
  return true;
}

export function friendlyError(err: unknown, fallback: string = DEFAULT_FALLBACK): string {
  try {
    if (isNetworkError(err)) return CONNECTION_MESSAGE;
    if (isAccessError(err)) return ACCESS_MESSAGE;
    const msg = pickMessage(err as any);
    if (isReadable(msg)) {
      const clean = msg.replace(/^error:\s*/i, '');
      return clean.charAt(0).toUpperCase() + clean.slice(1);
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export default friendlyError;
