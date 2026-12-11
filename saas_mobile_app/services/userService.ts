// ============================================
// User Service — routes through serverApi
// ============================================

import { serverApi } from '@/lib/serverApi';
import { supabase } from '@/utils/supabase/client';
import { ApiResponse, User, UserRole } from '@/types';
import type { ApprovalStatus } from '@/types/membership';

export interface CreateUserData {
  email: string;
  fullName: string;
  role: UserRole;
  organizationId?: string;
  propertyId?: string;
  phone?: string;
}

export interface UpdateUserData {
  fullName?: string;
  role?: UserRole;
  organizationId?: string;
  propertyId?: string;
  phone?: string;
  isActive?: boolean;
}

export interface UserFilters {
  organizationId?: string;
  propertyId?: string;
  role?: UserRole | UserRole[];
  isActive?: boolean;
  search?: string;
}

export const userService = {
  // Get all users
  async getUsers(filters?: UserFilters): Promise<ApiResponse<User[]>> {
    try {
      const queryFilters: any[] = [];
      if (filters?.organizationId) queryFilters.push({ op: 'eq', column: 'organization_id', value: filters.organizationId });
      if (filters?.propertyId) queryFilters.push({ op: 'eq', column: 'property_id', value: filters.propertyId });
      if (filters?.isActive !== undefined) queryFilters.push({ op: 'eq', column: 'is_active', value: filters.isActive });
      if (filters?.search) {
        const s = `%${filters.search}%`;
        queryFilters.push({ op: 'or', expression: `full_name.ilike.${s},email.ilike.${s}` });
      }
      if (filters?.role) {
        if (Array.isArray(filters.role)) {
          queryFilters.push({ op: 'in', column: 'role', values: filters.role });
        } else {
          queryFilters.push({ op: 'eq', column: 'role', value: filters.role });
        }
      }

      const res = await serverApi.query<User[]>({
        table: 'users',
        action: 'select',
        select: '*',
        filters: queryFilters,
      });
      if (res.error) throw new Error(res.error.message ?? 'Failed to fetch users');
      return { data: res.data ?? [], error: null, status: 200 };
    } catch (error) {
      return { data: null, error: error as Error, status: 500 };
    }
  },

  // Get single user
  async getUser(id: string): Promise<ApiResponse<User>> {
    try {
      const res = await serverApi.query<User>({
        table: 'users',
        action: 'select',
        select: '*',
        filters: [{ op: 'eq', column: 'id', value: id }],
        single: true,
      });
      if (res.error) throw new Error(res.error.message ?? 'Failed to fetch user');
      return { data: res.data ?? null, error: null, status: 200 };
    } catch (error) {
      return { data: null, error: error as Error, status: 500 };
    }
  },

  // Get user statistics
  async getUserStats(organizationId?: string): Promise<ApiResponse<any>> {
    try {
      const res = await serverApi.query<any[]>({
        table: 'users',
        action: 'select',
        select: '*, property_memberships!property_memberships_user_id_fkey(role, is_active)',
      });
      if (res.error) throw new Error(res.error?.message ?? 'Failed to fetch stats');
      const rows = res.data ?? [];
      return {
        data: { total: rows.length, byRole: {}, active: 0, inactive: 0 },
        error: null,
        status: 200,
      };
    } catch (error) {
      return { data: null, error: error as Error, status: 500 };
    }
  },

  // Invite user by email
  async inviteUser(email: string, role: UserRole, organizationId?: string, propertyId?: string): Promise<ApiResponse<void>> {
    try {
      const { error } = await supabase.functions.invoke('invite-user', {
        body: { email, role, organizationId, propertyId },
      });
      return { data: undefined, error, status: error ? 400 : 200 };
    } catch (error) {
      return { data: null, error: error as Error, status: 500 };
    }
  },
};

// ─── Property user directory (Users screen) ─────────────────────────────────
// All writes go through mobile-server routes that mirror the web user-management APIs.

export interface DirectoryUser {
  id: string;
  full_name: string;
  email: string;
  user_photo_url?: string | null;
  phone?: string | null;
  propertyRole?: string;
  orgRole?: string;
  designation?: string | null;
  propertyId?: string;
  propertyName?: string;
  organizationId?: string;
  is_active: boolean;
  joined_at?: string;
  is_approved?: boolean;
  approval_status?: string | null;
  rejection_reason?: string | null;
}

