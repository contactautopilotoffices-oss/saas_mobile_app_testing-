import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTicketCaller } from "@/lib/ticketing/staffAccess";
import { resolveOpsScope } from "@/lib/ops/access";
import { getISTDateBounds } from "@/lib/timezone";
import { loadAlertRows, computeDeadlines } from "@/lib/electricity/tracker";
import { rosterNow } from "@/lib/ops/rosterNow";
import { materialFlow } from "@/lib/ops/materialFlow";
import { getPropertyStockSource, liveItems } from "@/app/api/stock/_lib/stockSource";
import { istToday, istMonthStart } from "@/app/api/cafeteria/_shared";
import { monthMoneyFlow } from "@/lib/pettyCash/wallet";
import {
  classifySuspectElectricityReading,
  daysBetweenIso,
  isSuspectDieselSpike,
  isSuspectElectricityCost,
  readingUnits,
  shortDateLabel,
  STALE_LOG_DAYS,
} from "@/lib/ops/utilitySanity";

/**
 * GET /api/dashboard/ops-home?orgId=<uuid>[&propertyId=<uuid>][&period=today|month][&section=properties]
 *
 * Everything the mobile Ops Super Admin home (Figma "02 · Ops Super Admin", components/ops) shows,
 * for all of an organisation's properties or one of them, in a single call.
 *
 * Access: master admin, or an org_super_admin / ops_super_admin of that organisation.
 *
 * Each section is computed independently; a section whose table is missing or whose query fails
 * comes back `available: false` so the app shows "—" rather than a made-up number.
 *
 * Business rules are web's, reused as-is:
 *  - tickets: status buckets and urgent priorities from web organizations/[orgId]/tickets-summary
 *  - PPM: due today / overdue / next 7 days / completed % from web organizations/[orgId]/ppm-summary
 *  - attendance: rostered vs checked-in (late = check-in after shift start) from web roster-coverage
 *  - material requests: needs_quote / needs_decision buckets from web material-requests-summary
 *  - electricity: month-to-date readings and the pace projection from web electricity/pace
 *    (projected in ₹ as cost-to-date / day-of-month × days-in-month); spike alerts are the
 *    electricity_reading_anomalies rows of the month; bills at risk from the bill tracker deadlines
 *  - checklists: sop_completions due today (completed / missed / pending), as property-overview
 *  - visitors: visitor_logs today (checked_in excludes pending/rejected approvals), as visitors/org
 *  - petty cash: pc_report rows (wallet balance per requester, submitted/pending approval)
 *  - purchases: po_tracker_rows for POs dated this month
 *
 * Single property only (property admin home, Figma 03_01):
 *  - stock: live stock_items (property_stock_settings.item_source) with low = quantity < (min_threshold || 10),
 *    out = quantity 0, as web properties/[id]/stock/items + StockDashboard; open requests from material_requests
 *  - vendor: web properties/[id]/vendor-summary (revenue_date this month, commission at each vendor's rate),
 *    per vendor as mobile cafeteria/analytics; pending = commission_cycles payable / overdue
 *  - rooms: active meeting_rooms; confirmed meeting_room_bookings today (IST), in use when start <= now < end
 */

const OPS_ROLES = ["org_super_admin", "ops_super_admin", "master_admin"];

const RESOLVED = ["closed", "satisfied", "resolved", "completed", "cancelled", "duplicate", "rejected"];
const OPEN = ["open", "waitlist", "blocked"];
const IN_PROGRESS = ["assigned", "in_progress", "paused", "work_started"];
const URGENT = ["urgent", "high", "critical"];
const PRIORITY_RANK: Record<string, number> = { critical: 0, urgent: 0, high: 1, medium: 2, low: 3 };

const NEEDS_QUOTE = ["pending_quotation", "pending", "requested"];
const NEEDS_DECISION = ["pending_approval", "quoted", "negotiating"];
const IN_FLIGHT = ["approved", "ordered"];

const ROW_CAP = 20000;

type Admin = ReturnType<typeof createAdminClient>;
type Prop = { id: string; name: string; code: string | null; city?: string | null; address?: string | null; capacity?: number | null; image_url?: string | null };

const num = (v: unknown) => Number(v ?? 0) || 0;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** Today in IST as YYYY-MM-DD, plus helpers for month windows. */
function istParts() {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
  const today = f.format(new Date()); // en-CA → YYYY-MM-DD
  const [y, m, d] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthStart = `${y}-${pad(m)}-01`;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const prevStart = `${prevY}-${pad(prevM)}-01`;
  const prevEnd = `${prevY}-${pad(prevM)}-${pad(new Date(Date.UTC(prevY, prevM, 0)).getUTCDate())}`;
  const plus7 = new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return { today, tomorrow, plus7, monthStart, prevStart, prevEnd, dayOfMonth: d, daysInMonth, billingMonth: `${y}-${pad(m)}` };
}

const isMissing = (e: any) => e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist/i.test(String(e.message)));

// Dev-only timing per section (speed audit 2026-11-23): one log line per request shows the slowest parts.
type Timings = Record<string, number>;

async function safe<T>(label: string, fn: () => Promise<T>, fallback: unknown, timings: Timings | null = null): Promise<T | unknown> {
  const t0 = Date.now();
  try {
    return await fn();
  } catch (e) {
    console.error(`[ops-home] ${label}:`, e instanceof Error ? e.message : e);
    return fallback;
  } finally {
    if (timings) timings[label] = Date.now() - t0;
  }
}

