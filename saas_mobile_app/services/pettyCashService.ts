/**
 * Petty Cash Service — client for the mobile server's /api/petty-cash routes.
 *
 * Mirrors web saas_one frontend/components/pettyCash/workflowTypes.ts + the fetch calls made by
 * PettyCashDashboard / WorkflowRequestDetail / ExpenseForm / PropertyRoutingSettings / VisionUsageAudit.
 * The server (pc_* RPCs) decides every rule; the app only offers what the web UI offers and always sends
 * the request's `version` as `expected_version` on lifecycle actions, exactly as web does.
 */
import { serverApi } from '@/lib/serverApi';
import * as FileSystem from 'expo-file-system/legacy';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';

export const PC_STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: 'Draft', color: '#6B7280', bg: 'rgba(107, 114, 128, 0.15)' },
  submitted: { label: 'Pending Allocation', color: '#F59E0B', bg: 'rgba(245, 158, 11, 0.15)' },
  pending_approval: { label: 'Pending Approval', color: '#F59E0B', bg: 'rgba(245, 158, 11, 0.15)' },
  approved: { label: 'Approved', color: '#3B82F6', bg: 'rgba(59, 130, 246, 0.15)' },
  rejected: { label: 'Rejected', color: '#EF4444', bg: 'rgba(239, 68, 68, 0.15)' },
  sent_back: { label: 'Sent Back', color: '#F97316', bg: 'rgba(249, 115, 22, 0.15)' },
  paid: { label: 'Paid', color: '#8B5CF6', bg: 'rgba(139, 92, 246, 0.15)' },
  settlement_submitted: { label: 'Settlement Submitted', color: '#0EA5E9', bg: 'rgba(14, 165, 233, 0.15)' },
  closed: { label: 'Closed', color: '#22C55E', bg: 'rgba(34, 197, 94, 0.15)' },
  cancelled: { label: 'Cancelled', color: '#94A3B8', bg: 'rgba(148, 163, 184, 0.15)' },
};

export const PC_CATEGORIES = [
  'Travel',
  'Food & Beverages',
  'Office Supplies',
  'Repairs & Maintenance',
  'Housekeeping',
  'Fuel',
  'Courier',
  'Printing & Stationery',
  'Utilities',
  'Miscellaneous',
];

export const PC_PAYMENT_MODES = ['Cash', 'UPI', 'Bank Transfer', 'Company Card', 'Other'];
export const PC_DEPARTMENTS = ['Operations', 'Admin', 'Projects', 'HR', 'IT', 'Finance', 'Sales', 'Security'];

export interface PettyCashRequest {
  id: string;
  request_no: string;
  workflow_version: number;
  /** Optimistic-lock version; sent back as `expected_version` on every lifecycle action (web). */
  version: number;
  organization_id: string;
  property_id: string;
  requester_id: string;
  request_type: string;
  department?: string | null;
  category?: string | null;
  amount_requested: number;
  purpose: string;
  payment_mode?: string | null;
  expected_date?: string | null;
  vendor_name?: string | null;
  recipient_name?: string | null;
  recipient_phone?: string | null;
  assigned_allocator_id?: string | null;
  allocated_amount?: number | null;
  allocated_by?: string | null;
  assigned_approver_id?: string | null;
  approver_id?: string | null;
  status: string;
  approved_amount?: number | null;
  approved_at?: string | null;
  approval_remarks?: string | null;
  paid_amount?: number | null;
  paid_mode?: string | null;
  payment_ref?: string | null;
  paid_at?: string | null;
  payment_date?: string | null;
  actual_spent?: number | null;
  amount_returned?: number | null;
  extra_claimed?: number | null;
  settlement_remarks?: string | null;
  settled_at?: string | null;
  closed_at?: string | null;
  close_remarks?: string | null;
  cancel_requested_at?: string | null;
  cancel_reason?: string | null;
  remarks?: string | null;
  created_at: string;
  requester?: { id: string; full_name?: string; email?: string } | null;
  assigned_allocator?: { id: string; full_name?: string; email?: string } | null;
  assigned_approver?: { id: string; full_name?: string; email?: string } | null;
  property?: { id: string; name?: string; code?: string } | null;
}

export interface PettyCashExpenseBill {
  id: string;
  file_name: string;
  file_type?: string | null;
  superseded_by?: string | null;
}

