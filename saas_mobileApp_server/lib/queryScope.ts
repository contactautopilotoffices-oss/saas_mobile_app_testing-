/**
 * Read scoping for the generic /api/query proxy.
 *
 * /api/query runs SELECTs with the admin (service-role) client, so RLS does not apply.
 * Every read must therefore prove, from its own filters, that it only touches rows the
 * caller may see. A read is allowed when one of these holds (checked in order):
 *
 *  1. property_id eq/in      → caller has access to every listed property
 *  2. organization_id eq/in  → caller belongs to every listed organization
 *  3. user-owned table       → user_id eq the caller
 *  4. users                  → id eq/in the caller only, or a name-only select (id, full_name, user_photo_url)
 *  5. id eq/in               → properties/organizations by their own id; other tables resolve each row's property_id
 *  6. parent id eq/in        → ticket_id / template_id / material_request_id / meter_id / … resolve the parent's property
 *  7. global reference table → always allowed
 *
 * Anything else is rejected. Writes are rejected earlier in the route.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getPropertyAccess,
  getCachedMasterAdmin,
  cacheMasterAdmin,
  getCachedOrgMemberships,
  cacheOrgMemberships,
} from "@/lib/auth";
import type { QueryFilter, QueryRequestBody } from "@/lib/mobileClient";

const REFERENCE_TABLES = new Set(["issue_categories", "skill_groups", "meeting_room_slots"]);

const USER_OWNED_TABLES = new Set([
  "notifications",
  "push_tokens",
  "resolver_stats",
  "user_voice_embeddings",
  "organization_memberships",
  "property_memberships",
  "company_members",
  "mst_skills",
]);

// Child-table column → parent table that carries property_id
const PARENT_COLUMNS: Record<string, string> = {
  ticket_id: "tickets",
  template_id: "sop_templates",
  completion_id: "sop_completions",
  material_request_id: "material_requests",
  meter_id: "electricity_meters",
  generator_id: "generators",
  company_id: "companies",
  meeting_room_id: "meeting_rooms",
  request_id: "material_requests",
};

const USER_NAME_COLUMNS = new Set(["id", "full_name", "user_photo_url"]);

export type ScopeResult = { allowed: true } | { allowed: false; reason: string };

function filterValues(filters: QueryFilter[] | undefined, column: string): string[] | null {
  if (!filters) return null;
  const f = filters.find((x) => x.column === column && (x.op === "eq" || x.op === "in"));
  if (!f) return null;
  const raw = f.op === "in" ? (f.values ?? (Array.isArray(f.value) ? f.value : [])) : [f.value];
  const vals = (raw as unknown[]).filter((v): v is string => typeof v === "string" && v.length > 0);
  return vals.length > 0 ? Array.from(new Set(vals)) : null;
}

async function canAccessAllProperties(userId: string, propertyIds: string[]): Promise<boolean> {
  const results = await Promise.all(propertyIds.map((id) => getPropertyAccess(userId, id)));
  return results.every((r) => r.authorized);
}

/** Master-admin check. Only a positive answer is cached (lib/auth.ts policy). */
async function isMasterAdmin(userId: string): Promise<boolean> {
  if (await getCachedMasterAdmin(userId)) return true;
  const admin = createAdminClient();
  const { data } = await admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle();
  const isMaster = data?.is_master_admin === true;
  if (isMaster) await cacheMasterAdmin(userId);
  return isMaster;
}

/**
 * Org membership (any role) or a property membership inside the org counts as belonging.
 *
 * Cached the same way as getPropertyAccess: per (user, org) positive decisions
 * only, so the common case (a member reading their own org) costs no DB round
 * trip, and anything not positively cached is resolved exactly as before.
 */
