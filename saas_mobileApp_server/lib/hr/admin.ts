/**
 * HR admin tabs (Employee Directory, Identity Reconciliation, Notes Tracker) — shared helpers for the mobile server.
 * Port of web saas_one app/api/hr/admin/{employees,reconcile}/route.ts and app/api/hr/notes/route.ts.
 *
 * Access: HR tier or org super admin of the caller's org (web mounts these tabs for HR + super admin only).
 * Identity and org come from the bearer token + memberships (lib/hr/core resolveHrCaller), never the request.
 *
 * Stricter than web (parity/gaps/hr.md owner risks 1 & 8):
 *   - every read/write is limited to employee_profiles.organization_id = caller's org (web: org OR NULL, or all orgs)
 *   - app users offered for linking are internal members of the caller's org (web: every user in the database)
 *   - ticket / reportee migrations on link and the L1 grievance sync touch only this org's rows
 *   - no hard-coded org fallback; a manager must be a user of this org
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { type Admin, type HrCaller, isCallerError, isUuid, jsonError, lower, orgSelectorFrom, resolveHrCaller } from "./core";

export type { Admin };

/**
 * Caller who may use the HR admin tabs (HR tier or org super admin), in their selected org: query `orgId` or JSON
 * body `organization_id` (A-M3 / C-M5), honoured only for one of the caller's orgs (403 otherwise).
 */
export async function requireHrAdmin(request: NextRequest): Promise<HrCaller | NextResponse> {
  const caller = await resolveHrCaller(request, { selector: await orgSelectorFrom(request) });
  if (isCallerError(caller)) return caller;
  if (!caller.isSuperAdmin && !caller.isHr) {
    return jsonError("This HR tool is available to HR and Org Super Admins only.", 403);
  }
  return caller;
}

export const isTenantOrVendorRole = (role?: string | null) => /tenant|vendor/i.test(String(role || ""));

/** Escape a value for ILIKE (exact, case-insensitive match). */
export const likeExact = (v: string) => v.replace(/[%_\\]/g, "\\$&");

export const phoneDigits = (v?: string | null) => String(v || "").replace(/\D/g, "");

export const str = (v: unknown, max = 200): string | undefined =>
  typeof v === "string" ? v.trim().slice(0, max) : undefined;

export const PROFILE_SELECT = `
  *,
  user:users!employee_profiles_user_id_fkey(id, email, full_name, phone, user_photo_url, deleted_at),
  reporting_manager:users!reporting_manager_id(id, email, full_name)
`;

/** Open statuses of an L1 grievance that follow a manager change (web employees PATCH 437-441). */
export const L1_SYNC_STATUSES = [
  "new",
  "assigned",
  "in_progress",
  "awaiting_employee_response",
  "awaiting_manager_response",
  "awaiting_hr_response",
  "awaiting_internal_approval",
];

export interface OrgUsers {
  /** Internal (non tenant/vendor) members of the org → their most specific role. */
  internal: Map<string, string>;
  /** Users with a tenant/vendor role in this org (org or property membership). Excluded from HR (web). */
  excluded: Set<string>;
}

/** Org + property memberships of the org: who is an internal member, who is a tenant/vendor. */
export async function loadOrgUsers(admin: Admin, orgId: string): Promise<OrgUsers> {
  const [orgRes, propRes] = await Promise.all([
    admin.from("organization_memberships").select("user_id, role, is_active").eq("organization_id", orgId),
    admin
      .from("property_memberships")
      .select("user_id, role, is_active, property:properties!inner(organization_id)")
      .eq("property.organization_id", orgId),
  ]);
  if (orgRes.error) throw new Error(`memberships: ${orgRes.error.message}`);
  if (propRes.error) console.warn("[hr/admin] property memberships lookup failed:", propRes.error.message);

  const internal = new Map<string, string>();
  const excluded = new Set<string>();
  const take = (m: any, fromOrg: boolean) => {
    if (!m?.user_id) return;
    const role = String(m.role || "");
    if (isTenantOrVendorRole(role)) {
      excluded.add(m.user_id);
      return;
    }
    if (m.is_active === false) return;
    const prev = internal.get(m.user_id);
    // Org role wins; otherwise prefer anything over plain staff (web userRoleMap).
    if (!prev || (fromOrg && prev !== role) || (prev === "staff" && role !== "staff")) internal.set(m.user_id, role || "staff");
  };
  (propRes.data || []).forEach((m: any) => take(m, false));
  (orgRes.data || []).forEach((m: any) => take(m, true));
  excluded.forEach((id) => internal.delete(id));
  return { internal, excluded };
}

