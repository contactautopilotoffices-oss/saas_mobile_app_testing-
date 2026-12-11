import { serverApi } from '@/lib/serverApi';

export type AssetGrade = 'P1' | 'P2' | 'P3';
export type CoverageState = 'warranty' | 'amc' | 'expired' | 'none';

export interface AssetCheckpoint {
  key: 'installation' | 'coverage' | 'tickets' | 'ppm' | 'lifecycle';
  label: string;
  ok: boolean;
  detail: string;
}

export interface AssetHealth {
  grade: AssetGrade;
  checkpoints: AssetCheckpoint[];
  coverage: CoverageState;
  coverage_ends: string | null;
  age_years: number | null;
  lifecycle_years: number | null;
  life_consumed_pct: number | null;
  nearing_end_of_life: boolean;
  amc_pending: boolean;
  open_tickets: number;
  overdue_ppm: number;
}

export interface AssetCategory {
  id: string;
  /** null = platform default (cannot be edited or removed) */
  organization_id?: string | null;
  name: string;
  code: string;
  color: string | null;
  default_lifecycle_years: number | null;
  amc_required_by_default?: boolean;
  sort_order?: number;
}

export interface AmcSummary {
  id: string;
  system_name: string;
  vendor_name: string;
  contract_start_date: string;
  contract_end_date: string;
  status: string;
  contract_value: number | null;
}

export interface EnrichedAsset {
  id: string;
  organization_id: string;
  property_id: string;
  category_id: string | null;
  asset_code: string;
  qr_token: string;
  name: string;
  asset_type: string | null;
  make: string | null;
  model: string | null;
  serial_number: string | null;
  floor: string | null;
  location: string | null;
  installation_date: string | null;
  purchase_cost: number | null;
  vendor_name: string | null;
  lifecycle_years: number | null;
  warranty_start: string | null;
  warranty_end: string | null;
  amc_required: boolean | null;
  amc_contract_id: string | null;
  status: string;
  notes: string | null;
  custom_fields: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  category?: AssetCategory | null;
  property?: { id: string; name: string; code: string | null } | null;
  health: AssetHealth;
  amc: AmcSummary | null;
  open_tickets: number;
  overdue_ppm: number;
  total_cost: number;
}

export interface AssetEvent {
  id: string;
  /** asset_events.event_type CHECK values (web EVENT_TYPE_META). Older rows may hold other strings. */
  event_type: AssetEventType | string;
  title: string;
  description: string | null;
  amount: number | null;
  cost_head: string | null;
  photo_urls: string[];
  occurred_at: string;
  created_at?: string;
  metadata?: Record<string, unknown>;
  ticket?: {
    id: string;
    ticket_number: string;
    title: string;
    status: string;
  } | null;
  created_by_user?: {
    id: string;
    full_name: string;
  } | null;
}

export interface PpmSchedule {
  id: string;
  planned_date: string;
  completion_date: string | null;
  status: string;
  frequency: string;
  scope: string | null;
  vendor?: {
    id: string;
    company_name: string;
    contact_person: string | null;
    phone: string | null;
  } | null;
}

export interface LinkedTicket {
  id: string;
  ticket_number: string;
  title: string;
  status: string;
  priority?: string;
  created_at: string;
}

export interface AssetListResponse {
  assets: EnrichedAsset[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    total_pages: number;
  };
}

export interface AssetDetailResponse {
  asset: EnrichedAsset;
  events: AssetEvent[];
  ppmSchedules?: PpmSchedule[];
  tickets?: LinkedTicket[];
}

export const GRADE_META: Record<AssetGrade, { label: string; color: string; bg: string; description: string }> = {
  P1: {
    label: 'P1 • Healthy',
    color: '#10B981',
    bg: 'rgba(16, 185, 129, 0.15)',
    description: 'All checkpoints covered, performing reliably',
  },
  P2: {
    label: 'P2 • Attention',
    color: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.15)',
    description: 'Minor issues, open tickets, or upcoming renewal',
  },
  P3: {
    label: 'P3 • At Risk',
    color: '#EF4444',
    bg: 'rgba(239, 68, 68, 0.15)',
    description: 'Nearing end of life, AMC missing, or decommissioned',
  },
};

/**
 * Asset statuses — exactly the assets.status CHECK values web uses
 * (web frontend/lib/assets/roles.ts ASSET_STATUS_META). The old mobile values
 * (under_maintenance / standby / faulty) were rejected by the database.
 */
