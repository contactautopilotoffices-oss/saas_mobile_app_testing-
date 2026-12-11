/**
 * HR & Grievance service — talks to the mobile server's /api/hr/* routes (port of web saas_one HR module).
 *
 * The server takes identity from the bearer token only and returns everything already masked
 * (anonymous submitters) and filtered (confidential tickets, internal notes). The app never reads
 * hr_* tables directly and never decides access on its own: it shows actions from `permissions`.
 *
 *   const { tickets, viewer } = await hrService.getTickets();
 *   const ticket = await hrService.getTicket(id);           // detail + comments + timeline + permissions
 *   await hrService.act(id, { action: 'resolve', note });   // throws HrApiError with the server's sentence
 *   hrErrorMessage(err, 'Could not update the ticket.');
 */
import { serverApi, type ServerApiResponse } from '@/lib/serverApi';
import { getAuthTokens, clearAuthTokenCache } from '@/utils/supabase/mobile-auth';
import { friendlyError } from '@/lib/errors';

const MOBILE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL ?? 'http://192.168.31.236:3000';

// ---------------------------------------------------------------------------------------------------------------
// Values (web: M/20260910000001, M/20260919000006)
// ---------------------------------------------------------------------------------------------------------------

export type HRTicketType = 'grievance' | 'hr_query' | 'confidential_feedback' | 'anonymous_feedback';

export type HRTicketStatus =
  | 'new'
  | 'assigned'
  | 'in_progress'
  | 'awaiting_employee_response'
  | 'awaiting_manager_response'
  | 'awaiting_hr_response'
  | 'awaiting_internal_approval'
  | 'awaiting_external_party'
  | 'escalated'
  | 'pending_acknowledgement'
  | 'resolved'
  | 'closed'
  | 'reopened'
  | 'cancelled';

export type HRPriority = 'low' | 'medium' | 'high' | 'critical';

/** Statuses after which the handler has nothing left to do (web: resolved/closed; pending_ack waits on the submitter). */
export const HR_DONE_STATUSES: HRTicketStatus[] = ['pending_acknowledgement', 'resolved', 'closed', 'cancelled'];

// ---------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------

export interface HRCategory {
  id: string;
  category_name: string;
  sub_category_name?: string | null;
  ticket_type: HRTicketType;
  l1_sla_days?: number | null;
  is_confidential?: boolean | null;
  is_anonymous?: boolean | null;
}

export interface HRPerson {
  id?: string | null;
  full_name: string;
  email?: string | null;
  phone?: string | null;
  user_photo_url?: string | null;
  photo_url?: string | null;
  employee_code?: string | null;
  department?: string | null;
  designation?: string | null;
  location?: string | null;
  manager_name?: string | null;
  is_anonymous?: boolean;
  is_primary_handler?: boolean;
}

export interface HRSnapshot {
  name?: string;
  code?: string | null;
  department?: string;
  designation?: string;
  location?: string;
  /** Grievance / HR Query: the property frozen at create for property-wise escalation. */
  property_id?: string | null;
  property_name?: string;
  manager_name?: string;
  force_closed?: boolean;
  force_closed_at?: string;
  force_close_note?: string;
  acknowledged_at?: string;
  acknowledgement_note?: string;
}

export interface HRComment {
  id: string;
  ticket_id: string;
  content: string;
  created_at: string;
  sender_user_id: string | null;
  sender_name: string;
  is_internal: boolean;
  attachment_urls: string[];
  /** True when the sender is a handler of the ticket (current or past). */
  is_handler: boolean;
  /** True when the caller wrote it (false for masked anonymous replies). */
  is_mine: boolean;
  sender?: { full_name: string; user_photo_url?: string | null } | null;
}

export interface HRAuditLog {
  id: string;
  action: string;
  created_at: string;
  actor_user_id: string | null;
  actor_name: string;
  old_values?: Record<string, unknown> | null;
  new_values?: Record<string, unknown> | null;
}

export interface HREscalationStep {
  level: number;
  label: string;
  assignee: string;
}

