/**
 * HR admin tabs service — Employee Directory, Identity Reconciliation, Notes Tracker, plus the ticket list that
 * Analytics and the Org Reporting Tree compute from (port of web saas_one HR tabs H-T2…H-T5, H-T7).
 *
 * Every route is HR / org super admin only and scoped to the caller's org on the server (identity from the
 * bearer token). The app never reads employee_profiles / hr_* tables directly.
 *
 *   const dir = await hrDirectoryService.getDirectory();           // employees + unlinked app users + departments
 *   await hrDirectoryService.updateEmployee(id, { reporting_manager_id }); // → { synced_tickets_count }
 *   const recon = await hrDirectoryService.getReconciliation();
 *   await hrDirectoryService.reconcile({ action: 'manual_link', employee_profile_id, user_id });
 *   const notes = await hrDirectoryService.getNotes({ includeSubmitter: false });
 *   const { tickets, viewer } = await hrDirectoryService.getVisibleTickets();
 *
 * Errors are HrApiError (from hrService) carrying the server's own sentence; show them with hrErrorMessage().
 */
import { serverApi, ServerApiError } from '@/lib/serverApi';
import { HrApiError, withHrOrgBody, withHrOrgQuery, type HRTicket, type HRTicketType, type HRViewer } from '@/services/hrService';

// ---------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------

export interface HRDirEmployee {
  id: string;
  user_id: string | null;
  employee_code: string;
  first_name: string;
  last_name: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  department: string | null;
  department_id: string | null;
  designation: string | null;
  location: string | null;
  /** users.id of the reporting manager (web stores a user id here). */
  reporting_manager_id: string | null;
  /** Legacy text: the manager's employee code or name (web matches the tree on either). */
  reporting_manager_code: string | null;
  reporting_manager_name: string | null;
  alternate_manager_id: string | null;
  is_director_authority: boolean;
  is_hr_authority: boolean;
  is_hr_manager_authority: boolean;
  reconciliation_status: 'linked' | 'unlinked' | 'pending_approval' | string | null;
  app_role: string | null;
  app_email: string | null;
  app_phone: string | null;
  photo_url: string | null;
  is_app_linked: boolean;
  created_at?: string | null;
}

/** An org member with an app account but no employee record yet. */
export interface HRAppUser {
  id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  app_role: string | null;
}

export interface HRDepartment {
  id: string;
  name: string;
  code?: string | null;
}

export interface HRAdminViewer {
  user_id: string;
  organization_id: string;
  is_super_admin: boolean;
  is_hr: boolean;
  is_director: boolean;
}

export interface HRDirectoryData {
  employees: HRDirEmployee[];
  unlinked_users: HRAppUser[];
  departments: HRDepartment[];
  /** Roles the caller may give a new app account (org_super_admin only for org super admins). */
  assignable_roles: string[];
  viewer: HRAdminViewer;
}

export interface HREmployeeInput {
  employee_code?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone?: string;
  department?: string;
  department_id?: string | null;
  designation?: string;
  location?: string;
  /** users.id (or employee_profiles.id) of the manager; '' / null clears it. */
  reporting_manager_id?: string | null;
}

export interface HRCreateEmployeeInput extends HREmployeeInput {
  first_name: string;
  last_name: string;
  email: string;
  /** Link to an existing org member (from unlinked_users). */
  user_id?: string;
  /** Create an app login when no account exists for this email/phone (web default: true). */
  create_app_account?: boolean;
  /** Role for the new app account: staff | hr | hr_head | org_super_admin. */
  role?: string;
}

export interface HRCreateEmployeeResult {
  data: HRDirEmployee;
  is_linked: boolean;
  user_id: string | null;
  account_created: boolean;
  message?: string;
}

export interface HRReconProfile extends HRDirEmployee {
  /** Proposed auto-link (exact email, or exact 10+ digit phone) — applied only by the Auto-link action. */
  suggested_user?: { id: string; email: string | null; full_name: string | null; match: 'email' | 'phone' } | null;
}

export interface HRReconciliationData {
  summary: {
    total_excel_records: number;
    total_app_users: number;
    linked_count: number;
    unlinked_count: number;
    pending_approval_count: number;
    unmapped_app_users_count: number;
    auto_link_candidates: number;
  };
  data: {
    all_profiles: HRReconProfile[];
    linked: HRReconProfile[];
    unlinked: HRReconProfile[];
    pending_approval: HRReconProfile[];
    unmapped_app_users: HRAppUser[];
  };
}

export type HRReconcileAction =
  | { action: 'auto_link' }
  | { action: 'approve_onboarding'; employee_profile_id: string; user_id: string; reporting_manager_id?: string | null }
  | { action: 'manual_link'; employee_profile_id: string; user_id: string }
  | { action: 'relink_profile'; employee_profile_id: string; user_id: string }
  | { action: 'unlink_profile'; employee_profile_id: string }
  | {
      action: 'create_and_link_profile';
      user_id: string;
      employee_code?: string;
      department?: string;
      designation?: string;
      location?: string;
      reporting_manager_id?: string | null;
    };

