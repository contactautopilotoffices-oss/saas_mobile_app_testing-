import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";

/**
 * POST /api/tickets/[id]/resume-work
 *
 * Web: PATCH /api/tickets/[id] with action 'resume_work' (saas_one app/api/tickets/[id]/route.ts,
 * case 'resume_work'). Same rules and writes:
 *   - only the person the ticket is assigned to (400 otherwise, as web)
 *   - work_paused = false, work_paused_at = null, work_pause_reason = null, status 'in_progress'
 *   - 'work_resumed' activity row (old_value = the pause reason, new_value = 'in_progress')
 * Like web, work_paused_by is left as it was.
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

    const admin = createAdminClient();
    const { data: ticket, error: ticketError } = await admin
      .from("tickets")
      .select("id, property_id, assigned_to, status, work_pause_reason")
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
      return NextResponse.json({ error: "You must be assigned to this ticket to resume work" }, { status: 400 });
    }

    const now = new Date().toISOString();
    const { data: updated, error: updateError } = await admin
      .from("tickets")
      .update({
        work_paused: false,
        work_paused_at: null,
        work_pause_reason: null,
        status: "in_progress",
        updated_at: now,
      })
      .eq("id", ticketId)
      .select()
      .single();

    if (updateError) {
      console.error("[tickets/[id]/resume-work] update error:", updateError);
      return NextResponse.json({ error: "Failed to update ticket" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: "work_resumed",
      old_value: ticket.work_pause_reason,
      new_value: "in_progress",
    });

    await deleteCache(`dashboard:${ticket.property_id}:${userId}`);

    return NextResponse.json({ success: true, ticket: updated });
  } catch (error) {
    console.error("[tickets/[id]/resume-work] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
