import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageMeetingRoomCredits } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/meeting-room-credits/tenants?propertyId=
 * Active tenants of a property, for the admin "Tenant Credits" list.
 * Same data as saas_one GET /api/properties/[propertyId]/tenants (used by web AdminCreditsPanel),
 * gated by the credit-admin check (property_admin / staff / org_admin, or org_super_admin / org_admin of the org).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId required" }, { status: 400 });
    }

    if (!(await canManageMeetingRoomCredits(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("property_memberships")
      .select("user_id, users!user_id(id, full_name, email, user_photo_url)")
      .eq("property_id", propertyId)
      .eq("role", "tenant")
      .eq("is_active", true);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const tenants = (data ?? []).map((m: any) => m.users).filter(Boolean);
    return NextResponse.json({ tenants });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-room-credits/tenants GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