export interface HRNote {
  id: string;
  ticket_id: string;
  ticket_number: string;
  ticket_subject: string;
  ticket_type: HRTicketType | string;
  ticket_status: string;
  ticket_level: number;
  ticket_category: string;
  is_confidential: boolean;
  is_anonymous: boolean;
  submitter_name: string;
  submitter_department: string;
  submitter_location: string;
  author_id: string | null;
  author_name: string;
  author_role: string;
  author_photo: string | null;
  content: string;
  attachment_urls: string[];
  is_internal: boolean;
  /** True when the caller wrote it (web "My notes" scope). */
  is_mine: boolean;
  created_at: string;
}

export type HRNoteType = 'all' | 'internal' | 'public';

// ---------------------------------------------------------------------------------------------------------------
// Transport (serverApi.request returns the raw body; serverApi.get would strip it to `.data`)
// ---------------------------------------------------------------------------------------------------------------

type Query = Record<string, string | number | boolean | null | undefined>;

function toHrError(err: unknown): HrApiError {
  if (err instanceof HrApiError) return err;
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const status = err instanceof ServerApiError ? err.statusCode : 0;
  const m = /^Server error (\d{3}):\s*([\s\S]*)$/.exec(raw);
  if (m) {
    try {
      const body = JSON.parse(m[2]) as { error?: unknown };
      if (body && typeof body.error === 'string' && body.error.trim()) {
        return new HrApiError(body.error.trim(), Number(m[1]), true);
      }
    } catch {
      // not JSON
    }
    return new HrApiError(raw, Number(m[1]));
  }
  return new HrApiError(raw || 'Something went wrong', status || 0);
}

async function call<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, opts: { query?: Query; body?: unknown } = {}): Promise<T> {
  // Active org: `orgId` in the query on every call (GET / DELETE), `organization_id` in every write body.
  const qs = Object.entries(withHrOrgQuery(opts.query))
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const endpoint = `/api/hr/${path}${qs ? `?${qs}` : ''}`;
  let body: unknown;
  try {
    body = await serverApi.request(endpoint, method, method === 'GET' ? opts.body : withHrOrgBody(opts.body));
  } catch (err) {
    throw toHrError(err);
  }
  const b = (body ?? {}) as { success?: boolean; error?: string };
  if (b.success === false) throw new HrApiError(b.error || 'That did not work', 400, !!b.error);
  return body as T;
}

// ---------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------

