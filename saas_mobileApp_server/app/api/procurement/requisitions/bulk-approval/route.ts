import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { sendPushNotification } from "@/lib/notificationService";
import {
  APPROVER_ROLES,
  BULK_ELIGIBLE_FOR_APPROVAL,
  REQUISITION_BUCKET,
  approvalBatchSummary,
  getRequisitionActor,
  isRequisitionSubmitter,
  isValidUuid,
  prepareBulkApproval,
  requisitionNotes,
} from "../../_lib/requisitionApproval";

/**
 * POST /api/procurement/requisitions/bulk-approval — mirror of web (multipart:
 * organization_id, requisition_ids JSON, vendor_name, vendor_notes, target_approver_id,
 * quote_file). Same role gate, approver check, per-site estimate allocation,
 * optimistic-concurrency updates and REQUISITION_APPROVAL_BATCH_REQUESTED outbox row.
 *
 * Notifications: web emails the approver and enqueues the WhatsApp batch summary
 * itself. Mobile has neither service, so the approver gets a push + in-app summary,
 * and the outbox row is left 'pending' (instead of 'completed') for web's outbox
 * pipeline / sweeper to deliver the WhatsApp batch summary.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const admin = createAdminClient();
    const form = await request.formData();
    const organizationId = String(form.get("organization_id") || "");
    const targetApproverId = String(form.get("target_approver_id") || "");

    let requisitionIds: string[];
    try {
      const parsed = JSON.parse(String(form.get("requisition_ids") || "[]"));
      if (!Array.isArray(parsed) || !parsed.length || parsed.length > 500 || parsed.some((id) => !isValidUuid(id))) {
        throw new Error("Invalid selection");
      }
      requisitionIds = [...new Set<string>(parsed)];
    } catch {
      return NextResponse.json({ error: "Select valid requisitions (up to 500 per upload)." }, { status: 400 });
    }
    if (!isValidUuid(organizationId) || !isValidUuid(targetApproverId)) {
      return NextResponse.json({ error: "Select an organization and designated approver." }, { status: 400 });
    }

    const actor = await getRequisitionActor(admin, userId, organizationId);
    if (actor.deleted) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (!isRequisitionSubmitter(actor)) {
      return NextResponse.json({ error: "Procurement or administrator access is required." }, { status: 403 });
    }

    const { data: approverMembership, error: approverMembershipError } = await admin.from("organization_memberships")
      .select("role").eq("organization_id", organizationId).eq("user_id", targetApproverId).eq("is_active", true).maybeSingle();
    if (approverMembershipError) throw approverMembershipError;
    if (!approverMembership || !APPROVER_ROLES.includes(approverMembership.role)) {
      return NextResponse.json({ error: "Choose an active Org Super Admin or Ops Super Admin in this organization." }, { status: 400 });
    }
    const { data: approver, error: approverError } = await admin.from("users")
      .select("id,full_name,email,phone,deleted_at").eq("id", targetApproverId).maybeSingle();
    if (approverError) throw approverError;
    if (!approver || approver.deleted_at) return NextResponse.json({ error: "Approver is unavailable." }, { status: 400 });

    const { data: records, error: fetchError } = await admin.from("property_monthly_requisitions")
      .select("*,property:properties!property_id(id,name),uploader:users!uploaded_by(id,full_name,email,phone)")
      .eq("organization_id", organizationId).in("id", requisitionIds);
    if (fetchError) throw fetchError;
    // Sites already pending are changed with "Replace Comparison File" (reapproval route), as web.
    if (!records || records.length !== requisitionIds.length || records.some((record: any) => !BULK_ELIGIBLE_FOR_APPROVAL.includes(record.status))) {
      return NextResponse.json({ error: "Some requisitions are unavailable, already sent for approval, or approved/ordered. Use Replace Comparison File for sites already sent. Refresh and select again." }, { status: 409 });
    }

    const batchId = randomUUID();
    const timestamp = new Date().toISOString();
    const vendorName = String(form.get("vendor_name") || "").trim() || "Vendor Quote";
    const vendorNotes = String(form.get("vendor_notes") || "").trim();
    let allocations: ReturnType<typeof prepareBulkApproval>;
    try {
      allocations = prepareBulkApproval(records, { vendor_name: vendorName, notes: vendorNotes, batch_id: batchId, uploaded_at: timestamp });
    } catch {
      return NextResponse.json({ error: "A selected requisition has an invalid estimated amount. Correct it before submitting." }, { status: 400 });
    }

    let fileUrl = "";
    let fileName = "";
    const quoteFile = form.get("quote_file");
    if (quoteFile instanceof File && quoteFile.size > 0) {
      const path = organizationId + "/bulk_quotes/" + batchId + "_" + quoteFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const { data, error } = await admin.storage.from(REQUISITION_BUCKET)
        .upload(path, Buffer.from(await quoteFile.arrayBuffer()), { contentType: quoteFile.type || "application/octet-stream", upsert: false });
      if (error || !data) throw error || new Error("Quotation upload failed");
      fileUrl = admin.storage.from(REQUISITION_BUCKET).getPublicUrl(data.path).data.publicUrl;
      fileName = quoteFile.name;
    }

    const approverInfo = {
      id: targetApproverId, name: approver.full_name || "Approver", email: approver.email || "",
      phone: approver.phone || "", assigned_at: timestamp, status: "pending",
    };
    const batchContext = {
      organization_id: organizationId, batch_id: batchId, requisition_ids: requisitionIds,
      approver_id: targetApproverId, approver_name: approverInfo.name, vendor_name: vendorName, vendor_notes: vendorNotes,
    };

    // Persist recovery before mutating any requisition (as web).
    const { error: outboxError } = await admin.from("event_outbox").insert({
      id: batchId, entity_id: batchId, event_type: "REQUISITION_APPROVAL_BATCH_REQUESTED",
      status: "processing", payload: batchContext, updated_at: timestamp,
    });
    if (outboxError) throw outboxError;

    const updatedRecords: any[] = [];
    const failedIds: string[] = [];
    for (const existing of records as any[]) {
      const notes = requisitionNotes(existing);
      const allocation = allocations.find((item) => item.id === existing.id)!;
      const mergedNotes = JSON.stringify({
        ...notes,
        vendor_quotation: { ...allocation.vendor_quotation, file_url: fileUrl, file_name: fileName },
        approver_info: approverInfo, batch_id: batchId, updated_at: timestamp,
        status_history: [...(Array.isArray(notes.status_history) ? notes.status_history : []),
          { status: "pending_approval", by_id: userId, by_name: actor.fullName || "Procurement Team",
            remarks: "Quotation assigned to " + approverInfo.name, timestamp }],
      });
      const { data, error } = await admin.from("property_monthly_requisitions")
        .update({ status: "pending_approval", notes: mergedNotes, updated_at: timestamp })
        .eq("id", existing.id).eq("organization_id", organizationId)
        .eq("status", existing.status).eq("updated_at", existing.updated_at).select("*").maybeSingle();
      if (error || !data) { failedIds.push(existing.id); continue; }
      updatedRecords.push({ ...data, property: existing.property, uploader: existing.uploader });
    }

    if (!updatedRecords.length) {
      await admin.from("event_outbox").update({ status: "completed" }).eq("id", batchId);
      return NextResponse.json({ error: "No requisitions were submitted. Refresh and try again.", failed_ids: failedIds }, { status: 409 });
    }

    let notificationWarning = false;
    // Hand the WhatsApp batch summary to web's outbox pipeline (mobile has no WhatsApp sender).
    const { error: handOffError } = await admin.from("event_outbox")
      .update({ status: "pending", updated_at: new Date().toISOString() }).eq("id", batchId);
    if (handOffError) { notificationWarning = true; console.error("[Bulk Approval outbox hand-off]", handOffError); }

    try {
      const summary = approvalBatchSummary(updatedRecords);
      await sendPushNotification({
        userId: targetApproverId,
        organizationId,
        type: "requisition_approval_requested",
        title: `${updatedRecords.length} monthly requisitions for review`,
        message: `Combined estimate ₹${summary.total.toLocaleString("en-IN")} (${summary.month} ${summary.year}). Review and approve or reject each requisition separately.`,
        deepLink: "/procurement",
        priority: "HIGH",
      });
    } catch (pushErr) {
      notificationWarning = true;
      console.error("[Bulk Approval Notification]", pushErr);
    }

    return NextResponse.json({
      success: true, batch_id: batchId, updated_count: updatedRecords.length,
      failed_ids: failedIds, notification_warning: notificationWarning, requisitions: updatedRecords,
    });
  } catch (error) {
    console.error("[saas-mobile-server] bulk requisition approval error:", error);
    return NextResponse.json({ error: "Could not submit requisitions. Please retry." }, { status: 500 });
  }
}