export interface UserActionResult {
  success: boolean;
  message?: string;
  error?: string;
  status?: number;
}

/** serverApi errors read "Server error <status>: <json body>"; surface the route's own message. */
function readServerError(message: string): { message: string; status?: number } {
  const statusMatch = message.match(/Server error (\d{3})/);
  const status = statusMatch ? Number(statusMatch[1]) : undefined;
  const jsonStart = message.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(message.slice(jsonStart));
      if (parsed?.error) return { message: parsed.error, status };
    } catch { /* keep raw */ }
  }
  return { message, status };
}

export function isPendingApproval(user: Pick<DirectoryUser, "is_active" | "approval_status">): boolean {
  return !user.is_active && (user.approval_status === "pending" || user.approval_status === "pending_approval");
}

/** Web GET /api/users/list?propertyId= — active + pending members; managers only. */
export async function fetchPropertyDirectory(propertyId: string): Promise<{ users: DirectoryUser[]; error?: string; status?: number }> {
  const res = await serverApi.get<{ users?: DirectoryUser[] }>("/api/users/list", { propertyId });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { users: [], error: message, status };
  }
  const users = (res.data?.users ?? []).filter((u) => !!u?.id);
  return { users };
}

/** Web POST /api/users/remove-membership (soft remove + audit log). */
export async function removePropertyMember(userId: string, propertyId: string): Promise<UserActionResult> {
  const res = await serverApi.post<{ success?: boolean; message?: string }>("/api/users/remove-membership", { userId, propertyId });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  return { success: true, message: res.data?.message };
}

/** Web POST /api/users/remove-membership { userId, orgId } (org-wide view: org + all its properties). */
export async function removeOrganizationMember(userId: string, organizationId: string): Promise<UserActionResult> {
  const res = await serverApi.post<{ success?: boolean; message?: string }>("/api/users/remove-membership", { userId, orgId: organizationId });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  return { success: true, message: res.data?.message };
}

/** Deactivate a property membership (soft, audited). Activation goes through approval on web. */
export async function deactivatePropertyMember(userId: string, propertyId: string): Promise<UserActionResult> {
  const res = await serverApi.patch<{ success?: boolean }>("/api/property-memberships", { userId, propertyId, is_active: false });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  return { success: true };
}

/** Add an existing user to the property (POST /api/members/add). 404 = no account for that email. */
export async function addExistingMember(params: {
  email: string;
  propertyId: string;
  organizationId: string;
  role: string;
}): Promise<UserActionResult> {
  const res = await serverApi.post<{ success?: boolean; message?: string; error?: string }>("/api/members/add", {
    email: params.email.toLowerCase().trim(),
    property_id: params.propertyId,
    organization_id: params.organizationId,
    role: params.role,
  });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  if (res.data && res.data.success === false) {
    return { success: false, error: res.data.error || "Failed to add member" };
  }
  return { success: true, message: res.data?.message };
}

/** Web POST /api/users/invite — email invitation to the organization (role member). */
export async function inviteOrganizationMember(email: string, organizationId: string): Promise<UserActionResult> {
  const res = await serverApi.post<{ success?: boolean; message?: string }>("/api/users/invite", {
    email: email.toLowerCase().trim(),
    organization_id: organizationId,
    role: "member",
  });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  return { success: true, message: res.data?.message };
}

// ─── Registration approval (web /api/users/approve + /waiting-approval) ─────

/** Caller's own approval state (GET /api/users/approval-status). Null when it could not be read. */
export async function fetchApprovalStatus(): Promise<ApprovalStatus | null> {
  const res = await serverApi.get<ApprovalStatus>("/api/users/approval-status");
  if (res.error || !res.data) return null;
  return res.data;
}

/**
 * Web UserDirectory approve-button rule (server re-checks): master admin, an active organization
 * user approver (org_super_admin, ops_super_admin, admin, owner, bd_super_admin), or the
 * property_admin of the property being managed.
 */
