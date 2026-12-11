/**
 * Ticket detail actions that mirror the web ticket page
 * (saas_one app/tickets/[ticketId]/page.tsx): delete, claim, force close,
 * asset work logging and the procurement @mention list.
 */
import { serverApi } from '@/lib/serverApi';
import { getProcurementUsers } from '@/utils/api/mobileApi';

export interface LinkedAssetEvent {
  id: string;
  title: string | null;
  description: string | null;
  occurred_at: string;
  created_by_user?: { id: string; full_name: string } | null;
  asset: {
    id: string;
    asset_code: string;
    name: string;
    qr_token?: string | null;
    floor?: string | null;
    location?: string | null;
    category?: { name?: string | null; color?: string | null } | null;
  };
}

export interface AssetPreview {
  id: string;
  asset_code: string;
  name: string;
  floor?: string | null;
  location?: string | null;
}

export interface MentionUser {
  id: string;
  full_name: string;
  email?: string;
  user_photo_url?: string;
  role?: string;
}

/** Pull the server's `{ error }` text out of a "Server error 400: {...}" message. */
export function serverErrorMessage(err: { message?: string } | string | null | undefined, fallback: string): string {
  const raw = typeof err === 'string' ? err : err?.message ?? '';
  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart));
      if (parsed?.error) return String(parsed.error);
    } catch {
      /* not JSON */
    }
  }
  return raw || fallback;
}

// ── Web role model (determineUserRole) ─────────────────────────────────────

const ORG_ADMIN_ROLES = ['master_admin', 'org_super_admin', 'ops_super_admin', 'org_admin', 'owner'];
const ELEVATED_PROPERTY_ROLES = ['property_admin', 'ops_super_admin', 'org_super_admin', 'org_admin', 'master_admin', 'owner'];
const STAFF_ROLES = ['staff', 'technician', 'fe', 'se', 'bms_operator', 'security', 'concierge'];

export type WebTicketRole = 'admin' | 'procurement' | 'mst' | 'staff' | 'tenant';

/**
 * Same order as web determineUserRole: master admin / super admin profile → admin;
 * org admin membership → admin; elevated role on any property → admin;
 * procurement anywhere → procurement; mst / staff roles at this property; else tenant.
 */
export function resolveWebTicketRole(input: {
  isMasterAdmin?: boolean | null;
  profileRole?: string | null;
  orgRole?: string | null;
  propertyRole?: string | null;
  allPropertyRoles?: (string | null | undefined)[];
}): WebTicketRole {
  const profileRole = (input.profileRole ?? '').toLowerCase();
  if (input.isMasterAdmin || ['master_admin', 'org_super_admin', 'ops_super_admin'].includes(profileRole)) return 'admin';
  if (ORG_ADMIN_ROLES.includes((input.orgRole ?? '').toLowerCase())) return 'admin';

  const current = (input.propertyRole ?? '').toLowerCase();
  const all = (input.allPropertyRoles ?? []).map((r) => (r ?? '').toLowerCase());
  if (ELEVATED_PROPERTY_ROLES.includes(current) || all.some((r) => ELEVATED_PROPERTY_ROLES.includes(r))) return 'admin';
  if (current.includes('procurement') || all.some((r) => r.includes('procurement'))) return 'procurement';
  if (current === 'mst') return 'mst';
  if (STAFF_ROLES.includes(current)) return 'staff';
  return 'tenant';
}

// ── Actions ─────────────────────────────────────────────────────────────────

/** DELETE /api/tickets/[id] — server applies web's delete rule. */
export async function deleteTicket(ticketId: string): Promise<void> {
  const res = await serverApi.delete(`/api/tickets/${ticketId}`);
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to delete request'));
}

/** POST /api/tickets/[id]/claim — server runs web's claim checks and assigns to self. */
export async function claimTicket(ticketId: string): Promise<Record<string, any> | null> {
  const res = await serverApi.post<{ ticket?: Record<string, any> }>(`/api/tickets/${ticketId}/claim`, {});
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to claim request'));
  return res.data?.ticket ?? null;
}

/** Web Force Close: PATCH { status: 'closed' } (server logs force_closed). */
export async function forceCloseTicket(ticketId: string): Promise<void> {
  const res = await serverApi.patch(`/api/tickets/${ticketId}`, { status: 'closed' });
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to close request'));
}

/** POST /api/tickets/[id]/pause-work — web action 'pause_work' (assignee only, reason required). */
export async function pauseWork(ticketId: string, reason: string): Promise<Record<string, any> | null> {
  const res = await serverApi.post<{ ticket?: Record<string, any> }>(`/api/tickets/${ticketId}/pause-work`, {
    reason: reason.trim(),
  });
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to pause work'));
  return res.data?.ticket ?? null;
}