export interface PettyCashExpense {
  id: string;
  request_id: string;
  organization_id?: string;
  property_id?: string;
  expense_date: string;
  amount: number;
  description?: string | null;
  vendor: string;
  category: string;
  payment_mode: string;
  payment_ref?: string | null;
  spend_mode?: 'Operation' | 'Client' | null;
  no_bill_reason?: string | null;
  remarks?: string | null;
  review_status: string;
  review_remarks?: string | null;
  created_at?: string;
  documents?: PettyCashExpenseBill[];
  request?: { id?: string; request_no: string } | null;
  property?: { id: string; name: string } | null;
}

export interface PettyCashDocument {
  id: string;
  request_id: string;
  expense_id?: string | null;
  superseded_by?: string | null;
  upload_id?: string | null;
  stage: string;
  file_name?: string | null;
  file_type?: string | null;
  amount?: number | null;
  review_status?: string | null;
  review_remarks?: string | null;
  created_at?: string;
}

export interface PettyCashActivity {
  id: string;
  action: string;
  from_status?: string | null;
  to_status?: string | null;
  remark?: string | null;
  created_at: string;
  actor?: { id?: string; full_name?: string } | null;
  metadata?: Record<string, any> | null;
}

export interface PettyCashWallet {
  received: number;
  spent: number;
  returned: number;
  balance: number;
}

export interface PettyCashDetailResponse {
  request: PettyCashRequest;
  documents: PettyCashDocument[];
  activity: PettyCashActivity[];
  expenses: PettyCashExpense[];
  balance: number;
  wallet?: PettyCashWallet;
  reconciliation?: { unaccounted: number; bills_pending_review: number; bills_rejected: number } | null;
}

export interface PettyCashProperty {
  id: string;
  name: string;
  code?: string;
  petty_cash_proof_threshold?: number | null;
}

export interface PettyCashRoute {
  property_id: string;
  kind: 'allocator' | 'approver';
  user_id: string;
  user?: { id: string; full_name?: string; email?: string } | null;
}

export type PettyCashCountKey =
  | 'mine'
  | 'expenses'
  | 'allocations'
  | 'approvals'
  | 'assigned'
  | 'disbursements'
  | 'reconciliation'
  | 'all';

/** GET /api/petty-cash/context — web `Context` (workflowTypes.ts). */
export interface PettyCashContext {
  organization_id: string;
  user_id: string;
  properties: PettyCashProperty[];
  configuration_properties: PettyCashProperty[];
  routes: PettyCashRoute[];
  counts?: Partial<Record<PettyCashCountKey, number>> | null;
  counts_error?: string | null;
  caps: { isAdmin: boolean; canManageRouting: boolean; canAllocate: boolean; canApprove: boolean; canDisburse: boolean };
  wallet: { balance: number; received: number; spent: number; returned: number; can_request: boolean; blocker: string | null };
}

export type PettyCashTab =
  | 'mine'
  | 'allocations'
  | 'approvals'
  | 'assigned'
  | 'disbursements'
  | 'reconciliation'
  | 'all';

export interface PettyCashUpload {
  upload_id: string;
  file_name: string;
  file_type: string;
}

export interface PettyCashOcrData {
  amount: number | null;
  date: string | null;
  vendor: string | null;
  payment_mode: 'UPI' | 'Cash' | 'Bank Transfer' | 'Company Card' | 'Other' | null;
  payment_ref: string | null;
  status: 'SUCCESS' | 'FAILED' | 'PENDING' | 'UNKNOWN';
  category_hint: string | null;
  confidence: number;
  summary: string;
  is_duplicate_ref?: boolean;
  duplicate_warning?: string;
  file_hash?: string;
}

export interface PettyCashAssignment {
  property_id: string;
  user_id: string;
  kind: string;
  is_primary: boolean;
  user?: { id?: string; full_name?: string; email?: string } | null;
  property?: { name: string; petty_cash_proof_threshold?: number | null } | null;
}

export interface PettyCashCandidate {
  id: string;
  full_name: string;
  email: string;
  roles?: string[];
  property_association?: string;
}

export interface PettyCashTrackerRow {
  id: string;
  request_no: string;
  requester_id: string;
  requester_name: string;
  property_id: string;
  property_name: string;
  status: string;
  request_type: string;
  paid: number;
  spent: number;
  balance: number;
  unresolved_proofs: number;
  requested: number;
  allocated: number;
  approved: number;
  created_at: string;
  assigned_allocator_name?: string | null;
  assigned_approver_name?: string | null;
}

export interface PettyCashPendingAction {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  badgeLabel: string;
  ticketNumber: string;
  created_at: string;
  request_id?: string;
  actions: { label: string; actionKey: string }[];
}