export function canApproveRegistrations(params: {
  isMasterAdmin?: boolean;
  orgRole?: string | null;
  propertyRole?: string | null;
}): boolean {
  if (params.isMasterAdmin) return true;
  if (params.orgRole && ["org_super_admin", "ops_super_admin", "admin", "owner", "bd_super_admin"].includes(params.orgRole)) return true;
  return params.propertyRole === "property_admin";
}

/** Web POST /api/users/approve { action: 'approve' } scoped to the property (and its organization). */
export async function approveRegistration(params: {
  userId: string;
  propertyId?: string;
  organizationId?: string | null;
}): Promise<UserActionResult & { approvedBy?: string; approvedAt?: string }> {
  const res = await serverApi.post<{ success?: boolean; message?: string; approvedBy?: string; approvedAt?: string }>("/api/users/approve", {
    userId: params.userId,
    action: "approve",
    organizationId: params.organizationId || undefined,
    propertyId: params.propertyId,
  });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  return { success: true, message: res.data?.message, approvedBy: res.data?.approvedBy, approvedAt: res.data?.approvedAt };
}

/** Web POST /api/users/approve { action: 'reject', reason }. Server defaults an empty reason. */
export async function rejectRegistration(params: {
  userId: string;
  propertyId?: string;
  organizationId?: string | null;
  reason?: string;
}): Promise<UserActionResult> {
  const res = await serverApi.post<{ success?: boolean; message?: string }>("/api/users/approve", {
    userId: params.userId,
    action: "reject",
    organizationId: params.organizationId || undefined,
    reason: params.reason?.trim() || undefined,
    propertyId: params.propertyId,
  });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  return { success: true, message: res.data?.message };
}

// ─── Roles (web UserDirectory / InviteMemberModal / managementRoles) ────────

/** Web managementRoles.isOrganizationUserManager. */
export function isOrganizationUserManagerRole(role?: string | null): boolean {
  return !!role && ["org_super_admin", "ops_super_admin", "admin", "owner"].includes(role);
}

/** Web managementRoles.canAssignProperties (assign-property route). */
export function canAssignPropertiesRole(role?: string | null): boolean {
  return role === "org_super_admin";
}

/** Web managementRoles.isOrganizationWideUserRole: memberships live in organization_memberships. */
export const ORG_WIDE_ROLES = ["org_super_admin", "ops_super_admin", "procurement", "accounts", "hr", "hr_head", "super_tenant", "tech"];

/** Web update-role ORG_LEVEL_ROLES: changing to these needs an organization user manager. */
export const ORG_LEVEL_ROLES = [
  "org_super_admin", "super_tenant", "ops_super_admin", "procurement", "finance", "accounts",
  "hr", "hr_head", "bd_admin", "bd_super_admin", "bd_rep", "sales", "sales_executive", "admin", "owner", "tech",
];

/** Web UserDirectory roleOptions when scoped to a property. */
export const PROPERTY_ROLE_OPTIONS = [
  "property_admin", "tenant", "staff", "mst", "security",
  "soft_service_manager", "soft_service_supervisor", "vendor", "procurement",
];

/** Web UserDirectory roleOptions in the organization-wide view. */
export const ORG_ROLE_OPTIONS = [
  "org_super_admin", "ops_super_admin", "hr_head", "hr", "property_admin", "tenant", "super_tenant",
  "staff", "mst", "security", "soft_service_manager", "soft_service_supervisor", "procurement",
  "accounts", "tech", "sales", "bd_rep", "vendor",
];

/** Web AddMemberModal role groups; orgViewOnly roles are hidden when the modal is fixed to a property. */
export const CREATE_ROLE_GROUPS: Array<{ label: string; roles: string[]; orgViewOnly?: string[] }> = [
  { label: "Administrative", roles: ["org_super_admin", "ops_super_admin", "property_admin"], orgViewOnly: ["org_super_admin", "ops_super_admin"] },
  { label: "Service Staff", roles: ["staff", "soft_service_staff", "soft_service_supervisor", "soft_service_manager", "mst", "procurement"] },
  { label: "Finance", roles: ["accounts"] },
  { label: "Tech", roles: ["tech"], orgViewOnly: ["tech"] },
  { label: "Human Resources", roles: ["hr", "hr_head"] },
  { label: "Other", roles: ["security", "tenant", "vendor", "super_tenant"] },
];

