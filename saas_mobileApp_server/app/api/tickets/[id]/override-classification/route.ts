import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPropertyOrgId, isTicketStaff, loadTicketCaller } from "@/lib/ticketing/staffAccess";

/**
 * PATCH /api/tickets/[id]/override-classification
 * Body: { category_id, skill_group_id?, reason? }
 *
 * Mirrors web saas_one app/api/tickets/[id]/override-classification/route.ts:
 *   - category_id required
 *   - writes category_id, skill_group_id (or null), classification_source 'manual',
 *     confidence_score 100, is_vague false
 *   - 'classification_override' activity row (old category_id → new category_id)
 * `reason` is accepted but, as on web, not stored.
 *
 * Who: web relies on tickets UPDATE RLS (property staff/admins, org admins, master admin) and only
 * shows the action in the admin consoles; here that is the staff test (web canUseProperty).
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id: ticketId } = await context.params;

    const body = await request.json().catch(() => ({}));
    const { category_id, skill_group_id } = body ?? {};

    if (!category_id) {
      return NextResponse.json({ error: "category_id is required" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from("tickets")
      .select("category_id, skill_group_id, confidence_score, property_id, organization_id")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const orgId: string | null = ticket.organization_id ?? (await getPropertyOrgId(ticket.property_id));
    const caller = await loadTicketCaller(userId);
    if (!isTicketStaff(caller, ticket.property_id, orgId)) {
      return NextResponse.json({ error: "Only staff can override a ticket's classification" }, { status: 403 });
    }

    const { data: updated, error } = await admin
      .from("tickets")
      .update({
        category_id,
        skill_group_id: skill_group_id || null,
        classification_source: "manual",
        confidence_score: 100, // Manual = 100% confidence
        is_vague: false,
        updated_at: new Date().toISOString(),
      })
      .eq("id", ticketId)
      .select(`*, category:issue_categories(id, code, name)`)
      .single();

    if (error) {
      console.error("[tickets/[id]/override-classification] update error:", error);
      return NextResponse.json({ error: "Failed to override classification" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: "classification_override",
      old_value: ticket.category_id,
      new_value: category_id,
    });

    return NextResponse.json({
      success: true,
      ticket: updated,
      message: "Classification overridden successfully",
    });
  } catch (error) {
    console.error("Override classification error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
