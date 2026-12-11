import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import {
  MONTH_NAMES,
  REQUISITION_BUCKET,
  enrichRequisition,
  getRequisitionActor,
  isRequisitionSubmitter,
  isValidUuid,
} from "../_lib/requisitionApproval";
import { deliverySummaries, type DeliverySummary } from "../_lib/requisitionDelivery";
import { generateRequisitionExcelWorkbook, type RequisitionItemData } from "../_lib/requisitionExcel";
import { normalizeText, verifiedPriceMap } from "../_lib/requisitionPricing";

/**
 * Monthly requisitions — mirror of web app/api/procurement/requisitions/route.ts.
 *
 * GET  list (same filters, notes enrichment and delivery summary).
 * POST JSON sheet submission (server-side prices, Excel generation, storage upload,
 *      budget lookup, dedupe/upsert, event_outbox REQUISITION_UPLOADED) or a
 *      multipart Excel upload.
 *
 * Auth (web has none on this route): bearer user required. Property-scoped calls need
 * property access; an org-wide list needs master admin or a procurement / admin org role,
 * otherwise it is narrowed to the caller's own property memberships. The uploader is
 * always the authenticated user, never a body field.
 */

const LIST_SELECT = `
  *,
  property:properties!property_id(id, name, address, city),
  uploader:users!uploaded_by(id, full_name, email, phone),
  acknowledger:users!acknowledged_by(id, full_name, email)
`;