export interface HRRelation {
  is_mine: boolean;
  is_assigned_to_me: boolean;
  is_involved: boolean;
  /** Reporting-chain tickets: my team's, or ones I manage. */
  is_team: boolean;
  /** Visible because the viewer is HR / org super admin (org-wide). */
  is_org_wide?: boolean;
  needs_my_action: boolean;
}

export interface HRTicket {
  id: string;
  ticket_number: string;
  ticket_type: HRTicketType;
  category_id?: string | null;
  category?: { id: string; category_name: string; sub_category_name?: string | null; ticket_type?: string } | null;
  subject: string;
  description: string;
  status: HRTicketStatus;
  priority: HRPriority;
  current_level: number;
  max_level: number;
  has_next_level: boolean;
  manual_escalation_enabled: boolean;
  sla_due_at?: string | null;
  is_confidential: boolean;
  is_anonymous: boolean;
  created_at: string;
  updated_at?: string | null;
  resolved_at?: string | null;
  closed_at?: string | null;
  resolution_note?: string | null;
  reopened_count?: number | null;
  attachment_urls: string[];
  raised_by_user_id: string | null;
  raised_by: HRPerson | null;
  assigned_to_user_id: string | null;
  assigned_to: HRPerson | null;
  current_level_owner: string;
  employee_snapshot: HRSnapshot;
  relation: HRRelation;
}

export interface HRPermissions {
  is_submitter: boolean;
  is_current_handler: boolean;
  can_view_internal: boolean;
  can_comment: boolean;
  can_add_internal_note: boolean;
  /** Handler picks the ticket up: status → in_progress ("Acknowledged"). */
  can_start: boolean;
  can_resolve: boolean;
  can_force_close: boolean;
  can_escalate: boolean;
  can_reassign: boolean;
  /** Submitter confirms the resolution: pending_acknowledgement → closed. */
  can_acknowledge_resolution: boolean;
  can_reopen: boolean;
}

export interface HRTicketDetail extends HRTicket {
  comments: HRComment[];
  audit_logs: HRAuditLog[];
  escalation_flow: HREscalationStep[];
  assigned_level_users: HRPerson[];
  assigned_to_details: HRPerson | null;
  submitter_details: HRPerson;
  resolved_by: HRPerson | null;
  permissions: HRPermissions;
}

export interface HRViewer {
  user_id: string;
  organization_id: string;
  is_super_admin: boolean;
  is_hr: boolean;
  is_director: boolean;
  /** HR tier or org super admin: may use the "All" scope and the directory. */
  can_view_org_wide: boolean;
  has_team: boolean;
}

export interface HREmployee {
  id: string;
  user_id: string | null;
  employee_code: string;
  full_name: string;
  email: string;
  phone: string;
  photo_url?: string | null;
  department: string;
  designation: string;
  location: string;
  reporting_manager_name?: string | null;
}

export interface CreateHRTicketPayload {
  ticket_type: HRTicketType;
  category_id: string;
  subject: string;
  description: string;
  attachment_urls?: string[];
}

export type HRAction =
  | { action: 'in_progress' }
  | { action: 'resolve'; note: string }
  | { action: 'force_close'; note: string }
  | { action: 'acknowledge'; note?: string }
  | { action: 'reopen' }
  | { action: 'escalate'; reason?: string }
  | { action: 'reassign'; assigned_to_user_id: string; note?: string };

/** A file picked on the phone, ready for FormData. */
export interface PickedHRFile {
  uri: string;
  name: string;
  mimeType: string;
  size?: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------------------

export class HrApiError extends Error {
  status: number;
  /** True when the message came from the server's `error` field (safe to show). */
  fromServer: boolean;
  constructor(message: string, status: number, fromServer = false) {
    super(message);
    this.name = 'HrApiError';
    this.status = status;
    this.fromServer = fromServer;
  }
}

/** The sentence to show for a failed HR call: the server's own sentence when there is one. */
export function hrErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof HrApiError && err.fromServer && err.message) return err.message;
  return friendlyError(err, fallback);
}

