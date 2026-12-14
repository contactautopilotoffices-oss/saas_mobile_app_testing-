import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";
import { isTicketStaff, loadTicketCaller, type TicketCaller } from "@/lib/ticketing/staffAccess";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id) return NextResponse.json({ error: "Missing ticket id" }, { status: 400 });

    const admin = createAdminClient();
    const { data: ticket, error } = await admin
      .from("tickets")
      .select("*, raised_by_user:raised_by(full_name), assigned_to_user:assigned_to(full_name), comments:ticket_comments(*)")
      .eq("id", id)
      .single();

    if (error || !ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    // Verify property access
    const access = await getPropertyAccess(auth.user.id, ticket.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    return NextResponse.json({ success: true, data: ticket });
  } catch (error) {
    console.error("[saas-mobile-server] tickets/[id] GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await request.json();

    if (!id) return NextResponse.json({ error: "Missing ticket id" }, { status: 400 });

    const admin = createAdminClient();
    const { data: ticket, error: fetchError } = await admin.from("tickets").select("*").eq("id", id).single();
    if (fetchError || !ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

    // Property access, or staff of the ticket's organisation (web lets org-only internal members in)
    const access = await getPropertyAccess(auth.user.id, ticket.property_id);
    let caller: TicketCaller | null = null;
    const getCaller = async () => (caller ??= await loadTicketCaller(auth.user!.id));
    if (!access.authorized && !isTicketStaff(await getCaller(), ticket.property_id, ticket.organization_id ?? null)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Same field handling as web PATCH /api/tickets/[id] (non-action branch). Workflow
    // actions (start work / complete / validate) have their own routes on this server.
    const { status, assigned_to, priority, resolution_notes, photo_before_url, photo_after_url, rating } = body;

    // Same rule as web PATCH (PR #191): status, assignee and priority are staff work — tenants,
    // clients and vendors cannot change them. Staff = master admin or an internal member of the
    // ticket's property or organisation. The assignee may still move their ticket to in_progress.
    // Notes, photos, rating and (creator's own) title/description stay open as on web.
    const changesStatus = status !== undefined && status !== ticket.status;
    const changesAssignee = assigned_to !== undefined && assigned_to !== ticket.assigned_to;
    const changesPriority = !!priority && priority !== ticket.priority;
    if (changesStatus || changesAssignee || changesPriority) {
      const isStaff = isTicketStaff(await getCaller(), ticket.property_id, ticket.organization_id ?? null);
      const assigneeStartsWork =
        ticket.assigned_to === auth.user.id && status === "in_progress" && !changesAssignee && !changesPriority;
      if (!isStaff && !assigneeStartsWork) {
        return NextResponse.json({ error: "Only staff can change a ticket's status, assignee or priority" }, { status: 403 });
      }
    }

    const now = new Date().toISOString();
    const updates: Record<string, any> = { updated_at: now };
    const activity: Record<string, any>[] = [];

    if (status && status !== ticket.status) {
      updates.status = status;
      if (status === "in_progress" && !ticket.work_started_at) updates.work_started_at = now;
      if ((status === "resolved" || status === "closed") && !ticket.resolved_at) updates.resolved_at = now;
      // Moving back to an incomplete state clears resolution / validation
      if (["open", "assigned", "in_progress", "waitlist"].includes(status)) {
        updates.resolved_at = null;
        updates.validation_status = null;
        updates.validated_at = null;
        updates.validated_by = null;
      }
      const isForceClose = status === "closed" && !["resolved", "closed"].includes(ticket.status);
      activity.push({
        ticket_id: id,
        user_id: auth.user.id,
        action: isForceClose ? "force_closed" : "status_change",
        old_value: ticket.status,
        new_value: status,
      });
    }

    // Admin assignment: starts the SLA clock like web
    if (assigned_to !== undefined && assigned_to !== ticket.assigned_to) {
      updates.assigned_to = assigned_to;
      updates.assigned_at = now;
      updates.status = "assigned";
      updates.sla_started = true;
      const slaHours = ticket.sla_hours || 24;
      updates.sla_deadline = new Date(Date.now() + slaHours * 60 * 60 * 1000).toISOString();
      activity.push({ ticket_id: id, user_id: auth.user.id, action: "assigned", new_value: assigned_to });
    }

    if (priority) updates.priority = priority;
    if (resolution_notes) updates.resolution_notes = resolution_notes;
    if (photo_before_url !== undefined) updates.photo_before_url = photo_before_url;
    if (photo_after_url !== undefined) updates.photo_after_url = photo_after_url;
    if (rating) updates.rating = rating;

    // Title/description: creator, property admin/MST/staff, or org super admin (same as web)
    const { title, description } = body;
    if (title || description) {
      // Web 2e8e4a51 (saas_one app/api/tickets/[id]/route.ts, 2026-12): ops_super_admin, org admins, owner and admin
      // can edit too. Same role lists as web's resolveCaller check.
      let canEditContent = ticket.raised_by === auth.user.id;
      if (!canEditContent) {
        const [{ data: propRows }, { data: orgRows }, { data: me }] = await Promise.all([
          admin.from("property_memberships").select("role").eq("user_id", auth.user.id).eq("property_id", ticket.property_id).eq("is_active", true),
          ticket.organization_id
            ? admin.from("organization_memberships").select("role, is_active").eq("user_id", auth.user.id).eq("organization_id", ticket.organization_id)
            : Promise.resolve({ data: [] as Array<{ role: string; is_active: boolean | null }> }),
          admin.from("users").select("is_master_admin").eq("id", auth.user.id).maybeSingle(),
        ]);
        const norm = (r: unknown) => String(r || "").toLowerCase().trim();
        const propRoles = (propRows || []).map((m: { role: string }) => norm(m.role));
        const orgRoles = (orgRows || []).filter((m: { is_active: boolean | null }) => m.is_active !== false).map((m: { role: string }) => norm(m.role));
        const PROP_EDIT = ["property_admin", "ops_super_admin", "org_admin", "org_super_admin", "master_admin", "owner", "admin", "mst", "staff"];
        const ORG_EDIT = ["org_super_admin", "ops_super_admin", "org_admin", "super_admin", "master_admin", "owner", "admin", "tech"];
        canEditContent = !!(me as { is_master_admin?: boolean } | null)?.is_master_admin
          || propRoles.some((r) => PROP_EDIT.includes(r))
          || orgRoles.some((r) => ORG_EDIT.includes(r));
      }
      if (!canEditContent) {
        return NextResponse.json({ error: "You do not have permission to edit the ticket content" }, { status: 403 });
      }
      if (title) updates.title = title;
      if (description) updates.description = description;
      activity.push({
        ticket_id: id,
        user_id: auth.user.id,
        action: "ticket_edited",
        old_value: "Content updated",
        new_value: title || ticket.title,
      });
    }

    const { data, error } = await admin.from("tickets").update(updates).eq("id", id).select().single();
    if (error) {
      console.error("[saas-mobile-server] tickets/[id] PATCH update error:", error);
      return NextResponse.json({ error: "Failed to update ticket" }, { status: 500 });
    }
    if (activity.length > 0) await admin.from("ticket_activity_log").insert(activity);

    // Invalidate dashboard cache for this property
    await deleteCache(`dashboard:${ticket.property_id}:${auth.user.id}`);

    // Ticket push/in-app now come from the DB outbox (web b762d246; Settings -> Notifications -> Tickets matrix), not from this route.

    return NextResponse.json({ success: true, ticket: data, data });
  } catch (error) {
    console.error("[saas-mobile-server] tickets/[id] PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id) return NextResponse.json({ error: "Missing ticket id" }, { status: 400 });

    const admin = createAdminClient();
    const { data: ticket, error: fetchError } = await admin
      .from("tickets")
      .select("property_id, organization_id, raised_by")
      .eq("id", id)
      .single();
    if (fetchError || !ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

    // Same rule as web DELETE /api/tickets/[id] (no separate property-access precheck: the role checks below
    // are the gate, so org-level members can delete too — parity audit 2026-11-22): master admin, the creator, or an
    // admin/manager/staff/MST role at the ticket's property or organization
    const DELETE_ROLES = ["property_admin", "org_admin", "org_super_admin", "admin", "manager", "manager_executive", "super_admin", "staff", "mst"];
    const { data: profile } = await admin.from("users").select("is_master_admin").eq("id", auth.user.id).maybeSingle();
    let canDelete = profile?.is_master_admin === true || ticket.raised_by === auth.user.id;
    if (!canDelete && ticket.property_id) {
      const { data: pms } = await admin
        .from("property_memberships")
        .select("role")
        .eq("user_id", auth.user.id)
        .eq("property_id", ticket.property_id);
      canDelete = (pms ?? []).some((m: any) => DELETE_ROLES.includes(String(m.role).toLowerCase()));
    }
    if (!canDelete && ticket.organization_id) {
      const { data: oms } = await admin
        .from("organization_memberships")
        .select("role, is_active")
        .eq("user_id", auth.user.id)
        .eq("organization_id", ticket.organization_id);
      // Web (owner 2026-11-03): the org-level Tech team may delete too (org membership only).
      canDelete = (oms ?? []).some(
        (m: any) => DELETE_ROLES.includes(String(m.role).toLowerCase()) || (String(m.role ?? "").toLowerCase().trim() === "tech" && m.is_active !== false),
      );
    }
    if (!canDelete) {
      return NextResponse.json({ error: "You do not have permission to delete this ticket" }, { status: 403 });
    }

    // Like web: remove the ticket's notifications first (FK), clearing their deliveries if needed
    const { error: notifDeleteError } = await admin.from("notifications").delete().eq("ticket_id", id);
    if (notifDeleteError && notifDeleteError.code === "23503") {
      const { data: notifIds } = await admin.from("notifications").select("id").eq("ticket_id", id);
      if (notifIds && notifIds.length > 0) {
        await admin.from("notification_delivery").delete().in("notification_id", notifIds.map((n: any) => n.id));
        await admin.from("notifications").delete().eq("ticket_id", id);
      }
    }

    const { data, error } = await admin.from("tickets").delete().eq("id", id).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // Invalidate dashboard cache
    await deleteCache(`dashboard:${ticket.property_id}:${auth.user.id}`);

    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("[saas-mobile-server] tickets/[id] DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