export type AssetStatus = 'active' | 'under_repair' | 'inactive' | 'decommissioned' | 'disposed';
export const STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  active: { label: 'Active', color: '#10B981', bg: 'rgba(16, 185, 129, 0.15)' },
  under_repair: { label: 'Under repair', color: '#F59E0B', bg: 'rgba(245, 158, 11, 0.15)' },
  inactive: { label: 'Inactive', color: '#94A3B8', bg: 'rgba(148, 163, 184, 0.15)' },
  decommissioned: { label: 'Decommissioned', color: '#64748B', bg: 'rgba(100, 116, 139, 0.15)' },
  disposed: { label: 'Disposed', color: '#EF4444', bg: 'rgba(239, 68, 68, 0.15)' },
};
export const ASSET_STATUSES = Object.keys(STATUS_META) as AssetStatus[];

/** asset_events.event_type CHECK values (web EVENT_TYPE_META). */
export type AssetEventType =
  | 'created' | 'imported' | 'updated' | 'ticket_work' | 'ppm' | 'amc'
  | 'warranty' | 'cost' | 'status_change' | 'note' | 'scan';
/** Types a user may log directly (web POST /api/assets/[id]/events allowedTypes). */
export type LoggableAssetEventType = 'note' | 'cost' | 'amc' | 'warranty' | 'status_change';

export const EVENT_TYPE_META: Record<string, { label: string; color: string }> = {
  created: { label: 'Registered', color: '#708F96' },
  imported: { label: 'Imported', color: '#708F96' },
  updated: { label: 'Details updated', color: '#94A3B8' },
  ticket_work: { label: 'Ticket work', color: '#3B82F6' },
  ppm: { label: 'Preventive maintenance', color: '#10B981' },
  amc: { label: 'AMC', color: '#7C3AED' },
  warranty: { label: 'Warranty', color: '#0EA5E9' },
  cost: { label: 'Cost incurred', color: '#F59E0B' },
  status_change: { label: 'Status change', color: '#EF4444' },
  note: { label: 'Note', color: '#64748B' },
  scan: { label: 'Scanned', color: '#94A3B8' },
};

// ── Roles (port of web frontend/lib/assets/roles.ts assetCaps; the server enforces) ──
const TENANT_LIKE = new Set(['tenant', 'tenant_user', 'super_tenant', 'vendor']);
const ORG_ADMIN = new Set(['org_super_admin', 'org_admin', 'master_admin', 'ops_super_admin', 'owner']);
const MANAGER = new Set([
  ...ORG_ADMIN,
  'property_admin', 'manager_executive', 'soft_service_manager', 'soft_service_supervisor', 'accounts',
]);

export interface AssetCaps {
  /** may open the module at all (everyone except tenant-like roles) */
  canSee: boolean;
  /** whole-org scope */
  isAdmin: boolean;
  /** create / edit / import / categories / costs / labels */
  canManage: boolean;
}

export function assetCaps(
  membership: { org_role?: string | null; is_master_admin?: boolean; properties?: { role?: string | null }[] } | null | undefined
): AssetCaps {
  const roles = [membership?.org_role, ...(membership?.properties?.map((p) => p.role) || [])].filter(Boolean) as string[];
  const isMaster = !!membership?.is_master_admin;
  const isAdmin = isMaster || roles.some((r) => ORG_ADMIN.has(r));
  return {
    canSee: isMaster || roles.some((r) => !TENANT_LIKE.has(r)),
    isAdmin,
    canManage: isAdmin || roles.some((r) => MANAGER.has(r)),
  };
}

// ── QR labels (web assetScanUrl / assetTokenFromScan) ──
/**
 * Site address printed into QR labels. Web uses the address the admin is on;
 * the app has no such origin, so it uses the configured web app URL (same
 * variable and default as the generator QR labels).
 */
export const ASSET_WEB_ORIGIN = (process.env.EXPO_PUBLIC_WEB_APP_URL || 'https://fms.autopilotoffices.com').replace(/\/+$/, '');

/** The URL a printed QR resolves to (web: `${origin}/a/${token}`). */
export const assetScanUrl = (token: string, origin: string = ASSET_WEB_ORIGIN) => `${origin}/a/${token}`;

