import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { checkOrganizationUserManager, checkPropertyUserManager } from "../_lib/managementRoles";
import { removeOrganizationMembership, removePropertyMembership } from "../_lib/memberships";

/**
 * POST /api/users/remove-membership  { userId, orgId?, propertyId? }
 * Mirrors web POST /api/users/remove-membership: soft-removes (is_active=false) the property
 * membership, or the organization membership plus every property membership in that organization,
 * and writes user_management_audit_logs. Web relies on RLS for the permission check; here the
 * web user-manager rule (property_admin, or org_super_admin/ops_super_admin/admin/owner) is explicit.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { userId, orgId, propertyId } = await request.json();
    if (!userId) {
      return NextResponse.json({ error: "Missing userId" }, { status: 400 });
    }
    if (!orgId && !propertyId) {
      return NextResponse.json({ error: "Must provide orgId or propertyId" }, { status: 400 });
    }

    if (propertyId) {
      const scope = await checkPropertyUserManager(auth.user.id, propertyId);
      if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
      const { found } = await removePropertyMembership({ userId, propertyId, actorId: auth.user.id });
      if (!found) return NextResponse.json({ error: "Membership not found" }, { status: 404 });
    } else {
      const scope = await checkOrganizationUserManager(auth.user.id, orgId);
      if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
      const { found } = await removeOrganizationMembership({ userId, organizationId: orgId, actorId: auth.user.id });
      if (!found) return NextResponse.json({ error: "Membership not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: "Membership removed successfully" });
  } catch (error: any) {
    console.error("[saas-mobile-server] users/remove-membership error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
