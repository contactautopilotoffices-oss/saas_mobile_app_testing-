import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageStockSettings, countRealOldItems, getPropertyStockSource } from "../_lib/stockSource";

/**
 * GET /api/stock/settings?propertyId=X - port of web
 * GET /api/properties/[propertyId]/stock/settings.
 *
 * Which stock list this property uses, and whether it has an old list worth showing
 * (the Old Stock tab). Also tells the app whether this user may open Stock Settings
 * (the org switch); the org route checks that again on every call.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { data: property } = await createAdminClient()
      .from("properties")
      .select("organization_id, name, code")
      .eq("id", propertyId)
      .maybeSingle();
    const organizationId = property?.organization_id as string | undefined;
    if (!organizationId) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    const itemSource = await getPropertyStockSource(propertyId);
    const [oldItemCount, canManageSettings] = await Promise.all([
      itemSource === "catalog" ? countRealOldItems(propertyId) : Promise.resolve(0),
      canManageStockSettings(auth.user.id, organizationId),
    ]);

    return NextResponse.json({
      success: true,
      item_source: itemSource,
      old_item_count: oldItemCount,
      organization_id: organizationId,
      // For the QR sheet title and file name (web StockDashboard propertyDetails).
      property_name: property?.name ?? null,
      property_code: property?.code ?? null,
      can_manage_settings: canManageSettings,
    });
  } catch (error) {
    console.error("[saas-mobile-server] stock settings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