/** Web UserDirectory "Assign Property" modal roles. */
export const ASSIGN_PROPERTY_ROLE_OPTIONS = ["property_admin", "tenant", "staff", "mst", "security", "soft_service_manager"];

/** Web InviteLinkGenerator role options. */
export const INVITE_LINK_ROLE_OPTIONS = ["tenant", "staff", "hr", "hr_head", "property_admin"];

/** Skill checkboxes per role (web UserDirectory edit + AddMemberModal). */
export const SKILL_OPTIONS: Record<string, Array<{ code: string; label: string }>> = {
  mst: [
    { code: "technical", label: "Technical" },
    { code: "plumbing", label: "Plumbing" },
    { code: "vendor", label: "Vendor Coordination" },
  ],
  staff: [
    { code: "technical", label: "Technical" },
    { code: "soft_services", label: "Soft Services" },
  ],
  soft_service_staff: [
    { code: "soft_services", label: "Soft Services" },
    { code: "housekeeping", label: "Housekeeping" },
  ],
  soft_service_supervisor: [
    { code: "soft_services", label: "Soft Services" },
    { code: "housekeeping", label: "Housekeeping" },
  ],
  soft_service_manager: [
    { code: "soft_services", label: "Soft Services" },
    { code: "housekeeping", label: "Housekeeping" },
  ],
};

/** Roles whose skills are edited from the directory (web UserDirectory SKILL_OPTIONS keys: mst / staff /
 *  soft_service_supervisor — owner 2026-11-16, web 196be13a). */
export const SKILL_EDIT_ROLES = ["mst", "staff", "soft_service_supervisor"];

/** Directory skill checkboxes (web UserDirectory SKILL_OPTIONS). A supervisor gets only Soft Services here — the
 *  skill that puts them in the soft-service assignment pool (unlike the invite form, which also offers Housekeeping). */
export const SKILL_EDIT_OPTIONS: Record<string, Array<{ code: string; label: string }>> = {
  mst: SKILL_OPTIONS.mst,
  staff: SKILL_OPTIONS.staff,
  soft_service_supervisor: [{ code: "soft_services", label: "Soft Services" }],
};

/** Web UserDirectory formatRole. */
export function formatRoleLabel(role?: string | null): string {
  if (!role) return "Member";
  const lower = role.toLowerCase();
  if (lower === "hr") return "HR Executive";
  if (lower === "hr_head") return "HR Head";
  if (lower === "tenant") return "Client / Tenant";
  if (lower === "super_tenant") return "Super Client (Multi-Property)";
  if (lower === "org_super_admin" || lower === "org_admin") return "Org Super Admin";
  if (lower === "ops_super_admin" || lower === "master_admin") return "Ops Super Admin";
  if (lower === "property_admin") return "Property Admin";
  if (lower === "mst") return "MST (Technician)";
  if (lower === "soft_service_manager") return "Soft Service Supervisor"; // web 614b7c5e
  if (lower === "soft_service_supervisor") return "Soft Service Supervisor";
  if (lower === "soft_service_staff" || lower === "soft_services" || lower === "soft_service") return "Soft Service Staff";
  if (lower === "staff") return "Staff";
  if (lower === "procurement" || lower === "procurement_user") return "Procurement";
  if (lower === "finance" || lower === "accounts") return "Finance / Accounts";
  if (lower === "tech") return "Tech";
  if (lower === "sales" || lower === "sales_executive") return "Sales / CRM";
  if (lower === "bd_rep" || lower === "bd_admin" || lower === "bd_super_admin") return "Business Development";
  if (lower === "security") return "Security / Front Desk";
  if (lower === "vendor") return "Vendor / Contractor";
  return role.replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase());
}

/**
 * Roles the caller may pick when changing a role (server re-checks): the web role list for the scope,
 * minus organization-level roles unless the caller is an organization user manager / master admin.
 */