export interface VisionUsageResponse {
  ok: boolean;
  summary: {
    total_scans: number;
    total_tokens: number;
    prompt_tokens: number;
    completion_tokens: number;
    estimated_cost_inr: number;
    model_breakdown: Record<string, { count: number; tokens: number }>;
  };
  per_request: {
    requestId: string;
    requestNo: string;
    requesterName: string;
    status: string;
    amountRequested: number;
    scanCount: number;
    totalTokens: number;
    latestScanAt: string;
    models: string[];
  }[];
  recent_scans: {
    id: string;
    requestId: string | null;
    requestNo: string;
    actorName: string;
    createdAt: string;
    model: string;
    tokens: number;
    fileName?: string;
    confidence?: number;
    extractedAmount?: number | null;
  }[];
}

export function formatINR(val: number | null | undefined): string {
  const n = Number(val || 0);
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** Web pettyCashToday(): today's date in India (YYYY-MM-DD). */
export function pettyCashToday(): string {
  const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

/** Web pettyCashDate(): "05 Oct 2026" from a date or timestamp; '—' when missing. */
export function pettyCashDate(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Request date in India time (YYYY-MM-DD) — web passes it to ExpenseForm as the earliest bill date. */
export function requestDateIst(createdAt?: string | null): string | undefined {
  if (!createdAt) return undefined;
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) return undefined;
  return new Date(t + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL || 'http://192.168.31.236:3000';

/** Pull the server's `{ error }` text out of "Server error 409: {...}" so users see the real reason. */
export class PettyCashError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'PettyCashError';
    this.status = status;
  }
}

function toError(err: { message: string; code?: string } | null | undefined, fallback: string): PettyCashError {
  const raw = err?.message || fallback;
  const match = raw.match(/^Server error (\d+):\s*([\s\S]*)$/);
  if (match) {
    const status = Number(match[1]);
    try {
      const parsed = JSON.parse(match[2]);
      if (parsed && typeof parsed.error === 'string') return new PettyCashError(parsed.error, status);
    } catch {
      /* not JSON */
    }
    return new PettyCashError(fallback, status);
  }
  return new PettyCashError(raw, err?.code && /^\d+$/.test(err.code) ? Number(err.code) : undefined);
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

async function get<T>(path: string, fallback: string): Promise<T> {
  // serverApi.get unwraps a top-level `data` key; these routes never return one except OCR (handled separately).
  const res = await serverApi.get<T>(path);
  if (res.error) throw toError(res.error, fallback);
  if (res.data == null) throw new PettyCashError(fallback);
  return res.data;
}

async function send<T>(method: 'POST' | 'PATCH' | 'PUT', path: string, body: unknown, fallback: string): Promise<T> {
  try {
    return (await serverApi.request(path, method, body)) as T;
  } catch (err) {
    throw toError(err instanceof Error ? { message: err.message } : null, fallback);
  }
}

async function multipart<T>(path: string, uri: string, fileName: string, mimeType: string, extra?: Record<string, string>): Promise<T> {
  const token = await getSupabaseToken();
  const res = await FileSystem.uploadAsync(`${SERVER_URL}${path}`, uri, {
    httpMethod: 'POST',
    uploadType: FileSystem.FileSystemUploadType.MULTIPART,
    fieldName: 'file',
    mimeType,
    parameters: extra,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  let parsed: any = null;
  try {
    parsed = JSON.parse(res.body);
  } catch {
    /* non-JSON */
  }
  if (res.status >= 400) {
    throw new PettyCashError(parsed?.error || 'Could not upload the file', res.status);
  }
  return parsed as T;
}

class PettyCashService {
  /** GET /api/petty-cash/context — properties, wallet, routes, pending counts and capability flags. */
  getContext(orgId?: string | null): Promise<PettyCashContext> {
    return get<PettyCashContext>(`/api/petty-cash/context${qs({ org_id: orgId })}`, 'Could not load wallet and permissions');
  }

  /** GET /api/petty-cash/wallet */
  async getWallet(orgId?: string | null): Promise<{ wallet: PettyCashWallet }> {
    return get(`/api/petty-cash/wallet${qs({ org_id: orgId })}`, 'Failed to load wallet');
  }

  /** GET /api/petty-cash?tab=… — same tabs as web PettyCashDashboard ('mine' is the default). */
  getRequests(
    tab: PettyCashTab,
    options: { orgId?: string | null; page?: number; propertyId?: string; status?: string; search?: string } = {}
  ): Promise<{ requests: PettyCashRequest[]; pagination: { page: number; total: number; total_pages: number } }> {
    return get(
      `/api/petty-cash${qs({
        org_id: options.orgId,
        tab: tab === 'mine' ? undefined : tab,
        page: options.page,
        property_id: options.propertyId,
        status: options.status,
        search: options.search,
      })}`,
      'Could not load requests'
    );
  }

  getRequest(id: string, orgId?: string | null): Promise<PettyCashDetailResponse> {
    return get(`/api/petty-cash/${id}${qs({ org_id: orgId })}`, 'Could not load request');
  }

  /** POST /api/petty-cash — web NewRequestModal payload (save_draft keeps it as a draft). */
  createRequest(payload: {
    organization_id?: string | null;
    property_id: string;
    amount_requested: number | string;
    purpose: string;
    department?: string;
    category?: string;
    payment_mode?: string;
    recipient_name?: string;
    recipient_phone?: string;
    documents?: PettyCashUpload[];
    save_draft?: boolean;
  }): Promise<{ request: PettyCashRequest }> {
    return send('POST', '/api/petty-cash', payload, 'Request failed');
  }

  /**
   * PATCH /api/petty-cash/[id] — every lifecycle action (allocate, approve, send_back, reject, pay, return,
   * close, settle, resubmit, submit, save_draft, cancel, reassign). `expected_version` is the request's
   * current `version`, as web sends it; the database rejects a stale one.
   */
  applyAction(
    request: Pick<PettyCashRequest, 'id' | 'version' | 'organization_id'>,
    action: string,
    body: Record<string, unknown> = {}
  ): Promise<{ request: PettyCashRequest }> {
    return send(
      'PATCH',
      `/api/petty-cash/${request.id}`,
      { organization_id: request.organization_id, action, expected_version: request.version, ...body },
      'Action failed'
    );
  }

  /** POST /api/petty-cash/bulk — allocate / approve / pay up to 100 requests (web bulk bar). */
  bulk(body: {
    organization_id: string;
    action: 'allocate' | 'approve' | 'pay';
    remark?: string;
    paid_mode?: string;
    payment_date?: string;
    items: { id: string; expected_version: number; allocated_amount?: string; payment_ref?: string }[];
  }): Promise<{ results: { id: string; ok: boolean; error?: string }[]; batch_id: string }> {
    return send('POST', '/api/petty-cash/bulk', body, 'Bulk action failed');
  }

  /** GET /api/petty-cash/expenses — the user's expenses across requests (web ExpenseHistory). */
  getMyExpenses(
    orgId: string,
    page = 1,
    spendMode?: 'Operation' | 'Client'
  ): Promise<{ expenses: PettyCashExpense[]; total_pages: number }> {
    return get(`/api/petty-cash/expenses${qs({ org_id: orgId, page, spend_mode: spendMode })}`, 'Could not load expenses');
  }

  /** POST /api/petty-cash/[id]/expenses — web ExpenseForm payload. */
  recordExpense(
    requestId: string,
    body: {
      organization_id: string;
      amount: string | number;
      description: string;
      category: string;
      vendor: string;
      expense_date: string;
      payment_mode: string;
      payment_ref: string;
      spend_mode: 'Operation' | 'Client';
      documents: PettyCashUpload[];
      /** web 7789010e: true = no-bill mode (a chat screenshot may be attached); pc_expense then keeps the reason. */
      has_no_bill?: boolean;
      no_bill_reason?: string;
      idempotency_key: string;
    }
  ): Promise<{ expense: PettyCashExpense; warning?: string }> {
    return send('POST', `/api/petty-cash/${requestId}/expenses`, body, 'Expense failed');
  }

  /** PATCH /api/petty-cash/expenses/[expenseId] — correct (replace proof) / withdraw / accounts review. */
  updateExpense(
    expenseId: string,
    body:
      | { organization_id: string; action: 'correct'; documents: PettyCashUpload[]; remark: string }
      | { organization_id: string; action: 'withdraw'; remark: string }
      | { organization_id: string; review_status: 'accepted' | 'rejected'; remark?: string }
  ): Promise<{ expense: PettyCashExpense }> {
    return send('PATCH', `/api/petty-cash/expenses/${expenseId}`, body, 'Could not update the expense');
  }

  /** PATCH /api/petty-cash/documents/[docId] — accounts review of a legacy settlement bill. */
  reviewDocument(orgId: string, docId: string, reviewStatus: 'accepted' | 'rejected', remark = ''): Promise<{ document: unknown }> {
    return send('PATCH', `/api/petty-cash/documents/${docId}`, { organization_id: orgId, review_status: reviewStatus, remark }, 'Review failed');
  }

  /**
   * Downloads a request document through GET /api/petty-cash/documents/[docId]/download (same visibility
   * check as web) into the cache and returns the local file URI for viewing / sharing.
   */
  async downloadDocument(orgId: string, docId: string, fileName?: string | null): Promise<string> {
    const token = await getSupabaseToken();
    const safe = (fileName || 'receipt').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
    const target = `${FileSystem.cacheDirectory}pc_${docId}_${safe}`;
    const res = await FileSystem.downloadAsync(
      `${SERVER_URL}/api/petty-cash/documents/${docId}/download${qs({ org_id: orgId })}`,
      target,
      { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) } }
    );
    if (res.status >= 400) {
      let message = 'Could not open the document';
      try {
        const body = await FileSystem.readAsStringAsync(res.uri);
        const parsed = JSON.parse(body);
        if (parsed?.error) message = parsed.error;
      } catch {
        /* keep fallback */
      }
      throw new PettyCashError(message, res.status);
    }
    return res.uri;
  }

  /** POST /api/petty-cash/upload — evidence (PNG/JPEG/WebP/PDF ≤ 15MB). */
  uploadReceipt(uri: string, fileName = 'receipt.jpg', mimeType = 'image/jpeg', orgId?: string | null): Promise<PettyCashUpload> {
    return multipart<PettyCashUpload>(`/api/petty-cash/upload${qs({ org_id: orgId })}`, uri, fileName, mimeType);
  }

  /** POST /api/petty-cash/ocr — Vision AI receipt read + Fraud Guard check (web ProofUpload). */
  async ocrReceipt(uri: string, fileName: string, mimeType: string, orgId: string, requestId?: string): Promise<PettyCashOcrData | null> {
    const res = await multipart<{ ok: boolean; data?: PettyCashOcrData }>(
      `/api/petty-cash/ocr${qs({ org_id: orgId, request_id: requestId })}`,
      uri,
      fileName,
      mimeType,
      requestId ? { request_id: requestId } : undefined
    );
    return res?.ok && res.data ? res.data : null;
  }

  /** GET /api/petty-cash/assignments — routing rows (org/ops super admin). */
  getAssignments(orgId: string): Promise<{ assignments: PettyCashAssignment[] }> {
    return get(`/api/petty-cash/assignments${qs({ org_id: orgId })}`, 'Could not load routing');
  }

  /** PUT /api/petty-cash/assignments — web PropertyRoutingSettings save. */
  saveRouting(body: {
    organization_id: string;
    property_id: string;
    allocator_id: string;
    approver_id: string;
    allocator_backups: string[];
    approver_backups: string[];
    proof_threshold: number;
  }): Promise<{ routing: unknown }> {
    return send('PUT', '/api/petty-cash/assignments', body, 'Save failed');
  }

  /** GET /api/petty-cash/candidates — eligible allocator/approver users for a property. */
  getCandidates(orgId: string, propertyId: string): Promise<{ users: PettyCashCandidate[] }> {
    return get(`/api/petty-cash/candidates${qs({ org_id: orgId, property_id: propertyId })}`, 'Could not load users');
  }

  /** GET /api/petty-cash/tracker — pc_report rows for the admin overview. */
  getTracker(orgId: string): Promise<{ rows: PettyCashTrackerRow[] }> {
    return get(`/api/petty-cash/tracker${qs({ org_id: orgId })}`, 'Could not load the overview');
  }

  /** GET /api/petty-cash/pending-actions — "needs you" items (web NotificationBell feed). */
  getPendingActions(orgId?: string | null): Promise<{ actions: PettyCashPendingAction[] }> {
    return get(`/api/petty-cash/pending-actions${qs({ org_id: orgId })}`, 'Could not load pending actions');
  }

  /** GET /api/petty-cash/vision-usage — Vision AI usage audit (admins / accounts). */
  getVisionUsage(orgId: string): Promise<VisionUsageResponse> {
    return get(`/api/petty-cash/vision-usage${qs({ org_id: orgId })}`, 'Could not load Vision AI usage');
  }

  /** GET /api/petty-cash/notification-deliveries — last 30 deliveries (routing admins). */
  getNotificationDeliveries(orgId: string): Promise<{
    deliveries: { id: string; channel: string; status: string; attempt_count: number; last_error?: string | null; created_at: string }[];
  }> {
    return get(`/api/petty-cash/notification-deliveries${qs({ org_id: orgId })}`, 'Could not load deliveries');
  }
}

export const pettyCashService = new PettyCashService();
export default pettyCashService;
