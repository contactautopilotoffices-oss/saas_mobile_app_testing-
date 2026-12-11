import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";
import { processIntelligentAssignment } from "@/lib/ticketing/assignment";
import { getSnagIntakeAccess } from "@/app/api/snags/_lib/intake";

/**
 * POST /api/tickets/bulk-assign  body: { ticket_ids: string[], property_id }
 *
 * Port of web POST /api/tickets/bulk-assign (Snag Intake "Assign"): runs the
 * intelligent assignment engine (skill pool → checked-in first → @mention →
 * round-robin → any active MST/staff) over the given tickets. The engine sends the
 * assignee + team push / in-app notifications (WhatsApp / email via the tickets
 * outbox trigger). Returns { success, summary, results } like web, plus an
 * `assignees` id → name map for the app.
 *
 * Same as web: 'temp-' ids are ignored; when only temp ids were sent, the latest
 * open tickets of the property (as many as were sent) are assigned instead.
 *
 * Differences from web, on purpose: web only needs a signed-in user and RLS; this
 * server uses the admin client, so the caller needs the Snag Intake access (property
 * access + admin role) and only tickets of property_id are touched. At most 500 ids.
 */
const MAX_TICKETS = 500;

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    let body: any;
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    const ticketIds: unknown = body?.ticket_ids;
    const propertyId: unknown = body?.property_id;

    if (!Array.isArray(ticketIds) || ticketIds.length === 0) {
      return NextResponse.json({ error: "Missing or empty ticket_ids array" }, { status: 400 });
    }
    if (typeof propertyId !== "string" || !propertyId) {
      return NextResponse.json({ error: "Missing property_id" }, { status: 400 });
    }
    if (ticketIds.length > MAX_TICKETS) {
      return NextResponse.json({ error: `At most ${MAX_TICKETS} tickets per request` }, { status: 400 });
    }

    const access = await getSnagIntakeAccess(userId, propertyId);
    if (!access.allowed) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const admin = createAdminClient();
    const validTicketIds = ticketIds.filter((id): id is string => typeof id === "string" && !id.startsWith("temp-"));

    let ticketsToAssign: any[] = [];
    if (validTicketIds.length === 0) {
      const { data } = await admin
        .from("tickets")
        .select("id, property_id, skill_group_code")
        .eq("property_id", propertyId)
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(ticketIds.length);
      ticketsToAssign = data || [];
    } else {
      const { data } = await admin
        .from("tickets")
        .select("id, property_id, skill_group_code")
        .in("id", validTicketIds)
        .eq("property_id", propertyId);
      ticketsToAssign = data || [];
    }

    if (ticketsToAssign.length === 0) {
      return NextResponse.json({ error: "No tickets found for assignment" }, { status: 404 });
    }

    const result = await processIntelligentAssignment(admin, ticketsToAssign, propertyId);

    const assigneeIds = Array.from(
      new Set(result.results.map((r) => r.assignedTo).filter((id): id is string => !!id))
    );
    const assignees: Record<string, string> = {};
    if (assigneeIds.length > 0) {
      const { data: users } = await admin.from("users").select("id, full_name").in("id", assigneeIds);
      (users || []).forEach((u: any) => {
        assignees[u.id] = u.full_name || "Team member";
      });
    }

    await deleteCache(`dashboard:${propertyId}:${userId}`);

    return NextResponse.json({ success: true, ...result, assignees });
  } catch (error) {
    console.error("[tickets/bulk-assign] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
