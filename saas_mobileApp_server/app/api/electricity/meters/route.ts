import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensureFacilityMeter, istToday, normaliseMultiplierInput } from "../_lib/facility";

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

    const admin = createAdminClient();
    const { data: meters, error } = await admin
      .from("electricity_meters")
      .select("*")
      .eq("property_id", propertyId)
      .is("deleted_at", null)
      .order("name", { ascending: true });

    if (error) {
      console.error("[saas-mobile-server] electricity meters GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, meters: meters ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] electricity meters GET error:", error);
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
    const propertyId = body?.property_id || body?.propertyId;

    if (!propertyId) {
      return NextResponse.json({ error: "Missing property_id" }, { status: 400 });
    }
    if (!body?.name || !String(body.name).trim()) {
      return NextResponse.json({ error: "Meter name is required" }, { status: 400 });
    }

    const hasAccess = await canManageProperty(auth.user.id, propertyId);
    if (!hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const lastReading = Number(body.last_reading) || 0;

    // 1. Create the meter (allow-listed columns, same defaults as web electricity-meters POST)
    const { data: meter, error } = await admin
      .from("electricity_meters")
      .insert({
        property_id: propertyId,
        name: String(body.name).trim(),
        meter_number: body.meter_number || null,
        meter_type: body.meter_type || "main",
        max_load_kw: body.max_load_kw || null,
        status: body.status || "active",
        last_reading: lastReading,
      })
      .select()
      .single();

    if (error || !meter) {
      console.error("[saas-mobile-server] electricity meters POST error:", error);
      return NextResponse.json({ error: error?.message ?? "Failed to create meter" }, { status: 500 });
    }

    const today = istToday();

    // 2. Initial multiplier (generated multiplier_value is never written)
    let multiplierValue = 1;
    let multiplierId: string | null = null;
    if (body.initial_multiplier) {
      const m = normaliseMultiplierInput(body.initial_multiplier);
      const { data: mult, error: multError } = await admin
        .from("meter_multipliers")
        .insert({
          meter_id: meter.id,
          ct_ratio_primary: m.ct_ratio_primary,
          ct_ratio_secondary: m.ct_ratio_secondary,
          pt_ratio_primary: m.pt_ratio_primary,
          pt_ratio_secondary: m.pt_ratio_secondary,
          meter_constant: m.meter_constant,
          effective_from: body.initial_multiplier.effective_from || today,
          reason: "Initial configuration",
          created_by: auth.user.id,
        })
        .select()
        .single();
      if (multError) {
        console.error("[saas-mobile-server] initial multiplier insert failed:", multError);
      } else if (mult) {
        multiplierId = mult.id;
        multiplierValue = Number(mult.multiplier_value) || 1;
      }
    }

    // 3. Initial setup reading when the meter starts above zero (web electricity-meters:98-143)
    if (lastReading > 0) {
      let tariffId: string | null = null;
      let tariffRate = 0;
      const { data: tData } = await admin.rpc("get_active_grid_tariff", { p_property_id: propertyId, p_date: today });
      const t = (tData as any[] | null)?.[0];
      if (t) {
        tariffId = t.id;
        tariffRate = Number(t.rate_per_unit) || 0;
      }
      const finalUnits = lastReading * multiplierValue;
      const { error: readingError } = await admin.from("electricity_readings").insert({
        property_id: propertyId,
        meter_id: meter.id,
        reading_date: today,
        opening_reading: 0,
        closing_reading: lastReading,
        final_units: finalUnits,
        multiplier_id: multiplierId,
        multiplier_value_used: multiplierValue,
        tariff_id: tariffId,
        tariff_rate_used: tariffRate,
        computed_cost: finalUnits * tariffRate,
        notes: "Initial setup reading",
        created_by: auth.user.id,
      });
      if (readingError) {
        console.error("[saas-mobile-server] initial reading insert failed:", readingError);
      }
    }

    // 4. Dual-write to facility_meters (Uncategorized / Default, same id)
    await ensureFacilityMeter(admin, propertyId, { id: meter.id, name: meter.name }, multiplierValue);

    return NextResponse.json({ success: true, meter }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] electricity meters POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