async function belongsToAllOrgs(userId: string, orgIds: string[]): Promise<boolean> {
  // 1. Every org already known (from cache) to include the user.
  const ok = await getCachedOrgMemberships(userId, orgIds);
  if (orgIds.every((o) => ok.has(o))) return true;

  // 2. Master admins belong everywhere.
  if (await isMasterAdmin(userId)) return true;

  // 3. Resolve the unknown orgs against the DB, as before.
  const unknown = orgIds.filter((o) => !ok.has(o));
  const resolved = new Set<string>();
  const admin = createAdminClient();
  const { data: orgRows } = await admin
    .from("organization_memberships")
    .select("organization_id")
    .eq("user_id", userId)
    .in("organization_id", unknown)
    .or("is_active.eq.true,is_active.is.null");
  (orgRows ?? []).forEach((r: any) => {
    if (typeof r.organization_id === "string") resolved.add(r.organization_id);
  });
  const missing = unknown.filter((o) => !resolved.has(o));
  if (missing.length > 0) {
    const { data: propRows } = await admin
      .from("property_memberships")
      .select("properties!inner(organization_id)")
      .eq("user_id", userId)
      .or("is_active.eq.true,is_active.is.null")
      .in("properties.organization_id", missing);
    (propRows ?? []).forEach((r: any) => {
      const orgId = r.properties?.organization_id;
      if (typeof orgId === "string") resolved.add(orgId);
    });
  }

  // Only orgs that were asked about and verified are cached.
  const verified = unknown.filter((o) => resolved.has(o));
  if (verified.length > 0) await cacheOrgMemberships(userId, verified);

  return unknown.every((o) => resolved.has(o));
}

async function propertyIdsOf(table: string, ids: string[]): Promise<string[] | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.from(table).select("id, property_id").in("id", ids);
  if (error || !data || data.length === 0) return null;
  const props = data.map((r: any) => r.property_id).filter(Boolean);
  // Rows with no property (org-level rows) can't be proven safe here
  if (props.length !== data.length) return null;
  return Array.from(new Set(props as string[]));
}

function isNameOnlySelect(select: string | undefined): boolean {
  if (!select) return false;
  const cols = select.split(",").map((c) => c.trim()).filter(Boolean);
  return cols.length > 0 && cols.every((c) => USER_NAME_COLUMNS.has(c));
}

export async function checkReadScope(userId: string, body: QueryRequestBody): Promise<ScopeResult> {
  const { table, filters } = body;

  // 1. property scope
  const propIds = filterValues(filters, "property_id");
  if (propIds) {
    return (await canAccessAllProperties(userId, propIds))
      ? { allowed: true }
      : { allowed: false, reason: "you do not have access to this property" };
  }

  // 2. organization scope
  const orgIds = filterValues(filters, "organization_id");
  if (orgIds) {
    return (await belongsToAllOrgs(userId, orgIds))
      ? { allowed: true }
      : { allowed: false, reason: "you do not belong to this organization" };
  }

  // 3. caller's own rows
  if (USER_OWNED_TABLES.has(table)) {
    const owners = filterValues(filters, "user_id");
    if (owners && owners.every((u) => u === userId)) return { allowed: true };
    return { allowed: false, reason: `you can only read your own ${table}` };
  }

  // 4. users
  if (table === "users") {
    const ids = filterValues(filters, "id");
    if (ids && ids.every((u) => u === userId)) return { allowed: true };
    if (ids && isNameOnlySelect(body.select)) return { allowed: true };
    return { allowed: false, reason: "only your own profile or names of specific users can be read" };
  }

  // 5. by id
  const ids = filterValues(filters, "id");
  if (ids) {
    if (table === "properties") {
      return (await canAccessAllProperties(userId, ids)) ? { allowed: true } : { allowed: false, reason: "no access to this property" };
    }
    if (table === "organizations") {
      return (await belongsToAllOrgs(userId, ids)) ? { allowed: true } : { allowed: false, reason: "not a member of this organization" };
    }
    const props = await propertyIdsOf(table, ids);
    if (props && (await canAccessAllProperties(userId, props))) return { allowed: true };
    return { allowed: false, reason: "no access to these rows" };
  }

  // 6. by parent
  for (const [column, parent] of Object.entries(PARENT_COLUMNS)) {
    const parentIds = filterValues(filters, column);
    if (!parentIds) continue;
    const props = await propertyIdsOf(parent, parentIds);
    if (props && (await canAccessAllProperties(userId, props))) return { allowed: true };
    return { allowed: false, reason: "no access to the parent record" };
  }

  // 7. reference data
  if (REFERENCE_TABLES.has(table)) return { allowed: true };

  return { allowed: false, reason: "query must be scoped to a property, organization or your own records" };
}
