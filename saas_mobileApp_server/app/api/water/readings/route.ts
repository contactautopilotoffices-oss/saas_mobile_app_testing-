import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { isInternalPropertyMember } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { invalidateWaterAnalytics } from "../_shared";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");
    const sourceId = searchParams.get("sourceId");
    const month = searchParams.get("month");
    const fromDate = searchParams.get("fromDate");
    const toDate = searchParams.get("toDate");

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

    // Get active source IDs for this property
    let sourceQuery = admin
      .from("water_sources")
      .select("id")
      .eq("property_id", propertyId)
      .eq("is_active", true);
    if (sourceId) sourceQuery = sourceQuery.eq("id", sourceId);

    const { data: sources, error: sourceError } = await sourceQuery;
    if (sourceError) {
      console.error("[saas-mobile-server] water readings GET source error:", sourceError);
      return NextResponse.json({ error: sourceError.message }, { status: 500 });
    }

    const sourceIds = (sources ?? []).map((s) => s.id);
    if (sourceIds.length === 0) {
      return NextResponse.json({ success: true, readings: [] });
    }

    let readingQuery = admin
      .from("water_readings")
      .select("*, source:water_sources(name, source_type), user:users!water_readings_created_by_fkey(full_name)")
      .in("source_id", sourceIds);

    if (month) {
      readingQuery = readingQuery.gte("reading_date", `${month}-01`).lt("reading_date", getNextMonth(month));
    } else {
      if (fromDate) readingQuery = readingQuery.gte("reading_date", fromDate);
      if (toDate) readingQuery = readingQuery.lte("reading_date", toDate);
    }

    readingQuery = readingQuery.order("reading_date", { ascending: false });

    const { data: readings, error } = await readingQuery;

    if (error) {
      console.error("[saas-mobile-server] water readings GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, readings: readings ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] water readings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

function getNextMonth(month: string): string {
  const [year, m] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, m, 1));
  return date.toISOString().split("T")[0];
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const propertyId = body.propertyId || body.property_id;
    const readings = Array.isArray(body.readings) ? body.readings : [body];

    if (!propertyId || readings.length === 0) {
      return NextResponse.json({ error: "Missing propertyId or readings" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Web guardProperty: tenants, clients, residents and vendors are refused (saas_one backend/lib/auth/callerAccess.ts).
    if (!(await isInternalPropertyMember(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    for (const reading of readings) {
      if (!reading?.source_id || !reading?.reading_date) {
        return NextResponse.json({ error: "Missing reading fields" }, { status: 400 });
      }
    }

    const admin = createAdminClient();

    // Every source in the batch must belong to this property.
    const sourceIds = Array.from(new Set(readings.map((r: any) => String(r.source_id))));
    const { data: ownedSources, error: ownedError } = await admin
      .from("water_sources")
      .select("id")
      .eq("property_id", propertyId)
      .in("id", sourceIds);
    if (ownedError) {
      console.error("[saas-mobile-server] water readings POST source check error:", ownedError);
      return NextResponse.json({ error: ownedError.message }, { status: 500 });
    }
    if ((ownedSources ?? []).length !== sourceIds.length) {
      return NextResponse.json({ error: "Source does not belong to this property" }, { status: 403 });
    }

    // Same as the web app: the tariff effective on the reading date
    // (latest effective_from <= reading_date). If none is effective yet the
    // reading is stored with rate 0, cost 0 and no tariff — never a future tariff.
    const nowIso = new Date().toISOString();
    const payloads = await Promise.all(
      readings.map(async (reading: any) => {
        const { data: tariffData, error: tariffError } = await admin
          .from("water_tariffs")
          .select("id, rate_per_unit")
          .eq("source_id", reading.source_id)
          .lte("effective_from", reading.reading_date)
          .order("effective_from", { ascending: false })
          .limit(1);
        if (tariffError) throw tariffError;

        const tariff = (tariffData ?? [])[0] as { id: string; rate_per_unit: number } | undefined;
        const tariffRate = Number(tariff?.rate_per_unit) || 0;
        const quantity = Number(reading.quantity) || 0;

        return {
          source_id: reading.source_id,
          reading_date: reading.reading_date,
          quantity,
          tariff_id: tariff?.id ?? null,
          tariff_rate_used: tariffRate,
          computed_cost: quantity * tariffRate,
          created_by: auth.user!.id,
          updated_by: auth.user!.id,
          updated_at: nowIso,
        };
      })
    );

    // One upsert for the whole batch, keyed on the (source_id, reading_date) unique constraint.
    const { data: savedReadings, error: upsertError } = await admin
      .from("water_readings")
      .upsert(payloads, { onConflict: "source_id,reading_date" })
      .select("*");

    if (upsertError) {
      console.error("[saas-mobile-server] water readings POST upsert error:", upsertError);
      return NextResponse.json({ error: "Failed to save water readings" }, { status: 500 });
    }

    await invalidateWaterAnalytics(propertyId);

    return NextResponse.json({ success: true, readings: savedReadings ?? [] }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] water readings POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