export function assignableRoles(params: { scope: "property" | "organization"; canManageOrganization: boolean }): string[] {
  const base = params.scope === "organization" ? ORG_ROLE_OPTIONS : PROPERTY_ROLE_OPTIONS;
  return params.canManageOrganization ? base : base.filter((r) => !ORG_LEVEL_ROLES.includes(r));
}

// ─── Status filter (web UserDirectory statusFilter) ─────────────────────────

export type DirectoryStatusFilter = "all" | "pending" | "approved" | "active" | "inactive";

export const STATUS_FILTER_OPTIONS: Array<{ key: DirectoryStatusFilter; label: string }> = [
  { key: "all", label: "All Status" },
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "active", label: "Active" },
  { key: "inactive", label: "Inactive" },
];

type StatusFields = { is_active: boolean; is_approved?: boolean; approval_status?: string | null };

/** Web: (is_approved === false || approval_status === 'pending') && approval_status !== 'rejected'. */
export function isPendingUser(u: StatusFields): boolean {
  return (u.is_approved === false || u.approval_status === "pending" || u.approval_status === "pending_approval") &&
    u.approval_status !== "rejected";
}

/** Web: (is_approved === true || approval_status === 'approved') && approval_status !== 'rejected'. */
export function isApprovedUser(u: StatusFields): boolean {
  return (u.is_approved === true || u.approval_status === "approved") && u.approval_status !== "rejected";
}

export function matchesStatusFilter(u: StatusFields, filter: DirectoryStatusFilter): boolean {
  switch (filter) {
    case "active": return u.is_active;
    case "inactive": return !u.is_active;
    case "pending": return isPendingUser(u);
    case "approved": return isApprovedUser(u);
    default: return true;
  }
}

// ─── Directory actions ──────────────────────────────────────────────────────

async function postAction<T extends Record<string, any>>(endpoint: string, body: unknown): Promise<UserActionResult & { data?: T }> {
  const res = await serverApi.post<T>(endpoint, body);
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  return { success: true, message: (res.data as any)?.message, data: (res.data ?? undefined) as T | undefined };
}

/** Web GET /api/users/list?orgId= — organization-wide directory (organization user managers only). */
export async function fetchOrganizationDirectory(organizationId: string): Promise<{ users: DirectoryUser[]; error?: string; status?: number }> {
  const res = await serverApi.get<{ users?: DirectoryUser[] }>("/api/users/list", { orgId: organizationId });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { users: [], error: message, status };
  }
  return { users: (res.data?.users ?? []).filter((u) => !!u?.id) };
}

/** Web POST /api/users/reset-password { email } — sends the reset email (generic reply, no enumeration). */
export async function sendPasswordReset(email: string): Promise<UserActionResult> {
  return postAction("/api/users/reset-password", { email: email.trim().toLowerCase() });
}

/** Web POST /api/users/update-role, incl. skills (mst_skills / resolver_stats sync on the server). */
export async function updateUserRole(params: {
  userId: string;
  newRole: string;
  propertyId?: string;
  organizationId?: string;
  skills?: string[];
}): Promise<UserActionResult> {
  return postAction("/api/users/update-role", {
    userId: params.userId,
    newRole: params.newRole,
    propertyId: params.propertyId || undefined,
    organizationId: params.organizationId || undefined,
    skills: params.skills ?? [],
  });
}

/** GET /api/users/[id]/skills → skill codes. */
export async function fetchUserSkills(userId: string): Promise<string[]> {
  const res = await serverApi.get<Array<{ skill_code: string }>>(`/api/users/${userId}/skills`);
  if (res.error || !Array.isArray(res.data)) return [];
  return res.data.map((s) => s.skill_code).filter(Boolean);
}

export interface CreateUserAccountInput {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
  organizationId: string;
  role: string;
  propertyId?: string | null;
  skills?: string[];
  /** Web AddMemberModal staff specialization (used as the skill when no skill box is ticked). */
  specialization?: string;
}

