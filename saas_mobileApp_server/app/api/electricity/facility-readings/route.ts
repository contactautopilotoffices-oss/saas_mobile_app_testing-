import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Spreadsheet (facility) meter readings — port of saas_one
 * app/api/properties/[propertyId]/facility-readings/route.ts, which backs the web
 * ElectricitySpreadsheetLogger.
 *
 *   GET  /api/electricity/facility-readings?propertyId=&month=YYYY-MM&categoryId=
 *        The month's facility_meter_readings for every meter in the category, plus the
 *        latest reading before the month per meter (the carry-forward seed). For an
 *        electricity category the legacy electricity_readings rows are merged in where
 *        no facility row exists for that meter/date — same merge as web.
 *
 *   POST /api/electricity/facility-readings  { propertyId, readings: [...] }
 *        Bulk upsert on (meter_id, reading_date). For an electricity category, also the
 *        web dual-write to electricity_readings (tariff from get_active_grid_tariff for
 *        the batch's first date, cost = consumption x rate) and electricity_meters.last_reading.
 *
 * Mobile: web reads/writes with the caller's RLS-scoped session client; this server uses the
 * service-role client, so the same scope is enforced explicitly: property access via
 * getPropertyAccess (like GET /api/electricity/facility-meters) and every category/meter id
 * must belong to that property's spreadsheet.
 */

const MONTH_RE = /^\d{4}-\d{2}$/;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BATCH = 2000;

type Admin = ReturnType<typeof createAdminClient>;

async function authorise(request: NextRequest, propertyId: string | null) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return { error: auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!propertyId || propertyId === "undefined" || propertyId === "null") {
    return { error: NextResponse.json({ error: "propertyId is required" }, { status: 400 }) };
  }
  const access = await getPropertyAccess(auth.user.id, propertyId);
  if (!access.authorized) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { user: auth.user };
}

/** Meter ids of the property's spreadsheet, with their category's meter_type. */
async function propertyFacilityMeters(admin: Admin, propertyId: string, categoryId?: string) {
  let catQuery = admin.from("facility_meter_categories").select("id, meter_type").eq("property_id", propertyId);
  if (categoryId) catQuery = catQuery.eq("id", categoryId);
  const { data: cats, error: catErr } = await catQuery;
  if (catErr) throw catErr;
  const catType = new Map<string, string | null>((cats ?? []).map((c: any) => [c.id, c.meter_type ?? null]));
  if (catType.size === 0) return { meters: new Map<string, string | null>(), categoryFound: false };

  const { data: groups, error: grpErr } = await admin
    .from("facility_meter_groups").select("id, category_id").in("category_id", [...catType.keys()]);
  if (grpErr) throw grpErr;
  const groupCat = new Map<string, string>((groups ?? []).map((g: any) => [g.id, g.category_id]));

  const meters = new Map<string, string | null>();
  if (groupCat.size > 0) {
    const { data: mData, error: mErr } = await admin
      .from("facility_meters").select("id, group_id").in("group_id", [...groupCat.keys()]);
    if (mErr) throw mErr;
    for (const m of mData ?? []) {
      meters.set((m as any).id, catType.get(groupCat.get((m as any).group_id) || "") ?? null);
    }
  }
  return { meters, categoryFound: true };
}

