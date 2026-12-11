import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageOrganization } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

const PAGE = 1000;
const istToday = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().split("T")[0];
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().split("T")[0];
};

/**
 * GET /api/organizations/[id]/diesel/summary?period=today|week|month|all — port of web
 * GET /api/organizations/[orgId]/diesel-summary (cross-property diesel ranking for the
 * org admin dashboard). Same response shape and aggregation (litres, kWh, "units" =
 * litres else kWh, refills, today's figures, tank capacity with the 1000 L default,
 * ranked by units). Differences, on purpose:
 *  - org admins only (canManageOrganization); web relies on RLS for any member;
 *  - dates are IST calendar days (web uses UTC);
 *  - total_cost sums the stored computed_cost instead of web's "added litres x ₹90";
 *  - today_total_kwh sums positive per-property kWh (web's reduce has a precedence bug);
 *  - readings are paged past PostgREST's 1000-row cap.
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

    const period = request.nextUrl.searchParams.get("period") || "month";
    const today = istToday();
    let startDate: string;
    if (period === "today") startDate = today;
    else if (period === "week") startDate = addDays(today, -7);
    else if (period === "month") startDate = `${today.slice(0, 7)}-01`;
    else startDate = "1970-01-01";

    const admin = createAdminClient();
    const { data: properties, error: propError } = await admin
      .from("properties")
      .select("id, name, code")
      .eq("organization_id", orgId)
      .order("name", { ascending: true });
    if (propError) return NextResponse.json({ error: propError.message }, { status: 500 });

    const empty = {
      total_litres: 0, total_kwh: 0, total_units: 0, total_cost: 0, refill_count: 0,
      today_total: 0, today_total_kwh: 0, properties_count: 0, total_capacity_litres: 0,
    };
    if (!properties || properties.length === 0) {
      return NextResponse.json({ period, org_summary: empty, ...empty, properties: [] });
    }
    const propertyIds = properties.map((p) => p.id);

    type R = {
      property_id: string; computed_consumed_litres: number | null; reading_date: string;
      diesel_added_litres: number | null; opening_kwh: number | null; closing_kwh: number | null; computed_cost: number | null;
    };
    const readings: R[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await admin
        .from("diesel_readings")
        .select("id, property_id, computed_consumed_litres, reading_date, diesel_added_litres, opening_kwh, closing_kwh, computed_cost")
        .in("property_id", propertyIds)
        .gte("reading_date", startDate)
        .order("reading_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      readings.push(...((data ?? []) as R[]));
      if (!data || data.length < PAGE) break;
    }

    const { data: generators } = await admin
      .from("generators")
      .select("property_id, tank_capacity_litres")
      .in("property_id", propertyIds);

    const aggregated = properties.map((property) => {
      const propReadings = readings.filter((r) => r.property_id === property.id);
      let totalLitres = 0, totalKwh = 0, totalUnits = 0, totalCost = 0;
      propReadings.forEach((r) => {
        const litres = r.computed_consumed_litres || 0;
        const kwh = (r.closing_kwh || 0) - (r.opening_kwh || 0);
        totalLitres += litres;
        totalKwh += kwh > 0 ? kwh : 0;
        totalUnits += litres > 0 ? litres : (kwh > 0 ? kwh : 0);
        totalCost += Number(r.computed_cost) || 0;
      });
      const totalAdded = propReadings.reduce((sum, r) => sum + (r.diesel_added_litres || 0), 0);
      const refills = propReadings.filter((r) => (r.diesel_added_litres || 0) > 0).length;
      const todayReadings = propReadings.filter((r) => r.reading_date === today);
      const todayLitres = todayReadings.reduce((s, r) => s + (r.computed_consumed_litres || 0), 0);
      const todayKwh = todayReadings.reduce((s, r) => s + Math.max(0, (r.closing_kwh || 0) - (r.opening_kwh || 0)), 0);
      const totalCapacity = (generators || [])
        .filter((g: any) => g.property_id === property.id)
        .reduce((sum: number, g: any) => sum + (g.tank_capacity_litres || 1000), 0);

      return {
        property_id: property.id,
        property_name: property.name,
        property_code: property.code,
        period_total_litres: Math.round(totalLitres),
        period_total_kwh: Math.round(totalKwh),
        period_total_units: Math.round(totalUnits),
        period_added_litres: Math.round(totalAdded),
        refill_count: refills,
        total_cost: Math.round(totalCost),
        today_litres: todayLitres,
        today_kwh: todayKwh,
        readings_count: propReadings.length,
        tank_capacity_litres: totalCapacity,
      };
    });

    aggregated.sort((a, b) => b.period_total_units - a.period_total_units);
    const ranked = aggregated.map((item, index) => ({ ...item, rank: index + 1 }));

    const orgTotal = {
      total_litres: ranked.reduce((s, p) => s + p.period_total_litres, 0),
      total_kwh: ranked.reduce((s, p) => s + p.period_total_kwh, 0),
      total_units: ranked.reduce((s, p) => s + p.period_total_units, 0),
      total_cost: ranked.reduce((s, p) => s + p.total_cost, 0),
      refill_count: ranked.reduce((s, p) => s + p.refill_count, 0),
      today_total: ranked.reduce((s, p) => s + p.today_litres, 0),
      today_total_kwh: ranked.reduce((s, p) => s + (p.today_kwh > 0 ? p.today_kwh : 0), 0),
      properties_count: ranked.length,
      total_capacity_litres: ranked.reduce((s, p) => s + p.tank_capacity_litres, 0),
    };

    return NextResponse.json({ period, org_summary: orgTotal, ...orgTotal, properties: ranked });
  } catch (error) {
    console.error("[saas-mobile-server] org diesel summary error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
