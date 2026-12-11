import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { sendPushNotification } from "@/lib/notificationService";
import { MONTH_NAMES, fileRevision, getRequisitionActor, isValidUuid, requisitionNotes, siteVendorQuotation } from "../../../_lib/requisitionApproval";

/**
 * PATCH /api/procurement/requisitions/[id]/approve — mirror of web.
 * Body { action: 'approve' | 'reject', remarks, file_revision? }. Only the designated approver
 * (an active org member) or a master admin / org super admin may decide; the row
 * must still be pending_approval and unchanged since it was read. When file_revision
 * (the comparison file revision the approver reviewed) is sent and procurement has
 * replaced the file since, the decision is refused with 409 (web PR #174).
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    const remarks = typeof body?.remarks === "string" ? body.remarks.trim() : "";
    // The file revision the approver was looking at; older clients send none.
    const reviewedRevision = body?.file_revision === undefined || body?.file_revision === null ? null : Number(body.file_revision);
    const approverId = auth.user.id;
    if (!isValidUuid(id) || !["approve", "reject"].includes(action)) {
      return NextResponse.json({ error: "Choose approve or reject for a single requisition." }, { status: 400 });
    }
    if (action === "reject" && !remarks) {
      return NextResponse.json({ error: "Enter the reason for rejection or revision." }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: existing, error: fetchErr } = await admin
      .from("property_monthly_requisitions")
      .select(`*, property:properties!property_id(id, name), uploader:users!uploaded_by(id, full_name, email, phone)`)
      .eq("id", id)
      .maybeSingle();
    if (fetchErr || !existing) return NextResponse.json({ error: "Requisition not found" }, { status: 404 });

    const existingNotesObj = requisitionNotes(existing);
    if (existing.status !== "pending_approval") {
      return NextResponse.json({ error: "This requisition is no longer awaiting approval. Refresh to see its current status." }, { status: 409 });
    }
    const currentRevision = fileRevision(existing);
    if (reviewedRevision !== null && reviewedRevision !== currentRevision) {
      return NextResponse.json({
        error: `The comparison file was updated (Rev ${currentRevision}). Please review the new file before deciding.`,
        file_revision: currentRevision,
      }, { status: 409 });
    }
    const revisionLabel = currentRevision > 1 ? ` · Rev ${currentRevision}` : "";

    const actor = await getRequisitionActor(admin, approverId, existing.organization_id);
    if (actor.deleted) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const approverName = actor.fullName || actor.email || auth.user.email || "Approver";

    const targetApproverId = existingNotesObj.approver_info?.id || existingNotesObj.approver_info?.approver_id;
    const isSuperAdmin = actor.isMasterAdmin || actor.orgRoles.includes("org_super_admin") || actor.orgRoles.includes("master_admin");
    const isDesignatedApprover = actor.orgRoles.length > 0 && Boolean(targetApproverId) && approverId === targetApproverId;
    if (!isSuperAdmin && !isDesignatedApprover) {
      return NextResponse.json({
        error: "Unauthorized: Only the selected approver or Org Super Admins can approve or reject this requisition.",
      }, { status: 403 });
    }

    const isApproval = action === "approve";
    const newStatus = isApproval ? "approved" : "rejected";
    const now = new Date().toISOString();

    const updatedApproverInfo = {
      ...(existingNotesObj.approver_info || {}),
      id: approverId,
      name: approverName || existingNotesObj.approver_info?.name || "Approver",
      status: newStatus,
      remarks: remarks || "",
      action_at: now,
    };

    const mergedNotes = JSON.stringify({
      ...existingNotesObj,
      vendor_quotation: siteVendorQuotation(existing),
      approver_info: updatedApproverInfo,
      status_history: [
        ...(Array.isArray(existingNotesObj.status_history) ? existingNotesObj.status_history : []),
        { status: newStatus, by_id: approverId, by_name: approverName || "Approver", remarks: remarks || "", revision: currentRevision, timestamp: now },
      ],
    });

    const { data: updatedRecord, error: updateError } = await admin
      .from("property_monthly_requisitions")
      .update({
        status: newStatus,
        notes: mergedNotes,
        acknowledged_by: isApproval ? approverId : existing.acknowledged_by,
        acknowledged_at: isApproval ? now : existing.acknowledged_at,
        updated_at: now,
      })
      .eq("id", id)
      .eq("status", "pending_approval")
      .eq("updated_at", existing.updated_at)
      .select(`*, property:properties!property_id(id, name), uploader:users!uploaded_by(id, full_name, email, phone)`)
      .maybeSingle();
    if (updateError) {
      return NextResponse.json({ error: "Failed to update approval status", details: updateError.message }, { status: 500 });
    }
    if (!updatedRecord) {
      return NextResponse.json({ error: "The requisition changed during review. Refresh before deciding." }, { status: 409 });
    }

    // Web emails + WhatsApps the requester; mobile sends push + in-app to the same person.
    if (existing.uploaded_by) {
      try {
        const propertyName = existing.property?.name || "Site Property";
        const monthName = MONTH_NAMES[(existing.requisition_month || 1) - 1];
        const totalAmount = siteVendorQuotation(existing)?.total_quoted_amount ?? existingNotesObj.total_estimated_amount ?? existing.total_estimated_amount ?? 0;
        await sendPushNotification({
          userId: existing.uploaded_by,
          propertyId: existing.property_id,
          organizationId: existing.organization_id,
          type: "requisition_status_updated",
          title: `Requisition ${isApproval ? "Approved" : "Rejected"}${revisionLabel}`,
          message: `${propertyName} (${monthName} ${existing.requisition_year}) — ₹${Number(totalAmount).toLocaleString("en-IN")} was ${newStatus} by ${approverName}.${remarks ? ` Remarks: ${remarks}` : ""}`,
          deepLink: `/property/${existing.property_id}/procurement`,
          priority: "NORMAL",
        });
      } catch (notifErr) {
        console.error("[Approval Notification Dispatch Error]:", notifErr);
      }
    }

    return NextResponse.json({ success: true, requisition: updatedRecord });
  } catch (err: any) {
    console.error("[saas-mobile-server] requisition approve error:", err);
    return NextResponse.json({ error: "Internal server error", details: err?.message }, { status: 500 });
  }
}
