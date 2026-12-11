import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAnonClient } from "@/lib/supabase/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";
import { getSnagIntakeAccess } from "@/app/api/snags/_lib/intake";

/**
 * PATCH /api/tickets/[id]/override  body: { skill_group_id? , skill_group_code? }
 *
 * Port of web PATCH /api/tickets/[id]/override (Snag Intake: move a ticket to another
 * department). Same writes as web, made with the caller's token (RLS like web):
 *  - skill_group_id ← the new group, classification_override true, override_by / _at,
 *    original_skill_group_id ← the previous group
 *  - assignment reset: assigned_to / assigned_at null, status 'open'
 *  - ticket_activity_log row: action 'classification_override', old → new group id
 *
 * Differences from web, on purpose:
 *  - web only needs a signed-in user; here the caller needs the Snag Intake access
 *    (property access + admin role) for the ticket's property.
 *  - skill_group_code is updated with the new group too, so the bulk-assign that
 *    follows routes the ticket to the new department's pool (web leaves the stale code,
 *    and the assignment engine reads skill_group_code).
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id: ticketId } = await params;

    let body: any;
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    const skillGroupIdIn = typeof body?.skill_group_id === "string" ? body.skill_group_id : null;
    const skillGroupCodeIn = typeof body?.skill_group_code === "string" ? body.skill_group_code : null;
    if (!skillGroupIdIn && !skillGroupCodeIn) {
      return NextResponse.json({ error: "Missing skill_group_id or skill_group_code" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: currentTicket } = await admin
      .from("tickets")
      .select("id, property_id, skill_group_id")
      .eq("id", ticketId)
      .maybeSingle();
    if (!currentTicket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const access = await getSnagIntakeAccess(userId, currentTicket.property_id);
    if (!access.allowed) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    // Resolve the target group (by code like web; an id is checked to exist)
    let skillGroup: { id: string; code: string } | null = null;
    if (skillGroupIdIn) {
      const { data } = await admin.from("skill_groups").select("id, code").eq("id", skillGroupIdIn).maybeSingle();
      skillGroup = data;
    } else {
      const { data } = await admin
        .from("skill_groups")
        .select("id, code")
        .eq("code", skillGroupCodeIn)
        .limit(1)
        .maybeSingle();
      skillGroup = data;
    }
    if (!skillGroup) {
      return NextResponse.json(
        { error: skillGroupIdIn ? "Invalid skill_group_id" : "Invalid skill_group_code" },
        { status: 400 }
      );
    }

    const supabase = createAnonClient(auth.token);
    const { data: updatedTicket, error: updateError } = await supabase
      .from("tickets")
      .update({
        skill_group_id: skillGroup.id,
        skill_group_code: skillGroup.code,
        classification_override: true,
        override_by: userId,
        override_at: new Date().toISOString(),
        original_skill_group_id: currentTicket.skill_group_id,
        assigned_to: null,
        assigned_at: null,
        status: "open",
      })
      .eq("id", ticketId)
      .select("id, ticket_number, title, status, priority, skill_group_id, skill_group_code, assigned_to, skill_group:skill_groups(id, code, name)")
      .single();

    if (updateError || !updatedTicket) {
      console.error("[tickets/override] update error:", updateError);
      return NextResponse.json({ error: "Failed to override classification" }, { status: 500 });
    }

    const { error: logError } = await supabase.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: "classification_override",
      old_value: currentTicket.skill_group_id,
      new_value: skillGroup.id,
    });
    if (logError) console.error("[tickets/override] activity log error:", logError);

    await deleteCache(`dashboard:${currentTicket.property_id}:${userId}`);

    return NextResponse.json({ success: true, ticket: updatedTicket });
  } catch (error) {
    console.error("[tickets/override] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
