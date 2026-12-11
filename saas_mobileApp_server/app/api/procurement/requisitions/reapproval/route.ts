import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { sendPushNotification } from "@/lib/notificationService";
import {
  APPROVER_ROLES,
  MONTH_NAMES,
  REQUISITION_BUCKET,
  approvalBatchSummary,
  fileRevision,
  getRequisitionActor,
  isMissingSchemaError,
  isRequisitionSubmitter,
  isValidUuid,
  prepareFileReplacement,
  quoteBatchId,
  replacementBlock,
  requisitionNotes,
  siteEstimatedAmount,
  siteVendorQuotation,
  wasApprovedBeforeReplacement,
} from "../../_lib/requisitionApproval";

/**
 * Replace the comparison file procurement attached when sending requisitions for approval —
 * mirror of web app/api/procurement/requisitions/reapproval/route.ts (PR #174).
 *
 * GET  ?organization_id&batch_id | requisition_id - the sites the new file would apply to.
 * POST multipart: organization_id, batch_id | requisition_id, quote_file (required), note,
 *      target_approver_id - every Pending / Rejected / Approved site in the batch gets the new
 *      file and goes back to Pending Approval. PO issued sites, and approved sites that already
 *      received a delivery, keep the old file.
 *
 * Same role gate, approver check, Rev numbering, previous_files / previous_decision history,
 * optimistic-concurrency updates and REQUISITION_APPROVAL_BATCH_REQUESTED outbox row (with
 * revision_id) as web.
 *
 * Notifications: web emails the approver / earlier approver / site team and sends WhatsApp
 * itself. Mobile has neither service, so those people get push + in-app notifications, and
 * the outbox row is left 'pending' for web's outbox sweeper to deliver the WhatsApp re-approval
 * summary (web picks reapprovalWhatsAppOptions from payload.revision_id).
 */

type Admin = ReturnType<typeof createAdminClient>;

interface RequisitionRow {
  id: string;
  organization_id: string;
  property_id: string;
  status: string;
  updated_at: string;
  uploaded_by?: string | null;
  floor_tag?: string | null;
  requisition_month: number;
  requisition_year: number;
  notes?: string | null;
  property?: { id?: string; name?: string } | null;
  uploader?: { id?: string; full_name?: string; email?: string } | null;
  [key: string]: any;
}

interface Site { record: RequisitionRow; blocked: string }

type AuthResult = { error: NextResponse; userId?: undefined; actorName?: undefined } | { error?: undefined; userId: string; actorName: string };

async function authorize(request: NextRequest, admin: Admin, organizationId: string): Promise<AuthResult> {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return { error: auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!isValidUuid(organizationId)) return { error: NextResponse.json({ error: "Select an organization." }, { status: 400 }) };
  const actor = await getRequisitionActor(admin, auth.user.id, organizationId);
  if (actor.deleted) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  if (!isRequisitionSubmitter(actor)) {
    return { error: NextResponse.json({ error: "Procurement or administrator access is required." }, { status: 403 }) };
  }
  const metaName = (auth.user as any)?.user_metadata?.full_name;
  return { userId: auth.user.id, actorName: metaName || actor.fullName || "Procurement Team" };
}

