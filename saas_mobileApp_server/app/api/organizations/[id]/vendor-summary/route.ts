import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageOrganization } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

const PAGE = 1000;

/**
 * GET /api/organizations/[id]/vendor-summary?period=today|month|year
 * Port of web GET /api/organizations/[orgId]/vendor-summary (org dashboard "Cafeteria
 * Revenue" and command-center MoreAtAGlance): cafeteria vendor revenue across the
 * organization's properties. Same response shape and calculation as web:
 *  - revenue = sum of vendor_daily_revenue.revenue_amount for the period
 *    (today = revenue_date equals today; month / year = from the first of the month / year;
 *    any other period = all time), dates built exactly like web;
 *  - commission = revenue_amount x vendor commission_rate / 100, per row;
 *  - vendor_count / total_vendors = every vendor row of the property / org;
 *  - properties ranked by revenue, highest first.
 * Differences, on purpose: web checks no permission (service-role client, any caller);
 * here org admins only (canManageOrganization, like the other organizations/[id] routes),
 * and revenue rows are paged past PostgREST's 1000-row cap (web silently stops at 1000).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: orgId } = await params;
    if (!(await canManageOrganization(auth.user.id, orgId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const period = request.nextUrl.searchParams.get("period") || "today";

    const admin = createAdminClient();
    const { data: properties, error: propError } = await admin
      .from("properties")
      .select("id, name")
      .eq("organization_id", orgId);
    if (propError) return NextResponse.json({ error: propError.message }, { status: 500 });

    const propertyIds = (properties ?? []).map((p: any) => p.id as string);
    if (propertyIds.length === 0) {
      return NextResponse.json({
        organization_id: orgId,
        period,
        total_revenue: 0,
        total_commission: 0,
        total_vendors: 0,
        properties: [],
      });
    }

    // Same date strings as web.
    const today = new Date().toISOString().split("T")[0];
    const monthStartStr = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split("T")[0];
    const yearStartStr = new Date(new Date().getFullYear(), 0, 1).toISOString().split("T")[0];

    const fetchRevenue = async () => {
      const rows: { vendor_id: string; property_id: string; revenue_amount: number | null }[] = [];
      for (let from = 0; ; from += PAGE) {
        let q = admin
          .from("vendor_daily_revenue")
          .select("id, vendor_id, property_id, revenue_amount")
          .in("property_id", propertyIds);
        if (period === "today") q = q.eq("revenue_date", today);
        else if (period === "month") q = q.gte("revenue_date", monthStartStr);
        else if (period === "year") q = q.gte("revenue_date", yearStartStr);
        const { data, error } = await q.order("id", { ascending: true }).range(from, from + PAGE - 1);
        if (error) return { rows, error };
        rows.push(...((data ?? []) as any[]));
        if (!data || data.length < PAGE) break;
      }
      return { rows, error: null };
    };

    const [vendorsResult, revenueResult] = await Promise.all([
      admin.from("vendors").select("id, property_id, commission_rate").in("property_id", propertyIds),
      fetchRevenue(),
    ]);
    if (vendorsResult.error) return NextResponse.json({ error: vendorsResult.error.message }, { status: 500 });
    if (revenueResult.error) return NextResponse.json({ error: revenueResult.error.message }, { status: 500 });

    const vendors = (vendorsResult.data ?? []) as { id: string; property_id: string; commission_rate: number | null }[];
    const commissionMap: Record<string, number> = {};
    for (const v of vendors) commissionMap[v.id] = Number(v.commission_rate) || 0;

    const propRevenueMap: Record<string, { revenue: number; commission: number }> = {};
    for (const row of revenueResult.rows) {
      const pid = row.property_id;
      if (!propRevenueMap[pid]) propRevenueMap[pid] = { revenue: 0, commission: 0 };
      const amount = Number(row.revenue_amount) || 0;
      propRevenueMap[pid].revenue += amount;
      propRevenueMap[pid].commission += amount * ((commissionMap[row.vendor_id] || 0) / 100);
    }

    let totalRevenue = 0;
    let totalCommission = 0;
    const propertyBreakdown = (properties ?? []).map((prop: any) => {
      const stats = propRevenueMap[prop.id] || { revenue: 0, commission: 0 };
      const vendorCount = vendors.filter((v) => v.property_id === prop.id).length;
      totalRevenue += stats.revenue;
      totalCommission += stats.commission;
      return {
        property_id: prop.id,
        property_name: prop.name,
        vendor_count: vendorCount,
        total_revenue: stats.revenue,
        total_commission: stats.commission,
      };
    });
    propertyBreakdown.sort((a, b) => b.total_revenue - a.total_revenue);

    return NextResponse.json({
      organization_id: orgId,
      period,
      total_revenue: totalRevenue,
      total_commission: totalCommission,
      total_vendors: vendors.length,
      properties: propertyBreakdown,
    });
  } catch (error) {
    console.error("[saas-mobile-server] org vendor summary GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
