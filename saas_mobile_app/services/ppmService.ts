// @ts-nocheck
/**
 * ppmService — Planned Preventive Maintenance
 * Routes through server/src/routes/ppm.ts (dedicated endpoints).
 * Uses same ppm_schedules, amc_contracts, maintenance_vendors tables as web app.
 */

import { serverApi } from '@/lib/serverApi';
import { ApiResponse } from '@/types';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';

const MOBILE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL ?? 'http://192.168.31.236:3000';

// ---------------------------------------------------------------------------
// Types — mirror DB columns exactly
// ---------------------------------------------------------------------------

export interface MaintenanceVendor {
  id: string;
  company_name: string;
  contact_person?: string | null;
  phone?: string | null;
  email?: string | null;
  specialization?: string[] | null;
  is_active?: boolean;
}

export interface PPMSchedule {
  id: string;
  organization_id?: string | null;
  property_id?: string | null;
  si_no?: string | null;
  system_name: string;
  detail_name?: string | null;
  scope_of_work?: string | null;
  frequency: string;
  location?: string | null;
  maker?: string | null;
  checker?: string | null;
  vendor_name?: string | null;
  vendor_phone?: string | null;
  vendor_contact_person?: string | null;
  vendor_id?: string | null;
  planned_date: string;
  done_date?: string | null;
  remark?: string | null;
  status: 'pending' | 'done' | 'postponed' | 'skipped';
  verification_status?: 'pending' | 'submitted' | 'verified' | 'rejected' | null;
  verified_by?: string | null;
  verified_at?: string | null;
  rejection_reason?: string | null;
  completion_photos?: string[] | null;
  completion_doc_url?: string | null;
  invoice_url?: string | null;
  attachments?: {
    certificate?: string;
    invoice?: string;
    photos?: string[];
    completed_by?: string;
    completed_by_name?: string;
    completed_at?: string;
  } | null;
  completed_by?: string | null;
  completed_at?: string | null;
  created_at?: string;
  updated_at?: string;
  maintenance_vendors?: MaintenanceVendor | null;
}

export interface AMCContract {
  id: string;
  organization_id: string;
  property_id: string | null;
  system_name: string;
  vendor_name: string;
  vendor_contact?: string | null;
  contract_start_date: string;
  contract_end_date: string;
  contract_value?: number | null;
  payment_terms?: string | null;
  scope_of_work?: string | null;
  notes?: string | null;
  status: 'active' | 'expired' | 'expiring_soon' | 'renewed';
  created_at?: string;
  amc_documents?: {
    id: string;
    doc_type: string;
    file_url: string;
    file_name: string;
    uploaded_at?: string | null;
  }[];
}

/** Asset resolved from a scanned QR (assets.qr_token), as web /api/assets/scan/[token]. */
export interface ScannedAsset {
  id: string;
  organization_id: string;
  property_id: string;
  asset_code: string;
  name: string;
  asset_type?: string | null;
  floor?: string | null;
  location?: string | null;
  status?: string | null;
}

/** GET /api/ppm/reports (web PPMReports / PPMCompliance). */
export interface PPMReportSummary {
  total: number;
  done: number;
  pending: number;
  postponed: number;
  skipped: number;
  compliance_pct: number;
}
export interface PPMReportSystemRow extends PPMReportSummary {
  system_name: string;
}
export interface PPMReportMonthRow {
  month: string; // "Mar 2026"
  total: number;
  done: number;
  pending: number;
}
export interface PPMReportData {
  summary: PPMReportSummary;
  by_system: PPMReportSystemRow[];
  by_month: PPMReportMonthRow[];
  tasks: PPMSchedule[];
}

/** GET /api/ppm/audit (web AuditDashboard "Digital Audit"). */
export interface PPMAuditItem {
  id: string;
  system_name: string;
  scheduled_date: string;
  status: string;
  has_report: boolean;
  attachment_url: string | null;
}
export interface PPMAuditData {
  summary: { total: number; completed: number; pending: number; compliance_pct: number };
  items: PPMAuditItem[];
}