/** Web POST /api/users/create — admin-typed password required (never generated). */
export async function createUserAccount(input: CreateUserAccountInput): Promise<UserActionResult & { userId?: string }> {
  const res = await postAction<{ user?: { id: string } }>("/api/users/create", {
    email: input.email.trim().toLowerCase(),
    password: input.password,
    full_name: input.fullName.trim(),
    phone: input.phone?.trim() || undefined,
    organization_id: input.organizationId,
    role: input.role,
    property_id: ORG_WIDE_ROLES.includes(input.role) ? null : input.propertyId || null,
    specialization: input.role === "staff" && input.specialization ? input.specialization : undefined,
    skills: SKILL_OPTIONS[input.role] ? input.skills ?? [] : undefined,
  });
  return { ...res, userId: res.data?.user?.id };
}

export interface OrgProperty { id: string; name: string; code?: string | null }

/** GET /api/organizations/[id]/properties. */
export async function fetchOrganizationProperties(organizationId: string): Promise<OrgProperty[]> {
  const res = await serverApi.get<OrgProperty[]>(`/api/organizations/${organizationId}/properties`);
  if (res.error || !Array.isArray(res.data)) return [];
  return res.data;
}

export interface PropertyAssignment { property_id: string; name: string; role?: string }

/** GET /api/users/assign-property — the user's active property memberships in the organization. */
export async function fetchPropertyAssignments(userId: string, organizationId: string): Promise<{ properties: PropertyAssignment[]; error?: string }> {
  const res = await serverApi.get<{ properties?: PropertyAssignment[] }>("/api/users/assign-property", { userId, organizationId });
  if (res.error) return { properties: [], error: readServerError(res.error.message).message };
  return { properties: res.data?.properties ?? [] };
}

/** Web POST /api/users/assign-property (org_super_admin / master admin). */
export async function assignUserProperty(params: {
  userId: string;
  propertyId: string;
  organizationId: string;
  role?: string;
  action: "add" | "remove";
}): Promise<UserActionResult> {
  return postAction("/api/users/assign-property", params);
}

/** Web GET /api/super-tenant?user_id= — a super client's property portfolio. */
export async function fetchSuperTenantPortfolio(userId: string): Promise<{ properties: PropertyAssignment[]; error?: string }> {
  const res = await serverApi.get<{ properties?: Array<{ property_id: string; properties?: { name?: string } | null }> }>(
    "/api/super-tenant",
    { user_id: userId }
  );
  if (res.error) return { properties: [], error: readServerError(res.error.message).message };
  return {
    properties: (res.data?.properties ?? []).map((r) => ({ property_id: r.property_id, name: r.properties?.name || r.property_id })),
  };
}

/** Web POST /api/super-tenant { user_id, property_ids, organization_id }. */
export async function assignSuperTenantProperties(userId: string, propertyIds: string[], organizationId: string): Promise<UserActionResult> {
  return postAction("/api/super-tenant", { user_id: userId, property_ids: propertyIds, organization_id: organizationId });
}

/** Web DELETE /api/super-tenant { user_id, property_id }. */
export async function removeSuperTenantProperty(userId: string, propertyId: string): Promise<UserActionResult> {
  const res = await serverApi.delete<{ success?: boolean }>("/api/super-tenant", { user_id: userId, property_id: propertyId });
  if (res.error) {
    const { message, status } = readServerError(res.error.message);
    return { success: false, error: message, status };
  }
  return { success: true };
}

// ─── Invite links (web InviteLinkGenerator; master admin only) ──────────────

export interface InviteLink {
  id: string;
  invitation_code: string;
  invite_url: string;
  organization?: { id: string; name: string } | null;
  property?: { id: string; name: string } | null;
  role: string;
  expires_at: string;
  max_uses: number;
  current_uses?: number;
  is_active?: boolean;
  created_at?: string;
}

export function isInviteLinkActive(link: Pick<InviteLink, "is_active" | "expires_at">): boolean {
  return link.is_active !== false && new Date(link.expires_at) > new Date();
}

/** Web POST /api/invite-links/generate. */
export async function generateInviteLink(params: {
  organizationId: string;
  propertyId: string;
  role: string;
  expiryDays: number;
  maxUses: number;
}): Promise<UserActionResult & { link?: InviteLink }> {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + params.expiryDays);
  const res = await postAction<InviteLink & Record<string, any>>("/api/invite-links/generate", {
    organization_id: params.organizationId,
    property_id: params.propertyId,
    role: params.role,
    expires_at: expiresAt.toISOString(),
    max_uses: params.maxUses,
  });
  return { ...res, link: res.data };
}

