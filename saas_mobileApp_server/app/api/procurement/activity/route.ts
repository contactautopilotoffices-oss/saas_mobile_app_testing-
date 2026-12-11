import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = request.nextUrl.searchParams;
    const propertyId = searchParams.get("propertyId");
    const limit = Math.min(parseInt(searchParams.get("limit") || "20", 10), 100);

    if (!propertyId || propertyId === 'undefined' || propertyId === 'null') {
      return NextResponse.json({ error: 'propertyId is required' }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // Ticket is reached through the material request, as on web (procurement_activity_log has
    // no ticket relation of its own). The property filter is on the embed's alias.
    const run = (withUserFk: boolean) =>
      admin
        .from("procurement_activity_log")
        .select(
          `
          *,
          ${withUserFk ? "user:users!procurement_activity_log_user_id_fkey(full_name, email)," : ""}
          material_request:material_requests!inner(id, property_id, ticket_id, ticket:tickets(ticket_number, title), property:properties(name))
          `
        )
        .eq("material_request.property_id", propertyId)
        .neq("action", "deleted")
        .order("created_at", { ascending: false })
        .limit(limit);

    let { data, error } = await run(true);
    if (error) {
      // Fallback for foreign key name issues, like web.
      console.error("[saas-mobile-server] procurement activity GET error (retrying without user):", error);
      ({ data, error } = await run(false));
    }

    if (error) {
      console.error("[saas-mobile-server] procurement activity GET error:", error);
      return NextResponse.json({ error: "Failed to fetch activity log" }, { status: 500 });
    }

    return NextResponse.json({ activities: data ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] procurement activity GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
