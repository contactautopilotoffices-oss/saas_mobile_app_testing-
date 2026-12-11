import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, invalidateAllAccessForUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { canAssignProperties, isMasterAdmin } from "../_lib/managementRoles";
import { UPDATE_ALLOWED_ROLES } from "../_lib/roles";

/** Web rule: master admin, or an active org_super_admin of the organization. */
async function canAssignInOrganization(actorId: string, organizationId: string): Promise<boolean> {
  if (await isMasterAdmin(actorId)) return true;
  const { data, error } = await createAdminClient()
    .from("organization_memberships")
    .select("role")
    .eq("user_id", actorId)
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw error;
  return canAssignProperties(data?.role);
}

/**
 * GET /api/users/assign-property?userId=&organizationId=
 * The user's active property memberships in the organization (web UserDirectory reads these directly
 * from property_memberships). Same permission as POST.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = request.nextUrl.searchParams.get("userId");
    const organizationId = request.nextUrl.searchParams.get("organizationId");
    if (!userId || !organizationId) {
      return NextResponse.json({ error: "Missing required parameters: userId, organizationId" }, { status: 400 });
    }
    if (!(await canAssignInOrganization(auth.user.id, organizationId))) {
      return NextResponse.json({ error: "Only organization super admins or master admins can assign properties" }, { status: 403 });
    }

    const { data, error } = await createAdminClient()
      .from("property_memberships")
      .select("property_id, role, property:properties!inner(id, name, organization_id)")
      .eq("user_id", userId)
      .eq("is_active", true)
      .eq("property.organization_id", organizationId);
    if (error) throw error;

    const properties = (data ?? []).map((row: any) => ({
      property_id: row.property_id,
      name: row.property?.name || row.property_id,
      role: row.role,
    }));
    return NextResponse.json({ properties });
  } catch (error) {
    console.error("[saas-mobile-server] users/assign-property GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/users/assign-property  { userId, propertyId, role?, organizationId, action?: 'add'|'remove' }
 * Port of web POST /api/users/assign-property: add (upsert/reactivate) or soft-remove a property
 * membership for an existing user, with an audit log entry. Master admin or org_super_admin only.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const actorId = auth.user.id;

    const body = await request.json();
    const { userId, propertyId, role, organizationId, action = "add" } = body ?? {};

    if (!userId || !propertyId || !organizationId) {
      return NextResponse.json({ error: "Missing required fields: userId, propertyId, organizationId" }, { status: 400 });
    }
    if (!["add", "remove"].includes(action)) {
      return NextResponse.json({ error: "Action must be add or remove" }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const { data: property, error: propertyError } = await adminClient
      .from("properties")
      .select("organization_id")
      .eq("id", propertyId)
      .maybeSingle();
    if (propertyError) throw propertyError;
    if (!property || property.organization_id !== organizationId) {
      return NextResponse.json({ error: "Property does not belong to the supplied organization" }, { status: 400 });
    }

    const actorIsMaster = await isMasterAdmin(actorId);
    if (!(await canAssignInOrganization(actorId, organizationId)) || (role === "master_admin" && !actorIsMaster)) {
      return NextResponse.json({ error: "Only organization super admins or master admins can assign properties" }, { status: 403 });
    }
    if (role && role !== "master_admin" && !UPDATE_ALLOWED_ROLES.has(role)) {
      return NextResponse.json({ error: `Invalid role "${role}"` }, { status: 400 });
    }

    if (action === "remove") {
      // Deactivate, never delete (preserves history).
      const { error } = await adminClient
        .from("property_memberships")
        .update({ is_active: false, approval_status: "inactive", updated_by: actorId, updated_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("property_id", propertyId);
      if (error) {
        console.error("[users/assign-property] remove error:", error);
        return NextResponse.json({ error: "Failed to remove property access" }, { status: 500 });
      }

      await adminClient.from("user_management_audit_logs").insert({
        action: "assign_property_remove",
        target_user_id: userId,
        admin_user_id: actorId,
        details: { propertyId, organizationId },
      });
      await invalidateAllAccessForUser(userId);
      return NextResponse.json({ success: true, action: "removed" });
    }

    const { data: existing } = await adminClient
      .from("property_memberships")
      .select("user_id, is_active, role")
      .eq("user_id", userId)
      .eq("property_id", propertyId)
      .maybeSingle();

    if (existing) {
      const { error } = await adminClient
        .from("property_memberships")
        .update({
          is_active: true,
          approval_status: "approved",
          role: role || existing.role,
          updated_by: actorId,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", userId)
        .eq("property_id", propertyId);
      if (error) {
        console.error("[users/assign-property] update error:", error);
        return NextResponse.json({ error: "Failed to update property access" }, { status: 500 });
      }
    } else {
      const { error } = await adminClient.from("property_memberships").insert({
        user_id: userId,
        property_id: propertyId,
        organization_id: organizationId,
        role: role || "property_admin",
        is_active: true,
        approval_status: "approved",
      });
      if (error) {
        console.error("[users/assign-property] insert error:", error);
        return NextResponse.json({ error: "Failed to assign property access" }, { status: 500 });
      }
    }

    await adminClient.from("user_management_audit_logs").insert({
      action: "assign_property_add",
      target_user_id: userId,
      admin_user_id: actorId,
      details: { propertyId, organizationId, role: role || (existing ? existing.role : "property_admin") },
    });

    await invalidateAllAccessForUser(userId);
    return NextResponse.json({ success: true, action: "added" });
  } catch (error) {
    console.error("[saas-mobile-server] users/assign-property error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
