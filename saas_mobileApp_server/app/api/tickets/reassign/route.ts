import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";
import { processIntelligentAssignment } from "@/lib/ticketing/assignment";
import { getPropertyOrgId, isTicketStaff, loadTicketCaller } from "@/lib/ticketing/staffAccess";

/**
 * POST /api/tickets/reassign
 * Mirrors web POST /api/tickets/reassign (used by the web ticket detail "Reassign" modal).
 * Body: { ticketId, newAssigneeId: string | null, forceAssign?: boolean }
 * - newAssigneeId set  → assigned_to/assigned_at, status 'assigned'
 * - newAssigneeId null → unassign, then auto-assign to another resolver
 * Notifies the new assignee (push + in-app); WhatsApp/email go via the tickets outbox trigger.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { ticketId, newAssigneeId, forceAssign } = body;
    if (!ticketId) return NextResponse.json({ error: "ticketId is required" }, { status: 400 });

    const admin = createAdminClient();
    const { data: ticket, error: ticketError } = await admin
      .from("tickets")
      .select("id, title, description, status, skill_group_id, skill_group_code, property_id, assigned_to")
      .eq("id", ticketId)
      .single();
    if (ticketError || !ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

    // Same rule as web (PR #191): reassigning is staff work, and the ticket can only go to an
    // active member of its property or organisation who is not a tenant or client.
    // The staff test (master admin / internal member of the property or its organisation) is
    // also the access gate here, so org-only staff are allowed as on web.
    const orgId = await getPropertyOrgId(ticket.property_id);
    const caller = await loadTicketCaller(auth.user.id);
    if (!isTicketStaff(caller, ticket.property_id, orgId)) {
      return NextResponse.json({ error: "Only staff can reassign a ticket" }, { status: 403 });
    }
    if (newAssigneeId) {
      const [{ data: pm }, { data: om }] = await Promise.all([
        admin.from("property_memberships").select("role, is_active").eq("user_id", newAssigneeId).eq("property_id", ticket.property_id),
        orgId
          ? admin.from("organization_memberships").select("role, is_active").eq("user_id", newAssigneeId).eq("organization_id", orgId)
          : Promise.resolve({ data: [] as { role: string; is_active: boolean | null }[] }),
      ]);
      const active = [...((pm as any[]) || []), ...((om as any[]) || [])].filter((m) => m.is_active !== false);
      if (!active.length) {
        return NextResponse.json({ error: "The new assignee is not an active member of this property" }, { status: 400 });
      }
      if (active.every((m) => ["tenant", "client"].includes(String(m.role || "").toLowerCase().trim()))) {
        return NextResponse.json({ error: "A ticket cannot be assigned to a tenant or client" }, { status: 400 });
      }
    }

    // Skill match warning (unless forced), same as web
    let skillMismatchWarning: string | null = null;
    if (newAssigneeId && !forceAssign && ticket.skill_group_id) {
      const { data: resolverStats } = await admin
        .from("resolver_stats")
        .select("skill_group_id")
        .eq("user_id", newAssigneeId)
        .eq("property_id", ticket.property_id);
      const hasMatchingSkill = resolverStats?.some((rs: any) => rs.skill_group_id === ticket.skill_group_id);
      if (!hasMatchingSkill) skillMismatchWarning = "Assignee may not have the required skill for this ticket";
    }

    const now = new Date().toISOString();
    const updateData: Record<string, any> = { updated_at: now };
    if (newAssigneeId === null) {
      updateData.assigned_to = null;
      updateData.assigned_at = null;
    } else {
      updateData.assigned_to = newAssigneeId;
      updateData.assigned_at = now;
      updateData.status = "assigned";
      // Reassigning a finished ticket reopens it: clear resolution like web PATCH does
      // when a ticket moves back to an incomplete status.
      if (["resolved", "closed", "pending_validation"].includes(ticket.status)) {
        updateData.resolved_at = null;
        updateData.validation_status = null;
        updateData.validated_at = null;
        updateData.validated_by = null;
        updateData.total_paused_minutes = 0;
      }
    }

    const { data, error } = await admin
      .from("tickets")
      .update(updateData)
      .eq("id", ticketId)
      .select("id, status, assigned_to, assigned_at, resolved_at, updated_at")
      .single();
    if (error || !data) {
      console.error("[tickets/reassign] update error:", error);
      return NextResponse.json({ error: "Failed to reassign ticket" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: auth.user.id,
      action: "reassigned",
      old_value: ticket.assigned_to,
      new_value: newAssigneeId,
    });

    if (newAssigneeId === null) {
      try {
        await processIntelligentAssignment(
          admin,
          [{ id: ticketId, property_id: ticket.property_id, skill_group_code: ticket.skill_group_code, title: ticket.title, description: ticket.description }],
          ticket.property_id,
        );
        const { data: reAssigned } = await admin
          .from("tickets")
          .select("status, assigned_to, assigned_at")
          .eq("id", ticketId)
          .single();
        if (reAssigned) Object.assign(data, reAssigned);
      } catch (assignErr) {
        console.error("[tickets/reassign] auto-assign failed:", assignErr);
      }
    }

    // Ticket push/in-app now come from the DB outbox (web b762d246; Settings -> Notifications -> Tickets matrix), not from this route.
    await deleteCache(`dashboard:${ticket.property_id}:${auth.user.id}`);

    return NextResponse.json({ success: true, ticket: data, warning: skillMismatchWarning });
  } catch (error) {
    console.error("[tickets/reassign] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
