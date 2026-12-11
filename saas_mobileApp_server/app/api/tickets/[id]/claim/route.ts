import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";

/**
 * Property roles web treats as "staff" on the ticket detail page
 * (determineUserRole: mst/staff/technician/fe/se/bms_operator/security/concierge,
 * with "mst" mapped to its own role). Web shows Claim Request only for "staff".
 */
const STAFF_ROLES = ["staff", "technician", "fe", "se", "bms_operator", "security", "concierge"];

/**
 * POST /api/tickets/[id]/claim
 *
 * Web "Claim Request" (app/tickets/[ticketId]/page.tsx handleClaim). Web runs its
 * checks in the browser and then PATCHes { assigned_to: self }; here the same checks
 * run on the server before the same write:
 *   1. the caller is staff at the ticket's property (web shows the button to staff only)
 *   2. the ticket is open or waitlist and unassigned
 *   3. the ticket's skill group is not manual / vendor-coordinated (is_manual_assign)
 *   4. the caller has an available resolver_stats row for that skill group at this property
 * Then: assigned_to = self, assigned_at, status 'assigned', SLA clock started from
 * sla_hours (default 24), 'assigned' activity row (notifications via the DB outbox, web b762d246) —
 * exactly the web PATCH assigned_to branch.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const { id: ticketId } = await context.params;
    if (!ticketId) return NextResponse.json({ error: "Missing ticket id" }, { status: 400 });

    const admin = createAdminClient();
    const { data: ticket, error: fetchError } = await admin
      .from("tickets")
      .select("id, property_id, status, assigned_to, skill_group_id, sla_hours")
      .eq("id", ticketId)
      .maybeSingle();
    if (fetchError || !ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

    const access = await getPropertyAccess(userId, ticket.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    // 1. Staff at this property
    const { data: member } = await admin
      .from("property_memberships")
      .select("role")
      .eq("user_id", userId)
      .eq("property_id", ticket.property_id)
      .eq("is_active", true)
      .maybeSingle();
    if (!member || !STAFF_ROLES.includes(String(member.role ?? "").toLowerCase())) {
      return NextResponse.json({ error: "Only staff can claim requests." }, { status: 403 });
    }

    // 2. Open / waitlist and unassigned
    if (ticket.status !== "waitlist" && ticket.status !== "open") {
      return NextResponse.json({ error: "This request is not available for self-assignment." }, { status: 400 });
    }
    if (ticket.assigned_to) {
      return NextResponse.json({ error: "This request is already assigned." }, { status: 409 });
    }

    // 3. Not a manual / vendor skill group
    if (ticket.skill_group_id) {
      const { data: sg } = await admin
        .from("skill_groups")
        .select("is_manual_assign")
        .eq("id", ticket.skill_group_id)
        .maybeSingle();
      if (sg?.is_manual_assign) {
        return NextResponse.json({ error: "This request requires manual / vendor coordination." }, { status: 400 });
      }
    }

    // 4. Caller has the matching skill (web: no skill group id → no matching row → rejected)
    if (!ticket.skill_group_id) {
      return NextResponse.json({ error: "You are not assigned to this skill category." }, { status: 403 });
    }
    const { data: stats } = await admin
      .from("resolver_stats")
      .select("id")
      .eq("user_id", userId)
      .eq("property_id", ticket.property_id)
      .eq("is_available", true)
      .eq("skill_group_id", ticket.skill_group_id)
      .limit(1);
    if (!stats || stats.length === 0) {
      return NextResponse.json({ error: "You are not assigned to this skill category." }, { status: 403 });
    }

    // Same write as web PATCH { assigned_to } — guarded so two people cannot claim at once.
    const now = new Date().toISOString();
    const slaHours = ticket.sla_hours || 24;
    const updates = {
      assigned_to: userId,
      assigned_at: now,
      status: "assigned",
      sla_started: true,
      sla_deadline: new Date(Date.now() + slaHours * 60 * 60 * 1000).toISOString(),
      updated_at: now,
    };
    const { data: updated, error: updateError } = await admin
      .from("tickets")
      .update(updates)
      .eq("id", ticketId)
      .is("assigned_to", null)
      .in("status", ["open", "waitlist"])
      .select()
      .maybeSingle();
    if (updateError) {
      console.error("[saas-mobile-server] tickets/[id]/claim update error:", updateError);
      return NextResponse.json({ error: "Failed to claim request" }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json({ error: "This request was just taken by someone else." }, { status: 409 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: "assigned",
      new_value: userId,
    });

    await deleteCache(`dashboard:${ticket.property_id}:${userId}`);
    // Ticket push/in-app now come from the DB outbox (web b762d246; Settings -> Notifications -> Tickets matrix), not from this route.

    return NextResponse.json({ success: true, ticket: updated, message: "Request Claimed" });
  } catch (error) {
    console.error("[saas-mobile-server] tickets/[id]/claim error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
