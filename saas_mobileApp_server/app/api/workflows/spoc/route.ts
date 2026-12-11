import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { loadEscalationEmployeePool } from "@/app/api/escalation/_lib/employees";
import { SPOC_DOMAINS, isSpocDomain, listSpocRules, UUID_RE, type SpocDomain } from "./_lib/rules";

/**
 * SPOC / escalation matrix rules — port of saas_one app/api/workflows/spoc/route.ts.
 *
 *   READ  : any active STAFF member of the org (org or property membership), or a master admin.
 *   WRITE : org_super_admin / org_admin / master_admin only, at every scope.
 *
 * Same access rules, validation, member check and insert/update/delete diff as web.
 * Differences: auth is the mobile bearer token (getAuthenticatedUser); GET can also
 * return the escalation employee pool (`includeEmployees=true`) so the grid loads in
 * one call; PUT is also accepted as POST (the app's serverApi has no PUT); the
 * `resolve=1` notify-list preview is not ported (the app never shows it).
 */

const ORG_ADMIN_ROLES = ["org_super_admin", "org_admin", "master_admin"];
const STAFF_ROLES = [
  "org_super_admin", "org_admin", "master_admin",
  "purchase_manager", "purchase_executive", "procurement", "accounts",
  "property_admin", "manager_executive", "soft_service_manager", "soft_service_supervisor",
  "soft_service_staff", "mst", "security", "staff", "bd_admin", "bd_rep",
];
const MAX_RULES_PER_REQUEST = 200;

interface WorkflowAccess {
  userId: string;
  organizationId: string;
  isMasterAdmin: boolean;
  isOrgAdmin: boolean;
}

interface RuleInput {
  stage: string;
  level: number;
  spoc_user_id: string | null;
  spoc_role: string | null;
  sla_hours: number | null;
  is_active: boolean | null;
  clear: boolean;
}

const SPOC_EMBED = "created_at, updated_at, spoc:users!workflow_spoc_rules_spoc_user_id_fkey(id, full_name, email)";

function readOrgId(request: NextRequest, body?: any): string | null {
  const sp = request.nextUrl.searchParams;
  return sp.get("org_id") || sp.get("organization_id") || sp.get("orgId") || body?.organization_id || body?.org_id || null;
}

async function resolveWorkflowAccess(
  request: NextRequest,
  requestedOrgId?: string | null,
): Promise<WorkflowAccess | NextResponse> {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = auth.user.id;
  const admin = createAdminClient();

  const { data: profile } = await admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle();
  const isMasterAdmin = !!profile?.is_master_admin;

  const [propRes, orgRes] = await Promise.all([
    admin.from("property_memberships").select("organization_id, property_id, role").eq("user_id", userId).eq("is_active", true),
    admin.from("organization_memberships").select("organization_id, role").eq("user_id", userId).eq("is_active", true),
  ]);

  const memberships = [
    ...((propRes.data || []) as { organization_id: string | null; role: string | null }[]),
    ...((orgRes.data || []) as { organization_id: string | null; role: string | null }[]),
  ];

  // Only STAFF memberships confer access (tenants / vendors must not see who gets paged).
  const staffMemberships = memberships.filter((m) => m.role && STAFF_ROLES.includes(m.role));
  const orgIds = [...new Set(staffMemberships.map((m) => m.organization_id).filter(Boolean))] as string[];
  let organizationId: string | null = requestedOrgId || null;

  if (organizationId) {
    if (!(isMasterAdmin || orgIds.includes(organizationId))) {
      return NextResponse.json({ error: "Forbidden: no access to this organization" }, { status: 403 });
    }
  } else if (orgIds.length === 1) {
    organizationId = orgIds[0];
  } else if (orgIds.length > 1) {
    return NextResponse.json({ error: "organization_id is required (multiple organizations)" }, { status: 400 });
  } else if (isMasterAdmin) {
    return NextResponse.json({ error: "organization_id is required" }, { status: 400 });
  } else {
    return NextResponse.json({ error: "Forbidden: no workflow access" }, { status: 403 });
  }

  const roles = [
    ...new Set(memberships.filter((m) => m.organization_id === organizationId && m.role).map((m) => m.role as string)),
  ];

  return {
    userId,
    organizationId,
    isMasterAdmin,
    isOrgAdmin: isMasterAdmin || roles.some((r) => ORG_ADMIN_ROLES.includes(r)),
  };
}

const canWrite = (access: WorkflowAccess) => access.isOrgAdmin;

