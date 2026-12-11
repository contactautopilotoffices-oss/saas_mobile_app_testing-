import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkAndResumeTicketSLA } from "@/lib/ticketing/slaPauseService";
import { canManageOrganization, canManageProperty, getOrganizationRole, getPropertyRole } from "@/lib/authorization";

function isProcurementRole(role: string | null | undefined): boolean {
  const r = String(role || "").toLowerCase();
  return r.includes("procurement") || r === "purchase_manager" || r === "purchase_executive";
}

/**
 * POST /api/tickets/[id]/vendor-arranged — port of web: the Procurement team marks (or edits)
 * the vendor arrangement for a ticket tagged for an external vendor. Body: { details }.
 *
 * The requester email goes out via the DB trigger trg_ticket_vendor_procurement_outbox →
 * event_outbox (fires when the status becomes vendor_arranged or the details change), as on
 * web, so nothing is sent from here.
 *
 * Web only checks sign-in. Mobile also requires access to the ticket's property and a
 * procurement role (org or property) or property / org manager rights.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id: ticketId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const details = body?.details;

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from("tickets")
      .select("id, property_id, organization_id, vendor_procurement_status")
      .eq("id", ticketId)
      .maybeSingle();
    if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    if (!ticket.property_id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const access = await getPropertyAccess(userId, ticket.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const [canManageProp, canManageOrg, propRole, orgRole] = await Promise.all([
      canManageProperty(userId, ticket.property_id),
      ticket.organization_id ? canManageOrganization(userId, ticket.organization_id) : Promise.resolve(false),
      getPropertyRole(userId, ticket.property_id),
      ticket.organization_id ? getOrganizationRole(userId, ticket.organization_id) : Promise.resolve(null),
    ]);
    if (!canManageProp && !canManageOrg && !isProcurementRole(propRole) && !isProcurementRole(orgRole)) {
      return NextResponse.json({ error: "Only the Procurement team can mark a vendor as arranged" }, { status: 403 });
    }

    const isEdit = ticket.vendor_procurement_status === "vendor_arranged";
    const now = new Date().toISOString();
    const arrangedNote =
      details && typeof details === "string" && details.trim() ? details.trim() : "Vendor arranged by Procurement team.";

    const { error: updateError } = await admin
      .from("tickets")
      .update({
        vendor_procurement_status: "vendor_arranged",
        vendor_arranged_details: arrangedNote,
        vendor_arranged_at: now,
        vendor_arranged_by: userId,
      })
      .eq("id", ticketId);
    if (updateError) {
      console.error("[tickets/[id]/vendor-arranged] update error:", updateError);
      return NextResponse.json({ error: "Failed to update ticket" }, { status: 500 });
    }

    const { error: logError } = await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: isEdit ? "vendor_procurement_arranged_updated" : "vendor_procurement_arranged",
      notes: isEdit ? `Updated vendor details: "${arrangedNote}"` : `Vendor arranged by Procurement: "${arrangedNote}"`,
    });
    if (logError) console.error("[tickets/[id]/vendor-arranged] activity log error:", logError);

    // Web 1758ab41 (saas_one app/api/tickets/[id]/vendor-arranged/route.ts): resume SLA if no other blockers (e.g. materials)
    await checkAndResumeTicketSLA(admin, ticketId, userId);

    return NextResponse.json({
      success: true,
      message: isEdit
        ? "Vendor details updated successfully."
        : "Ticket status updated to Vendor Arranged and requester notified.",
    });
  } catch (err: any) {
    console.error("[tickets/[id]/vendor-arranged] Error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
