import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageOrganization, canManageProperty } from "@/lib/authorization";

async function getHierarchyScope(id: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("escalation_hierarchies")
    .select("organization_id, property_id")
    .eq("id", id)
    .maybeSingle();
  return data as { organization_id: string | null; property_id: string | null } | null;
}

async function canManageHierarchy(userId: string, scope: { organization_id: string | null; property_id: string | null }) {
  if (scope.property_id) return canManageProperty(userId, scope.property_id);
  if (scope.organization_id) return canManageOrganization(userId, scope.organization_id);
  return false;
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json();
    const { name, description, is_active, levels, trigger_after_minutes, is_default } = body;

    const scope = await getHierarchyScope(id);
    if (!scope) return NextResponse.json({ error: "Hierarchy not found" }, { status: 404 });
    if (!(await canManageHierarchy(auth.user.id, scope))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();

    // Validate levels before touching anything so a bad payload can't leave the hierarchy half-updated.
    if (Array.isArray(levels)) {
      if (levels.length > 10) {
        return NextResponse.json({ error: "A hierarchy may have at most 10 escalation levels" }, { status: 400 });
      }
      const employeeIds = levels.map((l: any) => l.employee_id).filter(Boolean) as string[];
      if (employeeIds.length > 0) {
        const { data: foundUsers } = await admin.from("users").select("id").in("id", employeeIds);
        const foundIds = new Set((foundUsers ?? []).map((u: any) => u.id));
        const missing = employeeIds.filter((eid) => !foundIds.has(eid));
        if (missing.length > 0) {
          return NextResponse.json({ error: `Employee(s) not found: ${missing.join(", ")}` }, { status: 400 });
        }
      }
    }

    if (is_default === true && scope.organization_id) {
      const unsetQuery = admin
        .from("escalation_hierarchies")
        .update({ is_default: false })
        .eq("organization_id", scope.organization_id)
        .eq("is_default", true)
        .neq("id", id);
      scope.property_id ? await unsetQuery.eq("property_id", scope.property_id) : await unsetQuery.is("property_id", null);
    }

    const updates: Record<string, any> = { updated_at: new Date().toISOString() };
    if (name !== undefined) updates.name = String(name).trim();
    if (description !== undefined) updates.description = description?.trim() || null;
    if (is_active !== undefined) updates.is_active = is_active;
    if (trigger_after_minutes !== undefined) updates.trigger_after_minutes = trigger_after_minutes;
    if (is_default !== undefined) updates.is_default = is_default;

    const { error } = await admin.from("escalation_hierarchies").update(updates).eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    if (Array.isArray(levels)) {
      await admin.from("escalation_levels").delete().eq("hierarchy_id", id);
      if (levels.length > 0) {
        const rows = levels.map((level: any, index: number) => ({
          hierarchy_id: id,
          level_number: level.level_number ?? index + 1,
          employee_id: level.employee_id || null,
          escalation_time_minutes: level.escalation_time_minutes ?? 30,
          notification_channels: level.notification_channels ?? ["push", "email"],
        }));
        const { error: levelsError } = await admin.from("escalation_levels").insert(rows);
        if (levelsError) return NextResponse.json({ error: levelsError.message }, { status: 500 });
      }
    }

    const { data } = await admin.from("escalation_hierarchies").select("*, levels:escalation_levels(*)").eq("id", id).single();
    return NextResponse.json({ success: true, hierarchy: data });
  } catch (error) {
    console.error("[saas-mobile-server] escalation hierarchy PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const scope = await getHierarchyScope(id);
    if (!scope) return NextResponse.json({ error: "Hierarchy not found" }, { status: 404 });
    if (!(await canManageHierarchy(auth.user.id, scope))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();

    // Open tickets that still point at this hierarchy would be left dangling and break the escalation cron.
    const { data: activeTickets, error: ticketCheckError } = await admin
      .from("tickets")
      .select("id")
      .eq("hierarchy_id", id)
      .not("status", "in", "(resolved,closed)")
      .limit(1);
    if (ticketCheckError) return NextResponse.json({ error: "Failed to verify active tickets" }, { status: 500 });
    if (activeTickets && activeTickets.length > 0) {
      return NextResponse.json(
        { error: "Cannot delete: this hierarchy is assigned to one or more active tickets. Resolve or reassign those tickets first." },
        { status: 409 }
      );
    }

    // escalation_levels rows go with it via ON DELETE CASCADE, same as web.
    const { error } = await admin.from("escalation_hierarchies").delete().eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] escalation hierarchy DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
