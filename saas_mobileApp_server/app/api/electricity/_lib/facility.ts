import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Shared helpers for the electricity routes (private folder, not routed).
 */

/** Business "today" in IST (YYYY-MM-DD). */
export function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Add whole days to a YYYY-MM-DD string without any local-timezone drift. */
export function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** CT/PT/constant with the web defaults (saas_one meter-multipliers POST). */
export function normaliseMultiplierInput(body: any) {
  const ct_ratio_primary = Number(body?.ct_ratio_primary) || 200;
  const ct_ratio_secondary = Number(body?.ct_ratio_secondary) || 5;
  const pt_ratio_primary = Number(body?.pt_ratio_primary) || 11000;
  const pt_ratio_secondary = Number(body?.pt_ratio_secondary) || 110;
  const meter_constant = Number(body?.meter_constant) || 1;
  const multiplier_value =
    (ct_ratio_primary / (ct_ratio_secondary || 1)) *
    (pt_ratio_primary / (pt_ratio_secondary || 1)) *
    meter_constant;
  return { ct_ratio_primary, ct_ratio_secondary, pt_ratio_primary, pt_ratio_secondary, meter_constant, multiplier_value };
}

/**
 * Mirror of the web dual-write (saas_one electricity-meters POST, step 4):
 * make sure the meter exists in facility_meters under the property's
 * "Uncategorized" category / "Default" group, with the same id.
 */
export async function ensureFacilityMeter(
  admin: SupabaseClient,
  propertyId: string,
  meter: { id: string; name: string },
  multiplierValue: number,
): Promise<void> {
  try {
    const { data: categories } = await admin
      .from("facility_meter_categories")
      .select("id")
      .eq("property_id", propertyId)
      .ilike("name", "Uncategorized")
      .limit(1);

    let categoryId: string | undefined = categories?.[0]?.id;
    if (!categoryId) {
      const { data: newCat } = await admin
        .from("facility_meter_categories")
        .insert({ property_id: propertyId, name: "Uncategorized", order_index: 999 })
        .select("id")
        .single();
      categoryId = newCat?.id;
    }
    if (!categoryId) return;

    const { data: groups } = await admin
      .from("facility_meter_groups")
      .select("id")
      .eq("category_id", categoryId)
      .ilike("name", "Default")
      .limit(1);

    let groupId: string | undefined = groups?.[0]?.id;
    if (!groupId) {
      const { data: newGrp } = await admin
        .from("facility_meter_groups")
        .insert({ category_id: categoryId, name: "Default", order_index: 999 })
        .select("id")
        .single();
      groupId = newGrp?.id;
    }
    if (!groupId) return;

    const { error } = await admin.from("facility_meters").upsert({
      id: meter.id,
      group_id: groupId,
      name: meter.name,
      meter_constant: multiplierValue || 1,
      order_index: 999,
    });
    if (error) console.warn("[saas-mobile-server] Could not sync facility_meters:", error);
  } catch (err) {
    console.warn("[saas-mobile-server] facility_meters dual-write error:", err);
  }
}

/**
 * Web updateReadingsWithNewMultiplier: re-derive final_units / cost for every
 * reading of the meter on or after effectiveFrom, and sync the spreadsheet rows.
 */
export async function applyMultiplierToReadings(
  admin: SupabaseClient,
  propertyId: string,
  meterId: string,
  effectiveFrom: string,
  multiplierValue: number,
  multiplierId: string | null,
): Promise<void> {
  try {
    const { data: rows, error } = await admin
      .from("electricity_readings")
      .select("id, reading_date, opening_reading, closing_reading, computed_units")
      .eq("meter_id", meterId)
      .eq("property_id", propertyId)
      .gte("reading_date", effectiveFrom);
    if (error || !rows || rows.length === 0) return;

    const tariffByDate = new Map<string, { id: string | null; rate: number }>();
    for (const reading of rows) {
      const computedUnits =
        reading.computed_units ?? Number(reading.closing_reading) - Number(reading.opening_reading);
      const finalUnits = parseFloat((computedUnits * multiplierValue).toFixed(4));

      let tariff = tariffByDate.get(reading.reading_date);
      if (!tariff) {
        const { data: tData } = await admin.rpc("get_active_grid_tariff", {
          p_property_id: propertyId,
          p_date: reading.reading_date,
        });
        const t = (tData as any[] | null)?.[0];
        tariff = { id: t?.id ?? null, rate: Number(t?.rate_per_unit) || 0 };
        tariffByDate.set(reading.reading_date, tariff);
      }

      const update: Record<string, unknown> = {
        multiplier_value_used: multiplierValue,
        final_units: finalUnits,
        computed_cost: finalUnits * tariff.rate,
        tariff_id: tariff.id,
        tariff_rate_used: tariff.rate > 0 ? tariff.rate : null,
      };
      if (multiplierId) update.multiplier_id = multiplierId;

      await admin.from("electricity_readings").update(update).eq("id", reading.id);
      await admin
        .from("facility_meter_readings")
        .update({ consumption: finalUnits, meter_constant_used: multiplierValue })
        .eq("meter_id", meterId)
        .eq("reading_date", reading.reading_date);
    }
  } catch (err) {
    console.error("[saas-mobile-server] retroactive multiplier update error:", err);
  }
}