/** POST /api/tickets/[id]/resume-work — web action 'resume_work' (assignee only). */
export async function resumeWork(ticketId: string): Promise<Record<string, any> | null> {
  const res = await serverApi.post<{ ticket?: Record<string, any> }>(`/api/tickets/${ticketId}/resume-work`, {});
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to resume work'));
  return res.data?.ticket ?? null;
}

export interface TicketRating {
  rating: number | null;
  comment: string | null;
  rated_at: string | null;
  /** The caller raised the ticket and it is resolved / closed. */
  can_rate: boolean;
}

/** GET /api/tickets/[id]/rating — saved rating + comment, and whether the caller may rate. */
export async function getRating(ticketId: string): Promise<TicketRating> {
  const res = await serverApi.get<Partial<TicketRating>>(`/api/tickets/${ticketId}/rating`);
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to load rating'));
  return {
    rating: res.data?.rating ?? null,
    comment: res.data?.comment ?? null,
    rated_at: res.data?.rated_at ?? null,
    can_rate: !!res.data?.can_rate,
  };
}

/** POST /api/tickets/[id]/rating — raiser rates a resolved / closed ticket 1–5 (web rating route). */
export async function rateTicket(ticketId: string, rating: number, comment?: string): Promise<Record<string, any> | null> {
  const body: { rating: number; comment?: string } = { rating };
  if (comment && comment.trim()) body.comment = comment.trim();
  const res = await serverApi.post<{ ticket?: Record<string, any> }>(`/api/tickets/${ticketId}/rating`, body);
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to save rating'));
  return res.data?.ticket ?? null;
}

export interface ReclassifyResult {
  ticket: Record<string, any> | null;
  classification: { category: string | null; confidence: 'high' | 'low'; isVague: boolean } | null;
}

/** POST /api/tickets/[id]/reclassify — web "Re-run AI classification" (staff); also smart-assigns. */
export async function reclassifyTicket(ticketId: string): Promise<ReclassifyResult> {
  const res = await serverApi.post<{ ticket?: Record<string, any>; classification?: ReclassifyResult['classification'] }>(
    `/api/tickets/${ticketId}/reclassify`,
    {},
  );
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to re-run AI classification'));
  return { ticket: res.data?.ticket ?? null, classification: res.data?.classification ?? null };
}

/** PATCH /api/tickets/[id]/override-classification — web manual category override (staff). */
export async function overrideClassification(
  ticketId: string,
  categoryId: string,
  skillGroupId?: string | null,
  reason?: string,
): Promise<Record<string, any> | null> {
  const res = await serverApi.patch<{ ticket?: Record<string, any> }>(`/api/tickets/${ticketId}/override-classification`, {
    category_id: categoryId,
    skill_group_id: skillGroupId || null,
    reason: reason?.trim() || 'Manual Admin Override',
  });
  if (res.error) throw new Error(serverErrorMessage(res.error, 'Failed to override classification'));
  return res.data?.ticket ?? null;
}

/** GET /api/tickets/[id]/assets — "Asset(s) Worked On" events. Non-critical: [] on error. */
export async function getTicketAssets(ticketId: string): Promise<LinkedAssetEvent[]> {
  const res = await serverApi.get<{ events?: LinkedAssetEvent[] }>(`/api/tickets/${ticketId}/assets`);
  if (res.error) {
    console.warn('[ticketDetailService] getTicketAssets:', res.error.message);
    return [];
  }
  return res.data?.events ?? [];
}

/** Resolve a scanned asset QR to a name / code preview before the note is written. */
export async function previewScannedAsset(
  ticketId: string,
  code: string,
): Promise<{ asset: AssetPreview; qr_token: string }> {
  const res = await serverApi.get<{ asset?: AssetPreview; qr_token?: string }>(`/api/tickets/${ticketId}/assets`, { code });
  if (res.error || !res.data?.asset || !res.data.qr_token) {
    throw new Error(serverErrorMessage(res.error, 'That QR code does not match a known asset'));
  }
  return { asset: res.data.asset, qr_token: res.data.qr_token };
}

/** POST /api/tickets/[id]/assets — record the note on the asset's lifecycle. */
export async function logAssetWork(ticketId: string, qrToken: string, note: string): Promise<AssetPreview> {
  const res = await serverApi.post<{ asset?: AssetPreview }>(`/api/tickets/${ticketId}/assets`, {
    qr_token: qrToken,
    note: note.trim(),
  });
  if (res.error || !res.data?.asset) throw new Error(serverErrorMessage(res.error, 'Failed to log asset work'));
  return res.data.asset;
}

/** Web detail @mention list = procurement users (GET /api/procurement/users). */
export async function getMentionUsers(propertyId?: string, organizationId?: string): Promise<MentionUser[]> {
  const users = await getProcurementUsers({ propertyId, organizationId });
  return (users ?? []).filter((u) => u?.id);
}
