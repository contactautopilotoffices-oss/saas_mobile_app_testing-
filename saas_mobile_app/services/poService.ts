/**
 * poService — the PO detail workspace, PO Approvals (Zoho) and PO Generator calls.
 *
 * Every route here is a port of the web route at the SAME path and shape (saas_one/app/api/...):
 *   GET    /api/accounts/po/[id]?org_id                      → PoDetailResponse (404 = not found)
 *   POST   /api/accounts/po/[id]/refresh?org_id              → { status, changed }
 *   GET    /api/accounts/po/[id]/lines?org_id                → PoLinesResponse
 *   GET    /api/accounts/po/[id]/pdf?org_id                  → application/pdf (Zoho PO PDF)
 *   POST   /api/accounts/upload?org_id   (multipart `file`)  → { url, file_name, file_type }
 *   POST   /api/accounts/po/[id]/documents                   { organization_id, doc_type, file_url, file_name }
 *   DELETE /api/accounts/po/[id]/documents/[docId]?org_id
 *   GET    /api/invoices/verdict?po_id&org_id                → InvoiceVerdict
 *   GET    /api/invoices/[id]?org_id                         → InvoiceReadResult
 *   GET    /api/po-approver/queue?org_id&page&search         → ApproverQueue
 *   GET    /api/po-approver/po/[id]?org_id                   → ApproverPoDetail
 *   POST   /api/po-approver/decide                           { org_id, po_id, decision, reason }
 *   POST   /api/procurement/process-pi   (multipart `file`)  → { data: InvoiceData }
 *   POST   /api/procurement/zoho/po                          { organizationId, invoiceData, zohoOrgId }
 *
 * Built on services/financeApi (never unwraps `data`; server `{ error }` → FinanceError message).
 */
import { financeGet, financeSend, financeUpload, financeDownload, qs, FinanceError } from '@/services/financeApi';
import type { PoDetailResponse } from '@/services/accounts/trackerTypes';

export { FinanceError };

// ---------------------------------------------------------------------------
// PO detail workspace
// ---------------------------------------------------------------------------

export interface PoLine {
  id: string;
  name: string | null;
  description: string | null;
  hsn_or_sac: string | null;
  unit: string | null;
  quantity: number | null;
  rate: number | null;
  tax_percentage: number | null;
  item_total: number | null;
}
export interface PoLinesResponse {
  lines: PoLine[];
  terms: string | null;
  notes: string | null;
  delivery_date: string | null;
  reference: string | null;
}

export interface PickedUpload {
  uri: string;
  name: string;
  mimeType: string;
}

/** null when the PO does not exist (404), like the web page's "not found" branch. */
export async function getPoDetail(orgId: string, poId: string): Promise<PoDetailResponse | null> {
  try {
    return await financeGet<PoDetailResponse>(`/api/accounts/po/${poId}${qs({ org_id: orgId })}`, 'Could not load this purchase order.');
  } catch (e) {
    if (e instanceof FinanceError && e.status === 404) return null;
    throw e;
  }
}

/** Ask Zoho for the PO's status right now; `changed` says whether the record moved. */
export function refreshPoFromZoho(orgId: string, poId: string): Promise<{ status?: string | null; changed?: boolean }> {
  return financeSend('POST', `/api/accounts/po/${poId}/refresh${qs({ org_id: orgId })}`);
}

export function getPoLines(orgId: string, poId: string): Promise<PoLinesResponse> {
  return financeGet<PoLinesResponse>(`/api/accounts/po/${poId}/lines${qs({ org_id: orgId })}`, 'Could not load the PO lines');
}

/** Downloads the Zoho PO PDF into the cache and returns its local URI. */
export function downloadPoPdf(orgId: string, poId: string, poNumber?: string | null): Promise<string> {
  return financeDownload(`/api/accounts/po/${poId}/pdf${qs({ org_id: orgId })}`, `${poNumber || 'purchase-order'}.pdf`);
}

export function uploadAccountsFile(orgId: string, file: PickedUpload): Promise<{ url: string; file_name: string; file_type?: string }> {
  return financeUpload(`/api/accounts/upload${qs({ org_id: orgId })}`, file.uri, file.name, file.mimeType);
}

export function addPoDocument(
  poId: string,
  body: { organization_id: string; doc_type: string; file_url: string; file_name?: string | null }
): Promise<any> {
  return financeSend('POST', `/api/accounts/po/${poId}/documents`, body, 'Could not save the document');
}

export function deletePoDocument(orgId: string, poId: string, docId: string): Promise<any> {
  return financeSend('DELETE', `/api/accounts/po/${poId}/documents/${docId}${qs({ org_id: orgId })}`, undefined, 'Could not remove the document');
}

