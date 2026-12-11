/**
 * accountsService — typed client for the Payment Tracker routes (port of the fetch calls in
 * web saas_one/frontend/components/accounts/{AccountsDashboard,PaymentTrackerTable,AddPoModal,
 * AlignPaymentModal,MarkPaidModal,PaymentTrackerSettingsModal,ZohoConfigModal}.tsx).
 *
 * The mobile server serves the same paths with the same shapes as web, so request bodies and
 * responses here are the web ones. Errors come back as FinanceError (status + parsed body), so a
 * caller can read a 409 body (duplicate_payment_suspected / invoice_not_verified) the way web does.
 *
 *   const { pos, pagination } = await listToAlignPos({ orgId, page: 1, pageSize: 50 });
 *   await alignPayment({ organization_id, po_id, requested_amount: 1000, ... });
 */
import { financeGet, financeSend, financeUpload, financeDownload, qs } from '@/services/financeApi';
import type { PurchaseOrder, PoPayment, PoWorkflowState } from '@/services/accounts/roles';
import type { TrackerRow } from '@/services/accounts/trackerTypes';

export interface Pagination {
  page?: number;
  page_size?: number;
  total?: number;
  total_pages?: number;
}

// ---------------------------------------------------------------------------------------------
// Settings (designated approvers, pre-alignment, notification channels)
// ---------------------------------------------------------------------------------------------

export interface ApproverOption {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  role: string;
}

export interface AccountsSettings {
  approver_user_ids?: string[];
  auto_pre_align?: boolean;
  notify_via_whatsapp?: boolean;
  notify_via_email?: boolean;
}

export interface AccountsSettingsResponse {
  settings?: AccountsSettings | null;
  eligible_approvers?: ApproverOption[];
}

export function getAccountsSettings(orgId: string) {
  return financeGet<AccountsSettingsResponse>(`/api/accounts/settings${qs({ org_id: orgId })}`, 'Failed to load settings');
}

export function saveAccountsSettings(body: {
  org_id: string;
  approver_user_ids: string[];
  auto_pre_align: boolean;
  notify_via_whatsapp: boolean;
  notify_via_email: boolean;
}) {
  return financeSend<{ success: boolean; settings: AccountsSettings }>('POST', '/api/accounts/settings', body, 'Failed to save settings');
}

// ---------------------------------------------------------------------------------------------
// Purchase orders (to-align queue, add / import, workflow flags, Zoho sync)
// ---------------------------------------------------------------------------------------------

export interface ToAlignPo extends PurchaseOrder {
  is_critical?: boolean;
  organization_id?: string;
}

export function listToAlignPos(p: {
  orgId?: string;
  page: number;
  pageSize: number;
  search?: string;
  department?: string;
  criticalOnly?: boolean;
}) {
  return financeGet<{ pos: ToAlignPo[]; pagination?: Pagination }>(
    `/api/accounts/pos${qs({
      tab: 'to_align',
      page: p.page,
      page_size: p.pageSize,
      org_id: p.orgId,
      search: p.search,
      department: p.department,
      critical_only: p.criticalOnly ? 'true' : undefined,
    })}`,
  );
}

/** Add one PO (web AddPoModal "Add one"). */
export function addPo(fields: Record<string, string | number>, orgId?: string) {
  return financeSend<{ imported: number; pos: PurchaseOrder[] }>('POST', `/api/accounts/pos${qs({ org_id: orgId })}`, fields, 'Failed to add PO');
}

/** Import CSV rows (web AddPoModal "Import CSV"; the server maps the column names). */
export function importPos(rows: Record<string, string>[], orgId?: string) {
  return financeSend<{ imported: number; pos: PurchaseOrder[] }>('POST', `/api/accounts/pos${qs({ org_id: orgId })}`, { rows }, 'Import failed');
}

export function getPoWorkflow(orgId?: string) {
  return financeGet<{ workflow: PoWorkflowState[]; migrated?: boolean }>(`/api/accounts/pos/workflow${qs({ org_id: orgId })}`);
}

export function setPoCritical(poId: string, isCritical: boolean, orgId?: string) {
  return financeSend<{ workflow: PoWorkflowState }>(
    'PATCH',
    `/api/accounts/pos/${poId}`,
    { is_critical: isCritical, ...(orgId ? { organization_id: orgId } : {}) },
    'Could not update the critical flag',
  );
}

export interface ZohoSyncResult {
  synced?: number;
  error?: string;
}

export function syncZohoPos(orgId?: string) {
  return financeSend<ZohoSyncResult>('POST', `/api/accounts/pos/sync${qs({ org_id: orgId })}`, {}, 'Sync failed');
}

// ---------------------------------------------------------------------------------------------
// Zoho Books connection
// ---------------------------------------------------------------------------------------------

export interface ZohoConfig {
  zoho_organization_id: string | null;
  is_active: boolean;
  last_synced_at: string | null;
  last_sync_status: string | null;
}

