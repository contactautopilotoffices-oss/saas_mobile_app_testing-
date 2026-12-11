import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canWritePropertyMemberData } from "@/lib/authorization";
import { addDaysYmd, applyMultiplierToReadings, normaliseMultiplierInput } from "../_lib/facility";

/**
 * Meter multipliers (time-versioned CT/PT ratios).
 * Mirrors saas_one /api/properties/[propertyId]/meter-multipliers:
 * reads for any property member, writes for any property member
 * ("Multiplier editing open to all roles").
 */

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const meterId = request.nextUrl.searchParams.get("meterId");
    const propertyIdParam = request.nextUrl.searchParams.get("propertyId");
    if (!meterId && !propertyIdParam) {
      return NextResponse.json({ error: "Missing meterId or propertyId" }, { status: 400 });
    }

    const admin = createAdminClient();

    if (meterId) {
      const { data: meter } = await admin.from("electricity_meters").select("property_id").eq("id", meterId).maybeSingle();
      if (!meter) return NextResponse.json({ error: "Meter not found" }, { status: 404 });
      if (propertyIdParam && propertyIdParam !== meter.property_id) {
        return NextResponse.json({ error: "Meter not found" }, { status: 404 });
      }
      const access = await getPropertyAccess(auth.user.id, meter.property_id);
      if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

      const { data, error } = await admin
        .from("meter_multipliers")
        .select("*")
        .eq("meter_id", meterId)
        .order("effective_from", { ascending: false });
      if (error) return NextResponse.json({ error: "Failed to fetch meter multipliers" }, { status: 500 });
      return NextResponse.json({ data: data ?? [] });
    }

    // All multipliers for every meter of the property
    const propertyId = propertyIdParam as string;
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { data: meters } = await admin.from("electricity_meters").select("id").eq("property_id", propertyId);
    const meterIds = (meters ?? []).map((m: { id: string }) => m.id);
    if (meterIds.length === 0) return NextResponse.json({ data: [] });

    const { data, error } = await admin
      .from("meter_multipliers")
      .select("*")
      .in("meter_id", meterIds)
      .order("effective_from", { ascending: false });
    if (error) return NextResponse.json({ error: "Failed to fetch meter multipliers" }, { status: 500 });
    return NextResponse.json({ data: data ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] meter_multipliers GET error:", error);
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
    const meterId = body?.meter_id || body?.meterId;
    if (!meterId || !body?.effective_from) {
      return NextResponse.json({ error: "meter_id and effective_from are required" }, { status: 400 });
    }

    const admin = createAdminClient();

    const { data: meter } = await admin.from("electricity_meters").select("id, property_id").eq("id", meterId).maybeSingle();
    if (!meter) return NextResponse.json({ error: "Meter not found" }, { status: 404 });
    const requestedProperty = body.property_id || body.propertyId;
    if (requestedProperty && requestedProperty !== meter.property_id) {
      return NextResponse.json({ error: "Meter not found in this property" }, { status: 404 });
    }
    const propertyId: string = meter.property_id;
    if (!(await canWritePropertyMemberData(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Web defaults: CT 200/5, PT 11000/110, constant 1
    const m = normaliseMultiplierInput(body);
    const effectiveFrom = String(body.effective_from);
    const effectiveTo: string | null = body.effective_to || null;
    const updateExistingId: string | undefined = body.updateExistingId || undefined;
    const retro = !!body.retroactivelyUpdate;

    // ── Edit a specific version in place ────────────────────────────────────
    if (updateExistingId) {
      const { data, error } = await admin
        .from("meter_multipliers")
        .update({
          ct_ratio_primary: m.ct_ratio_primary,
          ct_ratio_secondary: m.ct_ratio_secondary,
          pt_ratio_primary: m.pt_ratio_primary,
          pt_ratio_secondary: m.pt_ratio_secondary,
          meter_constant: m.meter_constant,
          reason: body.reason || null,
        })
        .eq("id", updateExistingId)
        .eq("meter_id", meterId)
        .select()
        .maybeSingle();
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      if (!data) return NextResponse.json({ error: "Multiplier not found" }, { status: 404 });

      if (retro) {
        await applyMultiplierToReadings(admin, propertyId, meterId, effectiveFrom, m.multiplier_value, null);
      }
      await syncFacilityConstant(admin, meterId, m.multiplier_value);
      return NextResponse.json({ success: true, data });
    }

    // ── New version: replace every overlapping version (web behaviour) ──────
    const { data: allMultipliers, error: fetchError } = await admin
      .from("meter_multipliers")
      .select("*")
      .eq("meter_id", meterId)
      .order("effective_from", { ascending: true });
    if (fetchError) return NextResponse.json({ error: fetchError.message }, { status: 500 });

    const end = (d: string | null) => d || "9999-12-31";
    const overlapping = (allMultipliers ?? []).filter(
      (x: any) => effectiveFrom <= end(x.effective_to) && end(effectiveTo) >= x.effective_from,
    );

    if (overlapping.length > 0) {
      const ids = overlapping.map((x: any) => x.id);
      // Readings reference multipliers without ON DELETE; detach first so the delete cannot fail.
      await admin.from("electricity_readings").update({ multiplier_id: null }).in("multiplier_id", ids);
      const { error: delError } = await admin.from("meter_multipliers").delete().in("id", ids);
      if (delError) return NextResponse.json({ error: delError.message }, { status: 500 });
    }

    let newEffectiveTo = effectiveTo;
    const following = (allMultipliers ?? []).find((x: any) => effectiveTo !== null && x.effective_from > effectiveTo);
    if (following && newEffectiveTo && following.effective_from === addDaysYmd(newEffectiveTo, 1)) {
      newEffectiveTo = following.effective_to;
    }

    const { data, error } = await admin
      .from("meter_multipliers")
      .insert({
        meter_id: meterId,
        ct_ratio_primary: m.ct_ratio_primary,
        ct_ratio_secondary: m.ct_ratio_secondary,
        pt_ratio_primary: m.pt_ratio_primary,
        pt_ratio_secondary: m.pt_ratio_secondary,
        meter_constant: m.meter_constant,
        effective_from: effectiveFrom,
        effective_to: newEffectiveTo,
        reason: body.reason || null,
        created_by: auth.user.id,
      })
      .select("*")
      .single();
    if (error) return NextResponse.json({ error: error.message || "Failed to create multiplier" }, { status: 500 });

    if (retro) {
      await applyMultiplierToReadings(admin, propertyId, meterId, effectiveFrom, m.multiplier_value, data.id);
    }
    await syncFacilityConstant(admin, meterId, m.multiplier_value);

    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] meter_multipliers POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

async function syncFacilityConstant(admin: ReturnType<typeof createAdminClient>, meterId: string, value: number) {
  const { error } = await admin.from("facility_meters").update({ meter_constant: value }).eq("id", meterId);
  if (error) console.warn("[saas-mobile-server] Could not sync facility_meters:", error);
}
