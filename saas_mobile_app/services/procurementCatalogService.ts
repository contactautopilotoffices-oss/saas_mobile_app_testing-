/**
 * Procurement catalog (Manage Items), Monthly Feedback and price-visibility Settings
 * client — talks to the mobile server routes that mirror web:
 *   /api/procurement/catalog (+ /bulk, /template, /import/{preview,commit,rollback})
 *   /api/procurement/feedback
 *   /api/procurement/settings, /api/procurement/budgets
 *
 * Uses its own fetch wrapper (bearer token, one retry with a refreshed token on 401) so the
 * full JSON payload and the server's `error` message reach the UI unchanged: serverApi
 * unwraps `{ data }` (losing feedback `stats`) and folds errors into "Server error NNN: ...".
 */
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { MOBILE_API_BASE, getSupabaseToken } from '@/utils/api/mobileApi';

export type Lifecycle = 'standard' | 'legacy' | 'retired';

export interface CatalogItem {
  id: string;
  name: string;
  description?: string | null;
  photo_url?: string | null;
  category?: string | null;
  unit?: string | null;
  brand?: string | null;
  item_code?: string | null;
  color_size_details?: string | null;
  unit_price?: number | null;
  estimated_price?: number | null;
  sort_order?: number;
  lifecycle?: Lifecycle;
  assigned_property_ids?: string[] | null;
}

export interface PropertyOption {
  id: string;
  name: string;
}

export interface ApiResult<T> {
  data: T | null;
  error: string | null;
  status: number;
}

type Query = Record<string, string | number | boolean | null | undefined>;

function buildUrl(path: string, query?: Query): string {
  const params = Object.entries(query || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return `${MOBILE_API_BASE}${path}${params ? `?${params}` : ''}`;
}

async function request<T>(
  method: string,
  path: string,
  opts: { query?: Query; body?: unknown; formData?: FormData } = {}
): Promise<ApiResult<T>> {
  const doFetch = async (token: string | null) => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let body: any;
    if (opts.formData) {
      body = opts.formData; // RN sets the multipart boundary itself
    } else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    return fetch(buildUrl(path, opts.query), { method, headers, body });
  };

  try {
    let res = await doFetch(await getSupabaseToken());
    if (res.status === 401) res = await doFetch(await getSupabaseToken(true));

    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const msg = (json && (json.error || json.message)) || `Request failed (${res.status})`;
      return { data: null, error: String(msg), status: res.status };
    }
    return { data: json as T, error: null, status: res.status };
  } catch (err: any) {
    return { data: null, error: err?.message || 'Network error. Please try again.', status: 0 };
  }
}

// ─── Catalog ────────────────────────────────────────────────────────────────

export const CATALOG_CATEGORIES = ['HK', 'Beverages', 'Technical', 'General'];

export function priceOf(item: CatalogItem): number {
  return Number(item.unit_price ?? item.estimated_price ?? 0) || 0;
}

export function fetchCatalog(organizationId: string, propertyId?: string) {
  return request<CatalogItem[]>('GET', '/api/procurement/catalog', { query: { organizationId, propertyId } });
}

export function createCatalogItem(body: Record<string, unknown>) {
  return request<CatalogItem>('POST', '/api/procurement/catalog', { body });
}

export function updateCatalogItem(body: Record<string, unknown>) {
  return request<CatalogItem & { success?: boolean; count?: number; items?: CatalogItem[] }>(
    'PATCH',
    '/api/procurement/catalog',
    { body }
  );
}

export function deleteCatalogItem(id: string, organizationId: string) {
  return request<{ success: boolean }>('DELETE', '/api/procurement/catalog', {
    body: { id, organization_id: organizationId },
  });
}

export interface BulkItemInput {
  name: string;
  category: string;
  brand?: string;
  color_size_details?: string;
  unit: string;
  estimated_price: number;
  unit_price: number;
}

export function bulkAddCatalogItems(organizationId: string, items: BulkItemInput[]) {
  return request<{ success: boolean; message: string; inserted_count: number; skipped_count: number }>(
    'POST',
    '/api/procurement/catalog/bulk',
    { body: { organization_id: organizationId, items } }
  );
}