/** Parse a scanned string into an asset qr_token, or null (web assetTokenFromScan). */
export function assetTokenFromScan(decoded: string): string | null {
  const m = decoded.match(/\/a\/([A-Za-z0-9_-]{8,64})(?:[?#]|$)/);
  if (m) return m[1];
  try {
    const parsed = JSON.parse(decoded);
    if (parsed?.asset_token) return String(parsed.asset_token);
  } catch {
    /* not JSON */
  }
  return null;
}

// ── Reports / import (web GET /api/assets/reports, POST /api/assets/bulk-import) ──
export interface AssetReport {
  total_assets: number;
  by_grade: Record<AssetGrade, number>;
  by_category: { name: string; color: string | null; count: number }[];
  by_property: { property_id: string; name: string; count: number; grades: Record<string, number> }[];
  expiring_warranty: { id: string; asset_code: string; name: string; property: string; warranty_end: string }[];
  expiring_amc: { id: string; asset_code: string; name: string; property: string; contract_end_date: string; system_name: string }[];
  amc_pending: { id: string; asset_code: string; name: string; property: string; grade: string }[];
  rnm_spend: { property_id: string; name: string; mtd: number; ytd: number }[];
  overdue_ppm_total: number;
  open_ticket_total: number;
}

export interface AssetImportError { row: number; field: string; message: string }
export interface AssetImportPreviewRow { row: number; name?: string; category?: string; asset_code?: string; floor?: string; location?: string }
export interface AssetImportValidateResult {
  success: boolean;
  total: number;
  valid: number;
  invalid: number;
  errors: AssetImportError[];
  preview: AssetImportPreviewRow[];
  unmapped_columns: string[];
}
export interface LabelAsset { id: string; asset_code: string; name: string; qr_token: string }
export interface AssetImportResult {
  success: boolean;
  total: number;
  imported: number;
  skipped: number;
  errors: AssetImportError[];
  created: LabelAsset[];
}
export interface UploadableAssetFile { uri: string; name: string; mimeType: string }

export function formatINR(val: number | null | undefined): string {
  if (val === null || val === undefined || isNaN(val)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(val);
}

class AssetService {
  async list(params: {
    property_id?: string;
    category_id?: string;
    floor?: string;
    status?: string;
    grade?: string;
    search?: string;
    page?: number;
    page_size?: number;
  } = {}): Promise<AssetListResponse> {
    const q = new URLSearchParams();
    if (params.property_id) q.set('property_id', params.property_id);
    if (params.category_id) q.set('category_id', params.category_id);
    if (params.floor) q.set('floor', params.floor);
    if (params.status) q.set('status', params.status);
    if (params.grade) q.set('grade', params.grade);
    if (params.search) q.set('search', params.search);
    if (params.page) q.set('page', String(params.page));
    if (params.page_size) q.set('page_size', String(params.page_size));

    const res = await serverApi.get<AssetListResponse>(`/api/assets?${q.toString()}`);
    if (res.error) {
      throw new Error(res.error.message || 'Failed to fetch asset register');
    }
    return res.data!;
  }

  async get(id: string): Promise<AssetDetailResponse> {
    const res = await serverApi.get<AssetDetailResponse>(`/api/assets/${id}`);
    if (res.error) {
      throw new Error(res.error.message || 'Failed to load asset details');
    }
    return res.data!;
  }

  async create(payload: {
    property_id: string;
    category_id?: string;
    name: string;
    asset_code?: string;
    asset_type?: string;
    make?: string;
    model?: string;
    serial_number?: string;
    floor?: string;
    location?: string;
    installation_date?: string;
    purchase_cost?: number;
    vendor_name?: string;
    lifecycle_years?: number;
    warranty_start?: string;
    warranty_end?: string;
    amc_required?: boolean;
    amc_contract_id?: string;
    notes?: string;
    custom_fields?: Record<string, unknown>;
  }): Promise<{ asset: EnrichedAsset }> {
    const res = await serverApi.post<{ asset: EnrichedAsset }>('/api/assets', payload);
    if (res.error) {
      throw new Error(res.error.message || 'Failed to create asset');
    }
    return res.data!;
  }

  async update(id: string, payload: Partial<Record<string, unknown>>): Promise<{ asset: EnrichedAsset }> {
    const res = await serverApi.patch<{ asset: EnrichedAsset }>(`/api/assets/${id}`, payload);
    if (res.error) {
      throw new Error(res.error.message || 'Failed to update asset');
    }
    return res.data!;
  }

  async delete(id: string): Promise<{ success: boolean }> {
    const res = await serverApi.delete<{ success: boolean }>(`/api/assets/${id}`);
    if (res.error) {
      throw new Error(res.error.message || 'Failed to delete asset');
    }
    return res.data!;
  }

  /**
   * Upload a work photo taken on the phone and return its public URL (parity audit 2026-11-22: log-work saved
   * the phone's local file path, which nobody else can open). Server: POST /api/upload (bucket ticket_photos).
   */
  async uploadEventPhoto(assetId: string, uri: string): Promise<string> {
    const name = uri.split('/').pop() || `photo-${Date.now()}.jpg`;
    const ext = (name.split('.').pop() || 'jpg').toLowerCase();
    const formData = new FormData();
    formData.append('file', { uri, name, type: ext === 'png' ? 'image/png' : 'image/jpeg' } as any);
    formData.append('bucket', 'ticket_photos');
    formData.append('path', `assets/${assetId}/${Date.now()}`);
    const res = await serverApi.upload<{ success: boolean; data?: { url: string } }>('/api/upload', formData);
    const url = (res.data as any)?.data?.url ?? (res.data as any)?.url;
    if (res.error || !url) throw new Error(res.error?.message || 'Photo upload failed');
    return url;
  }

  async logEvent(id: string, payload: {
    event_type: LoggableAssetEventType;
    title: string;
    description?: string;
    amount?: number;
    cost_head?: 'rnm' | 'capex' | 'general';
    photo_urls?: string[];
    occurred_at?: string;
  }): Promise<{ event: { id: string }; budget_synced?: boolean; budget_sync_error?: string | null }> {
    const res = await serverApi.post<{ event: { id: string }; budget_synced?: boolean; budget_sync_error?: string | null }>(
      `/api/assets/${id}/events`,
      payload
    );
    if (res.error) {
      throw new Error(res.error.message || 'Failed to log asset work event');
    }
    return res.data!;
  }

  async getCategories(): Promise<{ categories: AssetCategory[] }> {
    const res = await serverApi.get<{ categories: AssetCategory[] }>('/api/assets/categories');
    if (res.error) {
      throw new Error(res.error.message || 'Failed to fetch asset categories');
    }
    return res.data!;
  }

  // ── Categories (web AssetCategoriesPanel) ──
  async createCategory(payload: {
    name: string;
    code: string;
    color?: string;
    default_lifecycle_years?: number;
    amc_required_by_default?: boolean;
  }): Promise<{ category: AssetCategory }> {
    const res = await serverApi.post<{ category: AssetCategory }>('/api/assets/categories', payload);
    if (res.error) throw new Error(res.error.message || 'Failed to add category');
    return res.data!;
  }

  async removeCategory(id: string): Promise<{ success: boolean }> {
    const res = await serverApi.delete<{ success: boolean }>(`/api/assets/categories?id=${encodeURIComponent(id)}`);
    if (res.error) throw new Error(res.error.message || 'Failed to remove category');
    return res.data!;
  }

  // ── Reports (web AssetReportsView) ──
  async getReport(propertyId?: string): Promise<AssetReport> {
    const q = propertyId ? `?property_id=${encodeURIComponent(propertyId)}` : '';
    const res = await serverApi.get<AssetReport>(`/api/assets/reports${q}`);
    if (res.error) throw new Error(res.error.message || 'Failed to load asset reports');
    return res.data!;
  }

  // ── Bulk import (web BulkImportAssetsModal: validate first, then import) ──
  async bulkImport(file: UploadableAssetFile, propertyId: string, mode: 'validate'): Promise<AssetImportValidateResult>;
  async bulkImport(file: UploadableAssetFile, propertyId: string, mode: 'import'): Promise<AssetImportResult>;
  async bulkImport(
    file: UploadableAssetFile,
    propertyId: string,
    mode: 'validate' | 'import'
  ): Promise<AssetImportValidateResult | AssetImportResult> {
    const formData = new FormData();
    formData.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any);
    formData.append('property_id', propertyId);
    formData.append('mode', mode);
    const res = await serverApi.upload<AssetImportValidateResult | AssetImportResult>('/api/assets/bulk-import', formData);
    if (res.error) throw new Error(res.error.message || (mode === 'import' ? 'Import failed' : 'Could not read this file'));
    return res.data!;
  }

  /** Find an asset by its printed asset code, through the authenticated, property-scoped list. */
  async findByCode(code: string, propertyId?: string): Promise<EnrichedAsset | null> {
    const trimmed = code.trim();
    if (!trimmed) return null;
    const { assets } = await this.list({ property_id: propertyId, search: trimmed, page_size: 50 });
    return assets.find((a) => a.asset_code.toLowerCase() === trimmed.toLowerCase()) || null;
  }

  /** Public QR lookup — by qr_token only (web GET /api/assets/scan/[token]). */
  async scanLookup(token: string): Promise<AssetDetailResponse> {
    const res = await serverApi.get<AssetDetailResponse>(`/api/assets/scan/${encodeURIComponent(token.trim())}`);
    if (res.error) {
      throw new Error(res.error.message || 'Asset not found for scanned code');
    }
    return res.data!;
  }
}

export const assetService = new AssetService();
