import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkOrganizationUserManager } from "@/app/api/users/_lib/managementRoles";
import { removeOrganizationMembership, writeUserManagementAudit } from "@/app/api/users/_lib/memberships";

/**
 * PATCH /api/organization-memberships  { userId, organizationId, is_active }
 * Permission is the web user-manager rule (org_super_admin/ops_super_admin/admin/owner, or master admin).
 * Deactivation mirrors web POST /api/users/remove-membership (orgId branch): the org membership and
 * every property membership in the org go inactive, with an audit log row.
 * Reactivation is only allowed for an already-approved membership; pending/rejected ones go through
 * the approval flow (web POST /api/users/approve).
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { userId, organizationId, is_active } = body ?? {};

    if (!organizationId || !userId) {
      return NextResponse.json({ error: "userId and organizationId are required" }, { status: 400 });
    }
    if (typeof is_active !== "boolean") {
      return NextResponse.json({ error: "is_active must be a boolean" }, { status: 400 });
    }

    const scope = await checkOrganizationUserManager(auth.user.id, organizationId);
    if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });

    if (!is_active) {
      const { found } = await removeOrganizationMembership({ userId, organizationId, actorId: auth.user.id });
      if (!found) return NextResponse.json({ error: "Membership not found" }, { status: 404 });
      return NextResponse.json({ success: true });
    }

    const admin = createAdminClient();
    const { data: membership, error: lookupError } = await admin
      .from("organization_memberships")
      .select("user_id, approval_status")
      .eq("user_id", userId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!membership) {
      return NextResponse.json({ error: "Membership not found" }, { status: 404 });
    }
    const approvalStatus = (membership as { approval_status?: string | null }).approval_status;
    if (approvalStatus && approvalStatus !== "approved") {
      return NextResponse.json(
        { error: "This membership is awaiting approval. Use the approval flow instead." },
        { status: 409 }
      );
    }

    const { error } = await admin
      .from("organization_memberships")
      .update({ is_active: true })
      .eq("user_id", userId)
      .eq("organization_id", organizationId);
    if (error) {
      console.error("[organization-memberships] PATCH error:", error);
      return NextResponse.json({ error: "Failed to update membership" }, { status: 500 });
    }

    await writeUserManagementAudit("reactivate_org_membership", userId, auth.user.id, { orgId: organizationId });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[organization-memberships] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