/** Role label for a directory row (web employees GET 115-129: membership role, else HR flags / designation). */
export function appRoleFor(p: any, memberRole: string | undefined): string | null {
  let role = memberRole || null;
  if (p.user_id && (!role || role === "staff")) {
    const d = lower(p.designation);
    if (p.is_director_authority || d.includes("director") || d === "md" || d === "ceo") role = "director";
    else if (p.is_hr_authority || p.is_hr_manager_authority) role = "hr";
    else if (/general manager|senior manager|manager|\bvp\b|lead/.test(d)) role = "manager";
    else if (p.designation) role = String(p.designation).toLowerCase().replace(/\s+/g, "_");
    else role = "staff";
  }
  return role || (p.user_id ? "app_user" : null);
}

/** The whitelisted directory row the app gets. */
export function shapeEmployee(p: any, memberRole?: string) {
  const full = `${p.first_name || ""} ${p.last_name || ""}`.trim() || p.user?.full_name || p.email || "Employee";
  return {
    id: p.id,
    user_id: p.user_id ?? null,
    employee_code: p.employee_code || "",
    first_name: p.first_name || "",
    last_name: p.last_name || "",
    full_name: full,
    email: p.email || p.user?.email || null,
    phone: p.phone || p.user?.phone || null,
    department: p.department ?? null,
    department_id: p.department_id ?? null,
    designation: p.designation ?? null,
    location: p.location ?? null,
    reporting_manager_id: p.reporting_manager_id ?? null,
    reporting_manager_code: p.reporting_manager_code ?? null,
    reporting_manager_name: p.reporting_manager?.full_name || p.reporting_manager?.email || p.reporting_manager_code || null,
    alternate_manager_id: p.alternate_manager_id ?? null,
    is_director_authority: Boolean(p.is_director_authority),
    is_hr_authority: Boolean(p.is_hr_authority),
    is_hr_manager_authority: Boolean(p.is_hr_manager_authority),
    reconciliation_status: p.reconciliation_status ?? (p.user_id ? "linked" : "unlinked"),
    app_role: appRoleFor(p, memberRole),
    app_email: p.user?.email || null,
    app_phone: p.user?.phone || null,
    photo_url: p.user?.user_photo_url || null,
    is_app_linked: Boolean(p.user_id),
    created_at: p.created_at ?? null,
  };
}

/** Active employee_profiles of the org, minus tenant/vendor-linked and deleted-user rows (web GET 59-92). */
export async function loadOrgProfiles(admin: Admin, orgId: string, orgUsers: OrgUsers): Promise<any[]> {
  const { data, error } = await admin
    .from("employee_profiles")
    .select(PROFILE_SELECT)
    .eq("organization_id", orgId)
    .or("is_active.eq.true,is_active.is.null")
    .order("employee_code", { ascending: true })
    .limit(5000);
  if (error) throw new Error(`employee_profiles: ${error.message}`);
  return (data || []).filter((p: any) => {
    if (p.user && p.user.deleted_at) return false;
    if (p.user_id && orgUsers.excluded.has(p.user_id)) return false;
    return true;
  });
}

/** Internal org members (not deleted) with their users rows. */
export async function loadOrgAppUsers(admin: Admin, orgUsers: OrgUsers): Promise<any[]> {
  const ids = [...orgUsers.internal.keys()].filter(isUuid);
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await admin
      .from("users")
      .select("id, email, phone, full_name, created_at, deleted_at")
      .in("id", ids.slice(i, i + 300))
      .is("deleted_at", null);
    if (error) throw new Error(`users: ${error.message}`);
    out.push(...(data || []));
  }
  return out;
}

/** user ids that already have an employee record anywhere (a user can hold one HR identity). */
export async function linkedUserIds(admin: Admin, userIds: string[]): Promise<Map<string, { id: string; organization_id: string | null }>> {
  const map = new Map<string, { id: string; organization_id: string | null }>();
  const ids = userIds.filter(isUuid);
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await admin
      .from("employee_profiles")
      .select("id, user_id, organization_id")
      .in("user_id", ids.slice(i, i + 300));
    (data || []).forEach((r: any) => r.user_id && map.set(r.user_id, { id: r.id, organization_id: r.organization_id }));
  }
  return map;
}

/** A profile of this org by id. */
export async function loadOrgProfile(admin: Admin, orgId: string, id: unknown): Promise<any | null> {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("employee_profiles").select("*").eq("id", id).eq("organization_id", orgId).maybeSingle();
  return data || null;
}

