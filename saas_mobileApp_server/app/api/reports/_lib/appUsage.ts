import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Shared pieces of the App Usage report (ported from web saas_one):
 *   - backend/lib/reports/appUsageModules.ts  (module definitions)
 *   - backend/lib/commandCenter/access.ts     (org access guard)
 * Keep these in step with web: the SPOC route validates module keys against MODULES,
 * and the access rules decide who may read the report and assign SPOCs.
 *
 * `_lib` is a private folder, so nothing in here is routed.
 */

export type Cadence = "scheduled" | "daily" | "weekly" | "monthly";

export interface Source {
  table: string;
  userCol: string;
  dateCol: string;
  dateType: "ts" | "date";
  /** Exact time of the entry, for "last entry". Defaults to dateCol. */
  atCol?: string;
  /** 'water' resolves the property through water_sources.source_id. */
  scope: "property" | "water";
}

export interface ModuleDef {
  key: string;
  label: string;
  cadence: Cadence;
  source?: Source;
}

export const MODULES: ModuleDef[] = [
  { key: "checklists", label: "SOP Checklists", cadence: "scheduled" },
  { key: "ppm", label: "PPM", cadence: "scheduled" },
  { key: "tickets", label: "Tickets", cadence: "daily", source: { table: "tickets", userCol: "raised_by", dateCol: "created_at", dateType: "ts", scope: "property" } },
  { key: "electricity", label: "Electricity", cadence: "daily", source: { table: "electricity_readings", userCol: "created_by", dateCol: "reading_date", atCol: "created_at", dateType: "date", scope: "property" } },
  { key: "diesel", label: "Diesel", cadence: "daily", source: { table: "diesel_readings", userCol: "created_by", dateCol: "reading_date", atCol: "created_at", dateType: "date", scope: "property" } },
  { key: "water", label: "Water", cadence: "daily", source: { table: "water_readings", userCol: "created_by", dateCol: "reading_date", atCol: "created_at", dateType: "date", scope: "water" } },
  { key: "visitors", label: "Visitors", cadence: "daily", source: { table: "visitor_logs", userCol: "created_by", dateCol: "checkin_time", dateType: "ts", scope: "property" } },
  { key: "stock", label: "Stock", cadence: "daily", source: { table: "stock_movements", userCol: "user_id", dateCol: "created_at", dateType: "ts", scope: "property" } },
  { key: "meeting_rooms", label: "Meeting Rooms", cadence: "weekly", source: { table: "meeting_room_bookings", userCol: "user_id", dateCol: "created_at", dateType: "ts", scope: "property" } },
  { key: "petty_cash", label: "Petty Cash", cadence: "weekly", source: { table: "petty_cash_requests", userCol: "requester_id", dateCol: "created_at", dateType: "ts", scope: "property" } },
  { key: "procurement", label: "Procurement", cadence: "weekly", source: { table: "material_requests", userCol: "requested_by", dateCol: "created_at", dateType: "ts", scope: "property" } },
  { key: "roster", label: "Roster", cadence: "weekly", source: { table: "roster_audit_logs", userCol: "changed_by", dateCol: "created_at", dateType: "ts", scope: "property" } },
  { key: "assets", label: "Assets", cadence: "weekly", source: { table: "asset_events", userCol: "created_by", dateCol: "occurred_at", dateType: "ts", scope: "property" } },
  { key: "requisitions", label: "Requisitions", cadence: "monthly" },
];

// userCol null = count only. HR grievances can be anonymous or confidential, so the
// report never ties an HR ticket to a person.
// scopeByEmployee: the table has no organization_id, so a row is kept when the person in
// userCol has an employee profile in the organisation (web 61157726).
export const ORG_MODULES: { key: string; label: string; table: string; userCol: string | null; scopeByEmployee?: boolean }[] = [
  { key: "hr", label: "HR Grievances", table: "hr_tickets", userCol: null },
  { key: "crm", label: "CRM Leads", table: "crm_leads", userCol: "created_by" },
  { key: "tasks", label: "Tasks Assigned", table: "task_assignments", userCol: "assigned_by", scopeByEmployee: true },
];

/** Keys a SPOC can be assigned to: every property-level module. */
export const APP_USAGE_MODULE_KEYS = MODULES.map(m => m.key);

// ── Access (same rules as web resolveCommandCenterAccess) ─────────────────────

const SUPER_ADMIN_ROLES = ["org_super_admin", "master_admin"];
/** Roles that see the ENTIRE org portfolio. */
const ORG_WIDE_ROLES = [...SUPER_ADMIN_ROLES, "org_admin", "accounts"];
/** Roles that see the Command Center, but only for the properties they are attached to. */
const PROPERTY_SCOPED_ROLES = ["property_admin"];
const COMMAND_CENTER_ROLES = [...ORG_WIDE_ROLES, ...PROPERTY_SCOPED_ROLES];