export const hrDirectoryService = {
  /** GET /api/hr/admin/employees — the org's employee records (HR / org super admin only). */
  async getDirectory(): Promise<HRDirectoryData> {
    const r = await call<{
      data?: HRDirEmployee[];
      unlinked_users?: HRAppUser[];
      departments?: HRDepartment[];
      assignable_roles?: string[];
      viewer: HRAdminViewer;
    }>('GET', 'admin/employees');
    return {
      employees: r.data || [],
      unlinked_users: r.unlinked_users || [],
      departments: r.departments || [],
      assignable_roles: r.assignable_roles || ['staff'],
      viewer: r.viewer,
    };
  },

  /** POST /api/hr/admin/employees — onboard an employee (optionally with an app account + membership, as web). */
  async createEmployee(input: HRCreateEmployeeInput): Promise<HRCreateEmployeeResult> {
    return call<HRCreateEmployeeResult>('POST', 'admin/employees', { body: input });
  },

  /** PATCH /api/hr/admin/employees — edit; a manager change moves the employee's open L1 grievances (web). */
  async updateEmployee(
    employeeId: string,
    patch: HREmployeeInput,
    syncOpenTickets = true
  ): Promise<{ data: HRDirEmployee; synced_tickets_count: number }> {
    return call('PATCH', 'admin/employees', { body: { ...patch, employee_id: employeeId, sync_open_tickets: syncOpenTickets } });
  },

  /** DELETE /api/hr/admin/employees?id= — removes the HR record only (hard delete, as web). */
  async deleteEmployee(employeeId: string): Promise<void> {
    await call('DELETE', 'admin/employees', { query: { id: employeeId } });
  },

  /** GET /api/hr/admin/reconcile — read only on mobile (auto-link runs only via reconcile({ action: 'auto_link' })). */
  async getReconciliation(): Promise<HRReconciliationData> {
    const r = await call<HRReconciliationData>('GET', 'admin/reconcile');
    return {
      summary: r.summary,
      data: {
        all_profiles: r.data?.all_profiles || [],
        linked: r.data?.linked || [],
        unlinked: r.data?.unlinked || [],
        pending_approval: r.data?.pending_approval || [],
        unmapped_app_users: r.data?.unmapped_app_users || [],
      },
    };
  },

  /** POST /api/hr/admin/reconcile */
  async reconcile(action: HRReconcileAction): Promise<{ message?: string; linked_count?: number }> {
    return call('POST', 'admin/reconcile', { body: action });
  },

  /** GET /api/hr/notes — last 200 comments of the org (conf/anon only for super admin / director / handler). */
  async getNotes(opts: { type?: HRNoteType; includeSubmitter?: boolean; search?: string } = {}): Promise<{ total: number; data: HRNote[] }> {
    const r = await call<{ total?: number; data?: HRNote[] }>('GET', 'notes', {
      query: {
        type: opts.type && opts.type !== 'all' ? opts.type : undefined,
        includeSubmitter: opts.includeSubmitter ? 'true' : undefined,
        search: opts.search?.trim() || undefined,
      },
    });
    return { total: r.total ?? (r.data || []).length, data: r.data || [] };
  },

  /** GET /api/hr/tickets — the caller's visible tickets (masked server-side); Analytics and the org tree use it. */
  async getVisibleTickets(): Promise<{ tickets: HRTicket[]; viewer: HRViewer | null }> {
    const r = await call<{ data?: HRTicket[]; viewer?: HRViewer }>('GET', 'tickets');
    return { tickets: r.data || [], viewer: r.viewer || null };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Helpers shared by the admin screens
// ---------------------------------------------------------------------------------------------------------------

/** "Org Super Admin" from "org_super_admin". */
export function formatRole(role?: string | null): string {
  if (!role) return 'Staff';
  const map: Record<string, string> = {
    org_super_admin: 'Org Super Admin',
    master_admin: 'Master Admin',
    super_admin: 'Super Admin',
    hr: 'HR Executive',
    hr_head: 'HR Head',
    hr_manager: 'HR Manager',
    hr_ops: 'HR Ops',
    property_admin: 'Property Admin',
    staff: 'Staff / Employee',
    app_user: 'App User',
  };
  return map[role] || role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export const ROLE_OPTIONS: { id: string; label: string }[] = [
  { id: 'staff', label: 'Staff / Employee' },
  { id: 'hr', label: 'HR Executive' },
  { id: 'hr_head', label: 'HR Head' },
  { id: 'org_super_admin', label: 'Org Super Admin' },
];

const norm = (v: unknown) => String(v ?? '').toLowerCase().trim();

/** ids + user ids present in a list (cached per array so the tree helpers stay O(n) per call). */
const idIndex = new WeakMap<HRDirEmployee[], Set<string>>();
function knownIds(all: HRDirEmployee[]): Set<string> {
  let s = idIndex.get(all);
  if (!s) {
    s = new Set<string>();
    for (const x of all) {
      s.add(x.id);
      if (x.user_id) s.add(x.user_id);
    }
    idIndex.set(all, s);
  }
  return s;
}

/**
 * Direct reportees of `mgr` (web HREmployeeDirectory getDirectReportees / HRTicketsContent renderTreeNode):
 * reporting_manager_id = manager's user id, or reporting_manager_code = manager's code or full name.
 */
export function directReportees(mgr: HRDirEmployee, all: HRDirEmployee[]): HRDirEmployee[] {
  const mgrUid = mgr.user_id || mgr.id;
  const mgrCode = norm(mgr.employee_code);
  const mgrName = norm(mgr.full_name);
  return all.filter((e) => {
    if (e.id === mgr.id || (mgr.user_id && e.user_id === mgr.user_id)) return false;
    const rId = e.reporting_manager_id || '';
    const rCode = norm(e.reporting_manager_code);
    if (rId && (rId === mgrUid || rId === mgr.id)) return true;
    if (!rId || !knownIds(all).has(rId)) {
      // Legacy rows: code or name text only (or an id that matches nobody here).
      if (mgrCode.length > 1 && rCode === mgrCode) return true;
      if (mgrName.length > 1 && rCode && rCode === mgrName) return true;
    }
    return false;
  });
}

/** Every reportee below `mgr` (cycle-safe). */
export function allReportees(mgr: HRDirEmployee, all: HRDirEmployee[]): HRDirEmployee[] {
  const out = new Map<string, HRDirEmployee>();
  const seen = new Set<string>([mgr.id]);
  const walk = (m: HRDirEmployee, depth: number) => {
    if (depth > 15) return;
    for (const r of directReportees(m, all)) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      out.set(r.id, r);
      walk(r, depth + 1);
    }
  };
  walk(mgr, 0);
  return [...out.values()];
}

/** The manager record of `emp` in the list, if any. */
export function findManager(emp: HRDirEmployee, all: HRDirEmployee[]): HRDirEmployee | null {
  const rId = emp.reporting_manager_id;
  if (rId) {
    const m = all.find((x) => x.id !== emp.id && (x.user_id === rId || x.id === rId));
    if (m) return m;
  }
  const rCode = norm(emp.reporting_manager_code);
  if (!rCode) return null;
  return all.find((x) => x.id !== emp.id && (norm(x.employee_code) === rCode || norm(x.full_name) === rCode)) || null;
}

/** Ticket workload of one person from the visible list (web org tree: assigned / pending / resolved). */
export function workloadFor(userId: string | null | undefined, tickets: HRTicket[]) {
  if (!userId) return { assigned: [] as HRTicket[], pending: 0, resolved: 0 };
  const assigned = tickets.filter((t) => t.assigned_to_user_id === userId);
  const resolved = assigned.filter((t) => t.status === 'resolved' || t.status === 'closed').length;
  return { assigned, pending: assigned.length - resolved, resolved };
}