function parseServerError(error: NonNullable<ServerApiResponse<unknown>['error']>): HrApiError {
  const raw = String(error.message || '');
  const m = /^Server error (\d{3}):\s*([\s\S]*)$/.exec(raw);
  if (m) {
    const st = Number(m[1]);
    try {
      const body = JSON.parse(m[2]) as { error?: unknown };
      if (body && typeof body.error === 'string' && body.error.trim()) {
        return new HrApiError(body.error.trim(), st, true);
      }
    } catch {
      // not JSON
    }
    return new HrApiError(raw, st);
  }
  return new HrApiError(raw || 'Something went wrong', Number(error.code) || 0);
}

function unwrap<T>(res: ServerApiResponse<unknown>): T {
  if (res.error) throw parseServerError(res.error);
  const body = (res.data ?? {}) as { success?: boolean; error?: string };
  if (body && body.success === false) {
    throw new HrApiError(body.error || 'That did not work', 400, !!body.error);
  }
  return body as unknown as T;
}

type Query = Record<string, string | number | boolean | null | undefined>;

// ---------------------------------------------------------------------------------------------------------------
// Active org (A-M3 / C-M5). A user can belong to several orgs; without an explicit org the server picks one on its
// own. app/hr/_layout.tsx sets this from the auth membership (useAuth().membership.org_id) before any HR screen
// renders, and every HR request (hrService, hrAdminService, hrDirectoryService) carries it: `orgId` on GETs,
// `organization_id` on POST / PATCH / DELETE bodies and the upload form.
// ---------------------------------------------------------------------------------------------------------------

let activeHrOrgId: string | null = null;

/** Set the org every HR request is sent for (null = let the server decide). Idempotent; safe to call in render. */
export function setActiveHrOrgId(orgId: string | null | undefined): void {
  activeHrOrgId = orgId || null;
}

export function getActiveHrOrgId(): string | null {
  return activeHrOrgId;
}

/** Query string params plus `orgId` for the active org. */
export function withHrOrgQuery<Q extends Record<string, unknown>>(query?: Q): Q & { orgId?: string } {
  const q = { ...(query || {}) } as Q & { orgId?: string };
  if (activeHrOrgId && q.orgId === undefined) q.orgId = activeHrOrgId;
  return q;
}