export function getZohoConfig(orgId?: string) {
  return financeGet<{ config: ZohoConfig | null; creds_present?: boolean }>(`/api/accounts/zoho-config${qs({ org_id: orgId })}`, 'Failed to load');
}

export function saveZohoConfig(orgId: string | undefined, body: { zoho_organization_id: string; is_active: boolean }) {
  return financeSend<{ config: ZohoConfig; creds_present?: boolean }>('PUT', `/api/accounts/zoho-config${qs({ org_id: orgId })}`, body, 'Failed to save');
}

// ---------------------------------------------------------------------------------------------
// Payments (tranches)
// ---------------------------------------------------------------------------------------------

export interface TrackerPayment extends PoPayment {
  organization_id?: string;
  po?: (PoPayment['po'] & { zoho_po_id?: string | null; status?: string | null }) | null;
}

export function listPayments(p: { orgId?: string; status: string; page: number; pageSize: number; search?: string }) {
  return financeGet<{ payments: TrackerPayment[]; pagination?: Pagination }>(
    `/api/accounts/payments${qs({ status: p.status, page: p.page, page_size: p.pageSize, org_id: p.orgId, search: p.search })}`,
  );
}

export interface AlignPaymentBody {
  organization_id?: string;
  po_id: string;
  requested_amount: number;
  payment_term: string | null;
  gst_hold: number;
  tds: number;
  remarks: string | null;
  percent_of_po: number | null;
  acknowledge_duplicate?: boolean;
  invoice_override_reason?: string;
}

/** POST /api/accounts/payments. A 409 throws a FinanceError whose `body` carries `duplicate` / `invoice`. */
export function alignPayment(body: AlignPaymentBody) {
  return financeSend<{ payment: PoPayment }>('POST', '/api/accounts/payments', body, 'Failed to align');
}

export function completePayment(
  paymentId: string,
  orgId: string | undefined,
  body: { utr_no: string; paid_amount?: number; payment_date?: string; payment_proof_url?: string; remarks?: string },
) {
  return financeSend<{ payment: PoPayment }>(
    'PATCH',
    `/api/accounts/payments/${paymentId}${qs({ org_id: orgId })}`,
    { action: 'complete', ...body },
    'Failed to complete',
  );
}

/** POST /api/accounts/upload (multipart `file`) → { url, file_name, file_type }. */
export function uploadAccountsFile(orgId: string | undefined, file: { uri: string; name: string; mimeType: string }) {
  return financeUpload<{ url: string; file_name: string; file_type?: string }>(
    `/api/accounts/upload${qs({ org_id: orgId })}`,
    file.uri,
    file.name,
    file.mimeType,
  );
}

// ---------------------------------------------------------------------------------------------
// Invoice verdict + PO payment plan (used by the Align sheet)
// ---------------------------------------------------------------------------------------------

export interface InvoiceVerdict {
  state: 'reading' | 'matched' | 'mismatched' | 'needs_review' | 'duplicate_suspected' | 'none' | 'unavailable';
  message: string;
  invoice_number: string | null;
  failed_rules: string[];
  reasons?: string[];
  headline?: string;
  next?: string | null;
  reason_required: boolean;
  min_reason_length: number;
}

export function getInvoiceVerdict(poId: string, orgId?: string) {
  return financeGet<InvoiceVerdict>(`/api/invoices/verdict${qs({ po_id: poId, org_id: orgId })}`);
}

export interface ScheduleMilestone {
  id?: string;
  seq?: number;
  label: string;
  percent: number;
  amount: number;
  basis: string;
  state?: string;
}

export interface PoScheduleResponse {
  schedule?: { status?: string } | null;
  milestones?: ScheduleMilestone[];
  proposal?: { milestones?: ScheduleMilestone[] } | null;
}

export function getPoSchedule(poId: string, orgId?: string) {
  return financeGet<PoScheduleResponse>(`/api/po-schedule${qs({ po_id: poId, org_id: orgId })}`);
}

// ---------------------------------------------------------------------------------------------
// Live sheet + PO PDF
// ---------------------------------------------------------------------------------------------

export interface TrackerListResponse {
  provisioned?: boolean;
  rows: TrackerRow[];
  pagination?: Pagination;
}

export function getTracker(p: { orgId: string; page: number; pageSize: number; status?: string; search?: string; dateFrom?: string; dateTo?: string }) {
  return financeGet<TrackerListResponse>(
    `/api/accounts/tracker${qs({
      org_id: p.orgId,
      page: p.page,
      page_size: p.pageSize,
      status: p.status,
      search: p.search,
      date_from: p.dateFrom,
      date_to: p.dateTo,
    })}`,
    'Could not load the payment tracker.',
  );
}

/** The PO PDF from Zoho (web opens /api/accounts/po/[id]/pdf in a new tab). Returns a local file URI. */
export function downloadPoPdf(poId: string, orgId: string | undefined, poNumber?: string | null) {
  return financeDownload(`/api/accounts/po/${poId}/pdf${qs({ org_id: orgId ?? '' })}`, `${poNumber || poId}.pdf`);
}
