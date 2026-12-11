import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureFacilityMeter, istToday } from "./facility";

/**
 * Shared reading pipeline for the electricity reading routes (private folder, not routed).
 * Port of saas_one app/api/properties/[propertyId]/electricity-readings:
 * computeReadingWithCost + the lookup-then-update store + the facility_meter_readings dual-write.
 */

export const OCR_STATUSES = ["verified", "mismatch", "review", "retake", "pending"] as const;
const ALERT_STATUSES = ["normal", "warning", "critical"];

export interface ReadingInput {
  meter_id: string;
  reading_date?: string | null;
  opening_reading?: number | string | null;
  closing_reading: number | string;
  multiplier_id?: string | null;
  multiplier_value_used?: number | string | null;
  notes?: string | null;
  alert_status?: string | null;
  photo_url?: string | null;
  ocr_reading?: number | null;
  ocr_confidence?: number | null;
  ocr_status?: string | null;
  ocr_raw_response?: Record<string, unknown> | null;
}

export type ReadingRow = Record<string, any> & {
  property_id: string;
  meter_id: string;
  reading_date: string;
  opening_reading: number;
  closing_reading: number;
  final_units: number;
  multiplier_value_used: number;
};

const isYmd = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Validate one input and derive multiplier / tariff / units / cost exactly like web
 * computeReadingWithCost (explicit multiplier_value_used wins, then the picked
 * multiplier_id, then get_active_multiplier; tariff from get_active_grid_tariff).
 * The multiplier must belong to the meter; the meter must belong to the property.
 */
export async function computeReadingRow(
  admin: SupabaseClient,
  propertyId: string,
  reading: ReadingInput,
  userId: string,
  meterNames: Map<string, string>,
): Promise<{ row?: ReadingRow; error?: string }> {
  if (!reading?.meter_id) return { error: "meter_id is required" };
  if (!meterNames.has(reading.meter_id)) return { error: "Meter not found in this property" };
  const closing = num(reading.closing_reading);
  if (closing === null) return { error: "closing_reading must be a number" };
  const opening = num(reading.opening_reading) ?? 0;
  const readingDate = reading.reading_date ? String(reading.reading_date).slice(0, 10) : istToday();
  if (!isYmd(readingDate)) return { error: `Invalid reading_date "${reading.reading_date}"` };

  let multiplierValue = 1;
  let multiplierId: string | null = reading.multiplier_id || null;
  const explicitValue = num(reading.multiplier_value_used);

  if (multiplierId) {
    const { data: mult } = await admin
      .from("meter_multipliers")
      .select("id, multiplier_value")
      .eq("id", multiplierId)
      .eq("meter_id", reading.meter_id)
      .maybeSingle();
    if (mult) multiplierValue = Number(mult.multiplier_value) || 1;
    else multiplierId = null;
  }
  if (explicitValue !== null) {
    multiplierValue = explicitValue;
  } else if (!multiplierId) {
    const { data: multData } = await admin.rpc("get_active_multiplier", { p_meter_id: reading.meter_id, p_date: readingDate });
    const active = (multData as any[] | null)?.[0];
    if (active) {
      multiplierId = active.id;
      multiplierValue = Number(active.multiplier_value) || 1;
    }
  }

  const { data: tariffData } = await admin.rpc("get_active_grid_tariff", { p_property_id: propertyId, p_date: readingDate });
  const tariff = (tariffData as any[] | null)?.[0];
  const tariffRate = Number(tariff?.rate_per_unit) || 0;
  const tariffId = tariff?.id ?? null;

  const finalUnits = (closing - opening) * multiplierValue;
  const ocrStatus = reading.ocr_status && (OCR_STATUSES as readonly string[]).includes(reading.ocr_status)
    ? reading.ocr_status
    : "verified";

  return {
    row: {
      property_id: propertyId,
      meter_id: reading.meter_id,
      reading_date: readingDate,
      opening_reading: opening,
      closing_reading: closing,
      notes: reading.notes || null,
      alert_status: reading.alert_status && ALERT_STATUSES.includes(reading.alert_status) ? reading.alert_status : "normal",
      created_by: userId,
      photo_url: reading.photo_url || null,
      ocr_reading: num(reading.ocr_reading),
      ocr_confidence: num(reading.ocr_confidence),
      ocr_status: ocrStatus,
      ocr_raw_response: reading.ocr_raw_response || null,
      multiplier_id: multiplierId,
      multiplier_value_used: multiplierValue,
      tariff_id: tariffId,
      tariff_rate_used: tariffRate,
      final_units: finalUnits,
      computed_cost: finalUnits * tariffRate,
    },
  };
}

