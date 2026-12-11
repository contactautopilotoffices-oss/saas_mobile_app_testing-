/**
 * financeApi — shared HTTP helpers for the procurement-finance screens
 * (Payment Tracker, Invoice Control, PO Approvals, PO Generator).
 *
 * The mobile server routes under /api/accounts, /api/invoices, /api/po-approval, /api/po-approver,
 * /api/po-schedule, /api/electricity/payment-runs and /api/procurement/{process-pi,zoho/po} are
 * ports of the web routes with the SAME request and response shapes, so the screens can read the
 * web components (saas_one/frontend/components/{accounts,invoices,approvals}) as their contract.
 *
 * Unlike serverApi.get, these helpers never unwrap a top-level `data` key (several finance routes
 * return `{ data, pagination }`), and they turn a server error body `{ error }` into a readable
 * FinanceError message, the way the web `api()` helper in invoiceUi.tsx does.
 *
 * Usage:
 *   const res = await financeGet<{ data: Po[]; pagination: Pagination }>(`/api/accounts/pos${qs({ org_id, tab })}`);
 *   await financeSend('POST', '/api/accounts/payments', { organization_id, po_id, ... });
 *   await financeUpload(`/api/accounts/upload${qs({ org_id })}`, fileUri, 'proof.jpg', 'image/jpeg');
 */
import * as FileSystem from 'expo-file-system/legacy';
import { serverApi, ServerApiError } from '@/lib/serverApi';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';

export const FINANCE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL || 'http://192.168.31.236:3000';

export class FinanceError extends Error {
  status?: number;
  body?: any;
  constructor(message: string, status?: number, body?: any) {
    super(message);
    this.name = 'FinanceError';
    this.status = status;
    this.body = body;
  }
}

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/** "Server error 403: {\"error\":\"...\"}" → FinanceError('...', 403, parsedBody). */
function toFinanceError(err: unknown, fallback: string): FinanceError {
  if (err instanceof FinanceError) return err;
  const status = err instanceof ServerApiError ? err.statusCode : undefined;
  const raw = err instanceof Error ? err.message : '';
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  const text = m ? m[1] : '';
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const message =
    (body && typeof body.error === 'string' && body.error) ||
    (body && typeof body.message === 'string' && body.message) ||
    (status ? fallback : raw || fallback);
  return new FinanceError(message, status, body);
}

/** GET a finance route, returning the raw JSON body (no `data` unwrap). */
export async function financeGet<T>(path: string, fallback = 'Could not load'): Promise<T> {
  try {
    return (await serverApi.request(path, 'GET')) as T;
  } catch (err) {
    throw toFinanceError(err, fallback);
  }
}

/** POST / PATCH / PUT / DELETE a finance route with a JSON body; returns the raw JSON body. */
export async function financeSend<T = any>(
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  fallback = 'Could not save'
): Promise<T> {
  try {
    return (await serverApi.request(path, method, body)) as T;
  } catch (err) {
    throw toFinanceError(err, fallback);
  }
}

/** Multipart upload of one local file (field name `file` unless given) with optional extra fields. */
export async function financeUpload<T = any>(
  path: string,
  uri: string,
  fileName: string,
  mimeType: string,
  extra?: Record<string, string>,
  fieldName = 'file'
): Promise<T> {
  const token = await getSupabaseToken();
  const res = await FileSystem.uploadAsync(`${FINANCE_SERVER_URL}${path}`, uri, {
    httpMethod: 'POST',
    uploadType: FileSystem.FileSystemUploadType.MULTIPART,
    fieldName,
    mimeType,
    parameters: { ...(extra || {}), ...(fileName ? { file_name: fileName } : {}) },
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  let parsed: any = null;
  try {
    parsed = JSON.parse(res.body);
  } catch {
    /* non-JSON */
  }
  if (res.status >= 400) throw new FinanceError(parsed?.error || 'Could not upload the file', res.status, parsed);
  return parsed as T;
}

/** PUT a local file straight to a Supabase signed upload URL (web InvoiceQueue/FastTrack flow). */
export async function putToSignedUrl(signedUrl: string, uri: string, mimeType: string): Promise<void> {
  const res = await FileSystem.uploadAsync(signedUrl, uri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: { 'Content-Type': mimeType, 'x-upsert': 'true' },
  });
  if (res.status >= 400) throw new FinanceError('Could not upload the file', res.status);
}

/** Download an authenticated finance route (CSV/PDF) into the cache; returns the local URI. */
export async function financeDownload(path: string, fileName: string): Promise<string> {
  const token = await getSupabaseToken();
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
  const res = await FileSystem.downloadAsync(`${FINANCE_SERVER_URL}${path}`, `${FileSystem.cacheDirectory}${safe}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status >= 400) {
    let message = 'Could not download the file';
    try {
      const parsed = JSON.parse(await FileSystem.readAsStringAsync(res.uri));
      if (parsed?.error) message = parsed.error;
    } catch {
      /* keep fallback */
    }
    throw new FinanceError(message, res.status);
  }
  return res.uri;
}