function parseRule(raw: any): RuleInput | string {
  const stage = String(raw?.stage ?? "").trim();
  if (!stage) return "Every rule needs a stage";
  const level = Number(raw?.level);
  if (!Number.isInteger(level) || level < 1 || level > 10) return `Level must be an integer 1-10 (got "${raw?.level}")`;

  const spocUserId = raw?.spoc_user_id ? String(raw.spoc_user_id) : null;
  const spocRole = raw?.spoc_role ? String(raw.spoc_role).trim() : null;

  let slaHours: number | null = null;
  if (raw?.sla_hours != null && raw.sla_hours !== "") {
    slaHours = Number(raw.sla_hours);
    if (!Number.isInteger(slaHours) || slaHours <= 0) return "sla_hours must be a positive whole number of hours";
  }

  return {
    stage,
    level,
    spoc_user_id: spocUserId,
    spoc_role: spocRole || null,
    sla_hours: slaHours,
    // Absent means "no opinion": keep the stored value rather than re-arming a rung.
    is_active: raw?.is_active === undefined ? null : !!raw.is_active,
    clear: !spocUserId && !spocRole,
  };
}

// GET /api/workflows/spoc?organization_id=&domain=&property_id=[none|uuid]&includeEmployees=true
export async function GET(request: NextRequest) {
  try {
    const access = await resolveWorkflowAccess(request, readOrgId(request));
    if (access instanceof NextResponse) return access;

    const sp = request.nextUrl.searchParams;
    const domain = sp.get("domain");
    const propertyParam = sp.get("property_id") || sp.get("propertyId");

    if (domain && !isSpocDomain(domain)) {
      return NextResponse.json({ error: `domain must be one of ${SPOC_DOMAINS.join(", ")}` }, { status: 400 });
    }
    if (propertyParam && propertyParam !== "none" && !UUID_RE.test(propertyParam)) {
      return NextResponse.json({ error: "property_id must be a uuid (or none)" }, { status: 400 });
    }
    const scopedPropertyId = propertyParam && propertyParam !== "none" ? propertyParam : null;

    const admin = createAdminClient();
    let rules;
    try {
      rules = await listSpocRules(admin, {
        organizationId: access.organizationId,
        propertyId: scopedPropertyId,
        domain: domain as SpocDomain | null,
        includeInactive: true,
        embed: SPOC_EMBED,
      });
    } catch (err: any) {
      return NextResponse.json({ error: err?.message || "Failed to read the SPOC matrix" }, { status: 500 });
    }

    let employees: any[] | undefined;
    if (sp.get("includeEmployees") === "true") {
      // A failed pool must not blank the grid (web treats employees as nice-to-have).
      const pool = await loadEscalationEmployeePool(admin, access.userId, access.organizationId, scopedPropertyId).catch(
        () => ({ employees: [] as any[] }),
      );
      employees = pool.employees;
    }

    return NextResponse.json({
      rules,
      domains: SPOC_DOMAINS,
      can_edit: canWrite(access),
      editable_property_ids: access.isOrgAdmin ? null : [],
      organization_id: access.organizationId,
      ...(employees ? { employees } : {}),
    });
  } catch (error) {
    console.error("[saas-mobile-server] workflows/spoc GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PUT /api/workflows/spoc — upsert one scope's grid (also accepted as POST).
// { organization_id, property_id?, domain, rules: [{ stage, level, spoc_user_id?, spoc_role?, sla_hours?, is_active? }] }
// A rule with neither spoc_user_id nor spoc_role deletes that cell.
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

    const access = await resolveWorkflowAccess(request, readOrgId(request, body));
    if (access instanceof NextResponse) return access;

    const domain = body.domain;
    if (!isSpocDomain(domain)) {
      return NextResponse.json({ error: `domain must be one of ${SPOC_DOMAINS.join(", ")}` }, { status: 400 });
    }

    const propertyId: string | null = body.property_id || body.propertyId || null;
    if (propertyId && !UUID_RE.test(propertyId)) {
      return NextResponse.json({ error: "property_id must be a uuid" }, { status: 400 });
    }
    if (!canWrite(access)) {
      return NextResponse.json({ error: "Forbidden: only org admins may edit the SPOC matrix" }, { status: 403 });
    }

    const admin = createAdminClient();
    // The FK only proves the property exists, not that it is THIS org's.
    if (propertyId) {
      const { data: prop } = await admin
        .from("properties").select("id").eq("id", propertyId).eq("organization_id", access.organizationId).maybeSingle();
      if (!prop) return NextResponse.json({ error: "Property not found in this organization" }, { status: 404 });
    }

    const rawRules = Array.isArray(body.rules) ? body.rules : body.stage ? [body] : null;
    if (!rawRules || rawRules.length === 0) {
      return NextResponse.json({ error: "rules must be a non-empty array" }, { status: 400 });
    }
    if (rawRules.length > MAX_RULES_PER_REQUEST) {
      return NextResponse.json({ error: `At most ${MAX_RULES_PER_REQUEST} rules per request` }, { status: 400 });
    }

    const rules: RuleInput[] = [];
    const seen = new Set<string>();
    for (const raw of rawRules) {
      const parsed = parseRule(raw);
      if (typeof parsed === "string") return NextResponse.json({ error: parsed }, { status: 400 });
      const key = `${parsed.stage}::${parsed.level}`;
      if (seen.has(key)) {
        return NextResponse.json({ error: `Duplicate rule for ${parsed.stage} level ${parsed.level}` }, { status: 400 });
      }
      seen.add(key);
      rules.push(parsed);
    }

    // Every named person must be an ACTIVE MEMBER OF THIS ORG, not merely a row in users.
    const userIds = [...new Set(rules.map((r) => r.spoc_user_id).filter(Boolean))] as string[];
    if (userIds.length > 0) {
      const [orgM, propM] = await Promise.all([
        admin.from("organization_memberships").select("user_id")
          .eq("organization_id", access.organizationId).eq("is_active", true).in("user_id", userIds),
        admin.from("property_memberships").select("user_id")
          .eq("organization_id", access.organizationId).eq("is_active", true).in("user_id", userIds),
      ]);
      const members = new Set([...(orgM.data || []), ...(propM.data || [])].map((m: any) => m.user_id as string));
      const missing = userIds.filter((id) => !members.has(id));
      if (missing.length > 0) {
        return NextResponse.json({ error: `Not an active member of this organization: ${missing.join(", ")}` }, { status: 400 });
      }
    }

    // Existing rows for exactly this scope: editing a property never clobbers the org-wide layer.
    let existing;
    try {
      existing = await listSpocRules(admin, {
        organizationId: access.organizationId,
        propertyId,
        domain,
        exactScope: true,
        includeInactive: true,
      });
    } catch (err: any) {
      return NextResponse.json({ error: err?.message || "Failed to read the SPOC matrix" }, { status: 500 });
    }

    const byKey = new Map<string, { id: string; is_active: boolean }>();
    for (const row of existing) byKey.set(`${row.stage}::${row.level}`, { id: row.id, is_active: row.is_active });

    const now = new Date().toISOString();
    const inserts: Record<string, unknown>[] = [];
    const updates: { id: string; patch: Record<string, unknown> }[] = [];
    const deletes: string[] = [];

    for (const rule of rules) {
      const prior = byKey.get(`${rule.stage}::${rule.level}`);
      if (rule.clear) {
        if (prior) deletes.push(prior.id);
        continue;
      }
      const values = {
        spoc_user_id: rule.spoc_user_id,
        spoc_role: rule.spoc_role,
        sla_hours: rule.sla_hours,
        is_active: rule.is_active ?? (prior ? prior.is_active : true),
        updated_at: now,
      };
      if (prior) updates.push({ id: prior.id, patch: values });
      else
        inserts.push({
          organization_id: access.organizationId,
          property_id: propertyId,
          domain,
          stage: rule.stage,
          level: rule.level,
          created_by: access.userId,
          ...values,
        });
    }

    if (inserts.length > 0) {
      const { error } = await admin.from("workflow_spoc_rules").insert(inserts);
      // 23505 = the (org, property, domain, stage, level) unique index: two admins saved at once.
      if (error?.code === "23505") {
        return NextResponse.json(
          { error: "This matrix changed while you were editing it. Refresh and save again." },
          { status: 409 },
        );
      }
      if (error) return NextResponse.json({ error: `Create failed: ${error.message}` }, { status: 500 });
    }
    for (const upd of updates) {
      const { error } = await admin.from("workflow_spoc_rules").update(upd.patch).eq("id", upd.id);
      if (error) return NextResponse.json({ error: `Update failed: ${error.message}` }, { status: 500 });
    }
    if (deletes.length > 0) {
      const { error } = await admin.from("workflow_spoc_rules").delete().in("id", deletes);
      if (error) return NextResponse.json({ error: `Delete failed: ${error.message}` }, { status: 500 });
    }

    const refreshed = await listSpocRules(admin, {
      organizationId: access.organizationId,
      propertyId,
      domain,
      exactScope: true,
      includeInactive: true,
      embed: SPOC_EMBED,
    }).catch(() => []);

    return NextResponse.json({
      rules: refreshed,
      created: inserts.length,
      updated: updates.length,
      deleted: deletes.length,
    });
  } catch (error) {
    console.error("[saas-mobile-server] workflows/spoc PUT error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export const POST = PUT;