/** id -> name of the property's (not deleted) meters. */
export async function loadPropertyMeterNames(admin: SupabaseClient, propertyId: string): Promise<Map<string, string>> {
  const { data } = await admin.from("electricity_meters").select("id, name").eq("property_id", propertyId);
  return new Map((data ?? []).map((m: any) => [m.id as string, (m.name as string) || "Meter"]));
}

/** Lookup-then-update store on (meter_id, reading_date), like web. Returns the stored row. */
export async function storeReadingRow(
  admin: SupabaseClient,
  row: ReadingRow,
): Promise<{ data?: any; created: boolean; error?: string }> {
  const { data: existing } = await admin
    .from("electricity_readings")
    .select("id")
    .eq("meter_id", row.meter_id)
    .eq("reading_date", row.reading_date)
    .maybeSingle();

  if (existing?.id) {
    const { data, error } = await admin.from("electricity_readings").update(row).eq("id", existing.id).select("*").single();
    if (error) return { created: false, error: error.message };
    return { data, created: false };
  }
  const { data, error } = await admin.from("electricity_readings").insert(row).select("*").single();
  if (error) return { created: true, error: error.message };
  return { data, created: true };
}

/** Web dual-write to the spreadsheet table, healing a missing facility_meters row first (FK). */
export async function syncFacilityReadings(
  admin: SupabaseClient,
  propertyId: string,
  rows: ReadingRow[],
  userId: string,
  meterNames: Map<string, string>,
): Promise<void> {
  if (rows.length === 0) return;
  const meterIds = [...new Set(rows.map((r) => r.meter_id))];
  const { data: present } = await admin.from("facility_meters").select("id").in("id", meterIds);
  const presentIds = new Set((present ?? []).map((m: any) => m.id));
  for (const id of meterIds) {
    if (!presentIds.has(id)) {
      const mult = rows.find((r) => r.meter_id === id)?.multiplier_value_used ?? 1;
      await ensureFacilityMeter(admin, propertyId, { id, name: meterNames.get(id) || "Meter" }, mult);
    }
  }
  const now = new Date().toISOString();
  const { error } = await admin.from("facility_meter_readings").upsert(
    rows.map((r) => ({
      meter_id: r.meter_id,
      reading_date: r.reading_date,
      initial_reading: r.opening_reading,
      final_reading: r.closing_reading,
      consumption: r.final_units,
      meter_constant_used: r.multiplier_value_used,
      is_rollover: false,
      created_by: userId,
      updated_at: now,
    })),
    { onConflict: "meter_id,reading_date" },
  );
  if (error) console.warn("[saas-mobile-server] Dual write to facility_meter_readings failed:", error.message);
}

/** meter.last_reading = closing of its chronologically latest reading (0 when none). */
export async function recalibrateLastReading(admin: SupabaseClient, propertyId: string, meterId: string): Promise<void> {
  const { data: latest } = await admin
    .from("electricity_readings")
    .select("closing_reading")
    .eq("meter_id", meterId)
    .eq("property_id", propertyId)
    .order("reading_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  await admin
    .from("electricity_meters")
    .update({ last_reading: latest?.closing_reading ?? 0, updated_at: new Date().toISOString() })
    .eq("id", meterId);
}
