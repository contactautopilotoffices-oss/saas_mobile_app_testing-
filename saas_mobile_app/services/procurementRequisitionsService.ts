// ============================================================================
// Monthly Requisitions service — mobile mirror of the web Procurement
// "Monthly Requisitions" calls (saas_one MonthlyRequisitionsTab and its modals).
// Same paths, query params, bodies and response shapes as web; every call goes
// to the mobile server with the user's bearer token.
// ============================================================================

import { File, Paths } from 'expo-file-system';
import { serverApi } from '@/lib/serverApi';
import { MOBILE_API_BASE, getSupabaseToken } from '@/utils/api/mobileApi';

// ── Types ────────────────────────────────────────────────────────────────────

export type RequisitionStatus =
  | 'submitted' | 'uploaded' | 'acknowledged' | 'pending_approval'
  | 'approved' | 'rejected' | 'ordered' | 'draft' | string;

export interface RequisitionItem {
  id?: string;
  catalog_item_id?: string;
  category: string;
  name: string;
  brand?: string;
  details?: string;
  requested_qty: number;
  available_stock_qty: number;
  unit: string;
  unit_price?: number;
  total_price?: number;
  is_site_specific?: boolean;
  remarks?: string;
}

/** An earlier comparison file kept when procurement replaced it (web PR #174). */
export interface PreviousQuoteFile {
  revision?: number;
  file_url?: string;
  file_name?: string;
  uploaded_at?: string | null;
}

/** The approval / rejection that stood before the file was replaced. */
export interface PreviousDecision {
  status?: 'approved' | 'rejected' | string;
  by_name?: string;
  remarks?: string;
  at?: string | null;
}

export interface VendorQuotation {
  vendor_name?: string;
  total_quoted_amount?: number;
  notes?: string;
  file_url?: string;
  file_name?: string;
  uploaded_at?: string;
  amount_source?: string;
  is_bulk?: boolean;
  batch_id?: string;
  // Re-approval (web PR #174)
  revision?: number;
  revision_id?: string;
  is_reapproval?: boolean;
  reapproval_note?: string;
  replaced_at?: string;
  replaced_by_id?: string;
  replaced_by_name?: string;
  previous_files?: PreviousQuoteFile[];
  previous_decision?: PreviousDecision | null;
}

export interface ApproverInfo {
  id?: string;
  approver_id?: string;
  name?: string;
  email?: string;
  status?: string;
  remarks?: string;
  assigned_at?: string;
  action_at?: string;
}

export interface DeliverySummary {
  state: 'none' | 'partial' | 'delivered';
  items_ordered: number;
  items_complete: number;
  challans: number;
}

export interface MonthlyRequisition {
  id: string;
  organization_id: string;
  property_id: string;
  floor_tag?: string;
  requisition_month: number;
  requisition_year: number;
  file_url: string;
  file_name: string;
  file_size_bytes?: number;
  notes?: string;
  status: RequisitionStatus;
  created_at: string;
  updated_at?: string;
  acknowledged_at?: string;
  uploaded_by?: string;
  acknowledged_by?: string;
  property?: { id: string; name: string; address?: string; city?: string } | null;
  uploader?: { id: string; full_name?: string; email?: string; phone?: string } | null;
  acknowledger?: { id: string; full_name?: string; email?: string } | null;
  items?: RequisitionItem[];
  categories?: string[];
  total_estimated_amount?: number;
  total_items_count?: number;
  site_notes?: string;
  creator_notes?: string;
  vendor_quotation?: VendorQuotation | null;
  approver_info?: ApproverInfo | null;
  po_info?: Record<string, any> | null;
  is_over_budget?: boolean;
  budget_limit?: number;
  over_budget_amount?: number;
  budget_breakdown?: Record<string, number> | null;
  delivery?: DeliverySummary | null;
}

export interface RequisitionApprover {
  id: string;
  full_name: string;
  email: string;
  role: string;
}

export interface CatalogPriceItem {
  id: string;
  name: string;
  category: string;
  brand: string;
  details: string;
  unit: string;
  unit_price: number;
  base_price: number;
  is_site_specific: boolean;
  sort_order: number;
  item_code: string | null;
}

export interface RequisitionBudget {
  id: string;
  organization_id: string;
  property_id: string;
  floor_tag: string;
  site_name?: string;
  hk_budget: number;
  beverage_budget: number;
  total_budget: number;
  is_active?: boolean;
}

