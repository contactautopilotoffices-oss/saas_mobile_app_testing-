/**
 * Shared read-time data-quality guards for Electricity and Diesel dashboard metrics.
 * Never mutates stored readings; excludes obvious multiplier/initialisation spikes and
 * implausible tariff rates (> ₹100/kWh) from financial totals while surfacing them transparently.
 */

export const MAX_SANE_ELECTRICITY_RATE = 100; // ₹/kWh sanity cap (Indian grid tariffs are typically ₹5-₹25/kWh)
export const MAX_INLINE_MULTIPLIER_DAY_UNITS = 25_000;
export const STALE_LOG_DAYS = 3;

const num = (v: unknown) => Number(v ?? 0) || 0;

export type ElectricitySuspectKind = "anomaly" | "negative" | "init" | "multiplier";

export function readingUnits(r: any): number {
  return num(r.final_units ?? r.computed_units);
}

/**
 * Classifies an electricity reading that should be excluded from consumption/cost rollups.
 * Checks both the DB anomaly view IDs and inline rules (needed when a meter has <5 readings,
 * so the SQL view's per-meter sample_size >= 5 filter does not cover it yet).
 */
export function classifySuspectElectricityReading(r: any, anomalyIds: Set<string>): ElectricitySuspectKind | null {
  if (anomalyIds.has(r.id)) return "anomaly";
  const open = r.opening_reading != null ? Number(r.opening_reading) : null;
  const close = r.closing_reading != null ? Number(r.closing_reading) : null;
  const u = readingUnits(r);
  const mult = num(r.multiplier_value_used);
  if (open != null && close != null && close < open) return "negative";
  if (open != null && open <= 1 && u > 1000) return "init";
  if (mult >= 1000 && u > MAX_INLINE_MULTIPLIER_DAY_UNITS) return "multiplier";
  return null;
}

/** Returns true when a row's tariff (> ₹100/kWh) is implausible and would distort ₹ rollups. */
export function isSuspectElectricityCost(r: any): boolean {
  const cost = num(r.computed_cost);
  if (cost <= 0) return false;
  const u = readingUnits(r);
  const explicitRate = num(r.tariff_rate_used);
  const effectiveRate = explicitRate > 0 ? explicitRate : u > 0 ? cost / u : 0;
  return effectiveRate > MAX_SANE_ELECTRICITY_RATE;
}

/** Detects physically implausible diesel consumption spikes (e.g. 101 L burned in 0.1h run time). */
export function isSuspectDieselSpike(r: any): boolean {
  const consumed = Math.max(0, num(r.computed_consumed_litres));
  const runHours = Math.max(0, num(r.computed_run_hours));
  if (consumed > 2000) return true;
  if (consumed > 50 && runHours > 0 && consumed / runHours > 100) return true;
  return false;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function shortDateLabel(isoDate: string): string {
  const m = Number(isoDate.slice(5, 7));
  const d = Number(isoDate.slice(8, 10));
  return m >= 1 && m <= 12 && d >= 1 ? `${d} ${MONTHS[m - 1]}` : isoDate;
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}
