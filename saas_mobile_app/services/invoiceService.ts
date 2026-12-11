/**
 * invoiceService — Invoice Control (procurement finance) for mobile.
 *
 * Every call goes to the mobile server routes that port the web routes one for one
 * (saas_one/app/api/invoices/**, /api/po-approval/**, /api/po-schedule/**), with the same
 * request and response shapes. The screens read the web components in
 * saas_one/frontend/components/invoices as their contract.
 *
 * Why a local fetch helper instead of financeSend: two routes (fast-track POST and
 * invoices/upload/submit) read an `Idempotency-Key` HEADER so a double tap never creates two
 * requests / invoices, and financeSend cannot set headers. Errors follow the web `api()` helper
 * exactly: the message is `body.message || body.error`, and the parsed body is kept on the error
 * (`needs_confirmation`, `error: 'payment_exceeds_po' | 'not_reached'`) so the screens can ask
 * the same follow-up questions web asks.
 *
 * Uploads use the web two-step slot flow: POST /api/invoices/upload returns
 * { upload_id, bucket, upload_path, upload_token }; the file is PUT straight to Supabase storage
 * at /storage/v1/object/upload/sign/<bucket>/<upload_path>?token=<upload_token> (what supabase-js
 * uploadToSignedUrl does on web); then the submit route judges the real bytes.
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';
import { FINANCE_SERVER_URL, FinanceError, putToSignedUrl, qs } from '@/services/financeApi';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

async function call<T>(method: Method, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const send = async (token: string | null) =>
    fetch(`${FINANCE_SERVER_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  let res = await send(await getSupabaseToken());
  if (res.status === 401) {
    const fresh = await getSupabaseToken(true);
    if (fresh) res = await send(fresh);
  }
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new FinanceError(data?.message || data?.error || `Request failed (${res.status})`, res.status, data);
  return data as T;
}

/** A fresh idempotency key (web: crypto.randomUUID()). Keep one per open form, like web's useRef. */
export function newKey(): string {
  const c: any = (globalThis as any).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// ---------------------------------------------------------------------------
// Types (as the web components read them)
// ---------------------------------------------------------------------------

export interface InvoiceCaps {
  can_generate_link: boolean; can_raise_fast_track: boolean; can_resolve_soft: boolean; can_resolve_blocking: boolean;
  can_accept: boolean; can_decide: boolean; can_decide_above_limit: boolean; can_align: boolean; can_configure: boolean;
}
export interface InvoiceSummary {
  caps: InvoiceCaps;
  policy: { approval_limit: number; link_expiry_hours?: number };
  invoices: { needs_review: number; mismatched: number; matched_awaiting_accounts: number; processing: number };
  fast_track: {
    pending_approval: { count: number; value: number }; approved_to_align: { count: number; value: number };
    aligned_invoice_pending: { count: number; value: number }; overdue_documents: number;
  };
}
export interface Pagination { total_pages: number; [k: string]: any }

export type QueueView = 'review' | 'ready' | 'accepted' | 'all';
export type FastTrackView = 'all' | 'pending' | 'to_align' | 'invoice_pending' | 'mine';
export type PoFilter = 'all' | 'attention' | 'has_invoice' | 'awaiting_invoice' | 'fast_track';

/** A file picked on the phone, ready to go into an upload slot. */
export interface PickedInvoiceFile { uri: string; name: string; mimeType: string; size: number }

// ---------------------------------------------------------------------------
// Invoice Control
// ---------------------------------------------------------------------------

export const getSummary = (orgId: string) => call<InvoiceSummary>('GET', `/api/invoices/summary${qs({ org_id: orgId })}`);

export const getQueue = (p: { orgId: string; view: QueueView; page: number; search: string }) =>
  call<{ items: any[]; pagination: Pagination }>(
    'GET',
    `/api/invoices/queue?${sp({ org_id: p.orgId, view: p.view, page: String(p.page), page_size: '25', search: p.search })}`,
  );

export const getPoStatus = (p: { orgId: string; page?: number; pageSize?: number; filter?: PoFilter; search: string }) =>
  call<{ pos: any[]; pagination: Pagination }>(
    'GET',
    `/api/invoices/po-status?${sp({
      org_id: p.orgId,
      ...(p.page != null ? { page: String(p.page) } : {}),
      page_size: String(p.pageSize ?? 25),
      ...(p.filter ? { filter: p.filter } : {}),
      search: p.search,
    })}`,
  );

// --- one invoice ---
export const getInvoice = (orgId: string, id: string) => call<any>('GET', `/api/invoices/${id}${qs({ org_id: orgId })}`);
export const invoiceAction = (orgId: string, id: string, path: 'review' | 'revalidate' | 'process', body: Record<string, unknown> = {}) =>
  call<any>('POST', `/api/invoices/${id}/${path}`, { org_id: orgId, ...body });

// --- fast-track ---
export const getFastTrackList = (p: { orgId: string; view: FastTrackView; page: number }) =>
  call<{ items: any[]; pagination: Pagination }>(
    'GET',
    `/api/invoices/fast-track?${sp({ org_id: p.orgId, view: p.view, page: String(p.page), page_size: '25' })}`,
  );
export const createFastTrack = (body: Record<string, unknown>, idempotencyKey: string) =>
  call<any>('POST', '/api/invoices/fast-track', body, idempotencyKey);
export const getFastTrack = (orgId: string, id: string) => call<any>('GET', `/api/invoices/fast-track/${id}${qs({ org_id: orgId })}`);
export const patchFastTrack = (orgId: string, id: string, body: Record<string, unknown>) =>
  call<any>('PATCH', `/api/invoices/fast-track/${id}`, { org_id: orgId, ...body });
export const fastTrackAction = (orgId: string, id: string, path: 'decision' | 'align' | 'documentation', body: Record<string, unknown>) =>
  call<any>('POST', `/api/invoices/fast-track/${id}/${path}`, { org_id: orgId, ...body });

// --- vendor upload links ---
export const listLinks = (orgId: string, poId: string) =>
  call<{ links: { id: string; status: string; expires_at: string; created_at: string }[] }>('GET', `/api/invoices/links${qs({ org_id: orgId, po_id: poId })}`);
export const createLink = (orgId: string, poId: string, expiresInHours: number) =>
  call<{ upload_url: string; expires_at: string }>('POST', '/api/invoices/links', { org_id: orgId, po_id: poId, expires_in_hours: expiresInHours });
export const revokeLink = (orgId: string, linkId: string) => call<any>('PATCH', `/api/invoices/links/${linkId}`, { org_id: orgId, action: 'revoke' });

// --- policy ---
export const getInvoiceSettings = (orgId: string) => call<{ settings: any; role_choices: string[] }>('GET', `/api/invoices/settings${qs({ org_id: orgId })}`);
export const saveInvoiceSettings = (orgId: string, settings: Record<string, unknown>) =>
  call<{ settings: any }>('PUT', '/api/invoices/settings', { org_id: orgId, ...settings });

// --- PO approval (simulate / resend WhatsApp, auto-notify switch) ---
export const getApprovalSettings = (orgId: string) => call<any>('GET', `/api/po-approval/settings${qs({ org_id: orgId })}`);
export const putApprovalSettings = (orgId: string, body: Record<string, unknown>) => call<any>('PUT', '/api/po-approval/settings', { org_id: orgId, ...body });
export const sendPoApproval = (orgId: string, poId: string, action: 'simulate' | 'resend') =>
  call<{ invoice_due_at: string | null; whatsapp: { ok: boolean; error?: string; to_last4?: string; params?: string[] } }>('POST', '/api/po-approval', { org_id: orgId, po_id: poId, action });

// --- PO payment plan ---
export const getSchedule = (orgId: string, poId: string) => call<any>('GET', `/api/po-schedule${qs({ org_id: orgId, po_id: poId })}`);
export const saveSchedule = (orgId: string, poId: string, body: { confirm: boolean; source: 'parsed' | 'manual'; milestones: any[] }) =>
  call<any>('PUT', '/api/po-schedule', { org_id: orgId, po_id: poId, ...body });
export const milestoneAction = (orgId: string, milestoneId: string, body: Record<string, unknown>) =>
  call<any>('POST', `/api/po-schedule/milestones/${milestoneId}`, { org_id: orgId, ...body });
export const recordProgress = (orgId: string, body: Record<string, unknown>) => call<any>('POST', '/api/po-schedule/progress', { org_id: orgId, ...body });
export const getMilestonesDue = (orgId: string) => call<{ items: any[] }>('GET', `/api/po-schedule/due${qs({ org_id: orgId })}`);

// ---------------------------------------------------------------------------
// Uploads (slot → storage → submit)
// ---------------------------------------------------------------------------

interface Slot { upload_id: string; bucket: string; upload_path: string; upload_token: string; signed_url?: string; signedUrl?: string }

/** Supabase signed-upload URL for a slot (what supabase-js uploadToSignedUrl PUTs to). */
function slotUrl(slot: Slot): string {
  const direct = slot.signed_url || slot.signedUrl;
  if (direct) return direct;
  const base = (process.env.EXPO_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  if (!base) throw new Error('Upload is not configured on this app.');
  const path = slot.upload_path.split('/').map(encodeURIComponent).join('/');
  return `${base}/storage/v1/object/upload/sign/${slot.bucket}/${path}?token=${encodeURIComponent(slot.upload_token)}`;
}

/** Ask for a slot, then put the bytes into it. Returns the slot's upload_id. */
export async function uploadToSlot(
  orgId: string,
  kind: 'invoice' | 'evidence',
  file: PickedInvoiceFile,
  poId?: string,
): Promise<string> {
  const slot = await call<Slot>('POST', '/api/invoices/upload', {
    org_id: orgId,
    kind,
    ...(poId ? { po_id: poId } : {}),
    filename: file.name,
    content_type: file.mimeType,
    file_size_bytes: file.size,
  });
  await putToSignedUrl(slotUrl(slot), file.uri, file.mimeType);
  return slot.upload_id;
}

export const submitInternalInvoice = (
  body: { org_id: string; po_id: string; upload_id: string; filename: string; invoice_number?: string; invoice_date?: string },
  idempotencyKey: string,
) => call<{ invoice_id: string }>('POST', '/api/invoices/upload/submit', body, idempotencyKey);

// ---------------------------------------------------------------------------
// File picking (PDF, JPEG or PNG — the only types the server accepts)
// ---------------------------------------------------------------------------

async function sizeOf(uri: string, known?: number | null): Promise<number> {
  if (known && known > 0) return known;
  try {
    const info: any = await FileSystem.getInfoAsync(uri);
    return info?.size ?? 0;
  } catch {
    return 0;
  }
}

export async function pickInvoiceFile(source: 'camera' | 'gallery' | 'document'): Promise<PickedInvoiceFile | null> {
  if (source === 'document') {
    const doc = await pickDocument({ extensions: ['pdf', 'jpg', 'jpeg', 'png'] });
    if (!doc) return null;
    return { uri: doc.uri, name: doc.name, mimeType: doc.mimeType, size: await sizeOf(doc.uri, doc.size) };
  }
  const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === 'camera' ? 'Allow camera access to take a photo.' : 'Allow photo access to pick a picture.');
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, allowsEditing: false };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const mime = a.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : 'jpg';
  const base = (a.fileName || `photo-${Date.now()}`).replace(/\.[^.]*$/, '').replace(/[\\/:]/g, '_');
  return { uri: a.uri, name: `${base}.${ext}`, mimeType: mime, size: await sizeOf(a.uri, a.fileSize) };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** URLSearchParams.toString() semantics (empty values kept, as web sends search=''). */
function sp(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v ?? '')}`)
    .join('&');
}
