import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageOrganization } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

const PAGE = 1000;
const isYmd = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * GET /api/organizations/[id]/diesel/readings?startDate=&endDate=
 * Port of web GET /api/organizations/[orgId]/diesel-readings + /generators (the org
 * "All properties" view of DieselAnalyticsDashboard): diesel readings across the
 * organization's properties (generator name joined), newest first, plus the org's
 * generators and properties so the analytics screen needs one call.
 * Differences, on purpose: org admins only (canManageOrganization, like
 * organizations/[id]/electricity/readings; web relies on RLS) and readings are paged
 * past PostgREST's 1000-row cap.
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
    if (propertyIds.length === 0) {
      return NextResponse.json({ success: true, properties: [], generators: [], readings: [] });
    }

    // Web /organizations/[orgId]/generators: every generator of the org's properties.
    const { data: generators, error: genError } = await admin
      .from("generators")
      .select("*")
      .in("property_id", propertyIds)
      .order("name", { ascending: true });
    if (genError) return NextResponse.json({ error: genError.message }, { status: 500 });

    const readings: any[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = admin
        .from("diesel_readings")
        .select("*, generator:generators(name, capacity_kva)")
        .in("property_id", propertyIds);
      if (startDate) q = q.gte("reading_date", startDate);
      if (endDate) q = q.lte("reading_date", endDate);
      const { data, error } = await q
        .order("reading_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      readings.push(...(data ?? []));
      if (!data || data.length < PAGE) break;
    }

    return NextResponse.json({ success: true, properties: properties ?? [], generators: generators ?? [], readings });
  } catch (error) {
    console.error("[saas-mobile-server] org diesel readings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
