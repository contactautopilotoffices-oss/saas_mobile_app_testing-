import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";
import { addDaysYmd } from "../_lib/facility";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data, error } = await admin.from("grid_tariffs").select("*").eq("property_id", propertyId).order("effective_from", { ascending: false });
    if (error) return NextResponse.json({ error: "Failed to fetch tariffs" }, { status: 500 });
    return NextResponse.json({ tariffs: data ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] electricity tariffs GET error:", error);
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
    const propertyId = body.propertyId || body.property_id;
    if (!propertyId || !body.rate_per_unit || !body.effective_from) return NextResponse.json({ error: "Missing tariff fields" }, { status: 400 });
    if (!(await canManageProperty(auth.user.id, propertyId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const effectiveFrom = String(body.effective_from);
    // Web grid-tariffs POST stores an optional effective_to with the new version.
    const effectiveTo = body.effective_to ? String(body.effective_to).slice(0, 10) : null;
    if (effectiveTo && (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveTo) || effectiveTo < effectiveFrom.slice(0, 10))) {
      return NextResponse.json({ error: "effective_to must be a date on or after effective_from" }, { status: 400 });
    }

    const admin = createAdminClient();
    const dayBeforeStr = addDaysYmd(effectiveFrom, -1);

    await admin
      .from("grid_tariffs")
      .update({ effective_to: dayBeforeStr })
      .eq("property_id", propertyId)
      .is("effective_to", null)
      .lt("effective_from", effectiveFrom);

    const { data, error } = await admin
      .from("grid_tariffs")
      .insert({
        property_id: propertyId,
        rate_per_unit: body.rate_per_unit,
        utility_provider: body.utility_provider ?? null,
        unit_type: body.unit_type ?? "kVAh",
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        created_by: auth.user.id,
      })
      .select("*")
      .single();
    if (error) return NextResponse.json({ error: "Failed to create tariff" }, { status: 500 });

    // Retroactive recalculation for tariffs
    const { data: readingsToUpdate } = await admin
      .from("electricity_readings")
      .select("*")
      .eq("property_id", propertyId)
      .gte("reading_date", effectiveFrom);

    if (readingsToUpdate && readingsToUpdate.length > 0) {
      for (const reading of readingsToUpdate) {
        const computedCost = Number(reading.final_units) * body.rate_per_unit;

        await admin.from("electricity_readings").update({
          tariff_id: data.id,
          tariff_rate_used: body.rate_per_unit,
          computed_cost: computedCost
        }).eq("id", reading.id);
      }
    }

    return NextResponse.json({ success: true, tariff: data }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] electricity tariffs POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
