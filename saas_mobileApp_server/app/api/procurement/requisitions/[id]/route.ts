import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { sendPushNotification } from "@/lib/notificationService";
import {
  APPROVER_ROLES,
  ELIGIBLE_FOR_APPROVAL,
  MONTH_NAMES,
  REQUISITION_BUCKET,
  getActivePropertyRoles,
  getRequisitionActor,
  isRequisitionSubmitter,
  isValidUuid,
  siteNotesOf,
  siteVendorQuotation,
} from "../../_lib/requisitionApproval";
import { notifyRequisitionPoIssued } from "../../_lib/poIssuedNotifications";

/**
 * Single monthly requisition — mirror of web app/api/procurement/requisitions/[id]/route.ts.
 *
 * GET    detail (web: no auth; mobile: property access).
 * PATCH  multipart action=submit_for_approval (procurement attaches quote + notes + approver
 *        → pending_approval), only before the requisition was first sent; a quote already sent
 *        is replaced through /requisitions/reapproval (web PR #174). action=issue_po (approved
 *        → ordered, PO number / vendor / amount / delivery date / notes / optional po_file, then
 *        the PO-issued email + WhatsApp alerts), as web.
 * DELETE owner, master admin, procurement / admin org role, or property admin / manager.
 */

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Requisition not found" }, { status: 404 });

    const admin = createAdminClient();
    const { data: req, error } = await admin.from("property_monthly_requisitions").select("*").eq("id", id).maybeSingle();
    if (error || !req) return NextResponse.json({ error: "Requisition not found" }, { status: 404 });

    const access = await getPropertyAccess(auth.user.id, req.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const [{ data: propertyObj }, { data: uploaderObj }] = await Promise.all([
      admin.from("properties").select("id, name, address, city").eq("id", req.property_id).maybeSingle(),
      req.uploaded_by
        ? admin.from("users").select("id, full_name, email, phone").eq("id", req.uploaded_by).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    let parsedData: any = {};
    try {
      if (req.notes && typeof req.notes === "string" && req.notes.trim().startsWith("{")) parsedData = JSON.parse(req.notes);
      else if (typeof req.notes === "object" && req.notes !== null) parsedData = req.notes;
    } catch {
      parsedData = {};
    }

    return NextResponse.json({
      requisition: {
        ...req,
        property: propertyObj || null,
        uploader: uploaderObj || null,
        items: parsedData.items || [],
        categories: parsedData.categories || [],
        total_estimated_amount: parsedData.total_estimated_amount || req.total_estimated_amount || 0,
        total_items_count: parsedData.items?.length || 0,
        site_notes: siteNotesOf(parsedData, req),
        vendor_quotation: siteVendorQuotation({ ...req, vendor_quotation: parsedData.vendor_quotation }),
        approver_info: parsedData.approver_info || null,
        po_info: parsedData.po_info || null,
      },
    });
  } catch (err: any) {
    console.error("[saas-mobile-server] requisition GET error:", err);
    return NextResponse.json({ error: "Internal server error", details: err?.message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Requisition ID is required" }, { status: 400 });

    const admin = createAdminClient();
    const contentType = request.headers.get("content-type") || "";

    const { data: existing, error: fetchErr } = await admin.from("property_monthly_requisitions").select("*").eq("id", id).maybeSingle();
    if (fetchErr || !existing) return NextResponse.json({ error: "Requisition not found" }, { status: 404 });

    // Web's role gate, unchanged.
    const actor = await getRequisitionActor(admin, userId, existing.organization_id);
    if (actor.deleted) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (!isRequisitionSubmitter(actor)) {
      return NextResponse.json({ error: "Procurement or administrator access is required." }, { status: 403 });
    }
    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json({ error: "Use the individual approval endpoint for decisions, or the quotation/PO form." }, { status: 400 });
    }

    const formData = await request.formData();
    const action = String(formData.get("action") || "") || "submit_for_approval";
    if (!["issue_po", "submit_for_approval"].includes(action)) {
      return NextResponse.json({ error: "Invalid requisition action." }, { status: 400 });
    }
    if (action === "issue_po" && existing.status !== "approved") {
      return NextResponse.json({ error: "Review and approve this requisition before issuing a PO." }, { status: 409 });
    }
    // A quote already sent is replaced through the re-approval route, which flags the change for the approver.
    if (action === "submit_for_approval" && !ELIGIBLE_FOR_APPROVAL.includes(existing.status)) {
      return NextResponse.json({ error: "This requisition was already sent for approval. Use Replace Comparison File to upload a corrected file." }, { status: 409 });
    }

    const [{ data: propertyObj }, { data: uploaderObj }] = await Promise.all([
      admin.from("properties").select("id, name, address, city").eq("id", existing.property_id).maybeSingle(),
      existing.uploaded_by
        ? admin.from("users").select("id, full_name, email, phone").eq("id", existing.uploaded_by).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    let existingNotesObj: any = {};
    try {
      if (existing.notes && typeof existing.notes === "string" && existing.notes.trim().startsWith("{")) existingNotesObj = JSON.parse(existing.notes);
      else if (typeof existing.notes === "object" && existing.notes !== null) existingNotesObj = existing.notes;
    } catch {
      existingNotesObj = { site_notes: typeof existing.notes === "string" ? existing.notes : "" };
    }

    let vendorQuotationData: any = siteVendorQuotation(existing);
    let approverInfoData: any = existingNotesObj.approver_info || null;
    const poInfoData: any = existingNotesObj.po_info || null;

    if (action === "issue_po") {
      return issuePurchaseOrder({ admin, id, existing, formData, existingNotesObj, vendorQuotationData, approverInfoData, poInfoData, propertyObj, uploaderObj });
    }

    const vendorName = (String(formData.get("vendor_name") || "") || vendorQuotationData?.vendor_name || "").trim() || "Vendor Quote";
    const totalQuotedAmount = parseFloat(String(formData.get("total_quoted_amount") || "0"))
      || (Number(existing.total_estimated_amount) || Number(existingNotesObj.total_estimated_amount) || 0);
    const vendorNotes = String(formData.get("vendor_notes") || "");
    const targetApproverId = String(formData.get("target_approver_id") || "");
    const quoteFileRaw = formData.get("quote_file");
    const quoteFile = quoteFileRaw instanceof File && quoteFileRaw.size > 0 ? quoteFileRaw : null;

    if (!isValidUuid(targetApproverId)) {
      return NextResponse.json({ error: "Choose an active Org Super Admin or Ops Super Admin in this organization." }, { status: 400 });
    }
    const { data: targetMember, error: targetError } = await admin.from("organization_memberships")
      .select("role").eq("organization_id", existing.organization_id).eq("user_id", targetApproverId).eq("is_active", true).maybeSingle();
    if (targetError) throw targetError;
    if (!targetMember || !APPROVER_ROLES.includes(targetMember.role)) {
      return NextResponse.json({ error: "Choose an active Org Super Admin or Ops Super Admin in this organization." }, { status: 400 });
    }

    let fileUrl = vendorQuotationData?.file_url || "";
    let fileName = vendorQuotationData?.file_name || "";
    if (quoteFile) {
      const quotePath = `${existing.organization_id}/${existing.property_id}/quotes_${Date.now()}_${quoteFile.name}`;
      const { data: uploadData, error: quoteUploadErr } = await admin.storage
        .from(REQUISITION_BUCKET)
        .upload(quotePath, Buffer.from(await quoteFile.arrayBuffer()), { upsert: true, contentType: quoteFile.type || "application/octet-stream" });
      if (!quoteUploadErr && uploadData) {
        fileUrl = admin.storage.from(REQUISITION_BUCKET).getPublicUrl(uploadData.path).data.publicUrl;
        fileName = quoteFile.name;
      }
    }

    vendorQuotationData = {
      vendor_name: vendorName,
      total_quoted_amount: totalQuotedAmount,
      notes: vendorNotes,
      file_url: fileUrl,
      file_name: fileName,
      uploaded_at: new Date().toISOString(),
    };

    const { data: approverUser } = await admin.from("users").select("id, full_name, email, phone").eq("id", targetApproverId).maybeSingle();
    approverInfoData = {
      id: targetApproverId,
      name: approverUser?.full_name || "Approver",
      email: approverUser?.email || "",
      phone: approverUser?.phone || "",
      assigned_at: new Date().toISOString(),
      status: "pending",
    };
    const updateStatus = "pending_approval";

    const mergedNotes = JSON.stringify({
      ...existingNotesObj,
      vendor_quotation: vendorQuotationData,
      approver_info: approverInfoData,
      po_info: poInfoData,
      updated_at: new Date().toISOString(),
    });

    // Optimistic concurrency, as web.
    const { data: updatedRecord, error: updateError } = await admin
      .from("property_monthly_requisitions")
      .update({ status: updateStatus, notes: mergedNotes, updated_at: new Date().toISOString() })
      .eq("id", id).eq("organization_id", existing.organization_id)
      .eq("status", existing.status).eq("updated_at", existing.updated_at)
      .select("*")
      .maybeSingle();
    if (updateError || !updatedRecord) {
      return NextResponse.json({ error: "Requisition changed or could not be updated. Refresh and retry." }, { status: 409 });
    }

    // Web emails + WhatsApps the approver here; mobile has no Email/WhatsApp service, so push + in-app.
    try {
      const monthName = MONTH_NAMES[(existing.requisition_month || 1) - 1];
      const propertyName = propertyObj?.name || "Site Property";
      const totalAmount = vendorQuotationData?.total_quoted_amount || existingNotesObj.total_estimated_amount || existing.total_estimated_amount || 0;
      await sendPushNotification({
        userId: approverInfoData.id,
        propertyId: existing.property_id,
        organizationId: existing.organization_id,
        type: "requisition_approval_requested",
        title: "Requisition Approval Requested",
        message: `Procurement requested your approval for ${propertyName} (${monthName} ${existing.requisition_year}) — ₹${Number(totalAmount).toLocaleString("en-IN")}.`,
        deepLink: `/property/${existing.property_id}/procurement`,
        priority: "HIGH",
      });
    } catch (notifErr) {
      console.error("[Approver Notification Dispatch Error]:", notifErr);
    }

    return NextResponse.json({
      success: true,
      requisition: {
        ...updatedRecord,
        property: propertyObj || null,
        uploader: uploaderObj || null,
        vendor_quotation: vendorQuotationData,
        approver_info: approverInfoData,
        po_info: poInfoData,
      },
    });
  } catch (err: any) {
    console.error("[saas-mobile-server] requisition PATCH error:", err);
    return NextResponse.json({ error: "Internal server error", details: err?.message }, { status: 500 });
  }
}

/**
 * action=issue_po — web [id] PATCH `issue_po` branch, unchanged: the requisition must be
 * approved (checked by the caller); PO number / vendor / amount / delivery date / notes are taken
 * as sent (vendor and amount fall back to the quote, then the site estimate); an optional po_file
 * goes to the procurement_requisitions bucket and is saved as the web-style relative
 * /api/storage/... link; status becomes `ordered`; then the PO-issued email + WhatsApp alerts.
 */
async function issuePurchaseOrder(input: {
  admin: ReturnType<typeof createAdminClient>;
  id: string;
  existing: any;
  formData: FormData;
  existingNotesObj: any;
  vendorQuotationData: any;
  approverInfoData: any;
  poInfoData: any;
  propertyObj: any;
  uploaderObj: any;
}) {
  const { admin, id, existing, formData, existingNotesObj, vendorQuotationData, approverInfoData, propertyObj, uploaderObj } = input;
  const existingPo = input.poInfoData;

  const poNumber = String(formData.get("po_number") || "");
  const vendorName = String(formData.get("vendor_name") || "") || vendorQuotationData?.vendor_name || "";
  const totalPoAmount = parseFloat(
    String(formData.get("total_po_amount") || "")
      || String(vendorQuotationData?.total_quoted_amount ?? existingNotesObj.total_estimated_amount ?? existing.total_estimated_amount ?? 0)
  );
  const expectedDeliveryDate = String(formData.get("expected_delivery_date") || "");
  const poNotes = String(formData.get("po_notes") || "");
  const poFileRaw = formData.get("po_file");
  const poFile = poFileRaw instanceof File && poFileRaw.size > 0 ? poFileRaw : null;

  let poFileUrl = existingPo?.file_url || "";
  let poFileName = existingPo?.file_name || "";
  if (poFile) {
    const poPath = `${existing.organization_id}/${existing.property_id}/po_${Date.now()}_${poFile.name}`;
    const { data: uploadData, error: poUploadErr } = await admin.storage
      .from(REQUISITION_BUCKET)
      .upload(poPath, Buffer.from(await poFile.arrayBuffer()), { upsert: true, contentType: poFile.type || "application/octet-stream" });
    if (!poUploadErr && uploadData) {
      poFileUrl = `/api/storage/${REQUISITION_BUCKET}/${uploadData.path}`;
      poFileName = poFile.name;
    }
  }

  const poInfoData = {
    po_number: poNumber,
    vendor_name: vendorName,
    total_po_amount: totalPoAmount,
    expected_delivery_date: expectedDeliveryDate,
    notes: poNotes,
    file_url: poFileUrl,
    file_name: poFileName,
    issued_at: new Date().toISOString(),
  };

  const mergedNotes = JSON.stringify({
    ...existingNotesObj,
    vendor_quotation: vendorQuotationData,
    approver_info: approverInfoData,
    po_info: poInfoData,
    updated_at: new Date().toISOString(),
  });

  // Optimistic concurrency, as web.
  const { data: updatedRecord, error: updateError } = await admin
    .from("property_monthly_requisitions")
    .update({ status: "ordered", notes: mergedNotes, updated_at: new Date().toISOString() })
    .eq("id", id).eq("organization_id", existing.organization_id)
    .eq("status", existing.status).eq("updated_at", existing.updated_at)
    .select("*")
    .maybeSingle();
  if (updateError || !updatedRecord) {
    return NextResponse.json({ error: "Requisition changed or could not be updated. Refresh and retry." }, { status: 409 });
  }

  // Web sends these without waiting; awaited here so a serverless runtime does not drop them.
  // The helper never throws.
  await notifyRequisitionPoIssued({
    requisition: existing,
    propertyName: propertyObj?.name || "Site Property",
    uploader: uploaderObj || null,
    poInfo: poInfoData,
  });

  return NextResponse.json({
    success: true,
    requisition: {
      ...updatedRecord,
      property: propertyObj || null,
      uploader: uploaderObj || null,
      vendor_quotation: vendorQuotationData,
      approver_info: approverInfoData,
      po_info: poInfoData,
    },
  });
}

export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Requisition ID is required" }, { status: 400 });

    const admin = createAdminClient();
    const { data: existing, error: fetchErr } = await admin
      .from("property_monthly_requisitions")
      .select("id, organization_id, property_id, uploaded_by, status, file_url")
      .eq("id", id)
      .maybeSingle();
    if (fetchErr || !existing) return NextResponse.json({ error: "Requisition not found" }, { status: 404 });

    // Web rule: requester, or an admin / procurement org role, or a property admin / manager.
    // (Web also trusts user_metadata.role; mobile only trusts active memberships.)
    let isAuthorized = existing.uploaded_by === userId;
    if (!isAuthorized) {
      const actor = await getRequisitionActor(admin, userId, existing.organization_id);
      if (actor.deleted) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (actor.isMasterAdmin) isAuthorized = true;
      if (!isAuthorized && actor.orgRoles.some((r) => r === "org_super_admin" || r === "master_admin" || r.includes("procurement") || r.includes("admin"))) {
        isAuthorized = true;
      }
      if (!isAuthorized && existing.property_id) {
        const propRoles = await getActivePropertyRoles(admin, userId, existing.property_id);
        if (propRoles.some((r) => r.includes("admin") || r.includes("manager"))) isAuthorized = true;
      }
    }
    if (!isAuthorized) {
      return NextResponse.json({ error: "Forbidden: Only the original requester or administrators can delete this requisition." }, { status: 403 });
    }

    const { error: deleteErr } = await admin.from("property_monthly_requisitions").delete().eq("id", id);
    if (deleteErr) return NextResponse.json({ error: deleteErr.message }, { status: 500 });

    if (existing.file_url && existing.file_url.includes(REQUISITION_BUCKET)) {
      try {
        const parts = existing.file_url.split(`/${REQUISITION_BUCKET}/`);
        if (parts[1]) await admin.storage.from(REQUISITION_BUCKET).remove([decodeURIComponent(parts[1])]);
      } catch (storageErr) {
        console.warn("Storage cleanup warning:", storageErr);
      }
    }

    return NextResponse.json({ success: true, message: "Requisition deleted successfully" });
  } catch (err: any) {
    console.error("[saas-mobile-server] requisition DELETE error:", err);
    return NextResponse.json({ error: "Internal server error", details: err?.message }, { status: 500 });
  }
}