// ---------------------------------------------------------------------------
// Invoice live status (web components/invoices/InvoiceLiveStatus.tsx)
// ---------------------------------------------------------------------------

export interface InvoiceVerdict {
  state: string;
  headline?: string;
  reasons?: string[];
  next?: string | null;
  invoice_number?: string | null;
  invoice_id?: string | null;
}

export interface InvoiceReadLine {
  line_no: number;
  description: string | null;
  hsn_or_sac: string | null;
  quantity: number | null;
  unit: string | null;
  unit_rate: number | null;
  taxable_amount: number | null;
  line_total: number | null;
  extraction_confidence?: number | null;
}
export interface InvoiceReadResult {
  invoice: Record<string, any> & { extracted?: Record<string, any> | null };
  lines: InvoiceReadLine[];
}

/** null on any failure — the web component silently shows nothing then. */
export async function getInvoiceVerdict(orgId: string, poId: string): Promise<InvoiceVerdict | null> {
  try {
    return await financeGet<InvoiceVerdict>(`/api/invoices/verdict${qs({ po_id: poId, org_id: orgId })}`);
  } catch {
    return null;
  }
}

export function getInvoiceRead(orgId: string, invoiceId: string): Promise<InvoiceReadResult> {
  return financeGet<InvoiceReadResult>(`/api/invoices/${invoiceId}${qs({ org_id: orgId })}`);
}

// ---------------------------------------------------------------------------
// PO Approvals (web components/approvals/PoApprovals.tsx)
// ---------------------------------------------------------------------------

export interface ApproverQueueItem {
  id: string;
  po_number: string;
  vendor_name: string | null;
  po_amount: number | null;
  project_name: string | null;
  po_date: string | null;
  raised_by: string | null;
  note_to_approver: string | null;
  delivery_date: string | null;
  approvers: string[];
  waiting_days: number | null;
}
export interface ApproverQueue {
  provisioned: boolean;
  env_ready: boolean;
  link: { connected: boolean; zoho_email: string | null; zoho_user_name: string | null; last_error: string | null };
  items: ApproverQueueItem[];
  pagination: { page: number; total: number; total_pages: number };
}
export interface ApproverPoDetail {
  lines: {
    id: string;
    name: string | null;
    unit: string | null;
    quantity: number | null;
    rate: number | null;
    tax_percentage: number | null;
    item_total: number | null;
    previous: { rate: number; po_number: string } | null;
    change_pct: number | null;
  }[];
  terms: string | null;
  notes: string | null;
  note_to_approver: string | null;
}
export type ApproverDecision = 'approve' | 'reject' | 'question';

export function getApproverQueue(orgId: string, page: number, search: string): Promise<ApproverQueue> {
  // Same params as web: URLSearchParams({ org_id, page, search }) — search is sent even when empty.
  const params = `org_id=${encodeURIComponent(orgId)}&page=${encodeURIComponent(String(page))}&search=${encodeURIComponent(search)}`;
  return financeGet<ApproverQueue>(`/api/po-approver/queue?${params}`);
}

export function getApproverPo(orgId: string, poId: string): Promise<ApproverPoDetail> {
  return financeGet<ApproverPoDetail>(`/api/po-approver/po/${poId}${qs({ org_id: orgId })}`);
}

export function decideApproverPo(orgId: string, poId: string, decision: ApproverDecision, reason: string): Promise<{ ok: boolean; message: string }> {
  return financeSend('POST', '/api/po-approver/decide', { org_id: orgId, po_id: poId, decision, reason });
}

// ---------------------------------------------------------------------------
// PO Generator (web components/procurement/ProcurementPOProcessor.tsx)
// ---------------------------------------------------------------------------

/** backend/services/aiProcessor.ts InvoiceData */
export interface InvoiceData {
  vendor_name: string;
  invoice_number: string;
  date: string;
  items: { name: string; quantity: number; unit_price: number; total: number; tax_percentage?: number }[];
  total_amount: number;
  currency: string;
}

export async function processPi(file: PickedUpload): Promise<InvoiceData> {
  const res = await financeUpload<{ data: InvoiceData; error?: string }>('/api/procurement/process-pi', file.uri, file.name, file.mimeType);
  if (!res || !res.data) throw new FinanceError(res?.error || 'Failed to parse invoice');
  return res.data;
}

export function createZohoPo(organizationId: string, invoiceData: InvoiceData, zohoOrgId: string): Promise<{ success: boolean; po: any }> {
  return financeSend('POST', '/api/procurement/zoho/po', { organizationId, invoiceData, zohoOrgId }, 'Failed to create PO');
}
