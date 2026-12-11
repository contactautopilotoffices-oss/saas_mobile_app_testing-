import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageOrganization } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

const PAGE = 1000;
const isYmd = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * GET /api/organizations/[id]/electricity/readings?startDate=&endDate=
 * Port of web GET /api/organizations/[orgId]/electricity-readings (org-wide
 * analytics + OCR center): readings of MAIN meters across the organization's
 * properties, with meter, property and logger joined, newest first.
 * Also returns the org's properties and main meters so the analytics screen
 * needs one call (web fetches /organizations/[orgId]/electricity-meters too).
 * Differences, on purpose: org admins only (canManageOrganization; web relies on
 * RLS) and readings are paged past PostgREST's 1000-row cap.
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
    const sp = request.nextUrl.searchParams;
    const startDate = sp.get("startDate");
    const endDate = sp.get("endDate");
    if ((startDate && !isYmd(startDate)) || (endDate && !isYmd(endDate))) {
      return NextResponse.json({ error: "Dates must be YYYY-MM-DD" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: properties, error: propError } = await admin
      .from("properties")
      .select("id, name, code")
      .eq("organization_id", orgId)
      .order("name", { ascending: true });
    if (propError) return NextResponse.json({ error: propError.message }, { status: 500 });
    const propertyIds = (properties ?? []).map((p: any) => p.id as string);
    if (propertyIds.length === 0) return NextResponse.json({ success: true, properties: [], meters: [], readings: [] });

    const { data: meters, error: meterError } = await admin
      .from("electricity_meters")
      .select("*")
      .in("property_id", propertyIds)
      .eq("meter_type", "main")
      .is("deleted_at", null)
      .order("name", { ascending: true });
    if (meterError) return NextResponse.json({ error: meterError.message }, { status: 500 });

    const readings: any[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = admin
        .from("electricity_readings")
        .select(
          "*, meter:electricity_meters!inner(name, meter_type, meter_number), property:properties!inner(id, name, organization_id), created_by_user:users(full_name)",
        )
        .in("property_id", propertyIds)
        .eq("meter.meter_type", "main");
      if (startDate) q = q.gte("reading_date", startDate);
      if (endDate) q = q.lte("reading_date", endDate);
      const { data, error } = await q
        .order("reading_date", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      readings.push(...(data ?? []));
      if (!data || data.length < PAGE) break;
    }

    return NextResponse.json({ success: true, properties: properties ?? [], meters: meters ?? [], readings });
  } catch (error) {
    console.error("[saas-mobile-server] org electricity readings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