/** Sites whose current quote belongs to this batch (or the one site), with what blocks each. */
async function loadSites(admin: Admin, organizationId: string, batchId: string, requisitionId: string): Promise<Site[]> {
  let query = admin.from("property_monthly_requisitions")
    .select("*,property:properties!property_id(id,name),uploader:users!uploaded_by(id,full_name,email,phone)")
    .eq("organization_id", organizationId);
  // notes is JSON text; narrow by the stored batch id, then confirm on the parsed quote.
  query = batchId ? query.like("notes", '%"batch_id":"' + batchId + '"%') : query.eq("id", requisitionId);
  const { data, error } = await query;
  if (error) throw error;
  const records = ((data || []) as RequisitionRow[]).filter((record) => batchId
    ? quoteBatchId(record) === batchId
    : !quoteBatchId(record) && Boolean(siteVendorQuotation(record)));

  const approvedIds = records.filter((record) => record.status === "approved").map((record) => record.id);
  const delivered = new Set<string>();
  if (approvedIds.length) {
    const { data: deliveries, error: deliveryError } = await admin.from("requisition_deliveries")
      .select("requisition_id").eq("status", "confirmed").in("requisition_id", approvedIds);
    if (deliveryError && !isMissingSchemaError(deliveryError)) throw deliveryError;
    ((deliveries || []) as { requisition_id: string }[]).forEach((row) => delivered.add(row.requisition_id));
  }
  return records.map((record): Site => ({ record, blocked: replacementBlock(record, delivered.has(record.id)) }));
}

function siteLabel(record: RequisitionRow) {
  const floor = record.floor_tag && record.floor_tag !== "All Floors" ? " (" + record.floor_tag + ")" : "";
  return (record.property?.name || "Property") + floor + ", " + MONTH_NAMES[(record.requisition_month || 1) - 1] + " " + record.requisition_year;
}

function readTarget(searchOrForm: { get(key: string): unknown }) {
  return {
    organizationId: String(searchOrForm.get("organization_id") || ""),
    batchId: String(searchOrForm.get("batch_id") || ""),
    requisitionId: String(searchOrForm.get("requisition_id") || ""),
  };
}

function invalidTarget(batchId: string, requisitionId: string) {
  return Boolean(batchId) === Boolean(requisitionId) || (batchId && !isValidUuid(batchId)) || (requisitionId && !isValidUuid(requisitionId));
}

function safeAmount(record: RequisitionRow) {
  try { return siteEstimatedAmount(record); } catch { return 0; }
}

