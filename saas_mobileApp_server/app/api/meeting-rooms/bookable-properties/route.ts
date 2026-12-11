import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCreditExemptBooker } from "../../meeting-room-bookings/_lib/bookingRules";

/**
 * GET /api/meeting-rooms/bookable-properties?orgId=
 * Port of saas_one: properties in the organization that have at least one active meeting room.
 * Only for HR and CRM users (credit-exempt org roles), who usually hold an org-level role and no
 * property membership.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = request.nextUrl.searchParams.get("orgId");
    if (!orgId || orgId === "undefined" || orgId === "null") {
      return NextResponse.json({ error: "Missing orgId" }, { status: 400 });
    }

    if (!(await isCreditExemptBooker(auth.user.id, orgId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: properties, error: propError } = await admin
      .from("properties")
      .select("id, name")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("name", { ascending: true });

    if (propError) {
      console.error("[saas-mobile-server] bookable-properties properties error:", propError);
      return NextResponse.json({ error: "Failed to fetch properties" }, { status: 500 });
    }

    const propertyIds = (properties ?? []).map((p: any) => p.id);
    if (propertyIds.length === 0) {
      return NextResponse.json({ properties: [] });
    }

    const { data: rooms, error: roomsError } = await admin
      .from("meeting_rooms")
      .select("property_id")
      .in("property_id", propertyIds)
      .eq("status", "active");

    if (roomsError) {
      console.error("[saas-mobile-server] bookable-properties rooms error:", roomsError);
      return NextResponse.json({ error: "Failed to fetch meeting rooms" }, { status: 500 });
    }

    const roomCount: Record<string, number> = {};
    (rooms ?? []).forEach((r: any) => {
      roomCount[r.property_id] = (roomCount[r.property_id] || 0) + 1;
    });

    const bookable = (properties ?? [])
      .filter((p: any) => roomCount[p.id])
      .map((p: any) => ({ id: p.id, name: p.name, room_count: roomCount[p.id] }));

    return NextResponse.json({ properties: bookable });
  } catch (error) {
    console.error("[saas-mobile-server] bookable-properties GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
