/**
 * Storage URL resolver.
 *
 * Since 2 Nov 2026 the web app saves uploaded files as relative links of the form
 * `/api/storage/<bucket>/<path>` (web route saas_one/app/api/storage/[...path] proxies them to the
 * public Supabase object). The phone has no web origin, so those links don't load as-is. This maps
 * them to the same public object URL the web proxy fetches. Absolute URLs, file:// and data: URIs
 * are returned unchanged, so it is safe to call on any stored URL.
 *
 *   <Image source={{ uri: resolveStorageUrl(ticket.photo_url) }} />
 *   Linking.openURL(resolveStorageUrl(doc.file_url))
 */

const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const STORAGE_PREFIX = '/api/storage/';

export function isRelativeStorageUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith(STORAGE_PREFIX);
}

export function resolveStorageUrl(url: string): string;
export function resolveStorageUrl(url: string | null | undefined): string | null | undefined;
export function resolveStorageUrl(url: string | null | undefined): string | null | undefined {
  if (!isRelativeStorageUrl(url)) return url;
  const rest = url.slice(STORAGE_PREFIX.length).split('?')[0];
  const slash = rest.indexOf('/');
  if (slash <= 0 || !SUPABASE_URL) return url;
  const bucket = rest.slice(0, slash);
  const objectPath = rest.slice(slash + 1);
  return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${objectPath}`;
}

/** Same for arrays of URLs (e.g. attachment_urls, photo lists). */
export function resolveStorageUrls<T extends string | null | undefined>(urls: T[] | null | undefined): T[] {
  return (urls ?? []).map((u) => resolveStorageUrl(u) as T);
}
