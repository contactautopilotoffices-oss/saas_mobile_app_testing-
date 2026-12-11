import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";

/**
 * POST /api/tickets/batch-assign
 * Body: { assignments: [{ ticket_id, assigned_to: string | null }] }
 *
 * Port of web POST /api/tickets/batch-assign (Flow Map drag-to-assign). Per ticket,
 * same writes as web:
 *  - assigned_to set  → status 'assigned', assigned_at now, skill_group_id (and
 *    skill_group_code) taken from the assignee's resolver_stats row
 *  - assigned_to null → back to the waitlist: status 'open', assigned_to/assigned_at null
 *  - one ticket_activity_log row each: action 'assigned' | 'unassigned',
 *    new_value = assignee id or 'waitlist'
 *  - notifications: sent by the DB outbox trigger (web b762d246), not here
 *  - a ticket that fails is skipped; the response reports updated_count
 *
 * Checks web gets from RLS, made explicit because this server uses the admin client:
 *  - the caller must have access to each ticket's property and must not be a
 *    requester role (tenant/super_tenant/client/guest), who see the map read-only
 *  - the assignee must be an active member of that property
 */

const REQUESTER_ROLES = ["tenant", "super_tenant", "client", "guest"];
// Same exclusions as POST /api/tickets/[id]/assign.
const NON_ASSIGNABLE_ROLES = [...REQUESTER_ROLES, "procurement", "procurement_user", "procurement_admin"];

const MAX_ASSIGNMENTS = 100;

type Assignment = { ticket_id?: unknown; assigned_to?: unknown };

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
      return NextResponse.json({ error: "Invalid assignments data" }, { status: 400 });
    }
    const assignments: Assignment[] = body?.assignments;
    if (!Array.isArray(assignments) || assignments.length === 0) {
      return NextResponse.json({ error: "Invalid assignments data" }, { status: 400 });
    }
    if (assignments.length > MAX_ASSIGNMENTS) {
      return NextResponse.json({ error: `At most ${MAX_ASSIGNMENTS} assignments per request` }, { status: 400 });
    }

    const admin = createAdminClient();
    const now = new Date().toISOString();
    const results: any[] = [];
    const failures: { ticket_id: string; error: string }[] = [];
    const auditLogs: Record<string, unknown>[] = [];
    const touchedProperties = new Set<string>();
    const canAssignByProperty = new Map<string, boolean>();

    for (const assignment of assignments) {
      const ticketId = typeof assignment?.ticket_id === "string" ? assignment.ticket_id : null;
      const assignedTo =
        typeof assignment?.assigned_to === "string" && assignment.assigned_to ? assignment.assigned_to : null;
      if (!ticketId) {
        failures.push({ ticket_id: String(assignment?.ticket_id ?? ""), error: "ticket_id is required" });
        continue;
      }

      const { data: current, error: loadError } = await admin
        .from("tickets")
        .select("id, property_id")
        .eq("id", ticketId)
        .maybeSingle();
      if (loadError || !current) {
        failures.push({ ticket_id: ticketId, error: "Ticket not found" });
        continue;
      }

      // Caller may assign at this property?
      let canAssign = canAssignByProperty.get(current.property_id);
      if (canAssign === undefined) {
        const access = await getPropertyAccess(userId, current.property_id);
        const role = String(access.role ?? "").toLowerCase();
        canAssign = access.authorized && !REQUESTER_ROLES.includes(role);
        canAssignByProperty.set(current.property_id, canAssign);
      }
      if (!canAssign) {
        failures.push({ ticket_id: ticketId, error: "You do not have permission to assign this ticket" });
        continue;
      }

      // Assignee must be an active, assignable member of the ticket's property.
      if (assignedTo) {
        const { data: member } = await admin
          .from("property_memberships")
          .select("role")
          .eq("property_id", current.property_id)
          .eq("user_id", assignedTo)
          .eq("is_active", true)
          .maybeSingle();
        if (!member || NON_ASSIGNABLE_ROLES.includes(String(member.role ?? "").toLowerCase())) {
          failures.push({ ticket_id: ticketId, error: "Assignee is not a valid member of this property" });
          continue;
        }
      }

      // 1. Assignee's skill group from resolver_stats (web takes the first row; prefer
      //    this property's row when there is one, else fall back to web's lookup).
      let skillGroupId: string | null = null;
      if (assignedTo) {
        const { data: propStats } = await admin
          .from("resolver_stats")
          .select("skill_group_id")
          .eq("user_id", assignedTo)
          .eq("property_id", current.property_id)
          .limit(1)
          .maybeSingle();
        if (propStats?.skill_group_id) {
          skillGroupId = propStats.skill_group_id;
        } else {
          const { data: anyStats } = await admin
            .from("resolver_stats")
            .select("skill_group_id")
            .eq("user_id", assignedTo)
            .limit(1)
            .maybeSingle();
          if (anyStats?.skill_group_id) skillGroupId = anyStats.skill_group_id;
        }
      }

      // 2. Update ticket (same fields as web)
      const updates: Record<string, unknown> = {
        updated_at: now,
        assigned_to: assignedTo,
        status: assignedTo ? "assigned" : "open",
        assigned_at: assignedTo ? now : null,
      };
      if (skillGroupId) {
        updates.skill_group_id = skillGroupId;
        const { data: sg } = await admin.from("skill_groups").select("code").eq("id", skillGroupId).maybeSingle();
        if (sg) updates.skill_group_code = sg.code;
      }

      const { data: ticket, error: updateError } = await admin
        .from("tickets")
        .update(updates)
        .eq("id", ticketId)
        .select("id, ticket_number, title, status, assigned_to, assigned_at")
        .single();
      if (updateError || !ticket) {
        console.error(`[tickets/batch-assign] Failed to update ticket ${ticketId}:`, updateError);
        failures.push({ ticket_id: ticketId, error: "Failed to update ticket" });
        continue;
      }

      results.push(ticket);
      touchedProperties.add(current.property_id);

      // 3. Activity log row (same shape as web)
      auditLogs.push({
        ticket_id: ticketId,
        user_id: userId,
        action: assignedTo ? "assigned" : "unassigned",
        new_value: assignedTo || "waitlist",
      });

    }

    if (auditLogs.length > 0) {
      const { error: logError } = await admin.from("ticket_activity_log").insert(auditLogs);
      if (logError) console.error("[tickets/batch-assign] activity log error:", logError);
    }

    // 4. Ticket push/in-app now come from the DB outbox (web b762d246; Settings -> Notifications -> Tickets matrix), not from this route.

    for (const propertyId of touchedProperties) {
      await deleteCache(`dashboard:${propertyId}:${userId}`);
    }

    if (results.length === 0 && failures.length > 0) {
      const forbidden = failures.every((f) => f.error.startsWith("You do not have permission"));
      return NextResponse.json(
        { success: false, error: failures[0].error, failures, updated_count: 0 },
        { status: forbidden ? 403 : 400 }
      );
    }

    return NextResponse.json({
      success: true,
      updated_count: results.length,
      tickets: results,
      failures,
    });
  } catch (error) {
    console.error("[tickets/batch-assign] error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