function logTimings(timings: Timings, startedAt: number, what: string) {
  if (process.env.NODE_ENV === "production") return;
  const parts = Object.entries(timings).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`);
  console.log(`[ops-home] ${what} ${Date.now() - startedAt}ms | ${parts.join(" · ")}`);
}

async function rows<T = any>(q: any): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return (data || []) as T[];
}

/** Page through PostgREST's 1,000-row response cap so large tables (electricity, PPM) never drop recent rows. */
async function allRows<T = any>(build: () => any, maxRows = ROW_CAP): Promise<T[]> {
  const out: T[] = [];
  const pageSize = 1000;
  for (let from = 0; from < maxRows; from += pageSize) {
    const { data, error } = await build().range(from, Math.min(maxRows - 1, from + pageSize - 1));
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    if (!data || data.length === 0) break;
    out.push(...(data as T[]));
    if (data.length < pageSize) break;
  }
  return out;
}

export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const timings: Timings = {};
  const auth = await getAuthenticatedUser(request);
  timings.auth = Date.now() - startedAt;
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const sp = new URL(request.url).searchParams;
  const orgId = sp.get("orgId") || "";
  let propertyId = sp.get("propertyId") || null;
  const period = sp.get("period") === "month" ? "month" : "today";
  if (!orgId) return NextResponse.json({ error: "orgId is required" }, { status: 400 });

  // The caller's access and the org's properties do not depend on each other: load them together.
  const admin = createAdminClient();
  const tAccess = Date.now();
  const [callerRes, propRes] = await Promise.all([
    loadTicketCaller(auth.user.id).then((c) => ({ ok: true as const, c }), () => ({ ok: false as const, c: null })),
    admin.from("properties").select("id, name, code, is_active, city, address, capacity, image_url").eq("organization_id", orgId).order("name"),
  ]);
  timings.access = Date.now() - tAccess;
  if (!callerRes.ok) return NextResponse.json({ error: "Could not check your access" }, { status: 500 });
  const caller = callerRes.c!;
  const { data: propData, error: propErr } = propRes;
  if (propErr) return NextResponse.json({ error: "Could not load properties" }, { status: 500 });
  const orgProps: Prop[] = ((propData || []) as any[])
    .filter((p) => p.is_active !== false)
    .map((p) => ({ id: p.id, name: String(p.name || "").replace(/[\s,]+$/, "") || "Property", code: p.code ?? null, city: p.city ?? null, address: p.address ?? null, capacity: p.capacity ?? null, image_url: p.image_url ?? null }));
  // Org Ops roles see every property; property admins only their own (lib/ops/access).
  const scope = resolveOpsScope(caller, orgId, orgProps.map((p) => p.id));
  if (!scope) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const allProps = scope.propertyIds ? orgProps.filter((p) => scope.propertyIds!.includes(p.id)) : orgProps;
  // A property admin always works on one property: organisation-wide numbers (POs, petty cash,
  // materials, visitors) must never come back for them.
  if (scope.kind === "property" && !propertyId) propertyId = allProps[0]?.id ?? null;

  if (sp.get("section") === "properties") {
    // The caller's own job title for the header (employee_profiles.designation; the app
    // never reads employee_profiles directly). Null when there is no employee profile.
    const { data: emp } = await admin
      .from("employee_profiles")
      .select("designation")
      .eq("user_id", auth.user.id)
      // This organisation's active profile (a person can be in two organisations; 2026-11-24).
      .eq("organization_id", orgId)
      .neq("is_active", false)
      .limit(1)
      .maybeSingle();
    const designation = typeof (emp as any)?.designation === "string" ? (emp as any).designation.trim() || null : null;
    logTimings(timings, startedAt, "properties");
    return NextResponse.json({ success: true, data: { properties: allProps, me: { designation }, scope: { kind: scope.kind, role: scope.role } } });
  }

  if (propertyId && !allProps.some((p) => p.id === propertyId)) {
    return NextResponse.json({ error: "Property not in your scope" }, { status: 404 });
  }
  const props = propertyId ? allProps.filter((p) => p.id === propertyId) : allProps;
  const ids = props.map((p) => p.id);
  const nameOf = new Map(allProps.map((p) => [p.id, p.name]));
  const t = istParts();

  if (!ids.length) {
    return NextResponse.json({ success: true, data: {} });
  }

  // Every section runs at once. Stock needs the material numbers, so it starts as soon as material is
  // done; vendor and rooms no longer wait for all 11 sections (they used to run after the batch).
  const pid = propertyId;
  const materialP = safe("material", () => materialSection(admin, orgId, propertyId, auth.user!.id), { available: false }, timings);
  const [tickets, electricity, diesel, water, purchases, checklists, pettyCash, ppm, attendance, material, visitors, stock, vendor, rooms] = await Promise.all([
    safe("tickets", () => ticketsSection(admin, ids, period, !!propertyId, nameOf, t), undefined, timings),
    safe("electricity", () => electricitySection(admin, orgId, ids, t, nameOf), { available: false }, timings),
    safe("diesel", () => readingsSection(admin, "diesel", ids, t, nameOf), { available: false }, timings),
    safe("water", () => readingsSection(admin, "water", ids, t, nameOf), { available: false }, timings),
    // Purchases & bills belongs only to org_super_admin (PO approver role; ops_super_admin and property_admin do not approve POs).
    scope.role !== "org_super_admin"
      ? Promise.resolve({ available: false })
      : safe("purchases", () => purchasesSection(admin, orgId, propertyId, t, nameOf), { available: false }, timings),
    safe("checklists", () => checklistsSection(admin, ids, t), { available: false }, timings),
    safe("pettyCash", () => pettyCashSection(admin, auth.user!.id, orgId, propertyId, t), { available: false }, timings),
    safe("ppm", () => ppmSection(admin, ids, t), { available: false }, timings),
    safe("attendance", () => attendanceSection(admin, ids), { available: false }, timings),
    materialP,
    safe("visitors", () => visitorsSection(admin, orgId, propertyId), { available: false }, timings),
    // Property admin home (03_01): stock, vendor revenue and meeting rooms for the one selected property.
    pid ? materialP.then((m) => safe("stock", () => stockSection(admin, pid, m as any), { available: false }, timings)) : Promise.resolve(undefined),
    pid ? safe("vendor", () => vendorSection(admin, pid), { available: false }, timings) : Promise.resolve(undefined),
    pid ? safe("rooms", () => roomsSection(admin, pid), { available: false }, timings) : Promise.resolve(undefined),
  ]);
  const extra: Record<string, unknown> = pid ? { stock, vendor, rooms } : {};
  logTimings(timings, startedAt, pid ? "property" : "all");

  return NextResponse.json({
    success: true,
    data: { tickets, electricity, diesel, water, purchases, checklists, pettyCash, ppm, attendance, material, visitors, ...extra },
  });
}

// ── Tickets ────────────────────────────────────────────────────────────────────
async function ticketsSection(admin: Admin, ids: string[], period: "today" | "month", single: boolean, nameOf: Map<string, string>, t: ReturnType<typeof istParts>) {
  // "This month" matches every other month card (1st of current IST month), not rolling 30 days.
  const start = period === "month" ? `${t.monthStart}T00:00:00+05:30` : getISTDateBounds("today").start;
  const list = await allRows<any>(() =>
    admin
      .from("tickets")
      .select("id, title, status, priority, property_id, created_at, resolved_at, assigned_to")
      .in("property_id", ids)
      .gte("created_at", start)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true }),
  );
  const isResolved = (s: string) => RESOLVED.includes(s);
  const isUrgentOpen = (r: any) => URGENT.includes(String(r.priority || "").toLowerCase()) && !isResolved(r.status) && r.status !== "pending_validation";

  const byProp = new Map<string, { raised: number; open: number; resolved: number; critical: number }>();
  for (const id of ids) byProp.set(id, { raised: 0, open: 0, resolved: 0, critical: 0 });
  let open = 0, inProgress = 0, resolved = 0, review = 0, critical = 0;
  let resolveHours = 0, resolveCount = 0;
  for (const r of list) {
    const p = byProp.get(r.property_id);
    const st = String(r.status || "");
    if (p) p.raised++;
    if (OPEN.includes(st)) { open++; if (p) p.open++; }
    else if (IN_PROGRESS.includes(st)) { inProgress++; if (p) p.open++; }
    else if (st === "pending_validation") review++;
    else if (isResolved(st)) { resolved++; if (p) p.resolved++; }
    if (isUrgentOpen(r)) { critical++; if (p) p.critical++; }
    if (isResolved(st) && r.resolved_at && r.created_at) {
      const h = (new Date(r.resolved_at).getTime() - new Date(r.created_at).getTime()) / 3_600_000;
      if (h >= 0) { resolveHours += h; resolveCount++; }
    }
  }

  const byProperty = [...byProp.entries()]
    .map(([propertyId, v]) => ({ propertyId, name: nameOf.get(propertyId) || "Property", ...v, resolvedPct: pct(v.resolved, v.raised) }))
    .sort((a, b) => b.raised - a.raised || b.resolvedPct - a.resolvedPct);

  // Live backlog (owner 2026-11-22: "All clear" showed while 10 tickets were open). Everything still
  // waiting right now, whatever day it was raised; the period numbers above stay for raised / resolved.
  const backlogRows = await allRows<any>(() =>
    admin
      .from("tickets")
      .select("id, title, status, priority, property_id, created_at, assigned_to, sla_deadline, sla_breached")
      .in("property_id", ids)
      .not("status", "in", `(${RESOLVED.join(",")})`)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
  );
  const nowIso = new Date().toISOString();
  const now = { open: 0, inProgress: 0, review: 0, urgent: 0, pastSla: 0 };
  const nowByProp = new Map<string, { open: number; urgent: number }>();
  for (const id of ids) nowByProp.set(id, { open: 0, urgent: 0 });
  for (const r of backlogRows) {
    const st = String(r.status || "");
    const p = nowByProp.get(r.property_id);
    if (OPEN.includes(st)) { now.open++; if (p) p.open++; }
    else if (IN_PROGRESS.includes(st)) { now.inProgress++; if (p) p.open++; }
    else if (st === "pending_validation") now.review++;
    else continue; // unknown status: not counted
    if (isUrgentOpen(r)) { now.urgent++; if (p) p.urgent++; }
    // Same rule as the web / app "SLA breached" filter: past deadline or flagged, still active.
    if (st !== "pending_validation" && ((r.sla_deadline && r.sla_deadline < nowIso) || r.sla_breached === true)) now.pastSla++;
  }
  for (const bp of byProperty) {
    const n = nowByProp.get(bp.propertyId);
    if (n) { bp.open = n.open; bp.critical = n.urgent; }
  }

  let topOpen: any[] = [];
  if (single) {
    // Most urgent first, then the oldest, from the live backlog (not only today's tickets).
    const openRows = backlogRows
      .filter((r) => r.status !== "pending_validation")
      .sort((a, b) => (PRIORITY_RANK[String(a.priority).toLowerCase()] ?? 9) - (PRIORITY_RANK[String(b.priority).toLowerCase()] ?? 9))
      .slice(0, 3);
    const userIds = [...new Set(openRows.map((r) => r.assigned_to).filter(Boolean))];
    const names = new Map<string, string>();
    if (userIds.length) {
      const users = await rows<any>(admin.from("users").select("id, full_name").in("id", userIds));
      for (const u of users) names.set(u.id, String(u.full_name || "").split(" ").map((w: string, i: number) => (i === 0 ? w : w[0] ? `${w[0]}.` : "")).join(" ").trim());
    }
    topOpen = openRows.map((r) => ({
      id: r.id,
      title: r.title || "Untitled ticket",
      priority: String(r.priority || "medium").toLowerCase() === "urgent" ? "critical" : String(r.priority || "medium").toLowerCase(),
      status: r.status,
      assignee: r.assigned_to ? names.get(r.assigned_to) || null : null,
      propertyId: r.property_id,
      createdAt: r.created_at,
    }));
  }

  return {
    // In the period (today / this month):
    raised: list.length,
    resolved,
    // Waiting right now, whatever day raised (open includes in progress, as before):
    open: now.open + now.inProgress,
    critical: now.urgent,
    inProgress: now.inProgress,
    review: now.review,
    pastSla: now.pastSla,
    raisedOpen: open + inProgress,
    resolvedPct: pct(resolved, list.length),
    avgResolveHours: resolveCount ? Math.round((resolveHours / resolveCount) * 10) / 10 : null,
    byProperty,
    topOpen,
  };
}

// ── Electricity ───────────────────────────────────────────────────────────────
async function electricitySection(admin: Admin, orgId: string, ids: string[], t: ReturnType<typeof istParts>, nameOf: Map<string, string>) {
  const readings = await allRows<any>(() =>
    admin
      .from("electricity_readings")
      .select("id, property_id, reading_date, opening_reading, closing_reading, final_units, computed_units, multiplier_value_used, tariff_rate_used, computed_cost")
      .in("property_id", ids)
      .gte("reading_date", t.prevStart)
      .lte("reading_date", t.today)
      .order("reading_date", { ascending: false })
      .order("id", { ascending: true }),
  );
  const anomalies = await rows<any>(
    admin.from("electricity_reading_anomalies").select("id, property_id, reading_date").in("property_id", ids).gte("reading_date", t.monthStart).range(0, 999),
  ).catch(() => [] as any[]);
  const excluded = new Set(anomalies.map((a) => a.id));
  let inlineCurAnomalies = 0;
  const clean: any[] = [];
  for (const r of readings) {
    const kind = classifySuspectElectricityReading(r, excluded);
    if (kind) {
      if (kind !== "anomaly" && r.reading_date >= t.monthStart) inlineCurAnomalies++;
      continue;
    }
    clean.push(r);
  }
  const cur = clean.filter((r) => r.reading_date >= t.monthStart);
  const prev = clean.filter((r) => r.reading_date >= t.prevStart && r.reading_date <= t.prevEnd);
  if (!cur.length && !prev.length) return { available: false };

  const per = new Map<string, { cost: number; units: number; prevCost: number; prevSameDaysCost: number; suspectTariff: boolean; maxDate: string }>();
  let curMaxDate = "";
  for (const r of cur) {
    const e = per.get(r.property_id) || { cost: 0, units: 0, prevCost: 0, prevSameDaysCost: 0, suspectTariff: false, maxDate: "" };
    if (isSuspectElectricityCost(r)) {
      e.suspectTariff = true;
    } else {
      e.cost += num(r.computed_cost);
    }
    e.units += readingUnits(r);
    if (r.reading_date > e.maxDate) e.maxDate = r.reading_date;
    if (r.reading_date > curMaxDate) curMaxDate = r.reading_date;
    per.set(r.property_id, e);
  }
  const costedDates = [...per.values()].filter((e) => e.cost > 0 && e.maxDate).map((e) => e.maxDate);
  const latestCostedDate = costedDates.sort().at(-1) || curMaxDate;
  const compareDay = latestCostedDate ? Math.max(1, Number(latestCostedDate.slice(8, 10)) || t.dayOfMonth) : t.dayOfMonth;
  for (const r of prev) {
    const e = per.get(r.property_id) || { cost: 0, units: 0, prevCost: 0, prevSameDaysCost: 0, suspectTariff: false, maxDate: "" };
    if (!isSuspectElectricityCost(r)) {
      const c = num(r.computed_cost);
      e.prevCost += c;
      if (Number(String(r.reading_date).slice(8, 10)) <= compareDay) e.prevSameDaysCost += c;
    }
    per.set(r.property_id, e);
  }

  // Only extrapolate into a full-month projected bill when logs from costed sites are recent and span >= 3 days.
  const costedProps = [...per.values()].filter((e) => e.cost > 0);
  const costedStale = costedProps.length > 0 && costedProps.every((e) => !e.maxDate || daysBetweenIso(e.maxDate, t.today) >= STALE_LOG_DAYS);
  const canProject = costedProps.length > 0 && !costedStale && t.dayOfMonth >= 3;
  const project = (cost: number) => (canProject ? Math.round((cost / Math.max(1, t.dayOfMonth)) * t.daysInMonth) : Math.round(cost));

  const rowsOut = [...per.entries()]
    .map(([propertyId, e]) => {
      const shownAmount = project(e.cost);
      const delta = e.prevCost > 0 && !costedStale ? ((shownAmount - e.prevCost) / e.prevCost) * 100 : 0;
      const valueLabel = e.cost <= 0 && e.units > 0 ? (e.suspectTariff ? "Check rate" : "No tariff") : null;
      return {
        propertyId,
        name: nameOf.get(propertyId) || "Property",
        amount: shownAmount,
        qty: Math.round(e.units),
        qtyLabel: `${compact(e.units)} kWh`,
        valueLabel,
        highlight: e.suspectTariff ? ("warn" as const) : delta >= 12 ? ("warn" as const) : delta <= -12 ? ("good" as const) : null,
      };
    })
    .filter((r) => r.amount > 0 || r.qty > 0)
    // When some reporting properties lack valid tariffs, sort by real kWh consumption so big users (e.g. Rabale) are visible.
    .sort((a, b) => (rowsHaveUncosted(per) ? b.qty - a.qty || b.amount - a.amount : b.amount - a.amount || b.qty - a.qty));

  const total = rowsOut.reduce((s, r) => s + r.amount, 0);
  const totalKwh = Math.round([...per.values()].reduce((s, e) => s + e.units, 0));
  const spentSoFar = Math.round(costedProps.reduce((s, e) => s + e.cost, 0));
  const lastMonth = Math.round([...per.values()].reduce((s, e) => s + e.prevCost, 0));
  const sameDaysPrev = Math.round([...per.values()].reduce((s, e) => s + e.prevSameDaysCost, 0));
  const badTariffProps = [...per.values()].filter((e) => e.suspectTariff).length;
  const noTariffProps = [...per.values()].filter((e) => e.units > 0 && e.cost <= 0 && !e.suspectTariff).length;
  const totalAlerts = anomalies.length + inlineCurAnomalies + badTariffProps;
  const topByKwh = [...rowsOut].sort((a, b) => b.qty - a.qty)[0];
  const notes: string[] = [];
  if (costedStale && latestCostedDate) notes.push(`Billed till ${shortDateLabel(latestCostedDate)}`);
  else if (topByKwh && totalKwh > 0 && rowsOut.length > 1) notes.push(`Top kWh: ${topByKwh.name} (${pct(topByKwh.qty, totalKwh)}%)`);
  if (noTariffProps > 0) notes.push(`${noTariffProps} no tariff`);
  if (badTariffProps > 0 && notes.length < 2) notes.push(`${badTariffProps} bad rate`);

  return {
    available: true,
    total,
    spentSoFar: canProject ? spentSoFar : null,
    lastMonth: lastMonth > 0 ? lastMonth : null,
    // Never claim a month-on-month saving from stale/incomplete cost logs or uncomparable periods.
    saving: canProject && sameDaysPrev > 0 && lastMonth > total ? lastMonth - total : null,
    alerts: totalAlerts,
    usedQty: totalKwh,
    unit: "kWh",
    unitLabel: total === 0 ? "used this month" : canProject ? "projected bill" : "logged spend",
    rows: rowsOut,
    footnote: notes.length ? notes.join(" · ") : null,
  };
}

function rowsHaveUncosted(per: Map<string, { cost: number; units: number }>): boolean {
  for (const e of per.values()) {
    if (e.units > 0 && e.cost <= 0) return true;
  }
  return false;
}

// ── Diesel / Water (month to date vs last month, by property) ─────────────────
async function readingsSection(admin: Admin, kind: "diesel" | "water", ids: string[], t: ReturnType<typeof istParts>, nameOf: Map<string, string>) {
  const list =
    kind === "diesel"
      ? (await allRows<any>(() =>
          admin.from("diesel_readings").select("id, property_id, reading_date, computed_run_hours, computed_consumed_litres, diesel_added_litres, computed_cost").in("property_id", ids).gte("reading_date", t.prevStart).lte("reading_date", t.today).order("id", { ascending: true }),
        )).map((r) => ({
          property_id: r.property_id,
          date: r.reading_date,
          qty: Math.max(0, num(r.computed_consumed_litres)),
          added: Math.max(0, num(r.diesel_added_litres)),
          cost: Math.max(0, num(r.computed_cost)),
          spike: isSuspectDieselSpike(r),
        }))
      : (await allRows<any>(() =>
          admin.from("water_readings").select("id, reading_date, quantity, computed_cost, source:water_sources!inner(property_id, capacity_litres)").in("water_sources.property_id", ids).gte("reading_date", t.prevStart).lte("reading_date", t.today).order("id", { ascending: true }),
        )).map((r) => {
          const src = Array.isArray(r.source) ? r.source[0] : r.source;
          const cap = num(src?.capacity_litres);
          const rawQty = Math.max(0, num(r.quantity));
          // quantity is jar/tanker count; multiply by capacity_litres / 1000 for true kilolitres (same rule as ops-detail).
          const kl = cap > 0 ? (rawQty * cap) / 1000 : rawQty;
          return { property_id: src?.property_id, date: r.reading_date, qty: kl, added: 0, cost: Math.max(0, num(r.computed_cost)), spike: false };
        });

  const cur = list.filter((r) => r.date >= t.monthStart && r.property_id);
  const prev = list.filter((r) => r.date >= t.prevStart && r.date <= t.prevEnd);
  if (!cur.length) return { available: false };

  const per = new Map<string, { cost: number; qty: number }>();
  let latestDate = "";
  let spikes = 0;
  for (const r of cur) {
    const e = per.get(r.property_id) || { cost: 0, qty: 0 };
    e.cost += r.cost;
    e.qty += r.qty;
    if (r.date > latestDate) latestDate = r.date;
    if (r.spike) spikes++;
    per.set(r.property_id, e);
  }
  const unit = kind === "diesel" ? "L" : "KL";
  const fmtQty = (q: number) => (q < 1000 && kind === "water" ? String(Math.round(q * 10) / 10) : compact(q));
  const rowsOut = [...per.entries()]
    .map(([propertyId, e]) => ({
      propertyId,
      name: nameOf.get(propertyId) || "Property",
      amount: Math.round(e.cost),
      qty: Math.round(e.qty * 10) / 10,
      qtyLabel: `${fmtQty(e.qty)} ${unit}`,
      valueLabel: e.cost <= 0 && e.qty > 0 ? "No tariff" : null,
      highlight: null,
    }))
    .sort((a, b) => b.amount - a.amount || b.qty - a.qty);
  const total = rowsOut.reduce((s, r) => s + r.amount, 0);
  const totalQty = Math.round(cur.reduce((s, r) => s + r.qty, 0) * 10) / 10;
  const lastMonth = Math.round(prev.reduce((s, r) => s + r.cost, 0));
  const added = Math.round(cur.reduce((s, r) => s + r.added, 0));
  const isStale = !!latestDate && daysBetweenIso(latestDate, t.today) >= STALE_LOG_DAYS;
  const dieselNotes = [isStale ? `Last log ${shortDateLabel(latestDate)}` : null, `${compact(added)} L added · ${compact(totalQty)} L used`].filter(Boolean);
  return {
    available: true,
    total,
    lastMonth: prev.length ? lastMonth : null,
    saving: null,
    alerts: spikes,
    rows: rowsOut,
    // Quantity flow this month: diesel added (refills) vs used; water used.
    usedQty: totalQty,
    addedQty: kind === "diesel" ? added : null,
    unit,
    unitLabel: kind === "diesel" && isStale ? `diesel · till ${shortDateLabel(latestDate)}` : undefined,
    footnote: kind === "diesel" ? dieselNotes.join(" · ") : `${fmtQty(totalQty)} KL used this month`,
  };
}

// ── Purchases & bills ─────────────────────────────────────────────────────────
async function purchasesSection(admin: Admin, orgId: string, propertyId: string | null, t: ReturnType<typeof istParts>, nameOf: Map<string, string>) {
  let q = admin
    .from("po_tracker_rows")
    .select("po_id, po_amount, property_id, project_name, po_approval_state, paid_total, outstanding_amount, awaiting_utr, po_date")
    .eq("organization_id", orgId)
    .gte("po_date", t.monthStart)
    .lte("po_date", t.today)
    .range(0, ROW_CAP - 1);
  if (propertyId) q = q.eq("property_id", propertyId);
  const list = await rows<any>(q);
  const live = list.filter((r) => !["cancelled", "draft"].includes(String(r.po_approval_state || "").toLowerCase()));

  const per = new Map<string, { name: string; amount: number; count: number }>();
  for (const r of live) {
    const key = r.property_id || `project:${r.project_name || "Unassigned"}`;
    const e = per.get(key) || { name: r.property_id ? nameOf.get(r.property_id) || "Property" : r.project_name || "Unassigned", amount: 0, count: 0 };
    e.amount += num(r.po_amount);
    e.count += 1;
    per.set(key, e);
  }

  let billsAtRisk = 0;
  const alerts = await loadAlertRows(orgId).catch(() => ({ provisioned: false }) as const);
  if (alerts.provisioned) {
    const scoped = propertyId ? alerts.data.filter((r) => r.property_id === propertyId) : alerts.data;
    const d = computeDeadlines(scoped);
    billsAtRisk = Math.round(num(d.money_at_risk?.discount_at_risk) + num(d.money_at_risk?.penalty_exposure));
  }

  // POs raised this month and still waiting for approval, plus any older ones still pending.
  let pq = admin.from("po_tracker_rows").select("po_id", { count: "exact", head: true }).eq("organization_id", orgId).eq("po_approval_state", "pending_approval");
  if (propertyId) pq = pq.eq("property_id", propertyId);
  const { count: waiting } = await pq;

  return {
    available: true,
    totalValue: Math.round(live.reduce((s, r) => s + num(r.po_amount), 0)),
    poCount: live.length,
    completedValue: Math.round(live.reduce((s, r) => s + num(r.paid_total), 0)),
    // Still owed to vendors on this month's POs (po_tracker_rows.outstanding_amount = po_amount - paid_total).
    outstandingValue: Math.round(live.reduce((s, r) => s + Math.max(0, r.outstanding_amount != null ? num(r.outstanding_amount) : num(r.po_amount) - num(r.paid_total)), 0)),
    awaitingUtr: live.filter((r) => r.awaiting_utr === true).length,
    billsAtRiskValue: billsAtRisk,
    waitingApproval: waiting || 0,
    rows: [...per.entries()]
      .map(([key, e]) => ({ propertyId: key, name: e.name, amount: Math.round(e.amount), qty: e.count, qtyLabel: `${e.count} PO${e.count === 1 ? "" : "s"}`, highlight: null }))
      .sort((a, b) => b.amount - a.amount),
  };
}

// ── Checklists today ──────────────────────────────────────────────────────────
async function checklistsSection(admin: Admin, ids: string[], t: ReturnType<typeof istParts>) {
  const { start, end } = getISTDateBounds("today");
  const list = await allRows<any>(() =>
    admin.from("sop_completions").select("id, status, template_id").in("property_id", ids).gte("due_at", start).lte("due_at", end).order("id", { ascending: true }),
  );
  const templateIds = [...new Set(list.map((r) => r.template_id).filter(Boolean))];
  const category = new Map<string, string>();
  for (let i = 0; i < templateIds.length; i += 200) {
    const tpl = await rows<any>(admin.from("sop_templates").select("id, category").in("id", templateIds.slice(i, i + 200)));
    for (const x of tpl) category.set(x.id, x.category || "general");
  }
  const done = list.filter((r) => r.status === "completed").length;
  const missed = list.filter((r) => r.status === "missed").length;
  const teams = new Map<string, { done: number; total: number }>();
  for (const r of list) {
    const team = titleCase(category.get(r.template_id) || "general");
    const e = teams.get(team) || { done: 0, total: 0 };
    e.total++;
    if (r.status === "completed") e.done++;
    teams.set(team, e);
  }
  return {
    available: list.length > 0,
    done,
    total: list.length,
    pending: list.length - done - missed,
    missed,
    byTeam: [...teams.entries()].map(([team, v]) => ({ team, ...v })).sort((a, b) => b.total - a.total).slice(0, 3),
  };
}

// ── Petty cash ────────────────────────────────────────────────────────────────
async function pettyCashSection(admin: Admin, userId: string, orgId: string, propertyId: string | null, t: ReturnType<typeof istParts>) {
  const { data, error } = await admin.rpc("pc_report", { actor: userId, org: orgId });
  if (error) throw error;
  const all: any[] = Array.isArray((data as any)?.rows) ? (data as any).rows : [];
  const list = propertyId ? all.filter((r) => r.property_id === propertyId) : all;
  // Money still with staff: unspent balance on every wallet that was paid.
  const wallets = new Map<string, number>();
  for (const r of list) {
    if (num(r.paid) <= 0) continue;
    wallets.set(r.requester_id, (wallets.get(r.requester_id) || 0) + num(r.balance));
  }
  // This month's flow by when the money moved: wallet ledger for wallet requests, creation month only for
  // older requests without a ledger (lib/pettyCash/wallet monthMoneyFlow; was creation month for all,
  // which left out a request raised last month and paid this month).
  const istMonth = (iso: string | null | undefined) => (iso ? new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 7) : "");
  const { given: givenMonth, spent: spentMonth } = await monthMoneyFlow(
    admin,
    list,
    `${t.monthStart}T00:00:00+05:30`,
    (r) => istMonth(r.created_at) === t.billingMonth,
  );
  const orgPending = list.filter((r) => ["submitted", "pending_approval"].includes(String(r.status)));
  const minePending = list.filter(
    (r) =>
      (r.assigned_approver_id === userId && Number(r.workflow_version) === 2 && r.status === "pending_approval") ||
      (r.assigned_allocator_id === userId && r.status === "submitted"),
  );
  return {
    available: list.length > 0,
    balance: Math.round([...wallets.values()].reduce((s, v) => s + v, 0)),
    wallets: wallets.size,
    givenMonth,
    spentMonth,
    utilisedPct: pct(spentMonth, givenMonth),
    billsToCheck: list.reduce((s, r) => s + num(r.unresolved_proofs), 0),
    toApprove: minePending.length,
    toApproveAmount: Math.round(minePending.reduce((s, r) => s + (r.status === "pending_approval" && num(r.allocated) > 0 ? num(r.allocated) : num(r.requested)), 0)),
    orgToApprove: orgPending.length,
    orgToApproveAmount: Math.round(orgPending.reduce((s, r) => s + num(r.requested), 0)),
    // One property (Figma 02_04 "Left of Rs 25,000"): the money issued to it is the wallet size.
    limit: propertyId ? Math.round(list.reduce((s, r) => s + num(r.paid), 0)) || null : null,
  };
}

// ── PPM (web ppm-summary) ─────────────────────────────────────────────────────
async function ppmSection(admin: Admin, ids: string[], t: ReturnType<typeof istParts>) {
  const list = await allRows<any>(() =>
    admin.from("ppm_schedules").select("id, planned_date, done_date, status").in("property_id", ids).order("id", { ascending: true }),
  );
  if (!list.length) return { available: false };
  let completed = 0, dueToday = 0, overdue = 0, monthOverdue = 0, next7 = 0, monthPlanned = 0, monthDone = 0;
  for (const r of list) {
    const pd = r.planned_date ? String(r.planned_date).slice(0, 10) : "";
    const st = String(r.status || "").toLowerCase();
    const isDone = !!r.done_date || st === "done" || st === "completed";
    if (pd.slice(0, 7) === t.billingMonth) {
      monthPlanned++;
      if (isDone) monthDone++;
    }
    if (isDone) { completed++; continue; }
    if (["postponed", "skipped", "cancelled"].includes(st)) continue;
    if (!r.planned_date) continue;
    const d = String(r.planned_date).slice(0, 10);
    if (d === t.today) dueToday++;
    else if (d < t.today) {
      overdue++;
      if (d.slice(0, 7) === t.billingMonth) monthOverdue++;
    } else if (d <= t.plus7) next7++;
  }
  return { available: true, dueToday, compliancePct: pct(completed, list.length), overdue, monthOverdue, next7, monthPlanned, monthDone, monthPct: pct(monthDone, monthPlanned) };
}

// ── Attendance: on site now as per roster (lib/ops/rosterNow) ─────────────────
async function attendanceSection(admin: Admin, ids: string[]) {
  const r = await rosterNow(admin, ids);
  if (!r.available) return { available: false };
  return {
    available: true,
    present: r.onShift.length, // on shift right now
    total: r.rostered, // rostered today (+ overnight shifts still running)
    later: r.later,
    ended: r.ended,
    off: r.off,
    nowTime: r.nowTime,
    late: 0,
    absent: 0,
  };
}

// ── Material requests: pipeline + money (lib/ops/materialFlow) ────────────────
async function materialSection(admin: Admin, orgId: string, propertyId: string | null, userId: string) {
  const f = await materialFlow(admin, { orgId, propertyId, userId });
  return {
    available: f.available,
    open: f.open,
    waiting: f.decide,
    needQuote: f.needQuote,
    approved: f.toOrder,
    ordered: f.ordered,
    waitingValue: f.decideValue ?? undefined,
    committedValue: f.committedValue,
    deliveredMonth: f.deliveredMonth,
    deliveredMonthValue: f.deliveredMonthValue,
    oldestDays: f.oldestDays,
  };
}

// ── Visitors today (visitors/org) ─────────────────────────────────────────────
async function visitorsSection(admin: Admin, orgId: string, propertyId: string | null) {
  const { start, end } = getISTDateBounds("today");
  const base = () => {
    let q = admin.from("visitor_logs").select("*", { count: "exact", head: true }).eq("organization_id", orgId).gte("checkin_time", start).lte("checkin_time", end);
    if (propertyId) q = q.eq("property_id", propertyId);
    return q;
  };
  const [inside, out] = await Promise.all([
    // A null approval_status still counts as on site (SQL neq would drop it); same rule as ops-detail.
    base().eq("status", "checked_in").or("approval_status.is.null,approval_status.not.in.(pending,rejected)"),
    base().eq("status", "checked_out"),
  ]);
  if (inside.error) throw inside.error;
  if (out.error) throw out.error;
  const onSite = inside.count || 0;
  const checkedOut = out.count || 0;
  // Reconcile: checked in total is confirmed visits today (on site + checked out)
  return { available: true, checkedIn: onSite + checkedOut, onSite, checkedOut };
}

// ── Stock at one property (web properties/[id]/stock/items, StockDashboard) ──────────────────────
async function stockSection(admin: Admin, propertyId: string, material: { available?: boolean; open?: number; oldestDays?: number | null } | undefined) {
  const source = await getPropertyStockSource(propertyId);
  const items = liveItems(await rows<any>(admin.from("stock_items").select("id, quantity, min_threshold, item_source").eq("property_id", propertyId).range(0, ROW_CAP - 1)), source);
  let low = 0, out = 0;
  for (const it of items) {
    const q = num(it.quantity);
    if (q < (num(it.min_threshold) || 10)) low++;
    if (q === 0) out++;
  }
  return {
    available: true,
    low,
    out,
    tracked: items.length,
    // Open requests are the property's material requests (same flow as the material widget).
    requests: material?.available ? num(material.open) : 0,
    oldestDays: material?.available ? material.oldestDays ?? null : null,
  };
}

// ── Vendor revenue at one property this month (web vendor-summary; IST month like mobile cafeteria) ──
async function vendorSection(admin: Admin, propertyId: string) {
  const monthStart = istMonthStart();
  const [vendors, revenue] = await Promise.all([
    rows<any>(admin.from("vendors").select("id, shop_name, commission_rate, status").eq("property_id", propertyId)),
    rows<any>(admin.from("vendor_daily_revenue").select("vendor_id, revenue_amount").eq("property_id", propertyId).gte("revenue_date", monthStart).range(0, ROW_CAP - 1)),
  ]);
  if (!vendors.length) return { available: false, revenue: 0, commission: 0, vendors: 0, pending: 0, pendingCount: 0, rows: [] };
  const byVendor = new Map<string, { amount: number; entries: number }>();
  for (const r of revenue) {
    const v = byVendor.get(r.vendor_id) ?? { amount: 0, entries: 0 };
    v.amount += num(r.revenue_amount);
    v.entries++;
    byVendor.set(r.vendor_id, v);
  }
  let total = 0, commission = 0;
  const list = vendors.map((v) => {
    const agg = byVendor.get(v.id) ?? { amount: 0, entries: 0 };
    total += agg.amount;
    commission += agg.amount * (num(v.commission_rate) / 100);
    // No order table exists; the only count is days with revenue logged (web totalEntriesLogged).
    return { id: v.id, name: v.shop_name || "Vendor", amount: Math.round(agg.amount), countLabel: agg.entries ? `${agg.entries} ${agg.entries === 1 ? "day" : "days"} logged` : null };
  });
  // Pending collections: commission cycles still to be paid (web has no explicit rule; payable + overdue).
  let pending = 0, pendingCount = 0;
  try {
    const cycles = await rows<any>(admin.from("commission_cycles").select("commission_due, status").eq("property_id", propertyId).in("status", ["payable", "overdue"]));
    pendingCount = cycles.length;
    pending = cycles.reduce((a, c) => a + num(c.commission_due), 0);
  } catch (e) {
    if (!isMissing(e)) throw e;
  }
  return {
    available: true,
    revenue: Math.round(total),
    commission: Math.round(commission),
    vendors: vendors.length,
    pending: Math.round(pending),
    pendingCount,
    rows: list.sort((a, b) => b.amount - a.amount),
  };
}

// ── Meeting rooms today (web AdminBookingList: confirmed, start <= now < end, IST wall clock) ─────
async function roomsSection(admin: Admin, propertyId: string) {
  const today = istToday();
  const nowHm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const [rooms, bookings] = await Promise.all([
    rows<any>(admin.from("meeting_rooms").select("id").eq("property_id", propertyId).eq("status", "active")),
    rows<any>(admin.from("meeting_room_bookings").select("meeting_room_id, start_time, end_time").eq("property_id", propertyId).eq("booking_date", today).eq("status", "confirmed")),
  ]);
  const active = new Set(rooms.map((r) => r.id));
  const booked = new Set<string>();
  const inUse = new Set<string>();
  for (const b of bookings) {
    if (!active.has(b.meeting_room_id)) continue;
    booked.add(b.meeting_room_id);
    const st = String(b.start_time || "").slice(0, 5);
    const en = String(b.end_time || "").slice(0, 5);
    if (st && en && st <= nowHm && nowHm < en) inUse.add(b.meeting_room_id);
  }
  return { available: true, rooms: active.size, bookedToday: booked.size, occupiedNow: inUse.size };
}

function compact(n: number) {
  const a = Math.abs(n);
  if (a >= 1e6) return `${Math.round(n / 1e5) / 10}M`;
  if (a >= 1e3) return `${Math.round(n / 100) / 10}K`;
  return String(Math.round(n));
}

function titleCase(s: string) {
  return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
