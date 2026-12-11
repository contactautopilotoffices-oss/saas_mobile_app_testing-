import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

// Roles that raise requests rather than service them (same list the web uses).
// They can view the board but not move cards.
const REQUESTER_ROLES = ["tenant", "super_tenant", "client", "guest"];

// Tickets still being worked. Web's /api/tickets/flow loads waitlist/open/assigned/
// in_progress; open/waitlist belong to web's waitlist lane, which the mobile board
// does not have, so they are left out. paused and pending_validation are included:
// they are active work (IN PROGRESS / VALIDATION stages) and must not drop off the board.
const ACTIVE_STATUSES = ["assigned", "in_progress", "paused", "pending_validation"];
// Finished tickets are only shown for the selected day, like web.
const DONE_STATUSES = ["resolved", "completed", "closed"];

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Today's date (YYYY-MM-DD) in IST. */
function todayInIst(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * GET /api/properties/[id]/flow-map?date=YYYY-MM-DD
 * Mirrors web GET /api/tickets/flow: active tickets plus tickets finished on the
 * selected date (updated_at within that day). The date defaults to today in IST and
 * the day boundaries are IST midnights.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: propertyId } = await context.params;
    if (!propertyId) {
      return NextResponse.json({ error: "Property id is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const dateParam = request.nextUrl.searchParams.get("date");
    if (dateParam && !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
    }
    const date = dateParam || todayInIst();
    const dayStart = new Date(`${date}T00:00:00+05:30`);
    if (Number.isNaN(dayStart.getTime())) {
      return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    }
    const dayStartIso = dayStart.toISOString();
    const dayEndIso = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000).toISOString();

    const admin = createAdminClient();

    const [{ data: property }, { data: feature }, ticketsResult] = await Promise.all([
      admin.from("properties").select("name").eq("id", propertyId).maybeSingle(),
      admin
        .from("property_features")
        .select("is_enabled")
        .eq("property_id", propertyId)
        .eq("feature_key", "ticket_validation")
        .maybeSingle(),
      admin
        .from("tickets")
        .select(`
          id,
          title,
          ticket_number,
          status,
          priority,
          internal,
          assigned_to,
          assigned_at,
          work_started_at,
          resolved_at,
          created_at,
          updated_at,
          photo_before_url,
          assignee:users!assigned_to(id, full_name, user_photo_url),
          creator:users!raised_by(id, full_name),
          ticket_escalation_logs(
            from_level,
            to_level,
            escalated_at,
            from_employee:users!from_employee_id(full_name, user_photo_url),
            to_employee:users!to_employee_id(full_name, user_photo_url)
          )
        `)
        .eq("property_id", propertyId)
        .or(
          `status.in.(${ACTIVE_STATUSES.join(",")}),` +
            `and(status.in.(${DONE_STATUSES.join(",")}),updated_at.gte.${dayStartIso},updated_at.lt.${dayEndIso})`
        )
        .order("updated_at", { ascending: false }),
    ]);

    const { data: tickets, error } = ticketsResult;
    if (error) {
      console.error("[properties/[id]/flow-map] error:", error);
      return NextResponse.json({ error: "Failed to fetch tickets" }, { status: 500 });
    }

    const viewerRole = String(access.role ?? "").toLowerCase();

    return NextResponse.json({
      success: true,
      data: {
        tickets: tickets ?? [],
        propertyName: property?.name ?? "Property",
        // No property_features row means validation is on (web default).
        validationEnabled: feature ? feature.is_enabled === true : true,
        date,
        viewerId: auth.user.id,
        viewerRole,
        canMove: !REQUESTER_ROLES.includes(viewerRole),
      },
    });
  } catch (error) {
    console.error("[properties/[id]/flow-map] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
