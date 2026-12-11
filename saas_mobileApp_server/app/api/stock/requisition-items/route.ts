import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { addMissingRequisitionItems, getPropertyStockSource } from "../_lib/stockSource";

/**
 * POST /api/stock/requisition-items   body: { propertyId }
 *
 * Port of web POST /api/properties/[propertyId]/stock/requisition-items.
 * Adds a stock row (quantity 0) for any item procurement has put on this property's
 * monthly requisition list since the stock list was last opened. Only for properties
 * switched to requisition items. Never touches old items.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const propertyId = body?.propertyId || body?.property_id || request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    // Web lets anyone who can see the property (RLS) trigger this; same gate here.
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: property, error: propError } = await admin
      .from("properties")
      .select("id, organization_id, code")
      .eq("id", propertyId)
      .maybeSingle();
    if (propError || !property) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    if ((await getPropertyStockSource(propertyId)) !== "catalog") {
      return NextResponse.json({ success: true, added: 0, total: 0 });
    }

    const result = await addMissingRequisitionItems({
      organizationId: property.organization_id,
      propertyId,
      propertyCode: property.code,
      userId: auth.user.id,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("[saas-mobile-server] stock requisition-items POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
