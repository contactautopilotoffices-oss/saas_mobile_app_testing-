import { createAdminClient } from "@/lib/supabase/admin";
import { invalidatePattern } from "@/lib/cache";

type AdminClient = ReturnType<typeof createAdminClient>;

/** Today's date (YYYY-MM-DD) in IST. */
export function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Shift a YYYY-MM-DD string by whole days (calendar arithmetic, no timezone drift). */
export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Drop every cached water-analytics payload for a property (all ranges). */
export async function invalidateWaterAnalytics(propertyId: string | null | undefined): Promise<void> {
  if (!propertyId) return;
  await invalidatePattern(`water:analytics:${propertyId}:*`);
}

/**
 * Add a tariff the way the web app does (water/tariffs POST): close every
 * open-ended tariff of the source the day before the new one starts, then insert
 * the new rate. effective_from defaults to today (IST).
 */
export async function createWaterTariff(
  admin: AdminClient,
  params: { sourceId: string; ratePerUnit: number; effectiveFrom?: string | null; userId: string }
) {
  const effectiveFrom = params.effectiveFrom || istToday();

  const { error: closeError } = await admin
    .from("water_tariffs")
    .update({ effective_to: addDays(effectiveFrom, -1) })
    .eq("source_id", params.sourceId)
    .is("effective_to", null);
  if (closeError) return { data: null, error: closeError };

  return admin
    .from("water_tariffs")
    .insert({
      source_id: params.sourceId,
      rate_per_unit: params.ratePerUnit,
      effective_from: effectiveFrom,
      created_by: params.userId,
    })
    .select("*")
    .single();
}

/** First day of the month after `month` (YYYY-MM) as YYYY-MM-DD, in UTC. */
export function nextMonthStart(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 10);
}

/** True for a well-formed YYYY-MM month string. */
export function isMonthString(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/**
 * Minimal RFC 4180 CSV parser (quoted fields, "" escapes, CRLF/LF, BOM).
 * Returns rows of strings; fully blank lines are dropped (Papa skipEmptyLines).
 */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}
