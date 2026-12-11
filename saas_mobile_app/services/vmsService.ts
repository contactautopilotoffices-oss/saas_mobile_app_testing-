/**
 * vmsService — Visitor Management System
 * Routes through saas_mobileApp_server app/api/visitors/**
 * Mirrors web app VMS API using same visitor_logs table & columns.
 */

import * as ImageManipulator from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { serverApi } from '@/lib/serverApi';
import { ApiResponse } from '@/types';
import { MOBILE_API_BASE, getSupabaseToken } from '@/utils/api/mobileApi';

// Host WhatsApp/email notifications are sent by the DB event_outbox trigger
// (trg_vms_visitors_outbox) on visitor_logs insert/update — never from the device.

// ---------------------------------------------------------------------------
// Types — mirror DB columns exactly
// ---------------------------------------------------------------------------

export type DateFilter = 'today' | 'yesterday' | 'week' | 'month' | 'custom';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export type VisitorCategory = 'visitor' | 'vendor' | 'other';

export interface VisitorLog {
  id: string;
  visitor_id: string;       // auto-generated human ID e.g. "DLF-00123"
  property_id: string;
  organization_id: string;
  name: string;
  mobile: string | null;
  category: string;          // visitor | vendor | other (web); legacy rows may hold delivery
  coming_from: string | null;
  whom_to_meet: string;
  whom_to_meet_uid: string | null;
  host_id?: string | null;
  created_by?: string | null;
  approval_status?: 'pending' | 'approved' | 'rejected' | null;
  purpose: string | null;
  photo_url: string | null;
  checkin_time: string;
  checkout_time: string | null;
  status: 'checked_in' | 'checked_out';
  created_at: string;
  /** GET enrichment (web): user who logged the entry; absent = gate / kiosk */
  creator?: { id: string; full_name?: string | null; email?: string | null } | null;
  /** GET enrichment: web isUserHost() evaluated server-side for the caller */
  can_approve?: boolean;
  /** Org route only: joined property */
  properties?: { id: string; name: string } | null;
}

export interface OrgVisitorStats {
  total_visitors: number;
  checked_in: number;
  checked_out: number;
}

// Web photo route caps uploads at 100KB after compression.
const MAX_PHOTO_BYTES = 100 * 1024;

/** Calendar date (YYYY-MM-DD) of an instant in IST. */
export function toISTDateString(date: Date = new Date()): string {
  return new Date(date.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Normalise a phone number the way web does: digits only, prefixed with +91. */
export function normalizeVisitorMobile(mobile?: string | null): string | undefined {
  if (!mobile) return undefined;
  let digits = mobile.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!digits) return undefined;
  return `+91${digits.slice(0, 10)}`;
}

/** Map the mobile "purpose" chip to web's category values (visitor | vendor | other). */
export function purposeToCategory(purpose?: string | null): VisitorCategory {
  switch (purpose) {
    case 'delivery':
    case 'vendor':
      return 'vendor';
    case 'interview':
    case 'other':
      return 'other';
    default:
      return 'visitor';
  }
}

function fileSizeOf(uri: string): number {
  try {
    return new File(uri).size ?? 0;
  } catch {
    return 0;
  }
}

/** Compress on device until the JPEG is within the server's 100KB cap. */
async function compressVisitorPhoto(uri: string): Promise<string> {
  const attempts: Array<{ width: number; compress: number }> = [
    { width: 640, compress: 0.6 },
    { width: 480, compress: 0.5 },
    { width: 400, compress: 0.4 },
    { width: 320, compress: 0.35 },
    { width: 240, compress: 0.3 },
  ];
  let lastUri = uri;
  for (const a of attempts) {
    const result = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: a.width } }],
      { compress: a.compress, format: ImageManipulator.SaveFormat.JPEG }
    );
    lastUri = result.uri;
    const size = fileSizeOf(lastUri);
    if (size > 0 && size <= MAX_PHOTO_BYTES) return lastUri;
  }
  return lastUri;
}