/** JSON body plus `organization_id` for the active org (non-object bodies are returned unchanged). */
export function withHrOrgBody<B>(body: B): B {
  if (!activeHrOrgId) return body;
  if (body === undefined || body === null) return { organization_id: activeHrOrgId } as unknown as B;
  if (typeof body !== 'object' || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  return (b.organization_id ? body : { ...b, organization_id: activeHrOrgId }) as B;
}

// serverApi.get strips a top-level `data` key (and drops siblings such as `viewer`), but the HR routes return
// `{ data, viewer, … }`; read the whole body through serverApi.request instead.
async function hrGet<T>(path: string, query?: Query): Promise<T> {
  const qs = Object.entries(withHrOrgQuery(query))
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  try {
    const raw = await serverApi.request(`/api/hr/${path}${qs ? `?${qs}` : ''}`, 'GET');
    return unwrap<T>({ data: raw, error: null });
  } catch (err) {
    if (err instanceof HrApiError) throw err;
    const e = err as { message?: string; statusCode?: number };
    throw parseServerError({ message: e?.message || 'Request failed', code: e?.statusCode ? String(e.statusCode) : undefined });
  }
}

async function hrSend<T>(method: 'POST' | 'PATCH', path: string, body: Record<string, unknown>): Promise<T> {
  try {
    const raw = await serverApi.request(`/api/hr/${path}`, method, withHrOrgBody(body));
    return unwrap<T>({ data: raw, error: null });
  } catch (err) {
    if (err instanceof HrApiError) throw err;
    const e = err as { message?: string; statusCode?: number };
    throw parseServerError({ message: e?.message || 'Request failed', code: e?.statusCode ? String(e.statusCode) : undefined });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------

export const hrService = {
  /** GET /api/hr/categories — active categories of the caller's org (plus global defaults). */
  async getCategories(): Promise<HRCategory[]> {
    const r = await hrGet<{ data?: HRCategory[] }>('categories');
    return r.data || [];
  },

  /**
   * GET /api/hr/tickets — every ticket the caller may see, tagged with `relation`; scopes/filters are client-side.
   * `propertyId` narrows to one property of the org on the server (frozen ticket property, property name in the
   * snapshot, or raised by a member of that property — web ?propertyId).
   */
  async getTickets(opts?: { propertyId?: string | null }): Promise<{ tickets: HRTicket[]; viewer: HRViewer | null }> {
    const pid = opts?.propertyId;
    const path = pid && pid !== 'all' ? `tickets?propertyId=${encodeURIComponent(pid)}` : 'tickets';
    const r = await hrGet<{ data?: HRTicket[]; viewer?: HRViewer }>(path);
    return { tickets: r.data || [], viewer: r.viewer || null };
  },

  /** GET /api/hr/tickets/{id} — detail, comments, timeline and the caller's permissions. */
  async getTicket(id: string): Promise<HRTicketDetail> {
    const r = await hrGet<{ data: HRTicketDetail }>(`tickets/${encodeURIComponent(id)}`);
    if (!r.data) throw new HrApiError('Ticket not found', 404, true);
    return r.data;
  },

  /** POST /api/hr/tickets */
  async createTicket(payload: CreateHRTicketPayload): Promise<HRTicket> {
    const r = await hrSend<{ data: HRTicket }>('POST', 'tickets', { ...payload });
    return r.data;
  },

  /** PATCH /api/hr/tickets/{id} — one lifecycle action; the server checks who may do it. */
  async act(id: string, action: HRAction): Promise<void> {
    await hrSend('PATCH', `tickets/${encodeURIComponent(id)}`, { ...action });
  },

  /** POST /api/hr/tickets/{id}/comments */
  async addComment(
    ticketId: string,
    input: { content: string; is_internal?: boolean; attachment_urls?: string[] }
  ): Promise<HRComment> {
    const r = await hrSend<{ data: HRComment }>('POST', `tickets/${encodeURIComponent(ticketId)}/comments`, { ...input });
    return r.data;
  },

  /** GET /api/hr/employees — HR / org super admin only (403 otherwise). */
  async getEmployees(search?: string, department?: string): Promise<HREmployee[]> {
    const r = await hrGet<{ data?: HREmployee[] }>('employees', {
      q: search || undefined,
      department: department && department !== 'all' ? department : undefined,
    });
    return r.data || [];
  },

  /**
   * POST /api/hr/upload (multipart). `anonymous` stores the file under a random name with no user id or
   * original file name in the path. Returns the public URL to put in attachment_urls.
   */
  async uploadAttachment(file: PickedHRFile, anonymous: boolean): Promise<{ url: string; fileName: string }> {
    const form = new FormData();
    form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as unknown as Blob);
    form.append('anonymous', anonymous ? 'true' : 'false');
    const orgId = getActiveHrOrgId();
    if (orgId) form.append('organization_id', orgId);

    const send = async (force: boolean) => {
      const tokens = await getAuthTokens(force);
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (tokens?.accessToken) headers.Authorization = `Bearer ${tokens.accessToken}`;
      return fetch(`${MOBILE_SERVER_URL}/api/hr/upload`, { method: 'POST', headers, body: form });
    };

    let res: Response;
    try {
      res = await send(false);
      if (res.status === 401) {
        clearAuthTokenCache();
        res = await send(true);
      }
    } catch (err) {
      throw new HrApiError(friendlyError(err, 'Could not upload the file.'), 0);
    }
    const body = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; url?: string; fileName?: string };
    if (!res.ok || body.success === false || !body.url) {
      if (res.status === 413) throw new HrApiError('Choose a file up to 15 MB.', 413, true);
      throw new HrApiError(body.error || 'Could not upload the file.', res.status, !!body.error);
    }
    return { url: body.url, fileName: body.fileName || file.name };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Display helpers (web labels: HRTicketsContent.tsx getStatusDotBadge, TicketCreateModal.tsx tiles)
// ---------------------------------------------------------------------------------------------------------------

export const HR_TYPE_META: Record<HRTicketType, { label: string; sub: string; icon: string; note: string }> = {
  grievance: {
    label: 'Employee Grievance',
    sub: 'L1 Manager / HOD',
    icon: 'people-outline',
    note: 'Employee Grievances are assigned to your Reporting Manager / HOD (Level 1) with a resolution TAT before automatically escalating to HR.',
  },
  hr_query: {
    label: 'HR Query',
    sub: 'Payroll, Leave, Benefits',
    icon: 'help-circle-outline',
    note: 'HR Queries (Attendance, Payroll, Leaves, Payslips, Documents, Benefits) are routed directly to the HR Department (Level 1).',
  },
  confidential_feedback: {
    label: 'Confidential Feedback',
    sub: 'Director Channel',
    icon: 'lock-closed-outline',
    note: 'Confidential Channel: your identity is captured but visible ONLY to authorized Directors. Reporting Managers and normal HR staff have zero access.',
  },
  anonymous_feedback: {
    label: 'Anonymous Feedback',
    sub: 'Identity Masked',
    icon: 'eye-off-outline',
    note: 'Anonymous Channel: your identity is completely hidden from the ticket recipient while allowing secure two-way communication without exposing your profile.',
  },
};

/** Short type label for chips/cards. */
export function hrTypeLabel(type: string | null | undefined): string {
  if (type === 'grievance') return 'Grievance';
  if (type === 'hr_query') return 'HR Query';
  if (type === 'confidential_feedback' || type === 'confidential') return 'Confidential';
  if (type === 'anonymous_feedback') return 'Anonymous';
  return (type || 'Ticket').replace(/_/g, ' ');
}

/** Web status labels: in_progress = "Acknowledged", pending_acknowledgement = "Pending Ack". */
export function hrStatusLabel(status: string | null | undefined, level?: number | null): string {
  switch (status) {
    case 'new':
      return 'New';
    case 'in_progress':
      return 'Acknowledged';
    case 'escalated':
      return level ? `Escalated (L${level})` : 'Escalated';
    case 'pending_acknowledgement':
      return 'Pending Ack';
    case 'resolved':
      return 'Resolved';
    case 'closed':
      return 'Closed';
    case 'reopened':
      return 'Reopened';
    case 'cancelled':
      return 'Cancelled';
    default:
      return (status || 'Open').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

/**
 * HR has resolved the ticket and only the submitter's confirmation is pending (web #165 SLALiveTimer): the
 * resolution TAT no longer runs — the chip says "Awaiting employee confirmation" and it is never Overdue.
 */
export function hrAwaitingConfirmation(t: Pick<HRTicket, 'status'>): boolean {
  return t.status === 'pending_acknowledgement';
}

/**
 * One SLA rule for the Overdue filter and the SLA chip (web HRTicketsContent C:768,874 and SLALiveTimer #165): a
 * TAT applies while the ticket has a due date and is not resolved / closed / awaiting the employee's confirmation.
 */
export function hrSlaApplies(t: Pick<HRTicket, 'sla_due_at' | 'status'>): boolean {
  if (!t.sla_due_at || t.status === 'resolved' || t.status === 'closed' || hrAwaitingConfirmation(t)) return false;
  return !Number.isNaN(new Date(t.sla_due_at).getTime());
}

/** Overdue = a TAT applies (hrSlaApplies) and its due time has passed. */
export function isHrOverdue(t: Pick<HRTicket, 'sla_due_at' | 'status'>, now = Date.now()): boolean {
  return hrSlaApplies(t) && new Date(t.sla_due_at as string).getTime() < now;
}

/** Open from the handler's point of view (not waiting on the submitter, not done). */
export function isHrOpen(status: string | null | undefined): boolean {
  return !HR_DONE_STATUSES.includes((status || '') as HRTicketStatus);
}