/** Who may view the App Usage report (web app-usage route VIEW_ROLES). */
export const APP_USAGE_VIEW_ROLES = ["org_super_admin", "master_admin"];

export interface OrgAccess {
  user: { id: string; email?: string };
  organizationId: string;
  isSuperAdmin: boolean;
  roles: string[];
  propertyIds: string[];
  properties: { id: string; name: string; city: string | null }[];
  orgWide: boolean;
}

type Membership = { organization_id: string | null; property_id?: string | null; role: string | null };

export function readOrgId(request: NextRequest, body?: any): string | null {
  const sp = new URL(request.url).searchParams;
  return (
    sp.get("org_id") || sp.get("organization_id") || sp.get("orgId") ||
    body?.organization_id || body?.org_id || null
  );
}

export async function resolveOrgAccess(
  request: NextRequest,
  requestedOrgId?: string | null,
): Promise<OrgAccess | NextResponse> {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const user = auth.user;
  const supabaseAdmin = createAdminClient();

  const { data: profile } = await supabaseAdmin
    .from("users").select("is_master_admin").eq("id", user.id).maybeSingle();
  const isMasterAdmin = !!profile?.is_master_admin;

  const [propRes, orgRes] = await Promise.all([
    supabaseAdmin.from("property_memberships")
      .select("organization_id, property_id, role").eq("user_id", user.id).eq("is_active", true),
    supabaseAdmin.from("organization_memberships")
      .select("organization_id, role").eq("user_id", user.id).eq("is_active", true),
  ]);

  const propMemberships: Membership[] = (propRes.data as Membership[]) || [];
  const memberships: Membership[] = [...propMemberships, ...((orgRes.data as Membership[]) || [])];
  const permitted = memberships.filter(m => m.role && COMMAND_CENTER_ROLES.includes(m.role));
  const orgIds = [...new Set(permitted.map(m => m.organization_id).filter(Boolean))] as string[];

  let organizationId = requestedOrgId || null;
  if (organizationId) {
    if (!(isMasterAdmin || orgIds.includes(organizationId))) {
      return NextResponse.json({ error: "Forbidden: no access to this organization" }, { status: 403 });
    }
  } else if (orgIds.length === 1) {
    organizationId = orgIds[0];
  } else if (orgIds.length > 1) {
    return NextResponse.json({ error: "organization_id is required (multiple organizations)" }, { status: 400 });
  } else {
    return NextResponse.json({ error: "Forbidden: restricted to org and property admins" }, { status: 403 });
  }

  const roles = [...new Set(
    memberships.filter(m => m.organization_id === organizationId && m.role).map(m => m.role as string),
  )];
  const isSuperAdmin = isMasterAdmin || roles.some(r => SUPER_ADMIN_ROLES.includes(r));
  const orgWide = isMasterAdmin || roles.some(r => ORG_WIDE_ROLES.includes(r));

  const { data: props, error: propErr } = await supabaseAdmin
    .from("properties")
    .select("id, name, city, is_active")
    .eq("organization_id", organizationId)
    .range(0, 999);

  if (propErr) {
    console.error("[saas-mobile-server] app-usage access properties", propErr.message);
    return NextResponse.json({ error: "Could not resolve properties" }, { status: 500 });
  }

  const active = (props || []).filter((p: any) => p.is_active !== false);
  const scoped = orgWide
    ? active
    : active.filter((p: any) => propMemberships.some(
      m => m.organization_id === organizationId
        && m.property_id === p.id
        && m.role && PROPERTY_SCOPED_ROLES.includes(m.role)));

  if (!scoped.length) {
    return NextResponse.json({ error: "Forbidden: no properties are readable for this account" }, { status: 403 });
  }

  return {
    user,
    organizationId: organizationId as string,
    isSuperAdmin,
    roles,
    orgWide,
    propertyIds: scoped.map((p: any) => p.id as string),
    properties: scoped.map((p: any) => ({ id: p.id as string, name: p.name as string, city: (p.city ?? null) as string | null })),
  };
}

export function isAccessError(x: OrgAccess | NextResponse): x is NextResponse {
  return x instanceof NextResponse;
}

/** Table/view missing = migration not applied on this deployment. */
export function isMissingRelation(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

/** Roles web's send-whatsapp-summary route accepts (org membership), plus master admin. */
export const WHATSAPP_SUMMARY_ROLES = ["org_super_admin", "owner", "admin", "org_admin"];