export async function GET(request: NextRequest) {
  try {
    const admin = createAdminClient();
    const { organizationId, batchId, requisitionId } = readTarget(new URL(request.url).searchParams);
    const auth = await authorize(request, admin, organizationId);
    if (auth.error) return auth.error;
    if (invalidTarget(batchId, requisitionId)) {
      return NextResponse.json({ error: "Choose one batch or one requisition." }, { status: 400 });
    }
    const sites = await loadSites(admin, organizationId, batchId, requisitionId);
    if (!sites.length) return NextResponse.json({ error: "No requisitions were found for this upload." }, { status: 404 });
    const latest = sites.reduce((best, site) => fileRevision(site.record) >= fileRevision(best.record) ? site : best, sites[0]);
    const quote = siteVendorQuotation(latest.record) || {};
    const approver = requisitionNotes(latest.record).approver_info || null;
    return NextResponse.json({
      batch_id: batchId || null,
      revision: Math.max(...sites.map((site) => fileRevision(site.record))),
      file: { url: quote.file_url || "", name: quote.file_name || "" },
      notes: quote.notes || "",
      approver: approver ? { id: approver.id, name: approver.name || "Approver" } : null,
      sites: sites.map(({ record, blocked }) => ({
        id: record.id, label: siteLabel(record), status: record.status, amount: safeAmount(record),
        revision: fileRevision(record), eligible: !blocked, blocked_reason: blocked,
      })),
    });
  } catch (error) {
    console.error("[saas-mobile-server] requisition re-approval GET error:", error);
    return NextResponse.json({ error: "Could not load this upload. Please retry." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = createAdminClient();
    const form = await request.formData();
    const { organizationId, batchId, requisitionId } = readTarget(form);
    const auth = await authorize(request, admin, organizationId);
    if (auth.error) return auth.error;
    const { userId, actorName } = auth;
    if (invalidTarget(batchId, requisitionId)) {
      return NextResponse.json({ error: "Choose one batch or one requisition." }, { status: 400 });
    }
    const quoteFileRaw = form.get("quote_file");
    const quoteFile = quoteFileRaw instanceof File && quoteFileRaw.size > 0 ? quoteFileRaw : null;
    if (!quoteFile) {
      return NextResponse.json({ error: "Attach the corrected comparison file." }, { status: 400 });
    }
    const note = String(form.get("note") || "").trim().slice(0, 1000);
    const targetApproverId = String(form.get("target_approver_id") || "");
    if (!isValidUuid(targetApproverId)) return NextResponse.json({ error: "Select the approver." }, { status: 400 });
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

    const sites = await loadSites(admin, organizationId, batchId, requisitionId);
    if (!sites.length) return NextResponse.json({ error: "No requisitions were found for this upload." }, { status: 404 });
    const eligible = sites.filter((site) => !site.blocked).map((site) => site.record);
    const locked = sites.filter((site) => site.blocked).map(({ record, blocked }) => ({ id: record.id, label: siteLabel(record), reason: blocked }));
    if (!eligible.length) {
      return NextResponse.json({ error: "Every site in this upload already has a PO or a delivery, so the file cannot be replaced.", locked }, { status: 409 });
    }

    const revision = Math.max(...sites.map((site) => fileRevision(site.record))) + 1;
    const revisionId = randomUUID();
    const timestamp = new Date().toISOString();
    const previousApprover = requisitionNotes(eligible[0]).approver_info || null;

    // New name per revision: the earlier file stays in storage and in the history.
    const safeName = quoteFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = organizationId + "/bulk_quotes/" + (batchId || requisitionId) + "_rev" + revision + "_" + safeName;
    const { data: uploaded, error: uploadError } = await admin.storage.from(REQUISITION_BUCKET)
      .upload(path, Buffer.from(await quoteFile.arrayBuffer()), { contentType: quoteFile.type || "application/octet-stream", upsert: false });
    if (uploadError || !uploaded) throw uploadError || new Error("Comparison file upload failed");
    const fileUrl = admin.storage.from(REQUISITION_BUCKET).getPublicUrl(uploaded.path).data.publicUrl;
    const fileName = quoteFile.name;

    const approverInfo = {
      id: targetApproverId, name: approver.full_name || "Approver", email: approver.email || "",
      phone: approver.phone || "", assigned_at: timestamp, status: "pending",
    };
    const context = {
      organization_id: organizationId, batch_id: batchId || null, revision, revision_id: revisionId,
      requisition_ids: eligible.map((record) => record.id), approver_id: targetApproverId,
      approver_name: approverInfo.name, vendor_name: siteVendorQuotation(eligible[0])?.vendor_name || "Vendor Quote",
      vendor_notes: note, is_reapproval: true,
    };
    // Recovery first, as web: a crash after this point is resent by the outbox sweeper.
    const { error: outboxError } = await admin.from("event_outbox").insert({
      id: revisionId, entity_id: revisionId, event_type: "REQUISITION_APPROVAL_BATCH_REQUESTED",
      status: "processing", payload: context, updated_at: timestamp,
    });
    if (outboxError) throw outboxError;

    const updatedRecords: RequisitionRow[] = [];
    const failedIds: string[] = [];
    for (const existing of eligible) {
      let notes;
      try {
        notes = prepareFileReplacement(existing, {
          file_url: fileUrl, file_name: fileName, note, revision, revision_id: revisionId,
          approver_info: approverInfo, actor_id: userId, actor_name: actorName, timestamp,
        });
      } catch { failedIds.push(existing.id); continue; }
      const { data, error } = await admin.from("property_monthly_requisitions")
        .update({ status: "pending_approval", notes: JSON.stringify(notes), updated_at: timestamp })
        .eq("id", existing.id).eq("organization_id", organizationId)
        .eq("status", existing.status).eq("updated_at", existing.updated_at).select("*").maybeSingle();
      if (error || !data) { failedIds.push(existing.id); continue; }
      updatedRecords.push({ ...(data as RequisitionRow), property: existing.property, uploader: existing.uploader });
    }
    if (!updatedRecords.length) {
      await admin.from("event_outbox").update({ status: "completed" }).eq("id", revisionId);
      return NextResponse.json({ error: "No requisitions were updated. Refresh and try again.", failed_ids: failedIds, locked }, { status: 409 });
    }

    const approvedEarlier = updatedRecords.filter(wasApprovedBeforeReplacement);
    let total = 0;
    try { total = approvalBatchSummary(updatedRecords).total; } catch { total = 0; }

    let notificationWarning = false;
    // Hand the WhatsApp re-approval summary to web's outbox pipeline (mobile has no WhatsApp sender).
    const { error: handOffError } = await admin.from("event_outbox")
      .update({ status: "pending", updated_at: new Date().toISOString() }).eq("id", revisionId);
    if (handOffError) { notificationWarning = true; console.error("[Re-approval outbox hand-off]", handOffError); }

    const notificationResults = await Promise.allSettled([
      // 1. Approver: one notification for the whole replacement (web: email + WhatsApp summary).
      sendPushNotification({
        userId: targetApproverId,
        organizationId,
        propertyId: updatedRecords.length === 1 ? updatedRecords[0].property_id : undefined,
        type: "requisition_approval_requested",
        title: `[Re-Approval] Comparison file updated · Rev ${revision}`,
        message: `${actorName} replaced the comparison file for ${updatedRecords.length} monthly requisition(s).` +
          (approvedEarlier.length ? ` ${approvedEarlier.length} site(s) you approved earlier need your approval again.` : "") +
          (note ? ` What was corrected: ${note.length > 200 ? note.slice(0, 197) + "..." : note}` : "") +
          ` Combined estimate ₹${total.toLocaleString("en-IN")}. Review each requisition in the app.`,
        deepLink: updatedRecords.length === 1 ? `/property/${updatedRecords[0].property_id}/procurement` : "/procurement",
        priority: "HIGH",
      }),
      // 2. Earlier approver, when procurement chose someone else.
      (async () => {
        if (!previousApprover?.id || previousApprover.id === targetApproverId) return;
        await sendPushNotification({
          userId: previousApprover.id,
          organizationId,
          type: "requisition_status_updated",
          title: `[Re-Approval] Monthly requisitions moved to ${approverInfo.name} · Rev ${revision}`,
          message: `The comparison file was updated and ${updatedRecords.length} requisition(s) now go to ${approverInfo.name} for approval. No action is needed from you.`,
          deepLink: "/procurement",
          priority: "NORMAL",
        });
      })(),
      // 3. Site team: an approval they may be acting on is no longer valid.
      (async () => {
        for (const record of approvedEarlier) {
          if (!record.uploaded_by) continue;
          await sendPushNotification({
            userId: record.uploaded_by,
            propertyId: record.property_id,
            organizationId,
            type: "requisition_status_updated",
            title: `[Pending Re-Approval] Requisition back in Pending Approval · Rev ${revision}`,
            message: `Requisition for ${siteLabel(record)} is back in Pending Approval with ${approverInfo.name}: comparison file updated (Rev ${revision}). The earlier approval is on hold until it is approved again.`,
            deepLink: `/property/${record.property_id}/procurement`,
            priority: "NORMAL",
          });
        }
      })(),
    ]);
    notificationResults.forEach((result) => {
      if (result.status === "rejected") {
        notificationWarning = true;
        console.error("[Re-approval Notification]", result.reason);
      }
    });

    return NextResponse.json({
      success: true, revision, updated_count: updatedRecords.length,
      approved_earlier_count: approvedEarlier.length, failed_ids: failedIds, locked,
      notification_warning: notificationWarning,
    });
  } catch (error) {
    console.error("[saas-mobile-server] requisition re-approval error:", error);
    return NextResponse.json({ error: "Could not replace the comparison file. Please retry." }, { status: 500 });
  }
}
