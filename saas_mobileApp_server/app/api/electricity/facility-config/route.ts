import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { istToday } from "../_lib/facility";

const MAX_METERS = 500;

interface HierarchyMeter { name: string; unit?: string; meterConstant?: number }
interface HierarchyGroup { locationName: string; meters: HierarchyMeter[] }
interface HierarchySheet { sheetName: string; groups: HierarchyGroup[] }

function validHierarchy(h: unknown): h is HierarchySheet[] {
  return (
    Array.isArray(h) &&
    h.every(
      (s: any) =>
        s && typeof s.sheetName === "string" && Array.isArray(s.groups) &&
        s.groups.every(
          (g: any) =>
            g && typeof g.locationName === "string" && Array.isArray(g.meters) &&
            g.meters.every((m: any) => m && typeof m.name === "string" && m.name.trim() !== ""),
        ),
    )
  );
}

/**
 * POST /api/electricity/facility-config  { propertyId, hierarchy: [{ sheetName, groups: [{ locationName, meters: [{ name, unit, meterConstant }] }] }] }
 * Port of web properties/[propertyId]/facility-meters/bulk-config:
 *  - one facility_meter_categories row per sheet, one facility_meter_groups row per location;
 *  - each meter reuses the oldest same-named electricity_meters row of the property not yet
 *    placed in the spreadsheet, else creates one (status active) with a 1/1/1/1 multiplier;
 *  - facility_meters is upserted with the SAME id (dual-write), and existing card readings
 *    are backfilled into facility_meter_readings.
 * Web reads every visible facility_meters row to know which meters are taken; here that read
 * is limited to this property's meters (the service role would otherwise see every org).
 * Creating meters is a manager action here, same gate as POST /api/electricity/meters.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json().catch(() => null);
    const propertyId = body?.propertyId || body?.property_id;
    const hierarchy = body?.hierarchy;
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    if (!validHierarchy(hierarchy)) return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    const meterCount = hierarchy.reduce((n, s) => n + s.groups.reduce((m, g) => m + g.meters.length, 0), 0);
    if (meterCount === 0) return NextResponse.json({ error: "No meters in the file" }, { status: 400 });
    if (meterCount > MAX_METERS) return NextResponse.json({ error: `At most ${MAX_METERS} meters per import` }, { status: 400 });

    if (!(await canManageProperty(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    const { data: propertyMeters } = await admin
      .from("electricity_meters")
      .select("id, name, created_at")
      .eq("property_id", propertyId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });
    const propertyMeterIds = (propertyMeters ?? []).map((m: any) => m.id as string);
    const assignedMeterIds = new Set<string>();
    if (propertyMeterIds.length > 0) {
      const { data: assigned } = await admin.from("facility_meters").select("id").in("id", propertyMeterIds);
      (assigned ?? []).forEach((m: any) => assignedMeterIds.add(m.id));
    }
    const legacyByName = new Map<string, { id: string }[]>();
    for (const m of propertyMeters ?? []) {
      const key = String(m.name || "").trim().toLowerCase();
      if (!legacyByName.has(key)) legacyByName.set(key, []);
      legacyByName.get(key)!.push({ id: m.id });
    }

    let totalMetersCreated = 0;
    const today = istToday();

    for (let i = 0; i < hierarchy.length; i++) {
      const sheet = hierarchy[i];
      const { data: cat, error: catErr } = await admin
        .from("facility_meter_categories")
        .insert({ property_id: propertyId, name: sheet.sheetName.trim() || "Unnamed Sheet", order_index: i })
        .select("id")
        .single();
      if (catErr || !cat) throw new Error(catErr?.message || "Failed to create sheet");

      for (let j = 0; j < sheet.groups.length; j++) {
        const group = sheet.groups[j];
        const { data: grp, error: grpErr } = await admin
          .from("facility_meter_groups")
          .insert({ category_id: cat.id, name: group.locationName.trim() || "Default Group", order_index: j })
          .select("id")
          .single();
        if (grpErr || !grp) throw new Error(grpErr?.message || "Failed to create location group");

        const groupMeterIds: string[] = [];
        for (let k = 0; k < group.meters.length; k++) {
          const meter = group.meters[k];
          const meterName = meter.name.trim();
          const constant = Number(meter.meterConstant) > 0 ? Number(meter.meterConstant) : 1.0;

          // 1. Reuse the oldest same-named card meter that isn't in the spreadsheet yet (case-insensitive, like web ilike)
          let legacyId = (legacyByName.get(meterName.toLowerCase()) || []).find((m) => !assignedMeterIds.has(m.id))?.id ?? null;

          if (!legacyId) {
            const { data: created, error: legacyErr } = await admin
              .from("electricity_meters")
              .insert({ property_id: propertyId, name: meterName, status: "active" })
              .select("id")
              .single();
            if (legacyErr || !created) throw new Error(legacyErr?.message || "Failed to create meter");
            legacyId = created.id as string;

            // 2. Multiplier for NEW meters only (web: ratios 1/1/1/1, constant from the sheet)
            const { error: multErr } = await admin.from("meter_multipliers").insert({
              meter_id: legacyId,
              ct_ratio_primary: 1,
              ct_ratio_secondary: 1,
              pt_ratio_primary: 1,
              pt_ratio_secondary: 1,
              meter_constant: constant,
              effective_from: today,
            });
            if (multErr) throw new Error(multErr.message);
          }
          assignedMeterIds.add(legacyId);

          // 3. Spreadsheet meter with the SAME id
          const { error: meterErr } = await admin.from("facility_meters").upsert({
            id: legacyId,
            group_id: grp.id,
            name: meterName,
            unit: meter.unit || "kWh",
            meter_constant: constant,
            order_index: k,
          });
          if (meterErr) throw new Error(meterErr.message);
          groupMeterIds.push(legacyId);
          totalMetersCreated++;
        }

        // Self-healing backfill: copy the meters' card readings into the spreadsheet
        if (groupMeterIds.length > 0) {
          const { data: legacyData } = await admin
            .from("electricity_readings")
            .select("meter_id, reading_date, opening_reading, closing_reading, final_units, multiplier_value_used, created_by")
            .eq("property_id", propertyId)
            .in("meter_id", groupMeterIds);
          if (legacyData && legacyData.length > 0) {
            const now = new Date().toISOString();
            await admin.from("facility_meter_readings").upsert(
              legacyData.map((r: any) => ({
                meter_id: r.meter_id,
                reading_date: r.reading_date,
                initial_reading: r.opening_reading,
                final_reading: r.closing_reading,
                consumption: r.final_units || 0,
                meter_constant_used: r.multiplier_value_used || 1.0,
                is_rollover: false,
                created_by: r.created_by,
                updated_at: now,
              })),
              { onConflict: "meter_id,reading_date" },
            );
          }
        }
      }
    }

    return NextResponse.json({ success: true, message: `Created ${totalMetersCreated} meters successfully.`, count: totalMetersCreated });
  } catch (error: any) {
    console.error("[saas-mobile-server] facility-config POST error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
