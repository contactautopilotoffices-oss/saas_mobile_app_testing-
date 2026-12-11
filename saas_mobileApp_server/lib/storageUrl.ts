/**
 * Storage URL resolver (server side).
 *
 * Since 2 Nov 2026 the web app saves uploaded files as relative links of the form
 * `/api/storage/<bucket>/<path>` (web route saas_one/app/api/storage/[...path] proxies them to the
 * public Supabase object). A relative link can't be fetched from this server, so this maps it to the
 * same public object URL the web proxy fetches. Absolute URLs and data: URIs are returned unchanged,
 * so it is safe to call on any stored URL before fetch().
 *
 * Mirrors saas_mobile_app/lib/storageUrl.ts.
 */

const STORAGE_PREFIX = "/api/storage/";

function supabaseBaseUrl(): string {
  return String(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
}

export function isRelativeStorageUrl(url: unknown): url is string {
  return typeof url === "string" && url.startsWith(STORAGE_PREFIX);
}

export function resolveStorageUrl(url: string): string;
export function resolveStorageUrl(url: string | null | undefined): string | null | undefined;
export function resolveStorageUrl(url: string | null | undefined): string | null | undefined {
  if (!isRelativeStorageUrl(url)) return url;
  const base = supabaseBaseUrl();
  const rest = url.slice(STORAGE_PREFIX.length).split("?")[0];
  const slash = rest.indexOf("/");
  if (slash <= 0 || !base) return url;
  const bucket = rest.slice(0, slash);
  const objectPath = rest.slice(slash + 1);
  return `${base}/storage/v1/object/public/${bucket}/${objectPath}`;
}

/** Same for arrays of URLs. */
export function resolveStorageUrls<T extends string | null | undefined>(urls: T[] | null | undefined): T[] {
  return (urls ?? []).map((u) => resolveStorageUrl(u) as T);
}