export interface HostResult {
  id: string;
  name: string;
  full_name?: string;
  email?: string;
  role?: string;
}

export interface VisitorStats {
  total_today: number;
  checked_in: number;
  checked_out: number;
}

// ---------------------------------------------------------------------------
// VMS Service
// ---------------------------------------------------------------------------

export const vmsService = {
  // ── Fetch Visitors ──────────────────────────────────────────────────────────
  async fetchVisitors(
    propertyId: string,
    options?: {
      dateFilter?: DateFilter;
      customDate?: string;
      status?: 'checked_in' | 'checked_out' | 'all';
      search?: string;
      /** Restrict to visitors hosted by this user (host_id / whom_to_meet_uid) — web host filter */
      hostId?: string;
      /** Also match whom_to_meet by name (web host_name filter) */
      hostName?: string;
      approvalStatus?: 'pending' | 'approved' | 'rejected' | 'all';
    }
  ): Promise<ApiResponse<{ visitors: VisitorLog[]; stats: VisitorStats }>> {
    try {
      const result = await serverApi.get<{ visitors: VisitorLog[]; stats: VisitorStats; data?: { visitors: VisitorLog[]; stats: VisitorStats } }>(
        '/api/visitors',
        {
          propertyId: propertyId,
          date: options?.dateFilter === 'custom' ? options?.customDate : (options?.dateFilter ?? 'today'),
          status: options?.status ?? 'all',
          search: options?.search?.trim() || undefined,
          host_id: options?.hostId || undefined,
          host_name: options?.hostName?.trim() || undefined,
          approval_status: options?.approvalStatus && options.approvalStatus !== 'all' ? options.approvalStatus : undefined,
        }
      );

      if (result.error) throw new Error(result.error.message);
      // Handle nested data structure from server
      const data = result.data?.data ?? result.data;
      return { success: true, data, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  async fetchStats(propertyId: string): Promise<ApiResponse<VisitorStats>> {
    try {
      const result = await serverApi.get<any>('/api/visitors', {
        propertyId: propertyId,
        date: 'today',
      });

      if (result.error) throw new Error(result.error.message);
      // Handle nested data structure
      const statsData = result.data?.stats ?? result.data?.data?.stats;
      return { success: true, data: statsData as VisitorStats, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Check In ────────────────────────────────────────────────────────────────
  // POST /api/visitors — mirrors web POST /api/vms/[propertyId]; visitor_id,
  // created_by and approval_status are set server-side.
  async checkIn(payload: {
    propertyId: string;
    name: string;
    mobile?: string;
    category?: string;
    whom_to_meet: string;
    /** Selected host user id (web: host_id) */
    host_id?: string;
    /** @deprecated alias of host_id */
    whom_to_meet_uid?: string;
    coming_from?: string;
    purpose?: string;
    photo_url?: string;
    /** Custom badge / visitor ID (web kiosk "customVisitorId"); server generates one when empty */
    visitor_id?: string;
  }): Promise<ApiResponse<{ visitor: VisitorLog; visitorId: string; visitor_id: string }>> {
    try {
      const hostId = payload.host_id || payload.whom_to_meet_uid || undefined;
      // Server responds { success, visitor_id, visitor, message } (no `data` key),
      // so serverApi hands back the whole body.
      const result = await serverApi.post<{ success?: boolean; visitor_id?: string; visitor?: VisitorLog; message?: string }>(
        '/api/visitors',
        {
          propertyId: payload.propertyId,
          name: payload.name,
          mobile: normalizeVisitorMobile(payload.mobile) ?? null,
          category: payload.category ?? 'visitor',
          coming_from: payload.coming_from?.trim() || null,
          whom_to_meet: payload.whom_to_meet,
          host_id: hostId ?? null,
          purpose: payload.purpose,
          photo_url: payload.photo_url,
          visitor_id: payload.visitor_id?.trim() || null,
        }
      );

      if (result.error) throw new Error(result.error.message);

      const visitor = result.data?.visitor;
      const visitorHumanId = result.data?.visitor_id ?? visitor?.visitor_id;
      if (!visitor || !visitorHumanId) throw new Error('Check-in failed');

      return {
        success: true,
        data: { visitor, visitorId: visitor.id, visitor_id: visitorHumanId },
        status: 201,
      };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Check Out ──────────────────────────────────────────────────────────────
  // PATCH /api/vms/check-out
  async checkOut(visitorId: string, propertyId: string): Promise<ApiResponse<VisitorLog>> {
    try {
      // visitorId may be the row UUID or the human visitor_id (server accepts both)
      const result = await serverApi.patch<{ visitor?: VisitorLog }>(
        `/api/visitors/${encodeURIComponent(visitorId)}/checkout?propertyId=${encodeURIComponent(propertyId)}`,
        {}
      );

      if (result.error) throw new Error(result.error.message);
      return { success: true, data: (result.data?.visitor ?? null) as VisitorLog, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Force Check Out (admin) ─────────────────────────────────────────────────
  async forceCheckout(
    visitorLogId: string,
    propertyId?: string,
    reason?: string
  ): Promise<ApiResponse<VisitorLog>> {
    try {
      if (!propertyId) throw new Error('Missing propertyId');
      const result = await serverApi.post<{ visitor?: VisitorLog }>(
        `/api/visitors/force-checkout?propertyId=${encodeURIComponent(propertyId)}`,
        {
          visitor_log_id: visitorLogId,
          reason,
        }
      );

      if (result.error) throw new Error(result.error.message);
      return { success: true, data: (result.data?.visitor ?? null) as VisitorLog, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Approve / Reject entry ──────────────────────────────────────────────────
  // PATCH /api/visitors/:id/approval — port of web PATCH /api/vms/[propertyId]
  // { action: 'approval', approval_status }. Host-role rule enforced server-side.
  async updateApproval(
    visitorId: string,
    propertyId: string,
    approvalStatus: ApprovalStatus
  ): Promise<ApiResponse<VisitorLog>> {
    try {
      const result = await serverApi.patch<{ visitor?: VisitorLog; message?: string }>(
        `/api/visitors/${encodeURIComponent(visitorId)}/approval?propertyId=${encodeURIComponent(propertyId)}`,
        { approval_status: approvalStatus }
      );
      if (result.error) throw new Error(result.error.message);
      return { success: true, data: (result.data?.visitor ?? null) as VisitorLog, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Kiosk link (web ClientQRGeneratorModal 'visitor-kiosk') ────────────────
  async getKioskLink(propertyId: string): Promise<ApiResponse<{ url: string; property_name: string }>> {
    try {
      const result = await serverApi.get<{ url: string; property_name: string }>('/api/visitors/kiosk-link', { propertyId });
      if (result.error) throw new Error(result.error.message);
      if (!result.data?.url) throw new Error('Kiosk link unavailable');
      return { success: true, data: result.data, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Org-wide visitors (web GET /api/vms/org/[orgId]) ───────────────────────
  async fetchOrgVisitors(
    orgId: string,
    options?: {
      /** today | yesterday | week | month | all, or a custom "YYYY-MM-DD" / "from,to" */
      date?: string;
      status?: 'checked_in' | 'checked_out' | 'all';
      search?: string;
      propertyId?: string;
    }
  ): Promise<ApiResponse<{ visitors: VisitorLog[]; stats: OrgVisitorStats; properties: { id: string; name: string }[] }>> {
    try {
      const result = await serverApi.get<{ visitors: VisitorLog[]; stats: OrgVisitorStats; properties: { id: string; name: string }[] }>(
        `/api/visitors/org/${encodeURIComponent(orgId)}`,
        {
          date: options?.date ?? 'today',
          status: options?.status ?? 'all',
          search: options?.search?.trim() || undefined,
          propertyId: options?.propertyId || undefined,
        }
      );
      if (result.error) throw new Error(result.error.message);
      return {
        success: true,
        data: {
          visitors: result.data?.visitors ?? [],
          stats: result.data?.stats ?? { total_visitors: 0, checked_in: 0, checked_out: 0 },
          properties: result.data?.properties ?? [],
        },
        status: 200,
      };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Search Hosts (property members) ──────────────────────────────────────────
  async searchHosts(propertyId: string, query: string): Promise<ApiResponse<HostResult[]>> {
    try {
      const res = await serverApi.query<any[]>({
        table: 'property_memberships',
        action: 'select',
        select: 'user_id, role, users:user_id(id, full_name, email)',
        filters: [
          { op: 'eq', column: 'property_id', value: propertyId },
          { op: 'eq', column: 'is_active', value: true }
        ],
        limit: 50,
      });

      if (res.error) throw new Error(res.error.message);

      const lq = query.toLowerCase();
      const hosts = (res.data ?? [])
        .map((m: any) => ({
          id: m.user_id,
          name: m.users?.full_name || 'Unknown',
          full_name: m.users?.full_name || 'Unknown',
          email: m.users?.email || '',
          role: m.role || '',
        }))
        .filter((h: any) => h.id && (query.length < 2 || h.name.toLowerCase().includes(lq) || h.email.toLowerCase().includes(lq)))
        .slice(0, 20);

      return { success: true, data: hosts, status: 200 };
    } catch (err: any) {
      return { success: false, data: [], error: err.message, status: 500 };
    }
  },

  // ── Upload Photo ─────────────────────────────────────────────────────────────
  // Mirrors web VMSKiosk: multipart { file, visitor_id } after check-in, using the
  // human visitor_id returned by check-in. Compressed on device to <= 100KB.
  async uploadPhoto(
    uri: string,
    visitorId: string,
    propertyId?: string
  ): Promise<ApiResponse<string>> {
    try {
      if (!visitorId) throw new Error('visitor_id required');
      if (!propertyId) throw new Error('Missing propertyId');

      const compressedUri = await compressVisitorPhoto(uri);
      const size = fileSizeOf(compressedUri);
      if (size > MAX_PHOTO_BYTES) {
        throw new Error('Image still too large after compression (max 100KB)');
      }

      const formData = new FormData();
      formData.append('file', {
        uri: compressedUri,
        name: `${visitorId}.jpg`,
        type: 'image/jpeg',
      } as any);
      formData.append('visitor_id', visitorId);

      const token = await getSupabaseToken();
      const response = await fetch(
        `${MOBILE_API_BASE}/api/visitors/photos?propertyId=${encodeURIComponent(propertyId)}`,
        {
          method: 'POST',
          body: formData,
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        }
      );

      const json = await response.json().catch(() => ({} as any));
      if (!response.ok) {
        throw new Error(json?.error || response.statusText || 'Photo upload failed');
      }

      return { success: true, data: json?.url ?? '', status: 201 };
    } catch (err: any) {
      console.error('[uploadPhoto] Error:', err);
      return { success: false, data: '', error: err.message, status: 500 };
    }
  },

  // ── Update Visitor Photo URL ─────────────────────────────────────────────────
  async updateVisitorPhoto(
    visitorId: string,
    propertyId: string,
    photoUrl: string
  ): Promise<ApiResponse<VisitorLog>> {
    try {
      const result = await serverApi.patch<VisitorLog>(
        `/api/visitors/${visitorId}/photo?propertyId=${propertyId}`,
        { photo_url: photoUrl }
      );

      if (result.error) throw new Error(result.error.message);

      return { success: true, data: result.data!, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── getVisitorLogs (alias for backward compatibility) ────────────────────────
  async getVisitorLogs(
    propertyId: string,
    options?: {
      dateFilter?: DateFilter;
      customDate?: string;
      status?: 'checked_in' | 'checked_out' | 'all';
      search?: string;
    }
  ): Promise<ApiResponse<VisitorLog[]>> {
    const result = await vmsService.fetchVisitors(propertyId, options);
    if (result.success && result.data) {
      return { success: true, data: result.data.visitors, status: 200 };
    }
    return { success: false, data: [], error: result.error ?? 'Failed to fetch visitors', status: 500 };
  },
};
