/**
 * PPM report data (summary, by system, by month, raw tasks) for a property and
 * planned-date range — shared by GET /api/ppm/reports and the Excel export
 * (GET /api/ppm/reports/export). Port of web GET /api/ppm/reports.
 * `_lib` is a private folder, so nothing here is routed.
 */

import { createAdminClient } from "@/lib/supabase/admin";

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const PPM_REPORT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const pct = (done: number, total: number) => (total > 0 ? Math.round((done / total) * 1000) / 10 : 0);

type StatusCounts = { total: number; done: number; pending: number; postponed: number; skipped: number };

export interface PpmReport {
  summary: StatusCounts & { compliance_pct: number };
  by_system: (StatusCounts & { system_name: string; compliance_pct: number })[];
  by_month: { month: string; total: number; done: number; pending: number }[];
  tasks: any[];
  /** Distinct non-empty ppm_schedules.location values for the property (web 1774f85b). */
  locations: string[];
}

export async function buildPpmReport(
  propertyId: string,
  fromDate: string,
  toDate: string,
  location?: string | null
): Promise<{ ok: true; report: PpmReport } | { ok: false; error: string }> {
  const admin = createAdminClient();
  let query = admin
    .from("ppm_schedules")
    .select("*")
    .eq("property_id", propertyId)
    .gte("planned_date", fromDate)
    .lte("planned_date", toDate)
    .order("planned_date", { ascending: true });
  // Location (floor) filter — web 1774f85b: 'all' or empty means no filter.
  if (location && location !== "all") query = query.eq("location", location);
  const { data: tasks, error } = await query;

  if (error) return { ok: false, error: error.message };

  const allTasks = (tasks || []) as any[];
  const total = allTasks.length;
  const done = allTasks.filter((t) => t.status === "done").length;
  const pending = allTasks.filter((t) => t.status === "pending").length;
  const postponed = allTasks.filter((t) => t.status === "postponed").length;
  const skipped = allTasks.filter((t) => t.status === "skipped").length;

  // By system
  const systemMap = new Map<string, StatusCounts>();
  for (const t of allTasks) {
    const sys = t.system_name || "Unknown";
    if (!systemMap.has(sys)) systemMap.set(sys, { total: 0, done: 0, pending: 0, postponed: 0, skipped: 0 });
    const entry = systemMap.get(sys)!;
    entry.total++;
    if (t.status === "done") entry.done++;
    else if (t.status === "pending") entry.pending++;
    else if (t.status === "postponed") entry.postponed++;
    else if (t.status === "skipped") entry.skipped++;
  }
  const by_system = Array.from(systemMap.entries())
    .map(([system_name, counts]) => ({ system_name, ...counts, compliance_pct: pct(counts.done, counts.total) }))
    .sort((a, b) => b.total - a.total);

  // By month — same "Mar 2026" labels as web (en-US short month + year),
  // built from the DATE string so there is no timezone involved.
  const monthMap = new Map<string, { month: string; total: number; done: number; pending: number }>();
  for (const t of allTasks) {
    const key = String(t.planned_date || "").slice(0, 7); // YYYY-MM
    if (!/^\d{4}-\d{2}$/.test(key)) continue;
    if (!monthMap.has(key)) {
      const [y, m] = key.split("-").map(Number);
      monthMap.set(key, { month: `${MONTH_SHORT[m - 1]} ${y}`, total: 0, done: 0, pending: 0 });
    }
    const entry = monthMap.get(key)!;
    entry.total++;
    if (t.status === "done") entry.done++;
    else entry.pending++;
  }
  const by_month = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => v);

  return {
    ok: true,
    report: {
      summary: { total, done, pending, postponed, skipped, compliance_pct: pct(done, total) },
      by_system,
      by_month,
      tasks: allTasks,
      locations: await fetchPpmLocations(propertyId),
    },
  };
}

/**
 * Available locations for the report filter — web 1774f85b (all of the
 * property's schedules, not just the date range). Paged in 1,000-row chunks so
 * large properties are not cut off at the PostgREST row cap.
 */
async function fetchPpmLocations(propertyId: string): Promise<string[]> {
  const admin = createAdminClient();
  const set = new Set<string>();
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await admin
      .from("ppm_schedules")
      .select("location")
      .eq("property_id", propertyId)
      .not("location", "is", null)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error || !data || data.length === 0) break;
    for (const r of data as any[]) if (r.location) set.add(r.location);
    if (data.length < pageSize) break;
  }
  return Array.from(set).sort();
}
