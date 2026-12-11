import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { pauseTicketSLA, checkAndResumeTicketSLA } from "@/lib/ticketing/slaPauseService";

/**
 * POST /api/tickets/[id]/tag-vendor — mirrors web: tag (or edit) a request for Procurement
 * to arrange an external vendor. Body: { note, assignedProcurementUserId? }.
 * The procurement email goes out via trg_tickets_vendor_procurement_outbox → event_outbox,
 * so it is not sent from here.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: ticketId } = await context.params;
    const { note, assignedProcurementUserId } = await request.json();
    if (!note || typeof note !== "string" || !note.trim()) {
      return NextResponse.json({ error: "Vendor requirement note is required" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from("tickets")
      .select("id, property_id, needs_vendor_procurement, vendor_procurement_status")
      .eq("id", ticketId)
      .maybeSingle();
    if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

    // Web relies on RLS; the admin client needs an explicit property check
    const access = await getPropertyAccess(auth.user.id, ticket.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const isEdit = Boolean(ticket.needs_vendor_procurement);
    const updatePayload: Record<string, any> = {
      needs_vendor_procurement: true,
      vendor_procurement_status: ticket.vendor_procurement_status === "vendor_arranged" ? "vendor_arranged" : "vendor_requested",
      vendor_procurement_note: note.trim(),
      vendor_tagged_at: new Date().toISOString(),
      vendor_tagged_by: auth.user.id,
      assigned_procurement_user_id: assignedProcurementUserId || null,
    };

    let { error: updateError } = await admin.from("tickets").update(updatePayload).eq("id", ticketId);
    if (updateError && (updateError.code === "PGRST204" || updateError.message?.includes("assigned_procurement_user_id"))) {
      delete updatePayload.assigned_procurement_user_id;
      ({ error: updateError } = await admin.from("tickets").update(updatePayload).eq("id", ticketId));
    }
    if (updateError) {
      console.error("[tickets/[id]/tag-vendor] update error:", updateError);
      return NextResponse.json({ error: "Failed to update ticket" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: auth.user.id,
      action: isEdit ? "vendor_procurement_updated" : "vendor_procurement_tagged",
      notes: isEdit ? `Updated vendor request note: "${note.trim()}"` : `Tagged Procurement for vendor: "${note.trim()}"`,
    });

    // Web 1758ab41 (saas_one app/api/tickets/[id]/tag-vendor/route.ts): pause SLA while waiting for vendor procurement
    await pauseTicketSLA(admin, ticketId, `Vendor Tagged: ${note.trim().slice(0, 50) || "Procurement Needed"}`, auth.user.id);

    return NextResponse.json({
      success: true,
      message: isEdit ? "Vendor request updated successfully." : "Procurement tagged for vendor arrangement successfully.",
    });
  } catch (error) {
    console.error("[tickets/[id]/tag-vendor] POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** DELETE /api/tickets/[id]/tag-vendor — mirrors web: cancel/remove the vendor procurement tag. */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: ticketId } = await context.params;

    const admin = createAdminClient();
    const { data: ticket } = await admin.from("tickets").select("id, property_id").eq("id", ticketId).maybeSingle();
    if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    const access = await getPropertyAccess(auth.user.id, ticket.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { error: updateError } = await admin
      .from("tickets")
      .update({
        needs_vendor_procurement: false,
        vendor_procurement_status: "none",
        vendor_procurement_note: null,
        vendor_arranged_details: null,
        vendor_tagged_at: null,
        vendor_tagged_by: null,
        vendor_arranged_at: null,
        vendor_arranged_by: null,
      })
      .eq("id", ticketId);
    if (updateError) {
      console.error("[tickets/[id]/tag-vendor] DELETE error:", updateError);
      return NextResponse.json({ error: "Failed to remove vendor tag" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: auth.user.id,
      action: "vendor_procurement_removed",
      notes: "Cancelled/removed vendor procurement request",
    });

    // Web 1758ab41 (saas_one app/api/tickets/[id]/tag-vendor/route.ts DELETE): resume SLA if no other blockers (e.g. materials)
    await checkAndResumeTicketSLA(admin, ticketId, auth.user.id);

    return NextResponse.json({ success: true, message: "Vendor procurement tag removed successfully." });
  } catch (error) {
    console.error("[tickets/[id]/tag-vendor] DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