/** Maintenance vendor as listed in the Vendors tab (web VendorManagement). */
export interface ManagedVendor extends MaintenanceVendor {
  whatsapp_number?: string | null;
  kyc_status?: 'pending' | 'submitted' | 'verified' | 'rejected' | string | null;
  kyc_rejection_reason?: string | null;
  user_id?: string | null;
  created_at?: string;
  gst_number?: string | null;
  pan_number?: string | null;
  msme_number?: string | null;
  gst_doc_url?: string | null;
  pan_doc_url?: string | null;
  msme_doc_url?: string | null;
  cancelled_cheque_url?: string | null;
  task_counts: { total: number; pending: number; done: number };
}

export interface VendorInput {
  company_name?: string;
  contact_person?: string;
  phone?: string;
  email?: string | null;
  whatsapp_number?: string | null;
  specialization?: string[];
  is_active?: boolean;
  kyc_status?: 'pending' | 'submitted' | 'verified' | 'rejected';
  kyc_rejection_reason?: string | null;
}

export interface AMCContractInput {
  system_name: string;
  vendor_name: string;
  vendor_contact?: string | null;
  contract_start_date: string;
  contract_end_date: string;
  contract_value?: number | null;
  payment_terms?: string | null;
  scope_of_work?: string | null;
  notes?: string | null;
}

/** A local file to send as multipart (picked document, photo, ...). */
export interface UploadableFile {
  uri: string;
  name: string;
  mimeType: string;
}

export interface PPMStats {
  total: number;
  done: number;
  pending: number;
  postponed: number;
  skipped: number;
  overdue: number;
}

export interface PPMUpdatePayload {
  id: string;
  status?: 'pending' | 'done' | 'postponed' | 'skipped';
  done_date?: string | null;
  remark?: string | null;
  verification_status?: string;
  completed_by?: string | null;
  vendor_id?: string | null;
  vendor_name?: string | null;
  vendor_phone?: string | null;
  vendor_contact_person?: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Today's date (YYYY-MM-DD) in IST — the business runs on IST. */
export function todayIST(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Roles that see PPM read-only — same rule as web, where these roles land on
 * TenantDashboard which renders <PPMCalendar readOnly />. The server enforces
 * the same set (saas_mobileApp_server app/api/ppm/_lib/ppmShared.ts).
 */
export const PPM_READ_ONLY_ROLES = ['tenant', 'tenant_user', 'client', 'resident', 'tenant_admin', 'super_tenant'];

export function isPpmReadOnlyRole(role?: string | null): boolean {
  return !!role && PPM_READ_ONLY_ROLES.includes(role.toLowerCase());
}

/** Read the error message out of a JSON / text error response body. */
function errorFromBody(text: string, fallback: string): string {
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text);
    return parsed?.error || parsed?.message || fallback;
  } catch {
    return text;
  }
}

/** "Server error 403: {"error":"..."}" (serverApi) -> "...". */
function cleanServerError(message?: string): string {
  const raw = message || 'Request failed';
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  return m ? errorFromBody(m[1], raw) : raw;
}

/**
 * POST a multipart form to the mobile server with the bearer token
 * (retrying once with a refreshed token on 401). Returns the parsed JSON.
 */