export interface ChallanLine {
  catalog_item_id: string;
  item_name: string;
  unit: string;
  category: string;
  ordered_qty: number;
  received_qty: number;
  pending_qty: number;
}

export interface PastChallan {
  id: string;
  challan_number: string | null;
  challan_date: string | null;
  file_url: string;
  file_name: string | null;
  total_items: number;
  total_qty: number;
  confirmed_at: string;
  confirmed_by: string | null;
  items: any[];
}

export interface DeliveriesResponse {
  success: boolean;
  requisition: { id: string; status: string; property_id: string; property?: { id: string; name: string } | null; requisition_month: number; requisition_year: number };
  can_upload: boolean;
  blocked_reason: string | null;
  lines: ChallanLine[];
  deliveries: PastChallan[];
}

/** A file picked on the device (RN FormData file part). */
export interface PickedFile {
  uri: string;
  name: string;
  type: string;
}

export interface ListRequisitionsParams {
  organizationId?: string;
  propertyId?: string;
  propertyIds?: string[];
  month?: number | 'all';
  year?: number | 'all';
  status?: string | 'all';
}

export interface SheetSubmission {
  organizationId: string;
  propertyId: string;
  floorTag: string;
  month: number;
  year: number;
  siteNotes: string;
  items: RequisitionItem[];
}

/** GET /api/procurement/requisitions/reapproval — one site the new file would apply to. */
export interface ReapprovalSite {
  id: string;
  label: string;
  status: string;
  amount: number;
  revision: number;
  eligible: boolean;
  blocked_reason: string;
}

export interface ReapprovalUpload {
  batch_id: string | null;
  revision: number;
  file: { url: string; name: string };
  notes?: string;
  approver: { id: string; name: string } | null;
  sites: ReapprovalSite[];
}

/** One upload procurement can correct: a multi-site batch, or a single-site quote (web ReplaceableUpload). */
export interface ReplaceableUpload {
  key: string;
  batchId?: string;
  requisitionId?: string;
  label: string;
  fileName: string;
  siteCount: number;
  revision: number;
}

export interface ReplaceComparisonFileResult {
  success: boolean;
  revision: number;
  updated_count: number;
  approved_earlier_count: number;
  failed_ids: string[];
  locked: { id: string; label: string; reason: string }[];
  notification_warning: boolean;
}

/** An API error that keeps the HTTP status (409 = the requisition or its file changed). */
export class RequisitionApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'RequisitionApiError';
    this.status = status;
  }
}

// ── Re-approval helpers (web requisition-approval.mjs, PR #174) ─────────────

/** Statuses whose comparison file procurement may replace. */
export const REPLACEABLE_STATUSES = ['pending_approval', 'rejected', 'approved'];

function parsedNotes(req: Partial<MonthlyRequisition> | null | undefined): Record<string, any> {
  const raw: unknown = req?.notes;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, any>;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function currentQuote(req: Partial<MonthlyRequisition> | null | undefined): VendorQuotation | null {
  return req?.vendor_quotation ?? parsedNotes(req).vendor_quotation ?? null;
}

/** File revision of the quote now attached; 1 for anything uploaded before re-approval existed. */
export function fileRevision(req: Partial<MonthlyRequisition> | null | undefined): number {
  const revision = Number(currentQuote(req)?.revision);
  return Number.isInteger(revision) && revision > 0 ? revision : 1;
}

/** Batch the current quote was uploaded in, or null for a single-site upload. */
export function quoteBatchId(req: Partial<MonthlyRequisition> | null | undefined): string | null {
  return currentQuote(req)?.batch_id || null;
}

/** Site / creator notes across schema variations (web ApproverRequisitionModal creatorNotes). */
export function requisitionSiteNotes(req: Partial<MonthlyRequisition> | null | undefined): string {
  if (!req) return '';
  if (typeof req.site_notes === 'string' && req.site_notes.trim() && !req.site_notes.trim().startsWith('{')) return req.site_notes.trim();
  if (typeof req.creator_notes === 'string' && req.creator_notes.trim()) return req.creator_notes.trim();
  const raw: unknown = req.notes;
  if (typeof raw === 'string' && raw.trim() && !raw.trim().startsWith('{')) return raw.trim();
  const notes = parsedNotes(req);
  return String(notes.site_notes || notes.creator_notes || '').trim();
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** serverApi errors read "Server error 409: {json}"; surface the server's own message. */
function cleanError(message: string | undefined, fallback: string): string {
  const msg = message || '';
  const jsonStart = msg.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(msg.slice(jsonStart));
      if (parsed?.error) return String(parsed.error);
    } catch {
      // not JSON
    }
  }
  return msg.replace(/^Server error \d+:\s*/, '') || fallback;
}

