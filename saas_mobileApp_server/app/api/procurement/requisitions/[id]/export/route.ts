import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { MONTH_NAMES, isValidUuid, siteNotesOf } from "../../../_lib/requisitionApproval";
import { generateRequisitionExcelWorkbook, type RequisitionItemData } from "../../../_lib/requisitionExcel";
import { normalizeText, verifiedPriceMap } from "../../../_lib/requisitionPricing";

/**
 * GET /api/procurement/requisitions/[id]/export — the color-coded .xlsx, mirror of web.
 * Web has no auth; mobile requires a bearer user with access to the requisition's property.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Requisition ID is required" }, { status: 400 });

    const admin = createAdminClient();
    const { data: req, error: fetchError } = await admin
      .from("property_monthly_requisitions")
      .select(`
        *,
        property:properties!property_id(id, name, address, city),
        uploader:users!uploaded_by(id, full_name, email, phone),
        acknowledger:users!acknowledged_by(id, full_name, email)
      `)
      .eq("id", id)
      .maybeSingle();
    if (fetchError || !req) return NextResponse.json({ error: "Requisition not found" }, { status: 404 });

    const access = await getPropertyAccess(auth.user.id, req.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    let parsedItems: RequisitionItemData[] = [];
    let siteNotes = req.notes || "";
    let requesterPhone = req.uploader?.phone || "";
    try {
      if (req.notes && typeof req.notes === "string" && req.notes.trim().startsWith("{")) {
        const parsed = JSON.parse(req.notes);
        if (Array.isArray(parsed.items)) parsedItems = parsed.items;
        siteNotes = siteNotesOf(parsed, req); // web: site_notes, else creator_notes
        requesterPhone = parsed.requester_phone || requesterPhone;
      } else if (req.notes && typeof req.notes === "object" && Array.isArray(req.notes.items)) {
        parsedItems = req.notes.items;
      }
    } catch {
      // Notes was plain text
    }

    // Items missing a price: resolve from the catalog with site prices (as web).
    if (req.organization_id && parsedItems.some((i) => !i.unit_price || i.unit_price <= 0)) {
      try {
        const priceMap = await verifiedPriceMap(req.organization_id, req.property_id);
        parsedItems = parsedItems.map((item) => {
          const serverPrice = priceMap.get(normalizeText(item.name));
          const finalPrice = item.unit_price && item.unit_price > 0
            ? item.unit_price
            : (serverPrice !== undefined ? serverPrice : (item.unit_price || 0));
          return { ...item, unit_price: finalPrice };
        });
      } catch (pErr) {
        console.warn("[Export Price Resolution Warning]:", pErr);
      }
    }

    const monthName = MONTH_NAMES[(req.requisition_month || 1) - 1] || "Month";
    const createdAt = new Date(req.created_at || Date.now());
    const dateFormatted = `${createdAt.getDate()}/${createdAt.getMonth() + 1}/${createdAt.getFullYear()}`;

    const excelBuffer = await generateRequisitionExcelWorkbook({
      propertyName: req.property?.name || "Site Property",
      propertyLocation: req.property?.location || req.property?.address || req.property?.name,
      requesterName: req.uploader?.full_name || req.uploader?.email || "Site Admin",
      requesterPhone,
      dateFormatted,
      monthName,
      monthIndex: req.requisition_month || 1,
      year: req.requisition_year || createdAt.getFullYear(),
      siteNotes: typeof siteNotes === "string" ? siteNotes : "",
      items: parsedItems,
      status: req.status,
    });

    const safeFileName = `${(req.property?.name || "Requisition").replace(/\s+/g, "_")}_${monthName}_${req.requisition_year}.xlsx`;
    return new NextResponse(new Uint8Array(excelBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${safeFileName}"`,
        "Content-Length": excelBuffer.length.toString(),
      },
    });
  } catch (err: any) {
    console.error("[saas-mobile-server] requisition export error:", err);
    return NextResponse.json({ error: "Failed to generate Excel export", details: err?.message }, { status: 500 });
  }
}
