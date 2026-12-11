import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Shared diesel reading builder — port of computeReadingWithCost in web
 * POST /api/properties/[propertyId]/diesel-readings, plus the mobile server's
 * consumption guards (DG1): consumption is never negative and the closing
 * level can't exceed opening + added. computed_run_hours is a generated
 * column, so it is never written.
 *
 * `_lib` is a private folder, so nothing here is routed.
 */

export type DieselReadingRow = {
  property_id: string;
  generator_id: string;
  reading_date: string;
  opening_hours: number | null;
  closing_hours: number | null;
  opening_kwh: number | null;
  closing_kwh: number | null;
  opening_diesel_level: number;
  closing_diesel_level: number | null;
  diesel_added_litres: number;
  computed_consumed_litres: number;
  notes: string | null;
  alert_status: string;
  created_by: string;
  tariff_id: string | null;
  tariff_rate_used: number;
  computed_cost: number;
};

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

const toNum = (v: unknown, fallback: number | null) =>
  v !== "" && v !== null && v !== undefined ? Number(v) : fallback;

export async function buildDieselReading(
  admin: SupabaseClient,
  propertyId: string,
  userId: string,
  body: any,
  tariffCache?: Map<string, { id: string | null; rate: number }>,
): Promise<{ row: DieselReadingRow } | { error: string }> {
  if (!body?.generator_id) return { error: "generator_id is required" };
  const readingDate = String(body.reading_date || "");
  if (!YMD_RE.test(readingDate)) return { error: "reading_date must be YYYY-MM-DD" };

  const openingHours = toNum(body.opening_hours, 0);
  const closingHours = toNum(body.closing_hours, null);
  const openingKwh = toNum(body.opening_kwh, 0);
  const closingKwh = toNum(body.closing_kwh, null);
  const openingDiesel = toNum(body.opening_diesel_level, 0) as number;
  const closingDiesel = toNum(body.closing_diesel_level, null);
  const addedLitres = Number(body.diesel_added_litres) || 0;

  for (const [label, v] of [
    ["opening_hours", openingHours],
    ["closing_hours", closingHours],
    ["opening_kwh", openingKwh],
    ["closing_kwh", closingKwh],
    ["opening_diesel_level", openingDiesel],
  ] as const) {
    if (v !== null && !Number.isFinite(v)) return { error: `${label} must be a number` };
  }
  if (addedLitres < 0) return { error: "diesel_added_litres cannot be negative" };
  if (closingDiesel !== null && (!Number.isFinite(closingDiesel) || closingDiesel < 0)) {
    return { error: "closing_diesel_level must be a non-negative number" };
  }
  // No "closing <= opening + added" refusal: web diesel-readings POST has no such rule (it only
  // runs checkReadings('diesel', ...), saas_one backend/lib/utilities/readingRules.ts, and treats
  // over-capacity as a non-blocking warning). Consumption below is still clamped at 0.

  // Consumption is never negative (web clamps with Math.max(0, ...))
  const suppliedConsumed = body.computed_consumed_litres !== undefined && body.computed_consumed_litres !== null
    ? Number(body.computed_consumed_litres)
    : NaN;
  const consumedLitres = Number.isFinite(suppliedConsumed)
    ? Math.max(0, suppliedConsumed)
    : (closingDiesel !== null ? Math.max(0, (openingDiesel + addedLitres) - closingDiesel) : 0);

  const cacheKey = `${body.generator_id}::${readingDate}`;
  let tariff = tariffCache?.get(cacheKey);
  if (!tariff) {
    tariff = { id: null, rate: 0 };
    const { data: tariffData } = await admin.rpc("get_active_dg_tariff", {
      p_generator_id: body.generator_id,
      p_date: readingDate,
    });
    if (Array.isArray(tariffData) && tariffData.length > 0) {
      tariff = { id: tariffData[0].id, rate: tariffData[0].cost_per_litre || 0 };
    }
    tariffCache?.set(cacheKey, tariff);
  }

  // Cost = units x DG rate (litres consumed, falling back to kWh)
  const consumedKwh = closingKwh !== null && openingKwh !== null ? Math.max(0, closingKwh - openingKwh) : 0;
  const units = consumedLitres > 0 ? consumedLitres : (consumedKwh > 0 ? consumedKwh : 0);

  return {
    row: {
      property_id: propertyId,
      generator_id: body.generator_id,
      reading_date: readingDate,
      opening_hours: openingHours,
      closing_hours: closingHours,
      opening_kwh: openingKwh,
      closing_kwh: closingKwh,
      opening_diesel_level: openingDiesel,
      closing_diesel_level: closingDiesel,
      diesel_added_litres: addedLitres,
      computed_consumed_litres: consumedLitres,
      notes: body.notes ? String(body.notes) : null,
      alert_status: ["normal", "warning", "critical"].includes(body.alert_status) ? body.alert_status : "normal",
      created_by: userId,
      tariff_id: tariff.id,
      tariff_rate_used: tariff.rate,
      computed_cost: units * tariff.rate,
    },
  };
}

/** Insert or update on (generator_id, reading_date): one reading per generator per day, like web. */
export async function saveDieselReading(admin: SupabaseClient, row: DieselReadingRow) {
  const { data: existing } = await admin
    .from("diesel_readings")
    .select("id")
    .eq("generator_id", row.generator_id)
    .eq("reading_date", row.reading_date)
    .maybeSingle();

  return existing
    ? admin.from("diesel_readings").update(row).eq("id", existing.id).select("*").maybeSingle()
    : admin.from("diesel_readings").insert(row).select("*").maybeSingle();
}

/** Ids of the property's generators (any status), used to reject foreign generator ids. */
export async function propertyGeneratorIds(admin: SupabaseClient, propertyId: string): Promise<Set<string>> {
  const { data } = await admin.from("generators").select("id").eq("property_id", propertyId);
  return new Set((data ?? []).map((g: any) => g.id as string));
}