const RECORD_SELECT = `
  *,
  property:properties!property_id(id, name),
  uploader:users!uploaded_by(id, full_name, email, phone)
`;

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const searchParams = request.nextUrl.searchParams;
    const organizationId = searchParams.get("organization_id");
    const propertyId = searchParams.get("property_id");
    const propertyIdsParam = searchParams.get("property_ids");
    const requisitionMonth = searchParams.get("requisition_month");
    const requisitionYear = searchParams.get("requisition_year");
    const status = searchParams.get("status");

    const admin = createAdminClient();

    // ── Scope: which properties may this caller read? ──
    let scopedPropertyIds: string[] | null = null; // null = whole organization
    if (propertyId && propertyId !== "all") {
      const access = await getPropertyAccess(userId, propertyId);
      if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      scopedPropertyIds = [propertyId];
    } else if (propertyIdsParam) {
      const list = propertyIdsParam.split(",").map((s) => s.trim()).filter(Boolean);
      const checks = await Promise.all(list.map((id) => getPropertyAccess(userId, id)));
      if (checks.some((c) => !c.authorized)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      scopedPropertyIds = list;
    } else {
      if (!isValidUuid(organizationId)) {
        return NextResponse.json({ error: "organization_id or property_id is required" }, { status: 400 });
      }
      const actor = await getRequisitionActor(admin, userId, organizationId);
      if (actor.deleted) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (!isRequisitionSubmitter(actor)) {
        // Not an org-wide role: only the properties the caller belongs to.
        const { data: memberships, error } = await admin
          .from("property_memberships")
          .select("property_id, property:properties!inner(organization_id)")
          .eq("user_id", userId)
          .eq("is_active", true)
          .eq("property.organization_id", organizationId);
        if (error) throw error;
        scopedPropertyIds = [...new Set((memberships || []).map((m: any) => m.property_id as string))];
        if (scopedPropertyIds.length === 0) {
          if (actor.orgRoles.length === 0) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
          return NextResponse.json({ requisitions: [] });
        }
      }
    }

    let query = admin.from("property_monthly_requisitions").select(LIST_SELECT).order("created_at", { ascending: false });
    if (organizationId) query = query.eq("organization_id", organizationId);
    if (scopedPropertyIds) {
      query = scopedPropertyIds.length === 1 ? query.eq("property_id", scopedPropertyIds[0]) : query.in("property_id", scopedPropertyIds);
    }
    if (requisitionMonth && requisitionMonth !== "all") query = query.eq("requisition_month", parseInt(requisitionMonth));
    if (requisitionYear && requisitionYear !== "all") query = query.eq("requisition_year", parseInt(requisitionYear));
    if (status && status !== "all") query = query.eq("status", status);

    const { data, error } = await query;
    if (error) {
      console.error("[saas-mobile-server] requisitions GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const enriched = (data || []).map((req: any) => enrichRequisition(req));

    let deliveries = new Map<string, DeliverySummary>();
    try {
      deliveries = await deliverySummaries(admin, (data || []).filter((r: any) => ["approved", "ordered"].includes(r.status)));
    } catch (deliveryErr) {
      console.warn("[requisitions GET] Delivery summary unavailable:", deliveryErr);
    }

    return NextResponse.json({
      requisitions: enriched.map((req) => ({ ...req, delivery: deliveries.get(req.id) || null })),
    });
  } catch (err: any) {
    console.error("[saas-mobile-server] requisitions GET error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const admin = createAdminClient();

    const contentType = request.headers.get("content-type") || "";
    let organizationId = "";
    let propertyId = "";
    let floorTag = "All Floors";
    let requisitionMonth = 0;
    let requisitionYear = 0;
    let siteNotes = "";
    let rawItems: RequisitionItemData[] = [];
    let uploadedFileBuffer: Buffer | null = null;
    let uploadedFileName = "";
    let isPreviewOnly = false;
    let jsonBody: any = null;
    let form: FormData | null = null;

    if (contentType.includes("application/json")) {
      jsonBody = await request.json();
      isPreviewOnly = Boolean(jsonBody.preview_only);
      organizationId = jsonBody.organization_id;
      propertyId = jsonBody.property_id;
      floorTag = jsonBody.floor_tag || "All Floors";
      requisitionMonth = parseInt(jsonBody.requisition_month || "0");
      requisitionYear = parseInt(jsonBody.requisition_year || "0");
      siteNotes = jsonBody.site_notes || jsonBody.notes || "";
      rawItems = Array.isArray(jsonBody.items) ? jsonBody.items : [];
      if (!organizationId || !propertyId || !requisitionMonth || !requisitionYear) {
        return NextResponse.json({ error: "Missing required parameters" }, { status: 400 });
      }
    } else {
      form = await request.formData();
      organizationId = String(form.get("organization_id") || "");
      propertyId = String(form.get("property_id") || "");
      floorTag = String(form.get("floor_tag") || "") || "All Floors";
      requisitionMonth = parseInt(String(form.get("requisition_month") || "0"));
      requisitionYear = parseInt(String(form.get("requisition_year") || "0"));
      siteNotes = String(form.get("notes") || "");
      const file = form.get("file");
      if (!(file instanceof File) || !organizationId || !propertyId || !requisitionMonth || !requisitionYear) {
        return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
      }
      uploadedFileName = file.name;
      uploadedFileBuffer = Buffer.from(await file.arrayBuffer());
    }

    // ── Auth: the property must be in the organization and the caller must have access to it ──
    if (!isValidUuid(organizationId) || !isValidUuid(propertyId)) {
      return NextResponse.json({ error: "Missing required parameters" }, { status: 400 });
    }
    const [{ data: prop }, access] = await Promise.all([
      admin.from("properties").select("id, name, address, city, organization_id").eq("id", propertyId).maybeSingle(),
      getPropertyAccess(userId, propertyId),
    ]);
    if (!prop || prop.organization_id !== organizationId) {
      return NextResponse.json({ error: "Property not found in this organization" }, { status: 404 });
    }
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    // Ensure storage bucket exists (as web does)
    const { error: bucketErr } = await admin.storage.getBucket(REQUISITION_BUCKET);
    if (bucketErr) {
      await admin.storage.createBucket(REQUISITION_BUCKET, {
        public: true,
        allowedMimeTypes: [
          "application/vnd.ms-excel",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "text/csv",
          "application/csv",
          "application/octet-stream",
          "application/pdf",
        ],
      });
    }

    if (jsonBody) {
      // CRITICAL: authorized prices are resolved server-side from item_site_prices / procurement_catalog.
      const priceMap = await verifiedPriceMap(organizationId, propertyId);
      const verifiedItems: RequisitionItemData[] = rawItems.map((item) => {
        const serverVerifiedPrice = priceMap.get(normalizeText(item.name));
        return { ...item, unit_price: serverVerifiedPrice !== undefined ? serverVerifiedPrice : (item.unit_price || 0) };
      });

      const { data: uploader } = await admin.from("users").select("id, full_name, email, phone").eq("id", userId).maybeSingle();

      const monthName = MONTH_NAMES[requisitionMonth - 1] || "Month";
      const now = new Date();
      const dateFormatted = `${now.getDate()}/${now.getMonth() + 1}/${now.getFullYear()}`;

      uploadedFileBuffer = await generateRequisitionExcelWorkbook({
        propertyName: `${prop?.name || "Site Property"} (${floorTag})`,
        propertyLocation: prop?.address || prop?.city || prop?.name,
        requesterName: uploader?.full_name || uploader?.email || "Site Admin",
        requesterPhone: uploader?.phone || "",
        dateFormatted,
        monthName,
        monthIndex: requisitionMonth,
        year: requisitionYear,
        siteNotes,
        items: verifiedItems,
        status: "submitted",
      });

      const cleanPropName = (prop?.name || "Requisition").replace(/\s+/g, "_");
      const cleanFloor = floorTag.replace(/\s+/g, "_");
      uploadedFileName = `${cleanPropName}_${cleanFloor}_${monthName}_${requisitionYear}_requisition.xlsx`;
      rawItems = verifiedItems;

      if (isPreviewOnly) {
        return new NextResponse(new Uint8Array(uploadedFileBuffer), {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="${uploadedFileName}"`,
            "Content-Length": uploadedFileBuffer.length.toString(),
          },
        });
      }
    }

    if (!uploadedFileBuffer) return NextResponse.json({ error: "Missing required fields" }, { status: 400 });

    const filePath = `${organizationId}/${propertyId}/${requisitionYear}_${requisitionMonth}_${Date.now()}_${uploadedFileName}`;
    const { data: uploadData, error: uploadError } = await admin.storage
      .from(REQUISITION_BUCKET)
      .upload(filePath, uploadedFileBuffer, {
        upsert: true,
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    if (uploadError || !uploadData) {
      console.error("[Requisition Upload Storage Error]:", uploadError);
      return NextResponse.json({ error: "Failed to upload file to storage", details: uploadError?.message }, { status: 500 });
    }
    const publicUrl = admin.storage.from(REQUISITION_BUCKET).getPublicUrl(uploadData.path).data.publicUrl;

    const totalEstimatedAmount = rawItems.reduce((acc, curr) => acc + ((curr.requested_qty || 0) * (curr.unit_price || 0)), 0);
    const requestedItemsCount = rawItems.filter((i) => (i.requested_qty || 0) > 0).length;

    let hkSpent = 0;
    let beverageSpent = 0;
    let otherSpent = 0;
    rawItems.forEach((item) => {
      const cost = (Number(item.requested_qty) || 0) * (Number(item.unit_price) || 0);
      const cat = (item.category || "").toLowerCase();
      if (cat.includes("bev") || cat.includes("pantry") || cat.includes("tea") || cat.includes("coffee") || cat.includes("ccd")) {
        beverageSpent += cost;
      } else if (cat.includes("hk") || cat.includes("housekeeping") || cat.includes("tissue") || cat.includes("stationery") || cat.includes("paper")) {
        hkSpent += cost;
      } else {
        otherSpent += cost;
      }
    });

    // Budget (floor-specific first, then All Floors)
    let allocatedBudgetLimit = 0;
    let hkBudgetLimit = 0;
    let beverageBudgetLimit = 0;
    let budgetFound = false;
    try {
      const { data: budgetData } = await admin
        .from("property_monthly_requisition_budgets")
        .select("*")
        .eq("organization_id", organizationId)
        .eq("property_id", propertyId)
        .eq("is_active", true);
      if (budgetData && budgetData.length > 0) {
        const floorMatch = budgetData.find((b: any) => b.floor_tag === floorTag);
        const allFloorsMatch = budgetData.find((b: any) => b.floor_tag === "All Floors");
        const matchedBudget: any = floorMatch || allFloorsMatch || budgetData[0];
        if (matchedBudget) {
          budgetFound = true;
          allocatedBudgetLimit = Number(matchedBudget.total_budget) || (Number(matchedBudget.hk_budget) + Number(matchedBudget.beverage_budget)) || 0;
          hkBudgetLimit = Number(matchedBudget.hk_budget) || 0;
          beverageBudgetLimit = Number(matchedBudget.beverage_budget) || 0;
        }
      }
    } catch (bErr) {
      console.warn("[Requisition Budget Lookup Warning]:", bErr);
    }

    const isOverBudget = budgetFound && allocatedBudgetLimit > 0 && totalEstimatedAmount > allocatedBudgetLimit;
    const overBudgetAmount = isOverBudget ? Math.max(0, totalEstimatedAmount - allocatedBudgetLimit) : 0;

    const notesPayload = JSON.stringify({
      floor_tag: floorTag,
      site_notes: siteNotes,
      total_estimated_amount: totalEstimatedAmount,
      total_items_count: rawItems.length,
      requested_items_count: requestedItemsCount > 0 ? requestedItemsCount : rawItems.length,
      categories: Array.from(new Set(rawItems.map((i) => i.category || "HK"))),
      items: rawItems,
      submitted_at: new Date().toISOString(),
      is_over_budget: isOverBudget,
      budget_limit: allocatedBudgetLimit,
      over_budget_amount: overBudgetAmount,
      budget_breakdown: {
        total_budget: allocatedBudgetLimit,
        hk_budget: hkBudgetLimit,
        beverage_budget: beverageBudgetLimit,
        total_spent: totalEstimatedAmount,
        hk_spent: hkSpent,
        beverage_spent: beverageSpent,
        other_spent: otherSpent,
      },
    });

    // Idempotency: same property / month / year / floor
    const { data: existingRecords } = await admin
      .from("property_monthly_requisitions")
      .select(RECORD_SELECT)
      .eq("organization_id", organizationId)
      .eq("property_id", propertyId)
      .eq("requisition_month", requisitionMonth)
      .eq("requisition_year", requisitionYear)
      .eq("floor_tag", floorTag)
      .order("created_at", { ascending: false });

    let finalRecord: any = null;

    if (existingRecords && existingRecords.length > 0) {
      const latest: any = existingRecords[0];
      const msSinceCreation = Date.now() - new Date(latest.created_at).getTime();

      // 1. Debounce rapid double-submissions within 45 s by the same user
      if (msSinceCreation < 45000 && latest.uploaded_by === userId) {
        return NextResponse.json({ success: true, requisition: latest, file_url: latest.file_url, debounced: true });
      }

      // 2. Still submitted / draft: update it instead of creating a duplicate
      if (["submitted", "draft"].includes(latest.status)) {
        const { data: updatedRecord, error: updateError } = await admin
          .from("property_monthly_requisitions")
          .update({
            file_url: publicUrl,
            file_name: uploadedFileName,
            file_size_bytes: uploadedFileBuffer.length,
            notes: notesPayload,
            uploaded_by: userId,
            updated_at: new Date().toISOString(),
            is_over_budget: isOverBudget,
            budget_limit: allocatedBudgetLimit,
            over_budget_amount: overBudgetAmount,
          })
          .eq("id", latest.id)
          .select(RECORD_SELECT)
          .single();
        if (!updateError && updatedRecord) finalRecord = updatedRecord;
        else console.error("[Requisition Upsert Update Error]:", updateError);
      }
    }

    // 3. Otherwise insert
    if (!finalRecord) {
      const { data: insertedRecord, error: insertError } = await admin
        .from("property_monthly_requisitions")
        .insert({
          organization_id: organizationId,
          property_id: propertyId,
          requisition_month: requisitionMonth,
          requisition_year: requisitionYear,
          floor_tag: floorTag,
          file_url: publicUrl,
          file_name: uploadedFileName,
          file_size_bytes: uploadedFileBuffer.length,
          notes: notesPayload,
          status: "submitted",
          uploaded_by: userId,
          updated_at: new Date().toISOString(),
          is_over_budget: isOverBudget,
          budget_limit: allocatedBudgetLimit,
          over_budget_amount: overBudgetAmount,
        })
        .select(RECORD_SELECT)
        .single();
      if (insertError) {
        console.error("[Requisition Insert Error]:", insertError);
        return NextResponse.json({ error: "Failed to save requisition record", details: insertError.message }, { status: 500 });
      }
      finalRecord = insertedRecord;
    }

    // Submitting does not write to stock (as web).
    // Omnichannel notification via event_outbox, exactly as web inserts it.
    try {
      await admin.from("event_outbox").insert({
        event_type: "REQUISITION_UPLOADED",
        entity_id: finalRecord.id,
        payload: {
          requisition_id: finalRecord.id,
          property_id: propertyId,
          organization_id: organizationId,
          floor_tag: floorTag,
          requisition_month: requisitionMonth,
          requisition_year: requisitionYear,
          file_name: uploadedFileName,
          file_url: publicUrl,
          items_count: requestedItemsCount > 0 ? requestedItemsCount : rawItems.length,
          total_amount: totalEstimatedAmount,
          total_estimated_amount: totalEstimatedAmount,
          is_over_budget: isOverBudget,
          budget_limit: allocatedBudgetLimit,
          over_budget_amount: overBudgetAmount,
          uploaded_by: userId,
          status: "submitted",
        },
      });
    } catch (notifErr) {
      console.error("[Requisition Notification Dispatch Error]:", notifErr);
    }

    return NextResponse.json({ success: true, requisition: finalRecord, file_url: publicUrl });
  } catch (err: any) {
    console.error("[saas-mobile-server] requisitions POST error:", err);
    return NextResponse.json({ error: "Internal server error", details: err?.message }, { status: 500 });
  }
}
