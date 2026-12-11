import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { isInternalPropertyMember } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createWaterTariff, invalidateWaterAnalytics } from "../_shared";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");

    if (!propertyId || propertyId === 'undefined' || propertyId === 'null') {
      return NextResponse.json({ error: 'propertyId is required' }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Web guardProperty: tenants, clients, residents and vendors are refused (saas_one backend/lib/auth/callerAccess.ts).
    if (!(await isInternalPropertyMember(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: tariffs, error } = await admin
      .from("water_tariffs")
      .select("*, source:water_sources!inner(property_id)")
      .eq("source.property_id", propertyId)
      .order("effective_from", { ascending: false });

    if (error) {
      console.error("[saas-mobile-server] water tariffs GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, tariffs: tariffs ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] water tariffs GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const sourceId = body.source_id;
    const propertyId = body.property_id;
    const rate = Number(body.rate_per_unit);

    // Web accepts a 0 rate and defaults effective_from to today.
    if (!sourceId || !propertyId || body.rate_per_unit === undefined || body.rate_per_unit === null || body.rate_per_unit === "") {
      return NextResponse.json({ error: "Missing tariff fields" }, { status: 400 });
    }
    if (!Number.isFinite(rate) || rate < 0) {
      return NextResponse.json({ error: "Invalid rate_per_unit" }, { status: 400 });
    }
    if (body.effective_from && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.effective_from))) {
      return NextResponse.json({ error: "Invalid effective_from" }, { status: 400 });
    }

    // Web: any active property member may add a tariff.
    const hasAccess = await isInternalPropertyMember(auth.user.id, propertyId);
    if (!hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // The source must belong to the property the caller was authorised for.
    const { data: source } = await admin
      .from("water_sources")
      .select("id")
      .eq("id", sourceId)
      .eq("property_id", propertyId)
      .maybeSingle();
    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }

    // Closes every open-ended tariff of the source, then inserts the new one.
    const { data, error } = await createWaterTariff(admin, {
      sourceId,
      ratePerUnit: rate,
      effectiveFrom: body.effective_from || null,
      userId: auth.user.id,
    });

    if (error) {
      console.error("[saas-mobile-server] water tariffs POST error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await invalidateWaterAnalytics(propertyId);

    return NextResponse.json({ success: true, tariff: data }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] water tariffs POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
