import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/electricity/facility-meters/migrate-legacy  { propertyId }
 *
 * Port of saas_one app/api/properties/[propertyId]/facility-meters/migrate-legacy — the
 * spreadsheet's empty-state "Migrate Old Data": copies the property's active electricity
 * meters (same ids, latest multiplier as constant) into a "Legacy Electricity" sheet and
 * their readings into facility_meter_readings. Web runs it on the caller's RLS session;
 * here the service-role client is limited to the property after getPropertyAccess.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json().catch(() => ({}));
    const propertyId = body?.propertyId || request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();

    // 1. Legacy meters
    const { data: legacyMeters, error: meterErr } = await admin
      .from("electricity_meters")
      .select("*")
      .eq("property_id", propertyId)
      .is("deleted_at", null);
    if (meterErr) throw meterErr;
    if (!legacyMeters || legacyMeters.length === 0) {
      return NextResponse.json({ success: true, message: "No legacy meters found to migrate." });
    }

    // 2. Multipliers to preserve constants
    const { data: multipliers } = await admin
      .from("meter_multipliers")
      .select("*")
      .in("meter_id", legacyMeters.map((m: any) => m.id));

    const latestConstant = (meterId: string) => {
      const mults = (multipliers || [])
        .filter((m: any) => m.meter_id === meterId)
        .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return mults.length > 0 ? mults[0].multiplier_value : 1.0;
    };

    // 3. Default hierarchy
    const { data: category, error: catErr } = await admin
      .from("facility_meter_categories")
      .insert({ property_id: propertyId, name: "Legacy Electricity", meter_type: "electricity" })
      .select("id")
      .single();
    if (catErr) throw catErr;

    const { data: group, error: grpErr } = await admin
      .from("facility_meter_groups")
      .insert({ category_id: category.id, name: "Main Location" })
      .select("id")
      .single();
    if (grpErr) throw grpErr;

    // 4. Meters, same ids
    const meterIdMap: Record<string, string> = {};
    for (const lm of legacyMeters as any[]) {
      const { data: newMeter, error: newMeterErr } = await admin
        .from("facility_meters")
        .insert({ id: lm.id, group_id: group.id, name: lm.name, meter_constant: latestConstant(lm.id) })
        .select("id")
        .single();
      if (newMeterErr) throw newMeterErr;
      meterIdMap[lm.id] = newMeter.id;
    }

    // 5. Historical readings, in chunks of 500
    const { data: legacyReadings } = await admin
      .from("electricity_readings")
      .select("*")
      .in("meter_id", legacyMeters.map((m: any) => m.id));

    if (legacyReadings && legacyReadings.length > 0) {
      const readingsPayload = legacyReadings.map((lr: any) => ({
        meter_id: meterIdMap[lr.meter_id],
        reading_date: lr.reading_date,
        initial_reading: lr.opening_reading,
        final_reading: lr.closing_reading,
        consumption: lr.final_units !== null && lr.final_units !== undefined ? lr.final_units : lr.computed_units,
        meter_constant_used: latestConstant(lr.meter_id),
        is_rollover: false,
      }));
      for (let i = 0; i < readingsPayload.length; i += 500) {
        const { error: readErr } = await admin
          .from("facility_meter_readings")
          .upsert(readingsPayload.slice(i, i + 500), { onConflict: "meter_id,reading_date" });
        if (readErr) throw readErr;
      }
    }

    return NextResponse.json({ success: true, count: legacyMeters.length, readingCount: legacyReadings?.length || 0 });
  } catch (error: any) {
    console.error("[saas-mobile-server] facility-meters migrate-legacy error:", error);
    return NextResponse.json({ error: error?.message || String(error) }, { status: 500 });
  }
}
