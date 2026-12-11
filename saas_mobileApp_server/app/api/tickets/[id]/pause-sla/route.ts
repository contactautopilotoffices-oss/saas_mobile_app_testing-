import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { pauseTicketSLA, resumeTicketSLA } from "@/lib/ticketing/slaPauseService";

/**
 * PATCH /api/tickets/[id]/pause-sla — pause or resume SLA for a ticket. Body: { pause: boolean, reason?: string }.
 * Web 1758ab41 (saas_one app/api/tickets/[id]/pause-sla/route.ts).
 *
 * Web uses the caller's RLS client; mobile uses the admin client, so it checks access to the ticket's property
 * explicitly (same pattern as tag-vendor).
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: ticketId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const { pause, reason } = body ?? {};

    const admin = createAdminClient();
    const { data: ticket } = await admin.from("tickets").select("id, property_id").eq("id", ticketId).maybeSingle();
    if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    const access = await getPropertyAccess(auth.user.id, ticket.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const result = pause
      ? await pauseTicketSLA(admin, ticketId, reason || "Paused by admin", auth.user.id)
      : await resumeTicketSLA(admin, ticketId, reason || "Resumed by admin", auth.user.id);

    if (!result.success) {
      return NextResponse.json({ error: "Failed to update SLA" }, { status: 500 });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("[tickets/[id]/pause-sla] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
