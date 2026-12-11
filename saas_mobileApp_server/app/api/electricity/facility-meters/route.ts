import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/electricity/facility-meters?propertyId=
 *
 * Property-scoped read of the spreadsheet layout (categories -> groups -> meters),
 * like saas_one /api/properties/[propertyId]/facility-meters. Groups and meters
 * have no property_id column, so they are reached only through this property's
 * categories (the old unfiltered /api/query reads returned every org's rows).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();

    const { data: categories, error: catError } = await admin
      .from("facility_meter_categories")
      .select("*")
      .eq("property_id", propertyId)
      .order("order_index", { ascending: true });
    if (catError) return NextResponse.json({ error: catError.message }, { status: 500 });

    const categoryIds = (categories ?? []).map((c: { id: string }) => c.id);
    if (categoryIds.length === 0) {
      return NextResponse.json({ success: true, categories: [], groups: [], meters: [] });
    }

    const { data: groups, error: grpError } = await admin
      .from("facility_meter_groups")
      .select("*")
      .in("category_id", categoryIds)
      .order("order_index", { ascending: true });
    if (grpError) return NextResponse.json({ error: grpError.message }, { status: 500 });

    const groupIds = (groups ?? []).map((g: { id: string }) => g.id);
    let meters: unknown[] = [];
    if (groupIds.length > 0) {
      const { data: mData, error: mError } = await admin
        .from("facility_meters")
        .select("*")
        .in("group_id", groupIds)
        .order("order_index", { ascending: true });
      if (mError) return NextResponse.json({ error: mError.message }, { status: 500 });
      meters = mData ?? [];
    }

    return NextResponse.json({ success: true, categories: categories ?? [], groups: groups ?? [], meters });
  } catch (error) {
    console.error("[saas-mobile-server] electricity facility-meters GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Sheet / location / meter management — port of the PUT, POST and DELETE handlers of
// saas_one app/api/properties/[propertyId]/facility-meters/route.ts (web
// ElectricitySpreadsheetLogger: add sheet/location/meter, rename, meter constant, delete).
// Web runs these with the caller's RLS-scoped session; the service-role client here is held
// to the same scope explicitly: property access, and every id must sit in this property's sheet.
// ─────────────────────────────────────────────────────────────────────────────

type Admin = ReturnType<typeof createAdminClient>;

async function gate(request: NextRequest, propertyId: string | null) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return { error: auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!propertyId || propertyId === "undefined" || propertyId === "null") {
    return { error: NextResponse.json({ error: "propertyId is required" }, { status: 400 }) };
  }
  const access = await getPropertyAccess(auth.user.id, propertyId);
  if (!access.authorized) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { userId: auth.user.id };
}

/** The property's sheet ids, location ids and meter ids. */
async function layoutIds(admin: Admin, propertyId: string) {
  const { data: cats } = await admin.from("facility_meter_categories").select("id").eq("property_id", propertyId);
  const categoryIds = new Set<string>((cats ?? []).map((c: any) => c.id));
  const groupIds = new Set<string>();
  const meterIds = new Set<string>();
  if (categoryIds.size > 0) {
    const { data: groups } = await admin.from("facility_meter_groups").select("id").in("category_id", [...categoryIds]);
    (groups ?? []).forEach((g: any) => groupIds.add(g.id));
    if (groupIds.size > 0) {
      const { data: meters } = await admin.from("facility_meters").select("id").in("group_id", [...groupIds]);
      (meters ?? []).forEach((m: any) => meterIds.add(m.id));
    }
  }
  return { categoryIds, groupIds, meterIds };
}

const notFound = () => NextResponse.json({ error: "Not found in this property spreadsheet" }, { status: 404 });

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const propertyId = body?.propertyId || request.nextUrl.searchParams.get("propertyId");
    const g = await gate(request, propertyId);
    if (g.error) return g.error;
    const admin = createAdminClient();
    const ids = await layoutIds(admin, propertyId);

    const { action, targetId, newName, meterId, meterConstant } = body;

    if (action === "rename_sheet") {
      if (!targetId || !newName) return NextResponse.json({ error: "Missing targetId or newName" }, { status: 400 });
      if (!ids.categoryIds.has(targetId)) return notFound();
      const { error } = await admin.from("facility_meter_categories").update({ name: newName }).eq("id", targetId);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === "rename_group") {
      if (!targetId || !newName) return NextResponse.json({ error: "Missing targetId or newName" }, { status: 400 });
      if (!ids.groupIds.has(targetId)) return notFound();
      const { error } = await admin.from("facility_meter_groups").update({ name: newName }).eq("id", targetId);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === "rename_meter") {
      if (!targetId || !newName) return NextResponse.json({ error: "Missing targetId or newName" }, { status: 400 });
      if (!ids.meterIds.has(targetId)) return notFound();
      const { error: fmError } = await admin.from("facility_meters").update({ name: newName }).eq("id", targetId);
      if (fmError) throw fmError;
      // Dual-write: the core (cards) meter carries the same id.
      const { error: emError } = await admin.from("electricity_meters").update({ name: newName }).eq("id", targetId);
      if (emError) console.warn("Could not update core electricity meter name:", emError);
      return NextResponse.json({ success: true });
    }

    // Meter constant update (web default branch)
    if (!meterId || meterConstant === undefined) {
      return NextResponse.json({ error: "Missing meterId or meterConstant" }, { status: 400 });
    }
    if (!ids.meterIds.has(meterId)) return notFound();

    const { error } = await admin.from("facility_meters").update({ meter_constant: meterConstant }).eq("id", meterId);
    if (error) throw error;

    // Two-way sync to the legacy multipliers (web)
    const { data: existingMultiplier } = await admin
      .from("meter_multipliers").select("id").eq("meter_id", meterId).limit(1).maybeSingle();
    if (existingMultiplier) {
      await admin.from("meter_multipliers").update({ meter_constant: meterConstant }).eq("id", existingMultiplier.id);
    } else {
      await admin.from("meter_multipliers").insert({
        meter_id: meterId,
        ct_ratio_primary: 200,
        ct_ratio_secondary: 5,
        pt_ratio_primary: 11000,
        pt_ratio_secondary: 110,
        meter_constant: meterConstant,
        effective_from: new Date().toISOString().split("T")[0],
      });
    }
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("[saas-mobile-server] facility-meters PUT error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const propertyId = body?.propertyId || request.nextUrl.searchParams.get("propertyId");
    const g = await gate(request, propertyId);
    if (g.error) return g.error;
    const admin = createAdminClient();
    const { action, groupId, meterName, meterConstant, sheetName, categoryId, locationName } = body;

    if (action === "add_sheet") {
      if (!sheetName) return NextResponse.json({ error: "Missing sheetName" }, { status: 400 });
      const { error } = await admin.from("facility_meter_categories").insert({ property_id: propertyId, name: sheetName, order_index: 999 });
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    const ids = await layoutIds(admin, propertyId);

    if (action === "add_location") {
      if (!categoryId || !locationName) return NextResponse.json({ error: "Missing categoryId or locationName" }, { status: 400 });
      if (!ids.categoryIds.has(categoryId)) return notFound();
      const { error } = await admin.from("facility_meter_groups").insert({ category_id: categoryId, name: locationName, order_index: 999 });
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    // Default action: add_meter
    if (!groupId || !meterName) return NextResponse.json({ error: "Missing groupId or meterName" }, { status: 400 });
    if (!ids.groupIds.has(groupId)) return notFound();

    // 1. Dual write: reuse an unassigned legacy meter of the same name, else create one (web).
    const { data: legacyMeters } = await admin
      .from("electricity_meters")
      .select("id")
      .eq("property_id", propertyId)
      .ilike("name", meterName)
      .order("created_at", { ascending: true });

    let legacyMeter: { id: string } | null = (legacyMeters ?? []).find((m: any) => !ids.meterIds.has(m.id)) || null;

    if (!legacyMeter) {
      const { data: newLegacy, error: legacyError } = await admin
        .from("electricity_meters")
        .insert({ property_id: propertyId, name: meterName, status: "active" })
        .select("id")
        .single();
      if (legacyError) throw legacyError;
      legacyMeter = newLegacy as { id: string };

      // 2. Legacy multiplier only for new meters (web)
      const { error: multError } = await admin.from("meter_multipliers").insert({
        meter_id: legacyMeter.id,
        ct_ratio_primary: 1,
        ct_ratio_secondary: 1,
        pt_ratio_primary: 1,
        pt_ratio_secondary: 1,
        meter_constant: meterConstant || 1.0,
        effective_from: new Date().toISOString().split("T")[0],
      });
      if (multError) throw multError;
    }

    // 3. facility_meters row with the SAME id (web)
    const { error } = await admin.from("facility_meters").upsert({
      id: legacyMeter.id,
      group_id: groupId,
      name: meterName,
      meter_constant: meterConstant || 1.0,
      order_index: 999,
    });
    if (error) throw error;

    // Self-healing backfill of historical readings (web)
    const { data: legacyData } = await admin.from("electricity_readings").select("*").eq("meter_id", legacyMeter.id);
    if (legacyData && legacyData.length > 0) {
      const readPayload = legacyData.map((r: any) => ({
        meter_id: r.meter_id,
        reading_date: r.reading_date,
        initial_reading: r.opening_reading,
        final_reading: r.closing_reading,
        consumption: r.final_units || 0,
        meter_constant_used: r.multiplier_value_used || 1.0,
        is_rollover: false,
        created_by: r.created_by,
        updated_at: new Date().toISOString(),
      }));
      await admin.from("facility_meter_readings").upsert(readPayload, { onConflict: "meter_id,reading_date" });
    }

    return NextResponse.json({ success: true, id: legacyMeter.id });
  } catch (error: any) {
    console.error("[saas-mobile-server] facility-meters POST error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const propertyId = sp.get("propertyId");
    const g = await gate(request, propertyId);
    if (g.error) return g.error;

    const action = sp.get("action");
    const targetId = sp.get("id");
    if (!action || !targetId) return NextResponse.json({ error: "Missing action or id" }, { status: 400 });

    const admin = createAdminClient();
    const ids = await layoutIds(admin, propertyId as string);

    if (action === "delete_meter") {
      if (!ids.meterIds.has(targetId)) return notFound();
      // Spreadsheet row only; the legacy meter is kept (inactive) to protect history (web).
      await admin.from("facility_meters").delete().eq("id", targetId);
      await admin.from("electricity_meters").update({ status: "inactive", deleted_at: new Date().toISOString() }).eq("id", targetId);
      return NextResponse.json({ success: true });
    }

    if (action === "delete_location") {
      if (!ids.groupIds.has(targetId)) return notFound();
      await admin.from("facility_meter_groups").delete().eq("id", targetId);
      return NextResponse.json({ success: true });
    }

    if (action === "delete_sheet") {
      if (!ids.categoryIds.has(targetId)) return notFound();
      await admin.from("facility_meter_categories").delete().eq("id", targetId);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("[saas-mobile-server] facility-meters DELETE error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
