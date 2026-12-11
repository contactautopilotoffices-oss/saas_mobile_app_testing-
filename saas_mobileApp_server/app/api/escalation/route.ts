import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageOrganization, canManageProperty, getPropertyOrganizationId } from "@/lib/authorization";
import { loadEscalationEmployeePool } from "./_lib/employees";

const HIERARCHY_SELECT = `
  *,
  levels:escalation_levels(
    id, hierarchy_id, level_number, employee_id, escalation_time_minutes, notification_channels,
    employee:users!escalation_levels_employee_id_fkey(id, full_name, email, phone)
  )
`;

/**
 * GET /api/escalation
 *   ?propertyId=…            property hierarchies (any property member), like web's property tab.
 *   ?organizationId=…&scope=org
 *                            every hierarchy of the organization, including org-wide ones
 *                            (property_id NULL) — web OrgAdminDashboard "All properties"
 *                            (EscalationHierarchyBuilder without propertyId). Org admins only.
 *   &includeUsers=true       also returns the escalation employee pool.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const sp = request.nextUrl.searchParams;
    const propertyId = sp.get("propertyId");
    const includeUsers = sp.get("includeUsers") === "true";
    const orgScope = sp.get("scope") === "org";
    const admin = createAdminClient();

    if (orgScope) {
      const requestedOrgId = sp.get("organizationId");
      // A property id (when sent) pins the organization so the client can't name another one.
      const organizationId = propertyId ? await getPropertyOrganizationId(propertyId) : requestedOrgId;
      if (!organizationId) return NextResponse.json({ error: "organizationId is required" }, { status: 400 });
      if (requestedOrgId && requestedOrgId !== organizationId) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!(await canManageOrganization(auth.user.id, organizationId))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      const { data: hierarchies, error } = await admin
        .from("escalation_hierarchies")
        .select(`${HIERARCHY_SELECT}, property:properties(id, name)`)
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false });
      if (error) return NextResponse.json({ error: "Failed to fetch hierarchies" }, { status: 500 });

      let users: any[] = [];
      if (includeUsers) {
        const pool = await loadEscalationEmployeePool(admin, auth.user.id, organizationId, null);
        users = pool.employees;
      }
      return NextResponse.json({ hierarchies: normalizeHierarchies(hierarchies), users, canManage: true, organizationId });
    }

    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    // Levels joined with their employee, like web /api/escalation/hierarchies GET
    const { data: hierarchies, error } = await admin
      .from("escalation_hierarchies")
      .select(HIERARCHY_SELECT)
      .eq("property_id", propertyId)
      .order("created_at", { ascending: false });
    if (error) return NextResponse.json({ error: "Failed to fetch hierarchies" }, { status: 500 });

    const organizationId = await getPropertyOrganizationId(propertyId);
    let users: any[] = [];
    if (includeUsers && organizationId) {
      const pool = await loadEscalationEmployeePool(admin, auth.user.id, organizationId, propertyId);
      users = pool.employees;
    }

    // Same gate the write routes use, so the app can show/hide the builder consistently
    const canManage = await canManageProperty(auth.user.id, propertyId);
    // Lets the app offer the org-wide view only to the people the org scope admits.
    const canManageOrg = organizationId ? await canManageOrganization(auth.user.id, organizationId) : false;

    return NextResponse.json({ hierarchies: normalizeHierarchies(hierarchies), users, canManage, canManageOrg, organizationId });
  } catch (error) {
    console.error("[saas-mobile-server] escalation hierarchies GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

function normalizeHierarchies(rows: any[] | null) {
  return (rows ?? []).map((h: any) => ({
    ...h,
    levels: (h.levels ?? []).slice().sort((a: any, b: any) => (a.level_number ?? 0) - (b.level_number ?? 0)),
  }));
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json();
    const propertyId = body.propertyId || body.property_id || null;
    const { name, description, trigger_after_minutes, is_default } = body;
    const levels = Array.isArray(body.levels) ? body.levels : [];
    if (!name || !String(name).trim()) return NextResponse.json({ error: "name is required" }, { status: 400 });
    if (!propertyId && !(body.organizationId || body.organization_id)) {
      return NextResponse.json({ error: "organizationId or propertyId is required" }, { status: 400 });
    }
    if (levels.length === 0) {
      return NextResponse.json({ error: "At least one escalation level is required" }, { status: 400 });
    }
    if (levels.length > 10) {
      return NextResponse.json({ error: "A hierarchy may have at most 10 escalation levels" }, { status: 400 });
    }

    // The property's organization wins over a client-supplied id so a hierarchy can't be filed under another org.
    const organizationId = propertyId
      ? await getPropertyOrganizationId(propertyId)
      : body.organizationId || body.organization_id;
    if (!organizationId) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    const allowed = propertyId
      ? await canManageProperty(auth.user.id, propertyId)
      : await canManageOrganization(auth.user.id, organizationId);
    if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();

    const employeeIds = levels.map((l: any) => l.employee_id).filter(Boolean) as string[];
    if (employeeIds.length > 0) {
      const { data: foundUsers } = await admin.from("users").select("id").in("id", employeeIds);
      const foundIds = new Set((foundUsers ?? []).map((u: any) => u.id));
      const missing = employeeIds.filter((id) => !foundIds.has(id));
      if (missing.length > 0) {
        return NextResponse.json({ error: `Employee(s) not found: ${missing.join(", ")}` }, { status: 400 });
      }
    }

    if (is_default) {
      const unsetQuery = admin
        .from("escalation_hierarchies")
        .update({ is_default: false })
        .eq("organization_id", organizationId)
        .eq("is_default", true);
      propertyId ? await unsetQuery.eq("property_id", propertyId) : await unsetQuery.is("property_id", null);
    }

    const { data: hierarchy, error } = await admin
      .from("escalation_hierarchies")
      .insert({
        organization_id: organizationId,
        property_id: propertyId,
        name: String(name).trim(),
        description: description?.trim() || null,
        created_by: auth.user.id,
        is_active: true,
        trigger_after_minutes: trigger_after_minutes ?? 30,
        is_default: is_default ?? false,
      })
      .select("*")
      .single();
    if (error || !hierarchy) {
      return NextResponse.json({ error: `Hierarchy Create Error: ${error?.message ?? "unknown"}` }, { status: 500 });
    }

    const levelRows = levels.map((level: any, index: number) => ({
      hierarchy_id: hierarchy.id,
      level_number: level.level_number ?? index + 1,
      employee_id: level.employee_id || null,
      escalation_time_minutes: level.escalation_time_minutes ?? 30,
      notification_channels: level.notification_channels ?? ["push", "email"],
    }));
    const { error: levelsError } = await admin.from("escalation_levels").insert(levelRows);
    if (levelsError) {
      const { error: rollbackError } = await admin.from("escalation_hierarchies").delete().eq("id", hierarchy.id);
      if (rollbackError) {
        console.error("[saas-mobile-server] escalation ROLLBACK FAILED, orphaned hierarchy:", hierarchy.id, rollbackError.message);
      }
      return NextResponse.json({ error: `Levels Create Error: ${levelsError.message}` }, { status: 500 });
    }

    const { data: fullHierarchy } = await admin
      .from("escalation_hierarchies")
      .select(HIERARCHY_SELECT)
      .eq("id", hierarchy.id)
      .single();

    return NextResponse.json({ success: true, hierarchy: fullHierarchy ?? { ...hierarchy, levels: levelRows } }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] escalation hierarchies POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