/** Downloads the standard template (.xlsx) into the cache and opens the share sheet. */
export async function downloadCatalogTemplate(
  organizationId: string,
  mode: 'blank' | 'current'
): Promise<{ error: string | null }> {
  try {
    const url = buildUrl('/api/procurement/catalog/template', {
      organizationId,
      include: mode === 'current' ? 'current' : undefined,
    });
    const token = await getSupabaseToken();
    const name = `Standard-Requisition-Items-v1-${mode === 'current' ? 'Current-Items' : 'Blank'}.xlsx`;
    const dest = new File(Paths.cache, name);
    const file = await File.downloadFileAsync(url, dest, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      idempotent: true,
    });
    // A JSON error body would have been saved as the "xlsx"; a real workbook is a zip (PK..).
    try {
      const head = (await file.text()).slice(0, 2);
      if (head !== 'PK') {
        let msg = 'Could not generate the template';
        try {
          msg = JSON.parse(await file.text())?.error || msg;
        } catch {}
        try { file.delete(); } catch {}
        return { error: msg };
      }
    } catch {
      // Could not inspect it; let the share sheet show it.
    }
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        dialogTitle: 'Standard Requisition Items template',
        UTI: 'org.openxmlformats.spreadsheetml.sheet',
      });
    }
    return { error: null };
  } catch (err: any) {
    return { error: err?.message || 'Network error while downloading the template' };
  }
}

export type RowAction = 'create' | 'update' | 'unchanged' | 'error';
export type AbsentDecision = 'keep' | 'legacy' | 'retire';

export interface PreviewRow {
  rowNumber: number;
  action: RowAction;
  item_code: string;
  name: string;
  changes: Record<string, { from: any; to: any }>;
  photo_url: string | null;
  errors: string[];
}

export interface AbsentItem {
  id: string;
  item_code: string | null;
  name: string;
  category: string | null;
  lifecycle: Lifecycle;
  stock_property_count: number;
  stock_total_qty: number;
}

export interface PreviewResponse {
  batch_id: string;
  expires_at?: string;
  file_name: string;
  unmatched_headers: string[];
  truncated: boolean;
  counts: {
    row_count: number;
    created_count: number;
    updated_count: number;
    unchanged_count: number;
    error_count: number;
    photo_count: number;
  };
  rows: PreviewRow[];
  rows_returned: number;
  absent_items: AbsentItem[];
}

export interface CommitResponse {
  success: boolean;
  batch_id: string;
  created: number;
  updated: number;
  unchanged: number;
  marked_legacy: number;
  retired: number;
  skipped_errors: number;
  failures: Array<{ row: number; message: string }>;
}

export interface RollbackResponse {
  success: boolean;
  reverted_updates: number;
  deactivated_new_items: number;
  restored_items: number;
  failures: string[];
}

export function previewCatalogImport(organizationId: string, file: { uri: string; name: string; mimeType?: string }) {
  const formData = new FormData();
  formData.append('file', {
    uri: file.uri,
    name: file.name,
    type: file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  } as any);
  formData.append('organizationId', organizationId);
  return request<PreviewResponse>('POST', '/api/procurement/catalog/import/preview', { formData });
}

export function commitCatalogImport(body: {
  batch_id: string;
  organizationId: string;
  legacy_ids: string[];
  retire_ids: string[];
}) {
  return request<CommitResponse>('POST', '/api/procurement/catalog/import/commit', { body });
}

export function rollbackCatalogImport(batchId: string, organizationId: string) {
  return request<RollbackResponse>('POST', '/api/procurement/catalog/import/rollback', {
    body: { batch_id: batchId, organizationId },
  });
}

// ─── Organization properties / people ───────────────────────────────────────

/** All properties of the organization (existing mobile route /api/organizations/[id]/properties). */
export async function fetchOrgProperties(organizationId: string): Promise<PropertyOption[]> {
  const res = await request<{ success?: boolean; data?: any[] } | any[]>(
    'GET',
    `/api/organizations/${encodeURIComponent(organizationId)}/properties`
  );
  const list = Array.isArray(res.data) ? res.data : (res.data as any)?.data;
  return Array.isArray(list) ? list.map((p: any) => ({ id: p.id, name: p.name })) : [];
}

