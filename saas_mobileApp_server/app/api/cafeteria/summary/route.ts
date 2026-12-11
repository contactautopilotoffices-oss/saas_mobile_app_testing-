import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { istMonthStart, istToday, resolveVendorScope } from "../_shared";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");
    const period = searchParams.get("period") || "today"; // today | month | all

    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // Vendor isolation: vendor / food_vendor users only see their own vendor's summary
    const allowedVendorIds = await resolveVendorScope(admin, access.role, auth.user.id, propertyId);
    if (allowedVendorIds && allowedVendorIds.length === 0) {
      return NextResponse.json({
        success: true,
        property_id: propertyId,
        period,
        total_revenue: 0,
        total_commission: 0,
        total_vendors: 0,
        active_vendors: 0,
      });
    }

    // Every vendor of the property (web counts all, and reports active separately).
    let vendorQuery = admin
      .from("vendors")
      .select("id, commission_rate, status")
      .eq("property_id", propertyId);

    if (allowedVendorIds) {
      vendorQuery = vendorQuery.in("id", allowedVendorIds);
    }

    const { data: vendors, error: vendorsError } = await vendorQuery;

    if (vendorsError) {
      console.error("[saas-mobile-server] cafeteria summary vendors error:", vendorsError);
      return NextResponse.json({ error: vendorsError.message }, { status: 500 });
    }

    // Revenue rows by property + date (IST), as the web vendor-summary does.
    const today = istToday();
    let revenueQuery = admin
      .from("vendor_daily_revenue")
      .select("vendor_id, revenue_amount")
      .eq("property_id", propertyId);

    if (allowedVendorIds) revenueQuery = revenueQuery.in("vendor_id", allowedVendorIds);
    if (period === "today") revenueQuery = revenueQuery.eq("revenue_date", today);
    else if (period === "month") revenueQuery = revenueQuery.gte("revenue_date", istMonthStart());
    // "all" -> no date filter

    const { data: revenues, error: revenueError } = await revenueQuery;

    if (revenueError) {
      console.error("[saas-mobile-server] cafeteria summary revenue error:", revenueError);
      return NextResponse.json({ error: revenueError.message }, { status: 500 });
    }

    const commissionMap = new Map((vendors ?? []).map((v) => [v.id, Number(v.commission_rate) || 0]));
    let totalRevenue = 0;
    let totalCommission = 0;
    for (const r of revenues ?? []) {
      const amount = Number(r.revenue_amount) || 0;
      totalRevenue += amount;
      totalCommission += amount * ((commissionMap.get(r.vendor_id) || 0) / 100);
    }

    return NextResponse.json({
      success: true,
      property_id: propertyId,
      period,
      total_revenue: totalRevenue,
      total_commission: totalCommission,
      total_vendors: (vendors ?? []).length,
      active_vendors: (vendors ?? []).filter((v) => v.status === "active").length,
    });
  } catch (error) {
    console.error("[saas-mobile-server] cafeteria summary GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