const legacyToFacility = (lr: any) => ({
  meter_id: lr.meter_id,
  reading_date: lr.reading_date,
  initial_reading: lr.opening_reading,
  final_reading: lr.closing_reading,
  consumption: lr.final_units,
  meter_constant_used: lr.multiplier_value_used,
  is_rollover: false,
});

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const propertyId = sp.get("propertyId");
    const gate = await authorise(request, propertyId);
    if (gate.error) return gate.error;

    const month = sp.get("month");
    const categoryId = sp.get("categoryId");
    if (!month || !categoryId) {
      return NextResponse.json({ error: "Missing month or categoryId" }, { status: 400 });
    }
    if (!MONTH_RE.test(month)) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });

    const startDate = `${month}-01`;
    const next = new Date(`${startDate}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const endDate = next.toISOString().slice(0, 10);

    const admin = createAdminClient();
    const { meters, categoryFound } = await propertyFacilityMeters(admin, propertyId as string, categoryId);
    if (!categoryFound) return NextResponse.json({ error: "Unknown sheet for this property" }, { status: 404 });
    const meterIds = [...meters.keys()];
    if (meterIds.length === 0) return NextResponse.json({ readings: [] });
    const isElectricity = [...meters.values()][0] === "electricity";

    const [{ data: readings, error }, { data: prevReadings, error: prevError }] = await Promise.all([
      admin.from("facility_meter_readings").select("*")
        .in("meter_id", meterIds).gte("reading_date", startDate).lt("reading_date", endDate).limit(10000),
      admin.from("facility_meter_readings").select("*")
        .in("meter_id", meterIds).lt("reading_date", startDate).order("reading_date", { ascending: false }).limit(10000),
    ]);
    if (error) throw error;
    if (prevError) throw prevError;

    const mergedReadings: any[] = readings ? [...readings] : [];
    const mergedPrevReadings: any[] = prevReadings ? [...prevReadings] : [];

    if (isElectricity) {
      const [{ data: legacyReadings }, { data: legacyPrev }] = await Promise.all([
        admin.from("electricity_readings").select("*")
          .in("meter_id", meterIds).gte("reading_date", startDate).lt("reading_date", endDate).limit(10000),
        admin.from("electricity_readings").select("*")
          .in("meter_id", meterIds).lt("reading_date", startDate).order("reading_date", { ascending: false }).limit(10000),
      ]);

      if (legacyReadings && legacyReadings.length > 0) {
        const existingKeys = new Set(mergedReadings.map((r) => `${r.meter_id}_${r.reading_date}`));
        for (const lr of legacyReadings) {
          if (!existingKeys.has(`${lr.meter_id}_${lr.reading_date}`)) mergedReadings.push(legacyToFacility(lr));
        }
      }
      if (legacyPrev && legacyPrev.length > 0) {
        const existingKeys = new Set(mergedPrevReadings.map((r) => `${r.meter_id}_${r.reading_date}`));
        for (const lr of legacyPrev) {
          if (!existingKeys.has(`${lr.meter_id}_${lr.reading_date}`)) mergedPrevReadings.push(legacyToFacility(lr));
        }
        mergedPrevReadings.sort((a, b) => new Date(b.reading_date).getTime() - new Date(a.reading_date).getTime());
      }
    }

    const latestPrevMap = new Map<string, any>();
    for (const pr of mergedPrevReadings) {
      if (!latestPrevMap.has(pr.meter_id)) latestPrevMap.set(pr.meter_id, pr);
    }

    // Web returns the bare array; wrapped here because serverApi unwraps only `data`.
    return NextResponse.json({ readings: [...mergedReadings, ...latestPrevMap.values()] });
  } catch (error: any) {
    console.error("[saas-mobile-server] facility-readings GET error:", error);
    return NextResponse.json({ error: error?.message || String(error) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const propertyId = body?.propertyId || body?.property_id || null;
    const gate = await authorise(request, propertyId);
    if (gate.error) return gate.error;
    const user = gate.user!;

    const readings = body?.readings;
    if (!readings || !Array.isArray(readings)) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }
    if (readings.length === 0) return NextResponse.json({ success: true, count: 0 });
    if (readings.length > MAX_BATCH) {
      return NextResponse.json({ error: `At most ${MAX_BATCH} readings per request` }, { status: 400 });
    }

    const admin = createAdminClient();
    const { meters } = await propertyFacilityMeters(admin, propertyId);
    for (const r of readings) {
      if (!r?.meter_id || !meters.has(r.meter_id)) {
        return NextResponse.json({ error: "Meter not found in this property" }, { status: 404 });
      }
      if (!YMD_RE.test(String(r.reading_date || ""))) {
        return NextResponse.json({ error: "reading_date must be YYYY-MM-DD" }, { status: 400 });
      }
    }

    // Web: the batch is treated as electricity when its first meter's sheet is electricity.
    const isElectricity = meters.get(readings[0].meter_id) === "electricity";

    const payload = readings.map((r: any) => ({
      meter_id: r.meter_id,
      reading_date: r.reading_date,
      initial_reading: r.initial_reading,
      final_reading: r.final_reading,
      consumption: r.consumption,
      meter_constant_used: r.meter_constant_used || 1.0,
      is_rollover: r.is_rollover || false,
      created_by: user.id,
      updated_at: new Date().toISOString(),
    }));

    const { error } = await admin
      .from("facility_meter_readings")
      .upsert(payload, { onConflict: "meter_id,reading_date", ignoreDuplicates: false });
    if (error) throw error;

    if (isElectricity) {
      // --- Dual write to the legacy table (web) — one tariff lookup for the whole batch ---
      let tariffId: string | null = null;
      let tariffRate = 0;
      try {
        const sampleDate = readings[0]?.reading_date || new Date().toISOString().split("T")[0];
        const { data: tariffData } = await admin.rpc("get_active_grid_tariff", {
          p_property_id: propertyId,
          p_date: sampleDate,
        });
        if (Array.isArray(tariffData) && tariffData.length > 0) {
          tariffId = tariffData[0].id;
          tariffRate = tariffData[0].rate_per_unit || 0;
        }
      } catch (e) {
        console.warn("[saas-mobile-server] facility-readings tariff lookup failed", e);
      }

      const legacyPayload = readings.map((r: any) => ({
        property_id: propertyId,
        meter_id: r.meter_id,
        reading_date: r.reading_date,
        opening_reading: r.initial_reading,
        closing_reading: r.final_reading,
        final_units: r.consumption,
        multiplier_value_used: r.meter_constant_used || 1.0,
        tariff_id: tariffId,
        tariff_rate_used: tariffRate,
        computed_cost: (r.consumption || 0) * tariffRate,
        created_by: user.id,
        updated_at: new Date().toISOString(),
      }));

      const { error: legacyError } = await admin
        .from("electricity_readings")
        .upsert(legacyPayload, { onConflict: "meter_id,reading_date", ignoreDuplicates: false });

      if (legacyError) {
        console.warn("[saas-mobile-server] legacy electricity_readings upsert fallback:", legacyError.message);
        await Promise.all(legacyPayload.map(async (reading: any) => {
          const { data: existing } = await admin
            .from("electricity_readings")
            .select("id")
            .eq("meter_id", reading.meter_id)
            .eq("reading_date", reading.reading_date)
            .maybeSingle();
          if (existing) await admin.from("electricity_readings").update(reading).eq("id", existing.id);
          else await admin.from("electricity_readings").insert(reading);
        }));
      }

      await Promise.all(
        readings
          .filter((r: any) => r.final_reading !== null && r.final_reading !== undefined)
          .map((r: any) =>
            admin
              .from("electricity_meters")
              .update({ last_reading: r.final_reading, updated_at: new Date().toISOString() })
              .eq("id", r.meter_id),
          ),
      );
    }

    return NextResponse.json({ success: true, count: payload.length });
  } catch (error: any) {
    console.error("[saas-mobile-server] facility-readings POST error:", error);
    return NextResponse.json({ error: error?.message || String(error) }, { status: 500 });
  }
}