/** Web GET /api/invite-links/generate (newest first). */
export async function listInviteLinks(params?: { organizationId?: string; propertyId?: string }): Promise<InviteLink[]> {
  const res = await serverApi.get<InviteLink[]>("/api/invite-links/generate", {
    organization_id: params?.organizationId,
    property_id: params?.propertyId,
  });
  if (res.error || !Array.isArray(res.data)) return [];
  return res.data;
}

// ─── Client onboarding QR (web UserDirectory "Client Onboarding QR") ────────

/**
 * Web ClientQRGeneratorModal 'tenant-onboarding': `${webOrigin}/onboard?propertyId=<id>&role=tenant`.
 * The server builds it from the same web origin as the invite and kiosk-link routes.
 */
export async function fetchClientOnboardingLink(propertyId: string): Promise<{ url?: string; propertyName?: string; error?: string }> {
  const res = await serverApi.get<{ url?: string; property_name?: string }>("/api/users/client-onboarding-link", { propertyId });
  if (res.error) return { error: readServerError(res.error.message).message };
  if (!res.data?.url) return { error: "Onboarding link unavailable" };
  return { url: res.data.url, propertyName: res.data.property_name ?? "" };
}

// ─── Reliability score (web ReliabilityBadge) ───────────────────────────────

export interface ReliabilityScore {
  user_id: string;
  score: number;
  strike_count: number;
  last_strike_at: string | null;
}

export interface ReliabilityStrike {
  id: string;
  kind: string;
  note: string | null;
  created_at: string;
  is_overturned: boolean;
}

/** Web employee_reliability_contests row (only the subject ever receives their own). */
export interface ReliabilityContest {
  id: string;
  event_id: string;
  status: 'open' | 'upheld' | 'overturned';
  reason: string;
  resolution_note: string | null;
  created_at?: string;
  reviewed_at?: string | null;
}

export interface ReliabilityResult {
  score: ReliabilityScore | null;
  strikes: ReliabilityStrike[];
  /** The viewer is the person the record is about — web only offers Contest then. */
  isOwnRecord: boolean;
  contests: ReliabilityContest[];
  error?: string;
}

/**
 * Web reads employee_reliability_scores + the last 20 strikes under RLS (the employee, or
 * org/ops super admins of the organization); the server route runs those reads as the caller.
 * On the caller's own record it also returns their contests (web: GET /api/reliability/contests?scope=mine).
 */
export async function fetchReliability(userId: string): Promise<ReliabilityResult> {
  const res = await serverApi.get<{
    score?: ReliabilityScore | null;
    strikes?: ReliabilityStrike[];
    is_own_record?: boolean;
    contests?: ReliabilityContest[];
  }>(`/api/users/${encodeURIComponent(userId)}/reliability`);
  if (res.error) {
    return { score: null, strikes: [], isOwnRecord: false, contests: [], error: readServerError(res.error.message).message };
  }
  return {
    score: res.data?.score ?? null,
    strikes: Array.isArray(res.data?.strikes) ? res.data!.strikes : [],
    isOwnRecord: res.data?.is_own_record === true,
    contests: Array.isArray(res.data?.contests) ? res.data!.contests : [],
  };
}

/**
 * Web StrikeRow "Submit for review": POST /api/reliability/contests { event_id, reason }.
 * The server only accepts the subject's own, not-overturned strike, once, with a reason of 10+ chars.
 */
export async function submitReliabilityContest(eventId: string, reason: string): Promise<{ contest?: ReliabilityContest; error?: string }> {
  const res = await serverApi.post<{ contest?: ReliabilityContest }>('/api/reliability/contests', { event_id: eventId, reason });
  if (res.error) {
    const raw = res.error.message;
    const parsed = readServerError(raw);
    // The route's { error } messages are written for people; raw transport text never reaches the UI.
    const fromServer = parsed.message !== raw || res.error.code === 'NETWORK_ERROR';
    return { error: fromServer ? parsed.message : "Couldn't file the contest. Please try again." };
  }
  return { contest: res.data?.contest };
}

export default userService;