export interface Employee {
  id: string;
  full_name: string;
  email: string;
  membership_role?: string | null;
  property_id?: string | null;
}

/**
 * Employee pool for the price-visibility user picker.
 * Web uses /api/escalation/employees (org super admins + all non-tenant/vendor property
 * members). Mobile uses the existing /api/users/list?orgId= (user-manager gate) and keeps
 * active, non-tenant/vendor members, which covers the same people for a super admin.
 */
export async function fetchEmployees(organizationId: string): Promise<Employee[]> {
  const res = await request<{ users?: any[] }>('GET', '/api/users/list', { query: { orgId: organizationId } });
  const users = res.data?.users || [];
  return users
    .filter((u: any) => u?.id && u.is_active !== false)
    .filter((u: any) => !['tenant', 'vendor'].includes(String(u.propertyRole || '').toLowerCase()) || !!u.orgRole)
    .map((u: any) => ({
      id: u.id,
      full_name: u.full_name || 'Unknown',
      email: u.email || '',
      membership_role: u.orgRole || u.propertyRole || null,
      property_id: u.orgRole ? null : u.propertyId || null,
    }));
}

// ─── Monthly feedback ───────────────────────────────────────────────────────

export interface FeedbackItem {
  id: string;
  organization_id: string;
  property_id: string;
  month: number;
  year: number;
  submitted_by: string;
  created_at: string;
  hk_received_as_approved: 'Yes' | 'No';
  hk_received_remark?: string | null;
  hk_material_quality: 'High' | 'Medium' | 'Low';
  hk_quality_remark?: string | null;
  manpower_quality_satisfaction: 'Good' | 'Average' | 'Poor';
  manpower_quality_remark?: string | null;
  manpower_reliever_on_time: 'Yes' | 'No';
  manpower_reliever_remark?: string | null;
  amc_service_report_on_time: 'Yes' | 'No';
  amc_report_remark?: string | null;
  amc_services_on_schedule: 'Yes' | 'No';
  amc_schedule_remark?: string | null;
  has_negative_issues: boolean;
  remarks?: string | null;
  properties?: { id: string; name: string } | null;
  submitter?: { id: string; full_name: string; email: string } | null;
}

export interface FeedbackStats {
  total: number;
  negativeCount: number;
  hkOkPercent: number;
  manpowerOkPercent: number;
  amcOkPercent: number;
}

export function fetchFeedback(query: {
  organizationId?: string;
  propertyId?: string;
  month?: string;
  hasIssues?: boolean;
}) {
  return request<{ success: boolean; data: FeedbackItem[]; stats: FeedbackStats }>('GET', '/api/procurement/feedback', {
    query: {
      organizationId: query.organizationId,
      propertyId: query.propertyId,
      month: query.month && query.month !== 'all' ? query.month : undefined,
      hasIssues: query.hasIssues ? 'true' : undefined,
    },
  });
}

export function submitFeedback(body: Record<string, unknown>) {
  return request<{ success: boolean; data: FeedbackItem }>('POST', '/api/procurement/feedback', { body });
}

// ─── Settings / budgets ─────────────────────────────────────────────────────

export interface VisibilityRow {
  property_id: string;
  organization_id: string;
  roles: string[] | null;
  users: string[] | null;
}

export function fetchAllVisibility(organizationId: string) {
  return request<VisibilityRow[]>('GET', '/api/procurement/settings', { query: { organizationId } });
}

export function saveVisibility(body: {
  property_id: string;
  organization_id: string;
  price_visibility_roles: string[];
  price_visibility_users: string[];
}) {
  return request<{ success: boolean }>('POST', '/api/procurement/settings', { body });
}

export interface Budget {
  id?: string;
  property_id: string;
  organization_id?: string;
  budget_type: 'rnm' | 'general';
  total_amount: number | null;
  spent_amount: number | null;
}

export function fetchBudgets(propertyId: string) {
  return request<Budget[]>('GET', '/api/procurement/budgets', { query: { propertyId } });
}

export function saveBudget(body: {
  property_id: string;
  organization_id: string;
  budget_type: 'rnm' | 'general';
  total_amount: number;
}) {
  return request<Budget>('POST', '/api/procurement/budgets', { body });
}
