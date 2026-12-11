import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";

/**
 * POST /api/tickets/[id]/pause-work
 * Body: { reason } (also accepts web's field name `work_pause_reason`)
 *
 * Web: PATCH /api/tickets/[id] with action 'pause_work' (saas_one app/api/tickets/[id]/route.ts,
 * case 'pause_work'). Same rules and writes:
 *   - only the person the ticket is assigned to (400 otherwise, as web)
 *   - a reason is required
 *   - work_paused = true, work_paused_at, work_pause_reason, work_paused_by, status 'paused'
 *   - 'work_paused' activity row with the reason
 * Web's pause_work does not touch the SLA fields (that is the separate admin pause-sla route).
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const { id: ticketId } = await context.params;
    if (!ticketId) {
      return NextResponse.json({ error: "Ticket id is required" }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const rawReason = body?.reason ?? body?.work_pause_reason;
    const reason = typeof rawReason === "string" ? rawReason.trim() : "";

    const admin = createAdminClient();
    const { data: ticket, error: ticketError } = await admin
      .from("tickets")
      .select("id, property_id, assigned_to, status")
      .eq("id", ticketId)
      .maybeSingle();

    if (ticketError || !ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const access = await getPropertyAccess(userId, ticket.property_id);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (ticket.assigned_to !== userId) {
      return NextResponse.json({ error: "You must be assigned to this ticket to pause work" }, { status: 400 });
    }
    if (!reason) {
      return NextResponse.json({ error: "Pause reason is required" }, { status: 400 });
    }

    const now = new Date().toISOString();
    const { data: updated, error: updateError } = await admin
      .from("tickets")
      .update({
        work_paused: true,
        work_paused_at: now,
        work_pause_reason: reason,
        work_paused_by: userId,
        status: "paused",
        updated_at: now,
      })
      .eq("id", ticketId)
      .select()
      .single();

    if (updateError) {
      console.error("[tickets/[id]/pause-work] update error:", updateError);
      return NextResponse.json({ error: "Failed to update ticket" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: "work_paused",
      new_value: reason,
    });

    await deleteCache(`dashboard:${ticket.property_id}:${userId}`);

    return NextResponse.json({ success: true, ticket: updated });
  } catch (error) {
    console.error("[tickets/[id]/pause-work] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