/**
 * Resolve a manager reference (users.id or employee_profiles.id) to a user of this org.
 * Returns the users.id and the text web stores in reporting_manager_code (the manager's name).
 */
export async function resolveOrgManager(
  admin: Admin,
  orgId: string,
  ref: string,
  orgUsers: OrgUsers
): Promise<{ userId: string; label: string; profileMissing: boolean; user?: any } | null> {
  if (!isUuid(ref)) return null;
  const { data: profs } = await admin
    .from("employee_profiles")
    .select("id, user_id, first_name, last_name, employee_code, organization_id")
    .eq("organization_id", orgId)
    .or(`id.eq.${ref},user_id.eq.${ref}`)
    .limit(2);
  const p = (profs || []).find((r: any) => r.user_id);
  if (p) {
    return {
      userId: p.user_id,
      label: `${p.first_name || ""} ${p.last_name || ""}`.trim() || p.employee_code,
      profileMissing: false,
    };
  }
  if (!orgUsers.internal.has(ref)) return null;
  const { data: u } = await admin.from("users").select("id, full_name, email, phone, deleted_at").eq("id", ref).maybeSingle();
  if (!u || (u as any).deleted_at) return null;
  return { userId: (u as any).id, label: (u as any).full_name || (u as any).email, profileMissing: true, user: u };
}

/** A free employee code in the org (web generates E{100-999}). */
export async function freeEmployeeCode(admin: Admin, orgId: string): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = i < 5 ? `E${Math.floor(100 + Math.random() * 900)}` : `E${Math.floor(1000 + Math.random() * 9000)}`;
    const { data } = await admin.from("employee_profiles").select("id").eq("organization_id", orgId).ilike("employee_code", likeExact(code)).limit(1);
    if (!data || data.length === 0) return code;
  }
  return `E${Date.now().toString().slice(-6)}`;
}

/** Department name ↔ id (departments table is global, web 341-364 / 640-652). */
export async function resolveDepartment(
  admin: Admin,
  name: string | undefined,
  id: string | null | undefined
): Promise<{ name?: string; id?: string | null }> {
  if (id && isUuid(id)) {
    const { data } = await admin.from("departments").select("id, name").eq("id", id).maybeSingle();
    if (data) return { id: (data as any).id, name: name || (data as any).name };
    return { name };
  }
  if (name) {
    const { data } = await admin.from("departments").select("id, name").ilike("name", likeExact(name)).limit(1);
    const row = (data || [])[0] as any;
    if (row) return { id: row.id, name: row.name };
  }
  return { name };
}

/**
 * After a profile is (re)linked to `userId` (web reconcile 191-210, 251-270), org-scoped:
 *  - reportees and this org's tickets move from the previous user id to the new one
 *  - legacy reportees that name this employee by code or full name get the manager id
 */
export async function migrateAfterLink(
  admin: Admin,
  orgId: string,
  profile: { user_id: string | null; employee_code: string | null; first_name: string | null; last_name: string | null },
  userId: string
) {
  const previous = profile.user_id;
  const fullName = `${profile.first_name || ""} ${profile.last_name || ""}`.trim();
  const now = new Date().toISOString();
  const jobs: PromiseLike<unknown>[] = [];
  if (previous && previous !== userId) {
    jobs.push(
      admin.from("employee_profiles").update({ reporting_manager_id: userId }).eq("organization_id", orgId).eq("reporting_manager_id", previous),
      admin.from("hr_tickets").update({ assigned_to_user_id: userId, updated_at: now }).eq("organization_id", orgId).eq("assigned_to_user_id", previous),
      admin.from("hr_tickets").update({ manager_user_id: userId, updated_at: now }).eq("organization_id", orgId).eq("manager_user_id", previous)
    );
  }
  if (profile.employee_code) {
    jobs.push(
      admin
        .from("employee_profiles")
        .update({ reporting_manager_id: userId })
        .eq("organization_id", orgId)
        .eq("reporting_manager_code", profile.employee_code)
    );
  }
  if (fullName.length >= 4) {
    jobs.push(
      admin
        .from("employee_profiles")
        .update({ reporting_manager_id: userId })
        .eq("organization_id", orgId)
        .ilike("reporting_manager_code", likeExact(fullName))
    );
  }
  const results = await Promise.all(jobs);
  results.forEach((r: any) => r?.error && console.warn("[hr/admin] link migration step failed:", r.error.message));
}

export const serverError = (where: string, err: unknown) => {
  console.error(`[${where}]`, err);
  return jsonError("Internal server error", 500);
};

export { createAdminClient, isUuid, jsonError };