async function postMultipart(endpoint: string, formData: FormData): Promise<any> {
  const send = async (forceRefresh: boolean) => {
    const token = await getSupabaseToken(forceRefresh);
    return fetch(`${MOBILE_SERVER_URL}${endpoint}`, {
      method: 'POST',
      body: formData,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  };
  let response = await send(false);
  if (response.status === 401) response = await send(true);
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(errorFromBody(text, `Upload failed (${response.status})`));
  }
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

function daysUntil(dateStr: string): number {
  if (!dateStr) return 999;
  const target = new Date(dateStr + 'T12:00:00');
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  target.setHours(0, 0, 0, 0);
  return Math.ceil((target.getTime() - now.getTime()) / 86400000);
}

function computeAMCStatus(endDate: string): AMCContract['status'] {
  const days = daysUntil(endDate);
  if (days < 0) return 'expired';
  if (days <= 30) return 'expiring_soon';
  return 'active';
}

// ---------------------------------------------------------------------------
// PPM Service
// ---------------------------------------------------------------------------

export const ppmService = {
  // ── Fetch Schedules ───────────────────────────────────────────────────────
  // Supports both old call pattern: fetchSchedules(propertyId, orgId)
  // and new pattern: fetchSchedules(propertyId, { organizationId, status, ... })
  async fetchSchedules(
    propertyId: string,
    orgIdOrOptions?: string | null | {
      organizationId?: string | null;
      status?: string;
      frequency?: string;
      limit?: number;
      offset?: number;
    },
    _deprecatedLimit?: number
  ): Promise<ApiResponse<PPMSchedule[]>> {
    const options = typeof orgIdOrOptions === 'string' || orgIdOrOptions === null
      ? { organizationId: orgIdOrOptions }
      : orgIdOrOptions ?? {};
    try {
      const result = await serverApi.get<{ schedules: PPMSchedule[] }>('/api/ppm', {
        propertyId,
        organizationId: options?.organizationId,
        status: options?.status,
        frequency: options?.frequency,
        limit: options?.limit ?? 200,
        offset: options?.offset ?? 0,
      });

      if (result.error) throw new Error(result.error.message);
      return { success: true, data: result.data?.schedules ?? [], status: 200 };
    } catch (err: any) {
      console.error('[PPM] fetchSchedules:', err);
      return { success: false, data: [], error: err.message, status: 500 };
    }
  },

  // ── Fetch Stats ────────────────────────────────────────────────────────────
  async fetchStats(propertyId: string, organizationId?: string): Promise<ApiResponse<PPMStats>> {
    try {
      const result = await serverApi.get<{ stats: PPMStats }>('/api/ppm/stats', {
        propertyId,
        organizationId,
      });

      if (result.error) throw new Error(result.error.message);
      return { success: true, data: result.data?.stats!, status: 200 };
    } catch (err: any) {
      console.error('[PPM] fetchStats:', err);
      return { success: false, data: { total: 0, done: 0, pending: 0, postponed: 0, skipped: 0, overdue: 0 }, error: err.message, status: 500 };
    }
  },

  // ── Fetch AMC Contracts ─────────────────────────────────────────────────────
  async fetchContracts(propertyId: string, organizationId?: string): Promise<ApiResponse<AMCContract[]>> {
    try {
      const result = await serverApi.get<{ contracts: any[] }>('/api/ppm/contracts', {
        propertyId,
        organizationId,
      });

      if (result.error) throw new Error(result.error.message);
      const contracts: AMCContract[] = (result.data?.contracts ?? []).map((c) => ({
        ...c,
        status: computeAMCStatus(c.contract_end_date ?? c.end_date),
      }));
      return { success: true, data: contracts, status: 200 };
    } catch (err: any) {
      console.error('[PPM] fetchContracts:', err);
      return { success: false, data: [], error: err.message, status: 500 };
    }
  },

  // ── QR scan: asset qr_token → asset → linked PPM schedules ───────────────
  // Mirrors web GET /api/assets/scan/[token] (assets.qr_token → ppm_schedules.asset_id).
  async scanAsset(
    code: string,
    propertyId?: string | null
  ): Promise<ApiResponse<{ asset: ScannedAsset | null; schedules: PPMSchedule[]; otherProperty: boolean }>> {
    try {
      const result = await serverApi.get<any>('/api/ppm/search', {
        code,
        propertyId: propertyId ?? undefined,
      });
      if (result.error) {
        // 404 = the QR does not match any asset (web: "This QR code does not match any asset")
        if (result.error.code === '404') {
          return { success: true, data: { asset: null, schedules: [], otherProperty: false }, status: 404 };
        }
        throw new Error(cleanServerError(result.error.message));
      }
      return {
        success: true,
        data: {
          asset: result.data?.asset ?? null,
          schedules: result.data?.schedules ?? [],
          otherProperty: !!result.data?.other_property,
        },
        status: 200,
      };
    } catch (err: any) {
      console.error('[PPM] scanAsset:', err);
      return { success: false, data: null as any, error: err.message, status: err?.status ?? 500 };
    }
  },

  // ── Text search over schedules (system_name / detail_name) ─────────────────
  async lookupAsset(propertyId: string, searchTerm: string): Promise<ApiResponse<PPMSchedule[]>> {
    try {
      const result = await serverApi.get<{ schedules: PPMSchedule[] }>('/api/ppm/search', {
        propertyId,
        q: searchTerm,
      });

      if (result.error) throw new Error(result.error.message);
      return { success: true, data: result.data?.schedules ?? [], status: 200 };
    } catch (err: any) {
      console.error('[PPM] lookupAsset:', err);
      return { success: false, data: [], error: err.message, status: 500 };
    }
  },

  // ── Fetch Maintenance Vendors ───────────────────────────────────────────────
  async fetchVendors(organizationId?: string | null): Promise<ApiResponse<MaintenanceVendor[]>> {
    try {
      const filters: any[] = [{ op: 'eq', column: 'is_active', value: true }];
      if (organizationId) {
        filters.push({ op: 'eq', column: 'organization_id', value: organizationId });
      }
      const { data, error } = await serverApi.query({
        table: 'maintenance_vendors',
        action: 'select',
        select: 'id, company_name, contact_person, phone, email, specialization, is_active',
        filters,
      });
      if (error) throw new Error(error.message);
      return { success: true, data: (data as MaintenanceVendor[]) ?? [], status: 200 };
    } catch (err: any) {
      console.error('[PPM] fetchVendors:', err);
      return { success: false, data: [], error: err.message, status: 500 };
    }
  },

  // ── Create Schedule ────────────────────────────────────────────────────────
  async createSchedule(payload: {
    organization_id?: string | null;
    property_id?: string | null;
    system_name: string;
    detail_name?: string | null;
    scope_of_work?: string | null;
    frequency?: string;
    location?: string | null;
    vendor_name?: string | null;
    vendor_phone?: string | null;
    vendor_contact_person?: string | null;
    planned_date: string;
    status?: string;
    remark?: string | null;
  }): Promise<ApiResponse<PPMSchedule>> {
    try {
      // organization_id is derived from the property on the server.
      const result = await serverApi.post<any>('/api/ppm', {
        property_id: payload.property_id ?? null,
        system_name: payload.system_name.trim(),
        detail_name: payload.detail_name?.trim() || null,
        scope_of_work: payload.scope_of_work?.trim() || null,
        frequency: payload.frequency || 'monthly',
        location: payload.location?.trim() || null,
        vendor_name: payload.vendor_name?.trim() || null,
        vendor_phone: payload.vendor_phone?.trim() || null,
        vendor_contact_person: payload.vendor_contact_person?.trim() || null,
        planned_date: payload.planned_date,
        status: payload.status || 'pending',
        remark: payload.remark?.trim() || null,
      });

      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data?.schedule ?? result.data, status: 201 };
    } catch (err: any) {
      console.error('[PPM] createSchedule:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Update Schedule ─────────────────────────────────────────────────────────
  async updateSchedule(payload: PPMUpdatePayload): Promise<ApiResponse<PPMSchedule>> {
    try {
      const body: Record<string, unknown> = {};
      if (payload.status !== undefined) body.status = payload.status;
      if (payload.done_date !== undefined) body.done_date = payload.done_date;
      if (payload.remark !== undefined) body.remark = payload.remark;
      if (payload.verification_status !== undefined) body.verification_status = payload.verification_status;
      if (payload.completed_by !== undefined) body.completed_by = payload.completed_by;
      if (payload.vendor_id !== undefined) body.vendor_id = payload.vendor_id;
      if (payload.vendor_name !== undefined) body.vendor_name = payload.vendor_name;
      if (payload.vendor_phone !== undefined) body.vendor_phone = payload.vendor_phone;
      if (payload.vendor_contact_person !== undefined) body.vendor_contact_person = payload.vendor_contact_person;

      const result = await serverApi.patch<any>(`/api/ppm/${payload.id}`, body);

      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data?.schedule ?? result.data, status: 200 };
    } catch (err: any) {
      console.error('[PPM] updateSchedule:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Upload Attachment ─────────────────────────────────────────────────────
  // Same contract as web PPMCalendar: multipart `file` + `attach_type` to
  // POST /api/ppm/[id]/attachments; the server stores the file and records it.
  async uploadAttachment(
    scheduleId: string,
    uri: string,
    type: 'photo' | 'certificate' | 'invoice',
    fileName?: string,
    mimeType?: string
  ): Promise<ApiResponse<string>> {
    try {
      const attachType = type === 'certificate' ? 'doc' : type;
      const cleanUri = uri.split('?')[0];
      const ext = (fileName || cleanUri).split('.').pop()?.toLowerCase() || 'jpg';
      const guessedType =
        ext === 'webp' ? 'image/webp'
        : ext === 'png' ? 'image/png'
        : ext === 'heic' ? 'image/heic'
        : ext === 'pdf' ? 'application/pdf'
        : ext === 'doc' ? 'application/msword'
        : ext === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'image/jpeg';

      const formData = new FormData();
      formData.append('file', {
        uri,
        name: fileName || `${attachType}_${Date.now()}.${ext}`,
        type: mimeType || guessedType,
      } as any);
      formData.append('attach_type', attachType);

      const send = async (forceRefresh: boolean) => {
        const token = await getSupabaseToken(forceRefresh);
        return fetch(`${MOBILE_SERVER_URL}/api/ppm/${scheduleId}/attachments`, {
          method: 'POST',
          body: formData,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
      };

      let response = await send(false);
      if (response.status === 401) response = await send(true);

      const text = await response.text().catch(() => '');
      if (!response.ok) {
        throw new Error(errorFromBody(text, `Upload failed (${response.status})`));
      }
      let url = '';
      try {
        url = JSON.parse(text)?.url ?? '';
      } catch {
        /* ignore */
      }
      if (!url) throw new Error('Upload succeeded but no file URL was returned');
      return { success: true, data: url, status: 201 };
    } catch (err: any) {
      console.error('[PPM] uploadAttachment:', err);
      return { success: false, data: '', error: err.message || 'Upload failed', status: 500 };
    }
  },

  // ── Delete Attachment ──────────────────────────────────────────────────────
  // Same as web: url + attach_type travel in the query string.
  async deleteAttachment(
    scheduleId: string,
    url: string,
    type: 'photo' | 'certificate' | 'invoice'
  ): Promise<ApiResponse<boolean>> {
    try {
      const attachType = type === 'certificate' ? 'doc' : type;
      const result = await serverApi.delete(
        `/api/ppm/${scheduleId}/attachments?url=${encodeURIComponent(url)}&attach_type=${attachType}`
      );

      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: true, status: 200 };
    } catch (err: any) {
      console.error('[PPM] deleteAttachment:', err);
      return { success: false, data: false, error: err.message, status: 500 };
    }
  },

  // ── Verify / reject a submitted completion (web PPMCalendar Approve / Reject) ──
  async reviewCompletion(scheduleId: string, decision: 'verified' | 'rejected'): Promise<ApiResponse<PPMSchedule>> {
    // Web: Approve -> { verification_status: 'verified' };
    //      Reject  -> { verification_status: 'rejected', status: 'pending' }.
    return ppmService.updateSchedule(
      decision === 'verified'
        ? { id: scheduleId, verification_status: 'verified' }
        : { id: scheduleId, verification_status: 'rejected', status: 'pending' }
    );
  },

  // ── Reports / compliance (GET /api/ppm/reports) ───────────────────────────
  async fetchReport(propertyId: string, fromDate: string, toDate: string): Promise<ApiResponse<PPMReportData>> {
    try {
      const result = await serverApi.get<PPMReportData>('/api/ppm/reports', {
        propertyId,
        from_date: fromDate,
        to_date: toDate,
      });
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data as PPMReportData, status: 200 };
    } catch (err: any) {
      console.error('[PPM] fetchReport:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Digital audit (GET /api/ppm/audit) ────────────────────────────────────
  async fetchAudit(propertyId: string, auditMonth: string): Promise<ApiResponse<PPMAuditData>> {
    try {
      const result = await serverApi.get<PPMAuditData>('/api/ppm/audit', {
        propertyId,
        audit_month: auditMonth,
      });
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data as PPMAuditData, status: 200 };
    } catch (err: any) {
      console.error('[PPM] fetchAudit:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── AMC contracts (web AMCContracts; /api/amc/contracts/**) ───────────────
  async createContract(propertyId: string, input: AMCContractInput): Promise<ApiResponse<AMCContract>> {
    try {
      const result = await serverApi.post<any>('/api/amc/contracts', { ...input, property_id: propertyId });
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data?.contract, status: 201 };
    } catch (err: any) {
      console.error('[PPM] createContract:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  async updateContract(contractId: string, input: Partial<AMCContractInput>): Promise<ApiResponse<AMCContract>> {
    try {
      const result = await serverApi.patch<any>(`/api/amc/contracts/${contractId}`, input);
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data?.contract, status: 200 };
    } catch (err: any) {
      console.error('[PPM] updateContract:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  async deleteContract(contractId: string): Promise<ApiResponse<boolean>> {
    try {
      const result = await serverApi.delete(`/api/amc/contracts/${contractId}`);
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: true, status: 200 };
    } catch (err: any) {
      console.error('[PPM] deleteContract:', err);
      return { success: false, data: false, error: err.message, status: 500 };
    }
  },

  async uploadContractDocument(
    contractId: string,
    file: UploadableFile,
    docType: 'contract' | 'invoice' | 'renewal' | 'certificate'
  ): Promise<ApiResponse<boolean>> {
    try {
      const formData = new FormData();
      formData.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any);
      formData.append('doc_type', docType);
      await postMultipart(`/api/amc/contracts/${contractId}/documents`, formData);
      return { success: true, data: true, status: 201 };
    } catch (err: any) {
      console.error('[PPM] uploadContractDocument:', err);
      return { success: false, data: false, error: err.message || 'Upload failed', status: 500 };
    }
  },

  async deleteContractDocument(contractId: string, docId: string): Promise<ApiResponse<boolean>> {
    try {
      const result = await serverApi.delete(
        `/api/amc/contracts/${contractId}/documents?doc_id=${encodeURIComponent(docId)}`
      );
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: true, status: 200 };
    } catch (err: any) {
      console.error('[PPM] deleteContractDocument:', err);
      return { success: false, data: false, error: err.message, status: 500 };
    }
  },

  // ── Vendors tab (web VendorManagement; /api/ppm/vendors/**) ───────────────
  async fetchManagedVendors(propertyId: string): Promise<ApiResponse<ManagedVendor[]>> {
    try {
      const result = await serverApi.get<{ vendors: ManagedVendor[] }>('/api/ppm/vendors', {
        propertyId,
        manage: 1,
      });
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data?.vendors ?? [], status: 200 };
    } catch (err: any) {
      console.error('[PPM] fetchManagedVendors:', err);
      return { success: false, data: [], error: err.message, status: 500 };
    }
  },

  async createVendor(propertyId: string, input: VendorInput): Promise<ApiResponse<ManagedVendor>> {
    try {
      const result = await serverApi.post<any>('/api/ppm/vendors', { ...input, property_id: propertyId });
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data?.vendor, status: 201 };
    } catch (err: any) {
      console.error('[PPM] createVendor:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  async updateVendor(propertyId: string, vendorId: string, input: VendorInput): Promise<ApiResponse<ManagedVendor>> {
    try {
      const result = await serverApi.patch<any>(
        `/api/ppm/vendors/${vendorId}?propertyId=${encodeURIComponent(propertyId)}`,
        input
      );
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: result.data?.vendor, status: 200 };
    } catch (err: any) {
      console.error('[PPM] updateVendor:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  async deactivateVendor(propertyId: string, vendorId: string): Promise<ApiResponse<boolean>> {
    try {
      const result = await serverApi.delete(
        `/api/ppm/vendors/${vendorId}?propertyId=${encodeURIComponent(propertyId)}`
      );
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: true, status: 200 };
    } catch (err: any) {
      console.error('[PPM] deactivateVendor:', err);
      return { success: false, data: false, error: err.message, status: 500 };
    }
  },

  // ── 52-week Excel import / clear data (web PPMCalendar upload modal) ──────
  async importExcel(propertyId: string, file: UploadableFile): Promise<ApiResponse<number>> {
    try {
      const formData = new FormData();
      formData.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any);
      formData.append('property_id', propertyId);
      const json = await postMultipart('/api/ppm/upload', formData);
      return { success: true, data: Number(json?.inserted ?? 0), status: 200 };
    } catch (err: any) {
      console.error('[PPM] importExcel:', err);
      return { success: false, data: 0, error: err.message || 'Upload failed', status: 500 };
    }
  },

  async clearData(propertyId: string): Promise<ApiResponse<boolean>> {
    try {
      const result = await serverApi.delete('/api/ppm/clear', { property_id: propertyId });
      if (result.error) throw new Error(cleanServerError(result.error.message));
      return { success: true, data: true, status: 200 };
    } catch (err: any) {
      console.error('[PPM] clearData:', err);
      return { success: false, data: false, error: err.message, status: 500 };
    }
  },
};