function unwrap<T>(res: { data: T | null; error: { message?: string } | null }, fallback: string): T {
  if (res.error) throw new Error(cleanError(res.error.message, fallback));
  return res.data as T;
}

async function authHeader(): Promise<Record<string, string>> {
  const token = await getSupabaseToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Multipart request (RN FormData) with the bearer token; throws with the server's error and status. */
async function multipart<T>(path: string, method: 'POST' | 'PATCH', form: FormData, fallback: string): Promise<T> {
  const res = await fetch(`${MOBILE_API_BASE}${path}`, { method, body: form, headers: await authHeader() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new RequisitionApiError((data as any)?.error || fallback, res.status);
  return data as T;
}

function appendFile(form: FormData, field: string, file: PickedFile) {
  form.append(field, { uri: file.uri, name: file.name, type: file.type || 'application/octet-stream' } as any);
}

function cacheFile(name: string): File {
  const file = new File(Paths.cache, name.replace(/[\\/:*?"<>|]+/g, '_'));
  try {
    if (file.exists) file.delete();
  } catch {
    // ignore
  }
  return file;
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// ── Calls ────────────────────────────────────────────────────────────────────

/** GET /api/procurement/requisitions */
export async function listRequisitions(params: ListRequisitionsParams): Promise<MonthlyRequisition[]> {
  const query: Record<string, string> = {};
  if (params.organizationId) query.organization_id = params.organizationId;
  if (params.propertyId) query.property_id = params.propertyId;
  else if (params.propertyIds?.length) query.property_ids = params.propertyIds.join(',');
  if (params.status && params.status !== 'all') query.status = String(params.status);
  if (params.month && params.month !== 'all') query.requisition_month = String(params.month);
  if (params.year && params.year !== 'all') query.requisition_year = String(params.year);
  const data = unwrap(await serverApi.get<{ requisitions: MonthlyRequisition[] }>('/api/procurement/requisitions', query), 'Could not load requisitions');
  return data?.requisitions || [];
}

/** GET /api/procurement/requisitions/[id] */
export async function getRequisition(id: string): Promise<MonthlyRequisition> {
  const data = unwrap(await serverApi.get<{ requisition: MonthlyRequisition }>(`/api/procurement/requisitions/${id}`), 'Could not load the requisition');
  return data.requisition;
}

function sheetBody(input: SheetSubmission, previewOnly = false) {
  return {
    organization_id: input.organizationId,
    property_id: input.propertyId,
    floor_tag: input.floorTag,
    requisition_month: input.month,
    requisition_year: input.year,
    site_notes: input.siteNotes,
    items: input.items,
    ...(previewOnly ? { preview_only: true } : {}),
  };
}

/** POST /api/procurement/requisitions (JSON sheet). Prices are re-resolved on the server. */
export async function submitRequisitionSheet(input: SheetSubmission): Promise<{ success: boolean; requisition: MonthlyRequisition; file_url: string; debounced?: boolean }> {
  return unwrap(await serverApi.post('/api/procurement/requisitions', sheetBody(input)), 'Failed to submit requisition') as any;
}

/** POST /api/procurement/requisitions with preview_only: the generated .xlsx, saved to cache. */
export async function previewRequisitionExcel(input: SheetSubmission, fileName: string): Promise<string> {
  const res = await fetch(`${MOBILE_API_BASE}/api/procurement/requisitions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify(sheetBody(input, true)),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error || 'Failed to generate Excel download');
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = cacheFile(fileName);
  file.create();
  file.write(bytes);
  return file.uri;
}

/** POST /api/procurement/requisitions (multipart Excel upload, web's FormData path). */
export async function uploadRequisitionFile(input: {
  organizationId: string; propertyId: string; floorTag: string; month: number; year: number; notes?: string; file: PickedFile;
}): Promise<{ success: boolean; requisition: MonthlyRequisition; file_url: string }> {
  const form = new FormData();
  form.append('organization_id', input.organizationId);
  form.append('property_id', input.propertyId);
  form.append('floor_tag', input.floorTag || 'All Floors');
  form.append('requisition_month', String(input.month));
  form.append('requisition_year', String(input.year));
  form.append('notes', input.notes || '');
  appendFile(form, 'file', input.file);
  return multipart('/api/procurement/requisitions', 'POST', form, 'Failed to upload requisition');
}

/** PATCH /api/procurement/requisitions/[id] action=submit_for_approval (Upload Quote & Approver). */
export async function submitForApproval(id: string, input: {
  targetApproverId: string; totalQuotedAmount: number; vendorNotes?: string; quoteFile?: PickedFile | null;
}): Promise<{ success: boolean; requisition: MonthlyRequisition }> {
  const form = new FormData();
  form.append('vendor_name', 'Vendor Quote');
  form.append('total_quoted_amount', String(input.totalQuotedAmount || 0));
  form.append('vendor_notes', input.vendorNotes || '');
  form.append('target_approver_id', input.targetApproverId);
  form.append('action', 'submit_for_approval');
  if (input.quoteFile) appendFile(form, 'quote_file', input.quoteFile);
  return multipart(`/api/procurement/requisitions/${id}`, 'PATCH', form, 'Failed to submit vendor quote');
}

/**
 * PATCH /api/procurement/requisitions/[id] action=issue_po (web handleIssuePo): approved → ordered.
 * Same fields as web; the PO file is optional (.pdf / .png / .jpg / .jpeg / .xlsx).
 */
export async function issuePurchaseOrder(id: string, input: {
  poNumber: string; vendorName: string; totalPoAmount: string; expectedDeliveryDate?: string; poNotes?: string; poFile?: PickedFile | null;
}): Promise<{ success: boolean; requisition: MonthlyRequisition }> {
  const form = new FormData();
  form.append('action', 'issue_po');
  form.append('po_number', input.poNumber.trim());
  form.append('vendor_name', input.vendorName.trim());
  form.append('total_po_amount', input.totalPoAmount);
  form.append('expected_delivery_date', input.expectedDeliveryDate || '');
  form.append('po_notes', input.poNotes || '');
  if (input.poFile) appendFile(form, 'po_file', input.poFile);
  return multipart(`/api/procurement/requisitions/${id}`, 'PATCH', form, 'Failed to issue Purchase Order');
}

/**
 * PATCH /api/procurement/requisitions/[id]/approve.
 * `reviewedRevision` is the comparison file revision the approver was looking at; the server
 * refuses the decision with 409 (RequisitionApiError.status) if procurement replaced the file since.
 */
export async function decideRequisition(
  id: string, action: 'approve' | 'reject', remarks: string, reviewedRevision?: number
): Promise<{ success: boolean; requisition: MonthlyRequisition }> {
  const res = await serverApi.patch<{ success: boolean; requisition: MonthlyRequisition }>(`/api/procurement/requisitions/${id}/approve`, {
    action,
    remarks: remarks.trim(),
    ...(reviewedRevision ? { file_revision: reviewedRevision } : {}),
  });
  if (res.error) {
    const status = Number(res.error.code);
    throw new RequisitionApiError(cleanError(res.error.message, 'Failed to update approval status'), Number.isFinite(status) ? status : undefined);
  }
  return res.data as { success: boolean; requisition: MonthlyRequisition };
}

/** GET /api/procurement/requisitions/reapproval — the sites a replaced comparison file would apply to. */
export async function fetchReapprovalUpload(input: { organizationId: string; batchId?: string; requisitionId?: string }): Promise<ReapprovalUpload> {
  const query: Record<string, string> = { organization_id: input.organizationId };
  if (input.batchId) query.batch_id = input.batchId;
  else query.requisition_id = input.requisitionId || '';
  return unwrap(await serverApi.get<ReapprovalUpload>('/api/procurement/requisitions/reapproval', query), 'Could not load this upload');
}

/** POST /api/procurement/requisitions/reapproval (multipart) — replace the file and send for re-approval. */
export async function replaceComparisonFile(input: {
  organizationId: string; batchId?: string; requisitionId?: string; file: PickedFile; note?: string; targetApproverId: string;
}): Promise<ReplaceComparisonFileResult> {
  const form = new FormData();
  form.append('organization_id', input.organizationId);
  if (input.batchId) form.append('batch_id', input.batchId);
  else form.append('requisition_id', input.requisitionId || '');
  appendFile(form, 'quote_file', input.file);
  form.append('note', (input.note || '').trim());
  form.append('target_approver_id', input.targetApproverId);
  return multipart('/api/procurement/requisitions/reapproval', 'POST', form, 'Could not replace the comparison file');
}

/** PATCH /api/procurement/requisitions/[id]/acknowledge (user is the signed-in user). */
export async function acknowledgeRequisition(id: string): Promise<{ success: boolean; requisition: MonthlyRequisition }> {
  return unwrap(await serverApi.patch(`/api/procurement/requisitions/${id}/acknowledge`, {}), 'Failed to acknowledge requisition') as any;
}

/** DELETE /api/procurement/requisitions/[id] */
export async function deleteRequisition(id: string): Promise<{ success: boolean; message: string }> {
  return unwrap(await serverApi.delete(`/api/procurement/requisitions/${id}`), 'Failed to delete requisition') as any;
}

/** POST /api/procurement/requisitions/bulk-approval (multipart). */
export async function bulkSubmitForApproval(input: {
  organizationId: string; requisitionIds: string[]; targetApproverId: string; vendorNotes?: string; quoteFile?: PickedFile | null;
}): Promise<{ success: boolean; batch_id: string; updated_count: number; failed_ids: string[]; notification_warning: boolean; requisitions: MonthlyRequisition[] }> {
  const form = new FormData();
  form.append('organization_id', input.organizationId);
  form.append('requisition_ids', JSON.stringify(input.requisitionIds));
  form.append('vendor_name', 'Vendor Quote');
  form.append('vendor_notes', (input.vendorNotes || '').trim());
  form.append('target_approver_id', input.targetApproverId);
  if (input.quoteFile) appendFile(form, 'quote_file', input.quoteFile);
  return multipart('/api/procurement/requisitions/bulk-approval', 'POST', form, 'Failed to submit multi-site approval');
}

/** GET /api/procurement/requisitions/approvers */
export async function fetchRequisitionApprovers(organizationId: string): Promise<RequisitionApprover[]> {
  const data = unwrap(await serverApi.get<{ approvers: RequisitionApprover[] }>('/api/procurement/requisitions/approvers', { organization_id: organizationId }), 'Could not load approvers.');
  return data?.approvers || [];
}

/** GET /api/procurement/requisitions/budgets */
export async function fetchRequisitionBudgets(organizationId: string, propertyId: string): Promise<RequisitionBudget[]> {
  const data = unwrap(await serverApi.get<{ budgets: RequisitionBudget[] }>('/api/procurement/requisitions/budgets', { organization_id: organizationId, property_id: propertyId }), 'Could not load budgets');
  return data?.budgets || [];
}

/** GET /api/procurement/pricing — the standard item list with this property's prices. */
export async function fetchRequisitionCatalog(organizationId: string, propertyId: string): Promise<CatalogPriceItem[]> {
  const data = unwrap(await serverApi.get<{ items: CatalogPriceItem[] }>('/api/procurement/pricing', { organization_id: organizationId, property_id: propertyId }), 'Could not load the item list');
  return Array.isArray(data?.items) ? data.items : [];
}

/** GET /api/procurement/requisitions/[id]/deliveries */
export async function fetchRequisitionDeliveries(id: string): Promise<DeliveriesResponse> {
  return unwrap(await serverApi.get<DeliveriesResponse>(`/api/procurement/requisitions/${id}/deliveries`), 'Could not load the delivery details');
}

/** POST /api/procurement/requisitions/[id]/deliveries (multipart challan + received lines). */
export async function confirmRequisitionDelivery(id: string, input: {
  file: PickedFile; challanNumber: string; challanDate: string; idempotencyKey: string;
  lines: { catalog_item_id: string; received_qty: number; remarks?: string }[];
}): Promise<{ success: boolean; delivery: any }> {
  const form = new FormData();
  appendFile(form, 'file', input.file);
  form.append('challan_number', input.challanNumber.trim());
  form.append('challan_date', input.challanDate);
  form.append('idempotency_key', input.idempotencyKey);
  form.append('lines', JSON.stringify(input.lines));
  return multipart(`/api/procurement/requisitions/${id}/deliveries`, 'POST', form, 'Could not save the challan');
}

/** GET /api/procurement/requisitions/[id]/export — downloads the .xlsx to cache, returns its uri. */
export async function downloadRequisitionExcel(req: Pick<MonthlyRequisition, 'id' | 'requisition_month' | 'requisition_year' | 'property'>): Promise<string> {
  const monthName = MONTH_NAMES[(req.requisition_month || 1) - 1] || 'Month';
  const name = `${(req.property?.name || 'Requisition').replace(/\s+/g, '_')}_${monthName}_${req.requisition_year}.xlsx`;
  const dest = cacheFile(name);
  const file = await File.downloadFileAsync(`${MOBILE_API_BASE}/api/procurement/requisitions/${req.id}/export`, dest, {
    headers: await authHeader(),
    idempotent: true,
  });
  return file.uri;
}
