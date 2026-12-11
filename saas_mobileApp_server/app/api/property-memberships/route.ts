import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { checkPropertyUserManager } from "@/app/api/users/_lib/managementRoles";
import { removePropertyMembership } from "@/app/api/users/_lib/memberships";

// property_memberships is keyed by (user_id, property_id); every write is scoped by both, so a
// caller can only touch memberships of the property it was authorized against.
// Permission is the web user-manager rule (web users/list:73-76, managementRoles.ts:2-4).

/**
 * PATCH /api/property-memberships  { userId, propertyId, is_active: false }
 * Deactivation only, mirroring web remove-membership (soft, audited). Activation is the approval
 * flow on web (POST /api/users/approve), so it is refused here.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { userId, propertyId, is_active } = body ?? {};

    if (!userId || !propertyId) {
      return NextResponse.json({ error: "userId and propertyId are required" }, { status: 400 });
    }
    if (body?.role !== undefined) {
      return NextResponse.json({ error: "Role changes must use POST /api/users/update-role" }, { status: 400 });
    }
    if (is_active !== false) {
      return NextResponse.json(
        { error: "Memberships are activated through the approval flow (POST /api/users/approve)" },
        { status: 400 }
      );
    }

    const scope = await checkPropertyUserManager(auth.user.id, propertyId);
    if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });

    const { found } = await removePropertyMembership({
      userId,
      propertyId,
      actorId: auth.user.id,
      action: "deactivate_property_membership",
    });
    if (!found) return NextResponse.json({ error: "Membership not found" }, { status: 404 });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[property-memberships] PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/property-memberships?userId=..&propertyId=..
 * Soft removal identical to web POST /api/users/remove-membership (is_active=false + audit log);
 * the row is never hard-deleted.
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const userId = searchParams.get("userId");
    const propertyId = searchParams.get("propertyId");

    if (!userId || !propertyId) {
      return NextResponse.json({ error: "userId and propertyId are required" }, { status: 400 });
    }

    const scope = await checkPropertyUserManager(auth.user.id, propertyId);
    if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });

    const { found } = await removePropertyMembership({ userId, propertyId, actorId: auth.user.id });
    if (!found) return NextResponse.json({ error: "Membership not found" }, { status: 404 });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[property-memberships] DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
