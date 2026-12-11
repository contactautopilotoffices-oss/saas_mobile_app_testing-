import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTicketCaller } from "@/lib/ticketing/staffAccess";
import { getISTDateBounds } from "@/lib/timezone";
import { rosterNow } from "@/lib/ops/rosterNow";
import { resolveOpsScope } from "@/lib/ops/access";
import { materialFlow } from "@/lib/ops/materialFlow";
import { loadAlertRows, computeDeadlines } from "@/lib/electricity/tracker";
import { createPriceVisibilityChecker } from "@/lib/procurement";
import { canActOnComparative, getComparativeActor, type ComparativeActor } from "../../procurement/_lib/comparatives";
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
 * GET /api/dashboard/ops-detail?orgId=<uuid>&section=<section>[&propertyId=<uuid>][&period=today|month|all]
 *   → { success: true, data: DetailMap[section] }
 *
 * The drill-down screens behind the mobile Ops Super Admin home (Figma 02_09 – 02_20). The response
 * shapes are the contract in saas_mobile_app/components/ops/detailTypes.ts (mirrored below).
 *
 * Access and scope are exactly those of /api/dashboard/ops-home: master admin, or an org_super_admin /
 * ops_super_admin / master_admin of the organisation; everything is limited to the organisation's active
 * properties, or to `propertyId` (404 when it is not one of them).
 *
 * Business rules are ops-home's (and therefore web's), reused as-is. A section whose query fails comes back
 * `available: false` with empty lists — never an invented number. Where the schema does not record what a
 * field asks for (water tank levels, visitor pre-registration) the field is empty / 0 / null as the contract
 * allows, and the reason is noted next to the code.
 */

// ── Contract (mirror of saas_mobile_app/components/ops/detailTypes.ts — keep field names identical) ──
type DetailSection =
  | "tickets" | "electricity" | "diesel" | "water" | "purchases" | "checklists"
  | "petty_cash" | "ppm" | "attendance" | "material" | "visitors" | "approvals";
type TicketPeriod = "today" | "month" | "all";

interface TicketsDetail {
  available: boolean; raised: number; resolved: number; working: number; open: number; critical: number; resolvedPct: number;
  liveOpen?: number; liveCritical?: number;
  properties: { propertyId: string; name: string; raised: number; resolved: number; open: number; critical: number; resolvedPct: number; avgResolveHours: number | null }[];
  /** Single property only (Figma 03_08): awaiting tenant sign-off, average hours to resolve, by skill group, by assignee. */
  review?: number;
  avgResolveHours?: number | null;
  byCategory?: { key: string; name: string; total: number; open: number }[];
  byAssignee?: { userId: string; name: string; closed: number; open: number; avgHours: number | null }[];
}
interface SeriesPoint { label: string; value: number }
interface ElectricityDetail {
  available: boolean; projected: number; totalKwh?: number; costLabel?: string; dataNote?: string | null; lastMonth: number | null; saving: number | null; spikes: number; daily: SeriesPoint[];
  spike: { propertyName: string; meterName: string | null; pctAbove: number | null; date: string; summary?: string } | null;
  properties: { propertyId: string; name: string; amount: number; valueLabel?: string | null; kwh: number; sharePct: number; deltaPct: number | null }[];
}
interface DieselDetail {
  available: boolean; running: number | null; standby: number | null; fault: number | null; litres: number; cost: number; week: SeriesPoint[];
  lastReadingDate?: string | null; dataNote?: string | null;
  lowTank: { propertyName: string; generatorName: string; pctLeft: number; daysLeft: number | null } | null;
  sets: { generatorId: string; propertyId: string; propertyName: string; name: string; status: string | null; runHours: number | null; litres: number }[];
}
interface WaterDetail {
  available: boolean; expected: number; lastWeek: number | null; saving: number | null; tanksLow: number; week: SeriesPoint[];
  tanks: { propertyId: string; name: string; pct: number }[];
  properties: { propertyId: string; name: string; kl: number; cost: number; sources: number }[];
}
interface ApprovalItem {
  kind: "po" | "petty_cash" | "material" | "requisition"; id: string; ref: string; title: string; propertyId: string | null; propertyName: string | null;
  party: string | null; amount: number | null; meta: string | null; createdAt: string | null; canAct: boolean;
  actionId?: string | null; status?: string | null; organizationId?: string | null;
}
interface PurchasesDetail {
  available: boolean; totalValue: number; poCount: number; completedValue: number; awaitingUtrCount: number; atRiskValue: number;
  toApprove: ApprovalItem[];
  awaitingUtr: { id: string; ref: string; title: string; propertyName: string | null; party: string | null; amount: number }[];
  billsAtRisk: { id: string; ref: string; title: string; propertyName: string | null; amount: number; dueDate: string | null; urgency: string }[];
}
interface ChecklistsDetail {
  available: boolean; done: number; total: number; pending: number; missed: number; teams: number;
  properties: { propertyId: string; name: string; done: number; total: number; missed: number }[];
  missedToday: { id: string; title: string; propertyName: string; team: string; dueAt: string | null; assignee: string | null }[];
}
interface PettyCashDetail {
  available: boolean; balance: number; wallets: number; toApproveAmount: number; spentThisMonth: number; lowWallets: number;
  waiting: ApprovalItem[];
  properties: { propertyId: string; name: string; left: number; of: number; pending: number }[];
}
interface PpmTask { id: string; title: string; propertyId: string; propertyName: string; plannedDate: string; daysLate: number; vendor: string | null }
interface PpmDetail {
  available: boolean; compliancePct: number; dueToday: PpmTask[]; overdue: PpmTask[]; thisWeek: PpmTask[];
  mostOverdueSystem: { name: string; tasks: number; properties: number } | null;
}
interface AttendanceDetail {
  available: boolean; present: number; total: number; onTime: number; late: number; absent: number; onLeave: number | null;
  properties: { propertyId: string; name: string; present: number; total: number; absent: number; later?: number }[];
  absentToday: { userId: string; name: string; role: string | null; propertyName: string; phone: string | null }[];
  /** Roster view: shifts not started yet, shifts already over, IST time used, and who is on shift now. */
  later?: number; ended?: number; nowTime?: string;
  onShiftNow?: { userId: string; name: string; role: string | null; propertyName: string; phone: string | null; shift: string | null }[];
}
interface MaterialItem {
  id: string; ref: string; title: string; propertyName: string | null; status: string;
  bucket: "needs_quote" | "needs_decision" | "in_flight" | "other"; quotes: number; l1Amount: number | null; ageDays: number;
  assignedTo?: string | null; raisedBy?: string | null;
}
interface MaterialDetail {
  available: boolean; waiting: number; needQuote: number; approved: number; oldestDays: number | null;
  ordered?: number; decideValue?: number | null; committedValue?: number | null; deliveredMonth?: number; deliveredMonthValue?: number | null;
  waitingItems: MaterialItem[]; approvedItems: MaterialItem[]; orderedItems: MaterialItem[];
}
interface VisitorsDetail {
  available: boolean; checkedIn: number; onSite: number; left: number; expected: number; walkIn: number;
  properties: { propertyId: string; name: string; checkedIn: number; onSite: number }[];
}
interface ApprovalsDetail { available: boolean; items: ApprovalItem[]; counts: { all: number; po: number; petty_cash: number; material: number; requisition: number } }
interface DetailMap {
  tickets: TicketsDetail; electricity: ElectricityDetail; diesel: DieselDetail; water: WaterDetail; purchases: PurchasesDetail;
  checklists: ChecklistsDetail; petty_cash: PettyCashDetail; ppm: PpmDetail; attendance: AttendanceDetail; material: MaterialDetail;
  visitors: VisitorsDetail; approvals: ApprovalsDetail;
}

// ── Rules shared with ops-home ────────────────────────────────────────────────
const OPS_ROLES = ["org_super_admin", "ops_super_admin", "master_admin"];

const RESOLVED = ["closed", "satisfied", "resolved", "completed", "cancelled", "duplicate", "rejected"];
const OPEN = ["open", "waitlist", "blocked"];
const IN_PROGRESS = ["assigned", "in_progress", "paused", "work_started"];
const URGENT = ["urgent", "high", "critical"];

const NEEDS_QUOTE = ["pending_quotation", "pending", "requested"];
const NEEDS_DECISION = ["pending_approval", "quoted", "negotiating"];
const IN_FLIGHT = ["approved", "ordered"];

/** lib/accounts/poApprover.ts APPROVER_ROLES: only an org super admin approves a PO (master_admin is not an org role). */
const PO_APPROVER_ROLES = ["org_super_admin"];

const ROW_CAP = 20000;
const LIST_CAP = 200; // longest list a drill-down returns
const LOW_TANK_PCT = 25; // a DG tank at or below this share is "low"
const LOW_WALLET_SHARE = 0.2;
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Admin = ReturnType<typeof createAdminClient>;
type Prop = { id: string; name: string };
type Caller = Awaited<ReturnType<typeof loadTicketCaller>>;
type Ist = ReturnType<typeof istParts>;

interface Ctx {
  admin: Admin;
  userId: string;
  caller: Caller;
  orgId: string;
  propertyId: string | null;
  props: Prop[];
  ids: string[];
  nameOf: Map<string, string>;
  t: Ist;
  period: TicketPeriod;
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const round1 = (n: number) => Math.round(n * 10) / 10;
const pad = (n: number) => String(n).padStart(2, "0");
const isMissing = (e: any) => e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist/i.test(String(e.message)));

function addDays(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** 0 = Monday … 6 = Sunday. */
function weekdayIdx(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}
/** A timestamp's IST wall-clock date (YYYY-MM-DD) and time (HH:MM:SS). */
function istStamp(ts: string | null | undefined): { date: string; time: string } | null {
  const ms = ts ? new Date(ts).getTime() : NaN;
  if (!Number.isFinite(ms)) return null;
  const iso = new Date(ms + 330 * 60_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}
const daysSince = (iso: string | null | undefined) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)) : 0);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Today in IST plus the month / week windows the screens use (ops-home istParts + week fields). */
function istParts() {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
  const today = f.format(new Date()); // en-CA → YYYY-MM-DD
  const [y, m, d] = today.split("-").map(Number);
  const monthStart = `${y}-${pad(m)}-01`;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const prevStart = `${prevY}-${pad(prevM)}-01`;
  const prevEnd = `${prevY}-${pad(prevM)}-${pad(new Date(Date.UTC(prevY, prevM, 0)).getUTCDate())}`;
  const weekDay = weekdayIdx(today);
  const weekStart = addDays(today, -weekDay);
  return {
    today,
    tomorrow: addDays(today, 1),
    plus7: addDays(today, 7),
    monthStart,
    prevStart,
    prevEnd,
    dayOfMonth: d,
    daysInMonth,
    weekStart,
    weekDay,
    prevWeekStart: addDays(weekStart, -7),
    prevWeekEnd: addDays(weekStart, -1),
  };
}

async function rows<T = any>(q: any): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return (data || []) as T[];
}

/** Page through PostgREST's 1,000-row response cap so drill-downs (electricity, PPM) match ops-home. */
async function allRows<T = any>(build: () => any, maxRows = ROW_CAP): Promise<T[]> {
  const pageSize = 1000;
  const fetchPage = async (from: number) => {
    const to = Math.min(maxRows - 1, from + pageSize - 1);
    const { data, error } = await build().range(from, to);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return (data || []) as T[];
  };
  const first = await fetchPage(0);
  if (first.length < pageSize) return first;
  const out: T[] = [...first];
  // Fetch remaining 1,000-row pages in parallel batches so multi-thousand row queries don't stall sequentially.
  const CONCURRENCY = 4;
  for (let from = pageSize; from < maxRows; from += pageSize * CONCURRENCY) {
    const offsets: number[] = [];
    for (let k = 0; k < CONCURRENCY && from + k * pageSize < maxRows; k++) offsets.push(from + k * pageSize);
    const pages = await Promise.all(offsets.map(fetchPage));
    let done = false;
    for (const page of pages) {
      out.push(...page);
      if (page.length < pageSize) {
        done = true;
        break;
      }
    }
    if (done) break;
  }
  return out;
}

function titleCase(s: string) {
  return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
const shortRef = (prefix: string, id: string) => `${prefix}-${String(id).replace(/-/g, "").slice(0, 6).toUpperCase()}`;

// ── Empty shapes (available: false) ───────────────────────────────────────────
const EMPTY: { [K in DetailSection]: () => DetailMap[K] } = {
  tickets: () => ({ available: false, raised: 0, resolved: 0, working: 0, open: 0, critical: 0, resolvedPct: 0, properties: [] }),
  electricity: () => ({ available: false, projected: 0, lastMonth: null, saving: null, spikes: 0, daily: [], spike: null, properties: [] }),
  diesel: () => ({ available: false, running: null, standby: null, fault: null, litres: 0, cost: 0, week: [], lowTank: null, sets: [] }),
  water: () => ({ available: false, expected: 0, lastWeek: null, saving: null, tanksLow: 0, week: [], tanks: [], properties: [] }),
  purchases: () => ({ available: false, totalValue: 0, poCount: 0, completedValue: 0, awaitingUtrCount: 0, atRiskValue: 0, toApprove: [], awaitingUtr: [], billsAtRisk: [] }),
  checklists: () => ({ available: false, done: 0, total: 0, pending: 0, missed: 0, teams: 0, properties: [], missedToday: [] }),
  petty_cash: () => ({ available: false, balance: 0, wallets: 0, toApproveAmount: 0, spentThisMonth: 0, lowWallets: 0, waiting: [], properties: [] }),
  ppm: () => ({ available: false, compliancePct: 0, dueToday: [], overdue: [], thisWeek: [], mostOverdueSystem: null }),
  attendance: () => ({ available: false, present: 0, total: 0, onTime: 0, late: 0, absent: 0, onLeave: null, properties: [], absentToday: [] }),
  material: () => ({ available: false, waiting: 0, needQuote: 0, approved: 0, oldestDays: null, waitingItems: [], approvedItems: [], orderedItems: [] }),
  visitors: () => ({ available: false, checkedIn: 0, onSite: 0, left: 0, expected: 0, walkIn: 0, properties: [] }),
  approvals: () => ({ available: false, items: [], counts: { all: 0, po: 0, petty_cash: 0, material: 0, requisition: 0 } }),
};

const HANDLERS: { [K in DetailSection]: (c: Ctx) => Promise<DetailMap[K]> } = {
  tickets: ticketsDetail,
  electricity: electricityDetail,
  diesel: dieselDetail,
  water: waterDetail,
  purchases: purchasesDetail,
  checklists: checklistsDetail,
  petty_cash: pettyCashDetail,
  ppm: ppmDetail,
  attendance: attendanceDetail,
  material: materialDetail,
  visitors: visitorsDetail,
  approvals: approvalsDetail,
};

const SECTIONS = Object.keys(HANDLERS) as DetailSection[];

async function runSection<K extends DetailSection>(section: K, c: Ctx): Promise<DetailMap[K]> {
  try {
    return await HANDLERS[section](c);
  } catch (e) {
    console.error(`[ops-detail] ${section}:`, e instanceof Error ? e.message : e);
    return EMPTY[section]();
  }
}

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const sp = new URL(request.url).searchParams;
  const orgId = sp.get("orgId") || "";
  let propertyId = sp.get("propertyId") || null;
  const section = (sp.get("section") || "") as DetailSection;
  const rawPeriod = sp.get("period");
  const period: TicketPeriod = rawPeriod === "month" || rawPeriod === "all" ? rawPeriod : "today";
  if (!orgId) return NextResponse.json({ error: "orgId is required" }, { status: 400 });
  if (!SECTIONS.includes(section)) {
    return NextResponse.json({ error: `section must be one of ${SECTIONS.join(", ")}` }, { status: 400 });
  }

  let caller: Caller;
  try {
    caller = await loadTicketCaller(auth.user.id);
  } catch {
    return NextResponse.json({ error: "Could not check your access" }, { status: 500 });
  }
  const admin = createAdminClient();
  const { data: propData, error: propErr } = await admin
    .from("properties")
    .select("id, name, is_active")
    .eq("organization_id", orgId)
    .order("name");
  if (propErr) return NextResponse.json({ error: "Could not load properties" }, { status: 500 });
  const orgProps: Prop[] = ((propData || []) as any[]).filter((p) => p.is_active !== false).map((p) => ({ id: p.id, name: String(p.name || "").replace(/[\s,]+$/, "") || "Property" }));
  // Org Ops roles see every property; property admins only their own (lib/ops/access).
  const scope = resolveOpsScope(caller, orgId, orgProps.map((p) => p.id));
  if (!scope) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const allProps = scope.propertyIds ? orgProps.filter((p) => scope.propertyIds!.includes(p.id)) : orgProps;
  // A property admin always works on one property: organisation-wide numbers (POs, petty cash,
  // materials, visitors) must never come back for them.
  if (scope.kind === "property" && !propertyId) propertyId = allProps[0]?.id ?? null;

  if (propertyId && !allProps.some((p) => p.id === propertyId)) {
    return NextResponse.json({ error: "Property not in your scope" }, { status: 404 });
  }
  const props = propertyId ? allProps.filter((p) => p.id === propertyId) : allProps;
  if (!props.length) return NextResponse.json({ success: true, data: EMPTY[section]() });

  const ctx: Ctx = {
    admin,
    userId: auth.user.id,
    caller,
    orgId,
    propertyId,
    props,
    ids: props.map((p) => p.id),
    nameOf: new Map(allProps.map((p) => [p.id, p.name])),
    t: istParts(),
    period,
  };

  const data = await runSection(section, ctx);
  return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
}

// ── 02_09 Tickets (ops-home ticketsSection buckets) ───────────────────────────
async function ticketsDetail(c: Ctx): Promise<TicketsDetail> {
  const ACTIVE_BACKLOG = [...OPEN, ...IN_PROGRESS];
  const selectCols = c.propertyId
    ? "id, status, priority, property_id, created_at, resolved_at, skill_group_id, assigned_to"
    : "id, status, priority, property_id, created_at, resolved_at";

  const [list, backlogRows] = await Promise.all([
    allRows<any>(() => {
      let q = c.admin.from("tickets").select(selectCols).in("property_id", c.ids);
      if (c.period === "month") q = q.gte("created_at", `${c.t.monthStart}T00:00:00+05:30`);
      else if (c.period === "today") q = q.gte("created_at", getISTDateBounds("today").start);
      return q.order("created_at", { ascending: false }).order("id", { ascending: true });
    }),
    // Live active backlog across all dates (matches ops-home so Today never hides unresolved backlog like SS Plaza).
    c.period === "all"
      ? Promise.resolve<any[] | null>(null)
      : allRows<any>(() =>
          c.admin
            .from("tickets")
            .select("status, priority, property_id")
            .in("property_id", c.ids)
            .in("status", ACTIVE_BACKLOG)
            .order("created_at", { ascending: false })
            .order("id", { ascending: true }),
        ),
  ]);

  const isResolved = (s: string) => RESOLVED.includes(s);
  const per = new Map<string, { raised: number; resolved: number; open: number; critical: number; hours: number; hoursN: number }>();
  for (const id of c.ids) per.set(id, { raised: 0, resolved: 0, open: 0, critical: 0, hours: 0, hoursN: 0 });
  let open = 0, working = 0, resolved = 0, critical = 0;
  for (const r of list) {
    const p = per.get(r.property_id);
    const st = String(r.status || "");
    if (p) p.raised++;
    if (OPEN.includes(st)) open++;
    else if (IN_PROGRESS.includes(st)) working++;
    else if (isResolved(st)) { resolved++; if (p) p.resolved++; }
    if (URGENT.includes(String(r.priority || "").toLowerCase()) && !isResolved(st) && st !== "pending_validation") {
      critical++;
    }
    if (p && isResolved(st) && r.resolved_at && r.created_at) {
      const h = (new Date(r.resolved_at).getTime() - new Date(r.created_at).getTime()) / 3_600_000;
      if (h >= 0) { p.hours += h; p.hoursN++; }
    }
  }
  // Merge live all-dates active backlog & critical counts so every property shows real open tickets across all dates.
  let liveOpen = 0, liveCritical = 0;
  for (const r of backlogRows ?? list) {
    const st = String(r.status || "");
    if (!OPEN.includes(st) && !IN_PROGRESS.includes(st)) continue;
    liveOpen++;
    const p = per.get(r.property_id);
    if (p) p.open++;
    if (URGENT.includes(String(r.priority || "").toLowerCase())) {
      liveCritical++;
      if (p) p.critical++;
    }
  }
  // Single property (property admin, Figma 03_08): same buckets split by skill group and by assignee.
  let extra: Partial<TicketsDetail> = {};
  if (c.propertyId) {
    const review = list.filter((r) => r.status === "pending_validation").length;
    const groupIds = [...new Set(list.map((r) => r.skill_group_id).filter(Boolean))] as string[];
    const userIds = [...new Set(list.map((r) => r.assigned_to).filter(Boolean))] as string[];
    const [groups, users] = await Promise.all([
      groupIds.length ? rows<any>(c.admin.from("skill_groups").select("id, name").in("id", groupIds)) : Promise.resolve([] as any[]),
      userIds.length ? rows<any>(c.admin.from("users").select("id, full_name").in("id", userIds)) : Promise.resolve([] as any[]),
    ]);
    const groupName = new Map(groups.map((g) => [g.id, String(g.name || "Other")]));
    const userName = new Map(users.map((u) => [u.id, String(u.full_name || "Team member")]));
    const cat = new Map<string, { total: number; open: number }>();
    const who = new Map<string, { closed: number; open: number; hours: number; n: number }>();
    let hours = 0, hoursN = 0;
    for (const r of list) {
      const st = String(r.status || "");
      const isOpen = OPEN.includes(st) || IN_PROGRESS.includes(st);
      const k = r.skill_group_id || "none";
      const cv = cat.get(k) ?? { total: 0, open: 0 };
      cv.total++;
      if (isOpen) cv.open++;
      cat.set(k, cv);
      const h = isResolved(st) && r.resolved_at && r.created_at ? (new Date(r.resolved_at).getTime() - new Date(r.created_at).getTime()) / 3_600_000 : null;
      if (h != null && h >= 0) { hours += h; hoursN++; }
      if (r.assigned_to) {
        const wv = who.get(r.assigned_to) ?? { closed: 0, open: 0, hours: 0, n: 0 };
        if (isResolved(st)) wv.closed++;
        else if (isOpen) wv.open++;
        if (h != null && h >= 0) { wv.hours += h; wv.n++; }
        who.set(r.assigned_to, wv);
      }
    }
    extra = {
      review,
      avgResolveHours: hoursN ? round1(hours / hoursN) : null,
      byCategory: [...cat.entries()]
        .map(([key, v]) => ({ key, name: key === "none" ? "Not categorised" : groupName.get(key) || "Other", total: v.total, open: v.open }))
        .sort((a, b) => b.total - a.total),
      byAssignee: [...who.entries()]
        .map(([userId, v]) => ({ userId, name: userName.get(userId) || "Team member", closed: v.closed, open: v.open, avgHours: v.n ? round1(v.hours / v.n) : null }))
        .sort((a, b) => b.closed + b.open - (a.closed + a.open)),
    };
  }
  return {
    ...extra,
    available: true,
    raised: list.length,
    resolved,
    working,
    open,
    critical,
    liveOpen,
    liveCritical,
    resolvedPct: pct(resolved, list.length),
    properties: [...per.entries()]
      .map(([propertyId, v]) => ({
        propertyId,
        name: c.nameOf.get(propertyId) || "Property",
        raised: v.raised,
        resolved: v.resolved,
        open: v.open,
        critical: v.critical,
        resolvedPct: pct(v.resolved, v.raised),
        avgResolveHours: v.hoursN ? round1(v.hours / v.hoursN) : null,
      }))
      .sort((a, b) => b.raised - a.raised || b.resolvedPct - a.resolvedPct),
  };
}

// ── 02_10 Electricity (ops-home electricitySection) ───────────────────────────
async function electricityDetail(c: Ctx): Promise<ElectricityDetail> {
  const { admin, ids, t } = c;
  const [readings, anomalies] = await Promise.all([
    allRows<any>(() =>
      admin
        .from("electricity_readings")
        .select("id, property_id, reading_date, opening_reading, closing_reading, final_units, computed_units, multiplier_value_used, tariff_rate_used, computed_cost")
        .in("property_id", ids)
        .gte("reading_date", t.prevStart)
        .lte("reading_date", t.today)
        .order("reading_date", { ascending: false })
        .order("id", { ascending: true }),
    ),
    rows<any>(
      admin
        .from("electricity_reading_anomalies")
        .select("id, property_id, meter_name, property_name, reading_date, units, times_typical")
        .in("property_id", ids)
        .gte("reading_date", t.monthStart)
        .order("reading_date", { ascending: false })
        .range(0, 999),
    ).catch(() => [] as any[]),
  ]);
  const excluded = new Set(anomalies.map((a) => a.id));
  const clean: any[] = [];
  let inlineCurSpikes = 0;
  let inlineTop: { propertyName: string; meterName: string | null; pctAbove: number | null; date: string; summary: string } | null = null;
  for (const r of readings) {
    const kind = classifySuspectElectricityReading(r, excluded);
    if (kind) {
      if (kind !== "anomaly" && r.reading_date >= t.monthStart) {
        inlineCurSpikes++;
        if (!inlineTop) {
          inlineTop = {
            propertyName: c.nameOf.get(r.property_id) || "Property",
            meterName: null,
            pctAbove: null,
            date: String(r.reading_date),
            summary: `${kind === "multiplier" ? "Suspect multiplier" : kind === "init" ? "Meter init spike" : "Negative delta"} excluded (${Math.round(readingUnits(r)).toLocaleString("en-IN")} kWh on ${shortDateLabel(String(r.reading_date))})`,
          };
        }
      }
      continue;
    }
    clean.push(r);
  }
  const cur = clean.filter((r) => r.reading_date >= t.monthStart);
  const prev = clean.filter((r) => r.reading_date >= t.prevStart && r.reading_date <= t.prevEnd);
  if (!cur.length && !prev.length) return EMPTY.electricity();

  const dayOf = (iso: string) => Number(String(iso).slice(8, 10));
  const per = new Map<string, { cost: number; units: number; prevSameDays: number; prevCost: number; suspectTariff: boolean; maxDate: string }>();
  const daily = new Array<number>(t.dayOfMonth).fill(0);
  let curMaxDate = "";
  for (const r of cur) {
    const e = per.get(r.property_id) || { cost: 0, units: 0, prevSameDays: 0, prevCost: 0, suspectTariff: false, maxDate: "" };
    const u = readingUnits(r);
    const badCost = isSuspectElectricityCost(r);
    if (badCost) e.suspectTariff = true;
    else e.cost += num(r.computed_cost);
    e.units += u;
    if (r.reading_date > e.maxDate) e.maxDate = r.reading_date;
    if (r.reading_date > curMaxDate) curMaxDate = r.reading_date;
    per.set(r.property_id, e);
    const d = dayOf(r.reading_date);
    if (!badCost && d >= 1 && d <= t.dayOfMonth) daily[d - 1] += num(r.computed_cost);
  }
  const costedDates = [...per.values()].filter((e) => e.cost > 0 && e.maxDate).map((e) => e.maxDate);
  const latestCostedDate = costedDates.sort().at(-1) || curMaxDate;
  const compareDay = latestCostedDate ? Math.max(1, dayOf(latestCostedDate) || t.dayOfMonth) : t.dayOfMonth;
  for (const r of prev) {
    if (isSuspectElectricityCost(r)) continue;
    const e = per.get(r.property_id) || { cost: 0, units: 0, prevSameDays: 0, prevCost: 0, suspectTariff: false, maxDate: "" };
    const rc = num(r.computed_cost);
    e.prevCost += rc;
    if (dayOf(r.reading_date) <= compareDay) e.prevSameDays += rc;
    per.set(r.property_id, e);
  }

  const costedProps = [...per.values()].filter((e) => e.cost > 0);
  const costedStale = costedProps.length > 0 && costedProps.every((e) => !e.maxDate || daysBetweenIso(e.maxDate, t.today) >= STALE_LOG_DAYS);
  const canProject = costedProps.length > 0 && !costedStale && t.dayOfMonth >= 3;
  const project = (cost: number) => (canProject ? Math.round((cost / Math.max(1, t.dayOfMonth)) * t.daysInMonth) : Math.round(cost));

  const projected = [...per.values()].reduce((s, e) => s + project(e.cost), 0);
  const totalKwh = Math.round([...per.values()].reduce((s, e) => s + e.units, 0));
  const lastMonth = Math.round([...per.values()].reduce((s, e) => s + e.prevCost, 0));
  const sameDaysPrev = Math.round([...per.values()].reduce((s, e) => s + e.prevSameDays, 0));
  const badTariffProps = [...per.values()].filter((e) => e.suspectTariff).length;
  const noTariffProps = [...per.values()].filter((e) => e.units > 0 && e.cost <= 0 && !e.suspectTariff).length;
  const hasUncosted = noTariffProps > 0 || badTariffProps > 0;
  const top = anomalies[0];
  const noteParts: string[] = [];
  if (costedStale && latestCostedDate) noteParts.push(`Tariffed logs end ${shortDateLabel(latestCostedDate)}`);
  if (noTariffProps > 0) noteParts.push(`${noTariffProps} ${noTariffProps === 1 ? "property has" : "properties have"} no tariff configured`);
  if (badTariffProps > 0) noteParts.push(`${badTariffProps} ${badTariffProps === 1 ? "property has" : "properties have"} >₹100/kWh rate excluded`);

  return {
    available: true,
    projected,
    totalKwh,
    costLabel: projected === 0 ? "Monthly usage" : canProject ? "Projected bill" : "Billed spend",
    dataNote: noteParts.length ? noteParts.join(" · ") : null,
    lastMonth: lastMonth > 0 ? lastMonth : null,
    saving: canProject && sameDaysPrev > 0 && lastMonth > projected ? lastMonth - projected : null,
    spikes: anomalies.length + inlineCurSpikes + badTariffProps,
    daily: daily.map((v, i) => ({ label: String(i + 1), value: Math.round(v) })),
    spike: top
      ? {
          propertyName: top.property_name || c.nameOf.get(top.property_id) || "Property",
          meterName: top.meter_name ?? null,
          pctAbove: top.times_typical != null ? Math.round((num(top.times_typical) - 1) * 100) : null,
          date: String(top.reading_date),
        }
      : inlineTop,
    properties: [...per.entries()]
      .filter(([, e]) => e.cost > 0 || e.units > 0)
      .map(([propertyId, e]) => ({
        propertyId,
        name: c.nameOf.get(propertyId) || "Property",
        amount: Math.round(e.cost),
        valueLabel: e.cost <= 0 && e.units > 0 ? (e.suspectTariff ? "Check tariff" : "No tariff") : null,
        kwh: Math.round(e.units),
        sharePct: totalKwh > 0 ? pct(e.units, totalKwh) : 0,
        deltaPct: !costedStale && e.prevSameDays > 0 && e.cost > 0 ? Math.round(((e.cost - e.prevSameDays) / e.prevSameDays) * 100) : null,
      }))
      .sort((a, b) => (hasUncosted ? b.kwh - a.kwh || b.amount - a.amount : b.amount - a.amount || b.kwh - a.kwh)),
  };
}

// ── 02_11 Diesel & DG ─────────────────────────────────────────────────────────
async function dieselDetail(c: Ctx): Promise<DieselDetail> {
  const { admin, ids, t } = c;
  const [gens, readings] = await Promise.all([
    rows<any>(admin.from("generators").select("id, property_id, name, status, tank_capacity_litres").in("property_id", ids).order("name").range(0, 1999)),
    rows<any>(
      admin
        .from("diesel_readings")
        .select("generator_id, property_id, reading_date, computed_run_hours, computed_consumed_litres, computed_cost, closing_diesel_level, created_at")
        .in("property_id", ids)
        .gte("reading_date", t.prevStart) // covers this month, the last 7 days and a recent tank level
        .lte("reading_date", t.today)
        .order("reading_date", { ascending: false })
        .order("created_at", { ascending: false })
        .range(0, ROW_CAP - 1),
    ),
  ]);
  if (!gens.length && !readings.length) return EMPTY.diesel();

  const genNameOf = new Map<string, string>(gens.map((g) => [g.id, g.name || "Generator"]));
  const litresOf = (r: any) => Math.max(0, num(r.computed_consumed_litres));
  const weekStart = addDays(t.today, -6);
  const month = readings.filter((r) => r.reading_date >= t.monthStart);
  let lastReadingDate: string | null = null;
  let maxSpike: { litres: number; hours: number; date: string; gen: string } | null = null;
  for (const r of month) {
    if (!lastReadingDate || r.reading_date > lastReadingDate) lastReadingDate = String(r.reading_date);
    if (isSuspectDieselSpike(r)) {
      const l = litresOf(r);
      if (!maxSpike || l > maxSpike.litres) {
        maxSpike = { litres: Math.round(l), hours: num(r.computed_run_hours), date: String(r.reading_date), gen: genNameOf.get(r.generator_id) || "DG" };
      }
    }
  }
  const dieselNotes: string[] = [];
  if (lastReadingDate && daysBetweenIso(lastReadingDate, t.today) >= STALE_LOG_DAYS) {
    dieselNotes.push(`Last logged ${shortDateLabel(lastReadingDate)}`);
  } else if (!month.length && readings[0]?.reading_date) {
    const monthName = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(String(t.monthStart).slice(5, 7)) - 1] || "this month's";
    dieselNotes.push(`No ${monthName} logs (last: ${shortDateLabel(String(readings[0].reading_date))})`);
  }
  if (maxSpike) {
    dieselNotes.push(`Includes ${maxSpike.litres} L entry on ${shortDateLabel(maxSpike.date)} (${maxSpike.gen}, ${maxSpike.hours}h)`);
  }

  const perGen = new Map<string, { runHours: number; hasRun: boolean; litres: number; last7: number; level: number | null }>();
  const genEntry = (id: string) => {
    let e = perGen.get(id);
    if (!e) { e = { runHours: 0, hasRun: false, litres: 0, last7: 0, level: null }; perGen.set(id, e); }
    return e;
  };
  const byDay = new Map<string, number>();
  for (const r of readings) {
    if (!r.generator_id) continue;
    const e = genEntry(r.generator_id);
    // Rows are newest first, so the first closing level seen is the latest known tank level.
    if (e.level == null && r.closing_diesel_level != null) e.level = num(r.closing_diesel_level);
    if (r.reading_date >= weekStart) {
      e.last7 += litresOf(r);
      byDay.set(r.reading_date, (byDay.get(r.reading_date) || 0) + litresOf(r));
    }
    if (r.reading_date >= t.monthStart) {
      e.litres += litresOf(r);
      if (r.computed_run_hours != null) { e.runHours += Math.max(0, num(r.computed_run_hours)); e.hasRun = true; }
    }
  }

  // generators.status is the configured state ('active' | 'standby' | 'maintenance'), not a live run signal:
  // 'active' (in service) is reported as running, 'maintenance' / fault-like values as fault.
  const st = (g: any) => String(g.status || "").toLowerCase();
  const RUNNING = ["active", "running"];
  const FAULT = ["maintenance", "fault", "faulty", "breakdown", "down", "repair", "under_repair"];

  let lowTank: DieselDetail["lowTank"] = null;
  for (const g of gens) {
    const e = perGen.get(g.id);
    const cap = num(g.tank_capacity_litres);
    if (!e || e.level == null || cap <= 0) continue;
    const pctLeft = Math.max(0, Math.min(100, Math.round((e.level / cap) * 100)));
    if (pctLeft > LOW_TANK_PCT) continue;
    if (lowTank && lowTank.pctLeft <= pctLeft) continue;
    const perDay = e.last7 / 7;
    lowTank = {
      propertyName: c.nameOf.get(g.property_id) || "Property",
      generatorName: g.name || "Generator",
      pctLeft,
      daysLeft: perDay > 0 ? Math.floor(e.level / perDay) : null,
    };
  }

  return {
    available: true,
    running: gens.length ? gens.filter((g) => RUNNING.includes(st(g))).length : null,
    standby: gens.length ? gens.filter((g) => st(g) === "standby").length : null,
    fault: gens.length ? gens.filter((g) => FAULT.includes(st(g))).length : null,
    litres: Math.round(month.reduce((s, r) => s + litresOf(r), 0)),
    cost: Math.round(month.reduce((s, r) => s + Math.max(0, num(r.computed_cost)), 0)),
    week: Array.from({ length: 7 }, (_, i) => {
      const d = addDays(t.today, i - 6);
      return { label: DAY_NAMES[weekdayIdx(d)], value: Math.round(byDay.get(d) || 0) };
    }),
    lastReadingDate,
    dataNote: dieselNotes.length ? dieselNotes.join(" · ") : null,
    lowTank,
    sets: gens.map((g) => {
      const e = perGen.get(g.id);
      return {
        generatorId: g.id,
        propertyId: g.property_id,
        propertyName: c.nameOf.get(g.property_id) || "Property",
        name: g.name || "Generator",
        status: g.status ?? null,
        runHours: e && e.hasRun ? round1(e.runHours) : null,
        litres: Math.round(e?.litres || 0),
      };
    }),
  };
}

// ── 02_12 Water (this IST week, Mon–Sun) ──────────────────────────────────────
async function waterDetail(c: Ctx): Promise<WaterDetail> {
  const { admin, ids, t } = c;
  const [sources, readings] = await Promise.all([
    rows<any>(admin.from("water_sources").select("id, property_id, is_active").in("property_id", ids).range(0, 4999)),
    rows<any>(
      admin
        .from("water_readings")
        .select("source_id, reading_date, quantity, computed_cost, source:water_sources!inner(property_id, capacity_litres)")
        .in("water_sources.property_id", ids)
        .gte("reading_date", t.prevWeekStart)
        .lte("reading_date", t.today)
        .range(0, ROW_CAP - 1),
    ),
  ]);
  const list = readings.map((r) => {
    const s = Array.isArray(r.source) ? r.source[0] : r.source;
    const qty = Math.max(0, num(r.quantity));
    return {
      propertyId: s?.property_id as string | undefined,
      date: String(r.reading_date),
      // quantity is a count of jars / tanker loads; capacity_litres is the size of one.
      litres: qty * num(s?.capacity_litres),
      cost: Math.max(0, num(r.computed_cost)),
    };
  });
  const cur = list.filter((r) => r.date >= t.weekStart && r.propertyId);
  const prev = list.filter((r) => r.date >= t.prevWeekStart && r.date <= t.prevWeekEnd);
  if (!cur.length && !prev.length) return EMPTY.water();

  const weekCost = cur.reduce((s, r) => s + r.cost, 0);
  const expected = Math.round((weekCost / (t.weekDay + 1)) * 7);
  const lastWeek = prev.length ? Math.round(prev.reduce((s, r) => s + r.cost, 0)) : null;

  const byDay = new Map<string, number>();
  for (const r of cur) byDay.set(r.date, (byDay.get(r.date) || 0) + r.cost);

  const per = new Map<string, { litres: number; cost: number; sources: number }>();
  for (const s of sources) {
    if (s.is_active === false) continue;
    const e = per.get(s.property_id) || { litres: 0, cost: 0, sources: 0 };
    e.sources++;
    per.set(s.property_id, e);
  }
  for (const r of cur) {
    const e = per.get(r.propertyId!) || { litres: 0, cost: 0, sources: 0 };
    e.litres += r.litres;
    e.cost += r.cost;
    per.set(r.propertyId!, e);
  }

  return {
    available: true,
    expected,
    lastWeek,
    saving: lastWeek != null && lastWeek > expected ? lastWeek - expected : null,
    // Tank levels are not recorded (water_sources holds jar / tanker sources only), so no tanks and none low.
    tanksLow: 0,
    week: DAY_NAMES.map((label, i) => ({ label, value: Math.round(byDay.get(addDays(t.weekStart, i)) || 0) })),
    tanks: [],
    properties: [...per.entries()]
      .map(([propertyId, e]) => ({ propertyId, name: c.nameOf.get(propertyId) || "Property", kl: round1(e.litres / 1000), cost: Math.round(e.cost), sources: e.sources }))
      .sort((a, b) => b.cost - a.cost || b.kl - a.kl),
  };
}

// ── 02_13 Purchases & bills (ops-home purchasesSection) ───────────────────────
function isPoApprover(c: Ctx) {
  return [...c.caller.orgMemberships, ...c.caller.propertyMemberships].some((m) => m.organization_id === c.orgId && PO_APPROVER_ROLES.includes(m.role));
}

/**
 * POs waiting for approval, read the way GET /api/po-approver/queue reads them (zoho_purchase_orders with
 * status 'pending_approval'), so `id` is the zoho_purchase_orders.id that POST /api/po-approver/decide takes as po_id.
 */
async function poApprovals(c: Ctx): Promise<ApprovalItem[]> {
  let q = c.admin
    .from("zoho_purchase_orders")
    .select("id, po_number, vendor_name, po_amount, project_name, po_date, property_id, submitted_by:detail->>submitted_by_name, submitted_date:detail->>submitted_date")
    .eq("organization_id", c.orgId)
    .eq("status", "pending_approval");
  if (c.propertyId) q = q.eq("property_id", c.propertyId);
  const list = await rows<any>(q.order("po_date", { ascending: false, nullsFirst: false }).range(0, 499));
  const canAct = isPoApprover(c);
  return list.map((p) => ({
    kind: "po" as const,
    id: p.id,
    ref: p.po_number || shortRef("PO", p.id),
    title: p.project_name || (p.vendor_name ? `PO to ${p.vendor_name}` : p.po_number || "Purchase order"),
    propertyId: p.property_id ?? null,
    propertyName: p.property_id ? c.nameOf.get(p.property_id) || null : null,
    party: p.vendor_name ?? null,
    amount: p.po_amount == null ? null : Math.round(num(p.po_amount)),
    meta: p.submitted_by ? `Raised by ${p.submitted_by}` : null,
    createdAt: p.submitted_date || p.po_date || null,
    canAct,
    actionId: null,
    status: "pending_approval",
    organizationId: c.orgId,
  }));
}

async function purchasesDetail(c: Ctx): Promise<PurchasesDetail> {
  const { admin, orgId, propertyId, t } = c;
  let q = admin
    .from("po_tracker_rows")
    .select("po_id, po_number, vendor_name, po_amount, property_id, project_name, po_approval_state, paid_total, awaiting_utr, latest_payment_status, latest_requested_amount, outstanding_amount, po_date")
    .eq("organization_id", orgId)
    .gte("po_date", t.monthStart)
    .lte("po_date", t.today)
    .range(0, ROW_CAP - 1);
  if (propertyId) q = q.eq("property_id", propertyId);
  const [list, toApprove, alerts] = await Promise.all([
    rows<any>(q),
    poApprovals(c).catch((e) => {
      console.error("[ops-detail] purchases toApprove:", e instanceof Error ? e.message : e);
      return [] as ApprovalItem[];
    }),
    loadAlertRows(orgId).catch(() => ({ provisioned: false }) as const),
  ]);
  const live = list.filter((r) => !["cancelled", "draft"].includes(String(r.po_approval_state || "").toLowerCase()));
  const utr = live.filter((r) => r.awaiting_utr === true);

  let atRiskValue = 0;
  let billsAtRisk: PurchasesDetail["billsAtRisk"] = [];
  if (alerts.provisioned) {
    const scoped = propertyId ? alerts.data.filter((r) => r.property_id === propertyId) : alerts.data;
    const d = computeDeadlines(scoped);
    atRiskValue = Math.round(num(d.money_at_risk?.discount_at_risk) + num(d.money_at_risk?.penalty_exposure));
    const RANK: Record<string, number> = { overdue: 0, due_soon: 1, discount_expiring: 2 };
    billsAtRisk = scoped
      .filter((r) => r.urgency in RANK)
      .map((r) => ({
        id: r.id,
        ref: r.consumer_ref || r.billing_month,
        title: `${r.provider} · ${r.site_label}`,
        propertyName: r.property_id ? c.nameOf.get(r.property_id) || null : null,
        amount: Math.round(num(r.total_amount)),
        dueDate: r.urgency === "discount_expiring" ? r.early_payment_date ?? r.due_date : r.due_date,
        urgency: r.urgency as string,
      }))
      .sort((a, b) => RANK[a.urgency] - RANK[b.urgency] || String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")))
      .slice(0, LIST_CAP);
  }

  return {
    available: true,
    totalValue: Math.round(live.reduce((s, r) => s + num(r.po_amount), 0)),
    poCount: live.length,
    completedValue: Math.round(live.reduce((s, r) => s + num(r.paid_total), 0)),
    awaitingUtrCount: utr.length,
    atRiskValue,
    toApprove,
    awaitingUtr: utr
      .map((r) => ({
        id: r.po_id,
        ref: r.po_number || shortRef("PO", r.po_id),
        title: r.project_name || (r.vendor_name ? `PO to ${r.vendor_name}` : r.po_number || "Purchase order"),
        propertyName: r.property_id ? c.nameOf.get(r.property_id) || null : null,
        party: r.vendor_name ?? null,
        // The tranche sitting in 'aligned' is the money waiting for a UTR; fall back to what is still owed.
        amount: Math.round(r.latest_payment_status === "aligned" && r.latest_requested_amount != null ? num(r.latest_requested_amount) : num(r.outstanding_amount)),
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, LIST_CAP),
    billsAtRisk,
  };
}

// ── 02_14 Checklists today (ops-home checklistsSection) ───────────────────────
async function checklistsDetail(c: Ctx): Promise<ChecklistsDetail> {
  const { admin, ids } = c;
  const { start, end } = getISTDateBounds("today");
  const list = await rows<any>(
    admin
      .from("sop_completions")
      .select("id, status, template_id, property_id, due_at, completed_by")
      .in("property_id", ids)
      .gte("due_at", start)
      .lte("due_at", end)
      .range(0, ROW_CAP - 1),
  );
  if (!list.length) return EMPTY.checklists();

  const templateIds = [...new Set(list.map((r) => r.template_id).filter(Boolean))];
  const tpl = new Map<string, { title: string; category: string; assigned: string[] }>();
  for (let i = 0; i < templateIds.length; i += 200) {
    const part = await rows<any>(admin.from("sop_templates").select("id, title, category, assigned_to").in("id", templateIds.slice(i, i + 200)));
    for (const x of part) tpl.set(x.id, { title: x.title || "Checklist", category: x.category || "general", assigned: Array.isArray(x.assigned_to) ? x.assigned_to : [] });
  }

  const done = list.filter((r) => r.status === "completed").length;
  const missedRows = list.filter((r) => r.status === "missed");
  const teams = new Set(list.map((r) => titleCase(tpl.get(r.template_id)?.category || "general")));

  const per = new Map<string, { done: number; total: number; missed: number }>();
  for (const r of list) {
    const e = per.get(r.property_id) || { done: 0, total: 0, missed: 0 };
    e.total++;
    if (r.status === "completed") e.done++;
    if (r.status === "missed") e.missed++;
    per.set(r.property_id, e);
  }

  // Assignee: whoever the run is recorded against (completed_by), else the template's assigned users.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const assigneeIds = (r: any): string[] => (r.completed_by ? [r.completed_by] : (tpl.get(r.template_id)?.assigned || []).filter((x) => UUID.test(String(x))));
  const userIds = [...new Set(missedRows.flatMap(assigneeIds))];
  const names = new Map<string, string>();
  for (let i = 0; i < userIds.length; i += 200) {
    const users = await rows<any>(admin.from("users").select("id, full_name").in("id", userIds.slice(i, i + 200)));
    for (const u of users) names.set(u.id, u.full_name || "");
  }
  const assigneeOf = (r: any) => {
    const named = assigneeIds(r).map((id) => names.get(id)).filter(Boolean) as string[];
    if (!named.length) return null;
    return named.length > 1 ? `${named[0]} +${named.length - 1}` : named[0];
  };

  return {
    available: true,
    done,
    total: list.length,
    pending: list.length - done - missedRows.length,
    missed: missedRows.length,
    teams: teams.size,
    properties: [...per.entries()]
      .map(([propertyId, e]) => ({ propertyId, name: c.nameOf.get(propertyId) || "Property", ...e }))
      .sort((a, b) => b.missed - a.missed || b.total - a.total),
    missedToday: missedRows
      .sort((a, b) => String(a.due_at || "").localeCompare(String(b.due_at || "")))
      .slice(0, LIST_CAP)
      .map((r) => ({
        id: r.id,
        title: tpl.get(r.template_id)?.title || "Checklist",
        propertyName: c.nameOf.get(r.property_id) || "Property",
        team: titleCase(tpl.get(r.template_id)?.category || "general"),
        dueAt: r.due_at ?? null,
        assignee: assigneeOf(r),
      })),
  };
}

// ── 02_15 Petty cash (ops-home pettyCashSection, pc_report) ───────────────────
async function pcReportRows(c: Ctx): Promise<any[]> {
  const { data, error } = await c.admin.rpc("pc_report", { actor: c.userId, org: c.orgId });
  if (error) throw error;
  const all: any[] = Array.isArray((data as any)?.rows) ? (data as any).rows : [];
  const scope = new Set(c.ids);
  return all.filter((r) => scope.has(r.property_id));
}

/**
 * Requests waiting on the caller: GET /api/petty-cash tab=approvals (assigned approver, workflow v2,
 * pending_approval) plus tab=allocations (assigned allocator, submitted). `id` = petty_cash_requests.id.
 */
async function pcWaiting(c: Ctx, list?: any[]): Promise<ApprovalItem[]> {
  const report = list ?? (await pcReportRows(c));
  const toApprove = (r: any) => r.assigned_approver_id === c.userId && Number(r.workflow_version) === 2 && r.status === "pending_approval";
  const toAllocate = (r: any) => r.assigned_allocator_id === c.userId && r.status === "submitted";
  const mine = report.filter((r) => toApprove(r) || toAllocate(r));
  if (!mine.length) return [];
  const purpose = new Map<string, { purpose: string | null; category: string | null }>();
  const ids = mine.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 200) {
    const part = await rows<any>(c.admin.from("petty_cash_requests").select("id, purpose, category").in("id", ids.slice(i, i + 200)));
    for (const p of part) purpose.set(p.id, { purpose: p.purpose ?? null, category: p.category ?? null });
  }
  return mine.map((r) => {
    const approving = toApprove(r);
    const p = purpose.get(r.id);
    return {
      kind: "petty_cash" as const,
      id: r.id,
      ref: r.request_no || shortRef("PC", r.id),
      title: p?.purpose || (p?.category ? titleCase(p.category) : "Petty cash request"),
      propertyId: r.property_id ?? null,
      propertyName: r.property_name || c.nameOf.get(r.property_id) || null,
      party: r.requester_name ?? null,
      amount: Math.round(approving && num(r.allocated) > 0 ? num(r.allocated) : num(r.requested)),
      meta: approving ? "To approve" : "To allocate",
      createdAt: r.created_at ?? null,
      // Approve is a one-tap action; allocation needs an amount, so the app opens the petty cash screen.
      canAct: approving,
      actionId: null,
      status: String(r.status),
      organizationId: c.orgId, // pc_report(actor, org) only returns this organisation's requests
    };
  });
}

async function pettyCashDetail(c: Ctx): Promise<PettyCashDetail> {
  const list = await pcReportRows(c);
  if (!list.length) return EMPTY.petty_cash();

  const wallets = new Map<string, number>();
  const per = new Map<string, { left: number; of: number; pending: number }>();
  const isPending = (r: any) => ["submitted", "pending_approval"].includes(String(r.status));
  let spentThisMonth = 0;
  for (const r of list) {
    const e = per.get(r.property_id) || { left: 0, of: 0, pending: 0 };
    if (num(r.paid) > 0) {
      wallets.set(r.requester_id, (wallets.get(r.requester_id) || 0) + num(r.balance));
      e.left += num(r.balance);
      e.of += num(r.paid);
    }
    if (isPending(r)) e.pending++;
    per.set(r.property_id, e);
  }
  // Spent this month by when it was spent (wallet ledger), not by the request's creation month
  // (2026-11-24; same helper as the Ops home tile).
  spentThisMonth = (
    await monthMoneyFlow(c.admin, list, `${c.t.monthStart}T00:00:00+05:30`, (r) => {
      const created = istStamp(r.created_at);
      return !!created && created.date >= c.t.monthStart;
    })
  ).spent;
  const pending = list.filter(isPending);
  const properties = [...per.entries()]
    .map(([propertyId, e]) => ({ propertyId, name: c.nameOf.get(propertyId) || "Property", left: Math.round(e.left), of: Math.round(e.of), pending: e.pending }))
    .sort((a, b) => b.pending - a.pending || b.of - a.of);

  return {
    available: true,
    balance: Math.round([...wallets.values()].reduce((s, v) => s + v, 0)),
    wallets: wallets.size,
    toApproveAmount: Math.round(pending.reduce((s, r) => s + num(r.requested), 0)),
    spentThisMonth: Math.round(spentThisMonth),
    lowWallets: properties.filter((p) => p.of > 0 && p.left < p.of * LOW_WALLET_SHARE).length,
    waiting: await pcWaiting(c, list),
    properties,
  };
}

// ── 02_16 PPM (ops-home ppmSection / web ppm-summary) ─────────────────────────
async function ppmDetail(c: Ctx): Promise<PpmDetail> {
  const { t } = c;
  const list = await allRows<any>(() =>
    c.admin
      .from("ppm_schedules")
      .select("id, property_id, system_name, detail_name, frequency, planned_date, done_date, status, vendor_name, vendor:maintenance_vendors(company_name)")
      .in("property_id", c.ids)
      .order("id", { ascending: true }),
  );
  if (!list.length) return EMPTY.ppm();

  const task = (r: any, plannedDate: string): PpmTask => {
    const v = Array.isArray(r.vendor) ? r.vendor[0] : r.vendor;
    return {
      id: r.id,
      title: [r.system_name, r.detail_name || (r.frequency ? `${r.frequency} service` : null)].filter(Boolean).join(" · ") || "PPM task",
      propertyId: r.property_id,
      propertyName: c.nameOf.get(r.property_id) || "Property",
      plannedDate,
      daysLate: plannedDate < t.today ? daysBetween(plannedDate, t.today) : 0,
      vendor: r.vendor_name || v?.company_name || null,
    };
  };

  let completed = 0;
  const dueToday: PpmTask[] = [], overdue: PpmTask[] = [], thisWeek: PpmTask[] = [];
  const systems = new Map<string, { tasks: number; props: Set<string> }>();
  for (const r of list) {
    const st = String(r.status || "").toLowerCase();
    const isDone = !!r.done_date || st === "done" || st === "completed";
    if (isDone) { completed++; continue; }
    if (["postponed", "skipped", "cancelled"].includes(st)) continue;
    if (!r.planned_date) continue;
    const d = String(r.planned_date).slice(0, 10);
    if (d === t.today) dueToday.push(task(r, d));
    else if (d < t.today) {
      overdue.push(task(r, d));
      const name = r.system_name || "Other";
      const s = systems.get(name) || { tasks: 0, props: new Set<string>() };
      s.tasks++;
      s.props.add(r.property_id);
      systems.set(name, s);
    } else if (d <= t.plus7) thisWeek.push(task(r, d));
  }
  const worst = [...systems.entries()].sort((a, b) => b[1].tasks - a[1].tasks || b[1].props.size - a[1].props.size)[0];

  return {
    available: true,
    compliancePct: pct(completed, list.length),
    dueToday: dueToday.sort((a, b) => a.propertyName.localeCompare(b.propertyName)).slice(0, LIST_CAP),
    overdue: overdue.sort((a, b) => b.daysLate - a.daysLate).slice(0, LIST_CAP),
    thisWeek: thisWeek.sort((a, b) => a.plannedDate.localeCompare(b.plannedDate)).slice(0, LIST_CAP),
    mostOverdueSystem: worst ? { name: worst[0], tasks: worst[1].tasks, properties: worst[1].props.size } : null,
  };
}

// ── 02_17 Attendance: on site now as per roster (lib/ops/rosterNow) ───────────
async function attendanceDetail(c: Ctx): Promise<AttendanceDetail> {
  const { admin, ids } = c;
  const r = await rosterNow(admin, ids);
  if (!r.available) return EMPTY.attendance();

  const people = r.onShift;
  const userIds = [...new Set(people.map((x) => x.userId))];
  const users = new Map<string, { name: string | null; phone: string | null }>();
  const roles = new Map<string, string>();
  const offlineStaff = new Map<string, { full_name: string; custom_designation: string | null }>();
  for (let i = 0; i < userIds.length; i += 200) {
    const part = userIds.slice(i, i + 200);
    const [u, pm] = await Promise.all([
      rows<any>(admin.from("users").select("id, full_name, phone").in("id", part)),
      rows<any>(admin.from("property_memberships").select("user_id, property_id, role").in("user_id", part).in("property_id", ids)),
    ]);
    for (const x of u) users.set(x.id, { name: x.full_name?.trim() || null, phone: x.phone ?? null });
    for (const m of pm) if (m.role) roles.set(`${m.user_id}:${m.property_id}`, titleCase(String(m.role)));

    // Roster entries use the same ID field for app users and offline employees.
    const missingNames = part.filter((id) => !users.get(id)?.name);
    if (missingNames.length) {
      const offline = await rows<{ id: string; property_id: string; full_name: string; custom_designation: string | null }>(
        admin.from("offline_roster_staff").select("id, property_id, full_name, custom_designation")
          .in("id", missingNames).in("property_id", ids),
      );
      for (const person of offline) offlineStaff.set(`${person.id}:${person.property_id}`, person);
    }
  }

  return {
    available: true,
    present: r.onShift.length,
    total: r.rostered,
    onTime: r.onShift.length,
    late: 0,
    absent: 0,
    onLeave: r.off,
    later: r.later,
    ended: r.ended,
    nowTime: r.nowTime,
    properties: [...r.perProperty.entries()]
      .map(([propertyId, e]) => ({ propertyId, name: c.nameOf.get(propertyId) || "Property", present: e.onShift, total: e.rostered, absent: 0, later: e.later }))
      .sort((x, y) => y.present - x.present || y.total - x.total),
    absentToday: [],
    onShiftNow: people.map((x) => {
      const user = users.get(x.userId);
      const key = `${x.userId}:${x.propertyId}`;
      const offline = offlineStaff.get(key);
      return {
        userId: x.userId,
        name: user?.name || offline?.full_name?.trim() || "Staff",
        role: offline ? offline.custom_designation?.trim() || "Offline staff" : roles.get(key) ?? null,
        propertyName: c.nameOf.get(x.propertyId) || "Property",
        phone: user?.phone ?? null,
        shift: [x.shiftName, x.start && x.end ? `${x.start}–${x.end}` : null].filter(Boolean).join(" · ") || null,
      };
    }),
  };
}

// ── 02_18 Material requests (ops-home materialSection / web material-requests-summary) ─
type MaterialRow = MaterialItem & {
  propertyId: string | null;
  organizationId: string | null;
  createdAt: string | null;
  party: string | null;
  amount: number | null;
  itemCount: number;
  /** newest comparative still pending approval (the one PATCH .../comparatives acts on) */
  pendingComparative: { id: string; approver_uid: string | null } | null;
};

async function loadMaterial(c: Ctx): Promise<MaterialRow[]> {
  let q = c.admin
    .from("material_requests")
    .select(
      "id, status, created_at, property_id, organization_id, items, total_amount, assignee_uid, " +
        "ticket:tickets(ticket_number, title), requester:users!material_requests_requested_by_fkey(full_name), " +
        "line_items:material_request_items(name, quantity), comparatives:material_request_comparatives(id, status, total_cost, approver_uid, created_at)",
    )
    .eq("organization_id", c.orgId)
    .order("created_at", { ascending: false })
    .range(0, 1999);
  if (c.propertyId) q = q.eq("property_id", c.propertyId);
  const list = await rows<any>(q);
  const canSeePrices = createPriceVisibilityChecker(c.userId);
  // Owner 2026-11-24: show who in procurement each request is assigned to (material_requests.assignee_uid).
  const assigneeIds = [...new Set(list.map((r: any) => r.assignee_uid).filter(Boolean))] as string[];
  const assigneeName = new Map<string, string>();
  for (let i = 0; i < assigneeIds.length; i += 200) {
    const part = await rows<any>(c.admin.from("users").select("id, full_name").in("id", assigneeIds.slice(i, i + 200)));
    for (const u of part) if (u.full_name) assigneeName.set(u.id, u.full_name);
  }

  return Promise.all(
    list.map(async (r): Promise<MaterialRow> => {
      const st = String(r.status || "");
      const bucket: MaterialItem["bucket"] = NEEDS_QUOTE.includes(st) ? "needs_quote" : NEEDS_DECISION.includes(st) ? "needs_decision" : IN_FLIGHT.includes(st) ? "in_flight" : "other";
      const items: any[] = [...(Array.isArray(r.line_items) ? r.line_items : []), ...(Array.isArray(r.items) ? r.items : [])];
      const first = items.find((x) => x && (x.name || x.item_name));
      const firstName = first ? String(first.name || first.item_name) : null;
      const ticket = Array.isArray(r.ticket) ? r.ticket[0] : r.ticket;
      const requester = Array.isArray(r.requester) ? r.requester[0] : r.requester;
      const quotes = (Array.isArray(r.comparatives) ? r.comparatives : []).filter((q: any) => q.status !== "rejected");
      const costs = quotes.map((q: any) => num(q.total_cost)).filter((n: number) => n > 0);
      const showPrices = await canSeePrices(c.orgId, r.property_id ?? undefined);
      const l1 = showPrices && costs.length ? Math.round(Math.min(...costs)) : null;
      const pendingComparative =
        quotes
          .filter((q: any) => q.status === "pending_approval")
          .sort((a: any, b: any) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
          .map((q: any) => ({ id: String(q.id), approver_uid: q.approver_uid ?? null }))[0] ?? null;
      return {
        id: r.id,
        // material_requests has no request-number column: a short id is the reference.
        ref: shortRef("MR", r.id),
        title: firstName
          ? items.length > 1 ? `${firstName} +${items.length - 1} more` : firstName
          : ticket?.title || "Material request",
        propertyName: r.property_id ? c.nameOf.get(r.property_id) || null : null,
        status: st,
        bucket,
        quotes: quotes.length,
        l1Amount: l1,
        ageDays: daysSince(r.created_at),
        propertyId: r.property_id ?? null,
        organizationId: r.organization_id ?? null,
        createdAt: r.created_at ?? null,
        party: requester?.full_name ?? null,
        assignedTo: r.assignee_uid ? assigneeName.get(r.assignee_uid) ?? null : null,
        amount: l1 ?? (showPrices && num(r.total_amount) > 0 ? Math.round(num(r.total_amount)) : null),
        itemCount: items.length,
        pendingComparative,
      };
    }),
  );
}

const toMaterialItem = (r: MaterialRow): MaterialItem => ({
  id: r.id, ref: r.ref, title: r.title, propertyName: r.propertyName, status: r.status, bucket: r.bucket, quotes: r.quotes, l1Amount: r.l1Amount, ageDays: r.ageDays,
  assignedTo: r.assignedTo ?? null, raisedBy: r.party ?? null,
});

/**
 * needs_decision requests as approval items. `id` = material_requests.id, `actionId` = its pending comparative,
 * acted on with PATCH /api/procurement/requests/[id]/comparatives; canAct is that route's canActOnComparative
 * rule (same check GET /api/procurement/requests uses for comparatives[].can_act).
 */
async function materialApprovals(c: Ctx, list: MaterialRow[]): Promise<ApprovalItem[]> {
  const actors = new Map<string, Promise<ComparativeActor>>();
  const actorFor = (orgId: string | null, propId: string | null) => {
    const key = `${orgId}:${propId}`;
    if (!actors.has(key)) actors.set(key, getComparativeActor(c.userId, orgId, propId));
    return actors.get(key)!;
  };
  const all = list.filter((r) => r.bucket === "needs_decision");
  // "Waiting on you" (owner 2026-11-24: an Ops Super Admin should see only what they themselves approve): a
  // request whose quote names this person as approver, or an unassigned one for an org / property admin. Requests
  // assigned to someone else, or unassigned ones for other roles, are not in this person's inbox.
  const mineFlags = await Promise.all(
    all.map(async (r) => {
      const q = r.pendingComparative;
      if (!q) return false;
      if (q.approver_uid) return q.approver_uid === c.userId;
      const a = await actorFor(r.organizationId, r.propertyId);
      return a.isOrgAdmin || a.isPropAdmin;
    }),
  );
  const decisions = all.filter((_, i) => mineFlags[i]);
  const canAct = await Promise.all(
    decisions.map(async (r) => (r.pendingComparative ? canActOnComparative(c.userId, r.pendingComparative, await actorFor(r.organizationId, r.propertyId)) : false)),
  );
  return decisions
    .map((r, i) => ({
      kind: "material" as const,
      id: r.id,
      ref: r.ref,
      title: r.title,
      propertyId: r.propertyId,
      propertyName: r.propertyName,
      party: r.party,
      amount: r.amount,
      meta: r.quotes > 0 ? `${r.quotes} quote${r.quotes === 1 ? "" : "s"}${r.l1Amount != null ? " · L1" : ""}` : r.itemCount > 0 ? `${r.itemCount} item${r.itemCount === 1 ? "" : "s"}` : null,
      createdAt: r.createdAt,
      canAct: canAct[i],
      actionId: r.pendingComparative?.id ?? null,
      status: r.status,
      organizationId: r.organizationId ?? c.orgId,
    }));
}

async function materialDetail(c: Ctx): Promise<MaterialDetail> {
  const [list, flow] = await Promise.all([loadMaterial(c), materialFlow(c.admin, { orgId: c.orgId, propertyId: c.propertyId, userId: c.userId })]);
  const open = list.filter((r) => r.bucket !== "other");
  const ages = open.map((r) => r.ageDays);
  const oldestFirst = (a: MaterialRow, b: MaterialRow) => b.ageDays - a.ageDays;
  return {
    available: true,
    waiting: list.filter((r) => r.bucket === "needs_decision").length,
    needQuote: list.filter((r) => r.bucket === "needs_quote").length,
    approved: list.filter((r) => r.status === "approved").length,
    oldestDays: ages.length ? Math.max(...ages) : null,
    ordered: flow.ordered,
    decideValue: flow.decideValue,
    committedValue: flow.committedValue,
    deliveredMonth: flow.deliveredMonth,
    deliveredMonthValue: flow.deliveredMonthValue,
    waitingItems: list.filter((r) => r.bucket === "needs_decision" || r.bucket === "needs_quote").sort(oldestFirst).slice(0, LIST_CAP).map(toMaterialItem),
    approvedItems: list.filter((r) => r.status === "approved").sort(oldestFirst).slice(0, LIST_CAP).map(toMaterialItem),
    orderedItems: list.filter((r) => r.status === "ordered").sort(oldestFirst).slice(0, LIST_CAP).map(toMaterialItem),
  };
}

// ── 02_19 Visitors today (ops-home visitorsSection) ───────────────────────────
async function visitorsDetail(c: Ctx): Promise<VisitorsDetail> {
  const { start, end } = getISTDateBounds("today");
  const load = (cols: string) => {
    let q = c.admin.from("visitor_logs").select(cols).eq("organization_id", c.orgId).gte("checkin_time", start).lte("checkin_time", end).range(0, ROW_CAP - 1);
    if (c.propertyId) q = q.eq("property_id", c.propertyId);
    return rows<any>(q);
  };
  let list: any[];
  try {
    list = await load("property_id, status, approval_status");
  } catch (e: any) {
    // approval_status is a later column; without it every checked-in row counts as on site.
    if (e?.code === "42703" || e?.code === "PGRST204" || /approval_status/i.test(String(e?.message))) list = await load("property_id, status");
    else throw e;
  }
  const onSite = (r: any) => r.status === "checked_in" && !["pending", "rejected"].includes(String(r.approval_status || ""));
  const scope = new Set(c.ids);
  const per = new Map<string, { checkedIn: number; onSite: number }>();
  for (const p of c.props) per.set(p.id, { checkedIn: 0, onSite: 0 });
  for (const r of list) {
    const e = per.get(r.property_id);
    if (!e || !scope.has(r.property_id)) continue;
    e.checkedIn++;
    if (onSite(r)) e.onSite++;
  }
  return {
    available: true,
    checkedIn: list.length,
    onSite: list.filter(onSite).length,
    left: list.filter((r) => r.status === "checked_out").length,
    // visitor_logs has no pre-registration: rows are only created at check-in (status checked_in / checked_out,
    // approval_status pending / approved / rejected). Nothing is ever "expected", and walk-ins cannot be told
    // apart from invited visitors, so both are 0 rather than a guess.
    expected: 0,
    walkIn: 0,
    properties: [...per.entries()]
      .map(([propertyId, e]) => ({ propertyId, name: c.nameOf.get(propertyId) || "Property", ...e }))
      .sort((a, b) => b.checkedIn - a.checkedIn || b.onSite - a.onSite),
  };
}

// ── 02_20 Approvals inbox ─────────────────────────────────────────────────────

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Monthly requisitions waiting on this person (owner 2026-11-24: Dipti Walanj had 24 awaiting her approval and an
 * empty inbox). Web flow: procurement sends a requisition for approval naming an approver (notes.approver_info.id,
 * status pending_approval); the named approver decides one at a time with PATCH
 * /api/procurement/requisitions/[id]/approve (web saas_one app/api/procurement/requisitions/[id]/approve).
 */
async function requisitionApprovals(c: Ctx): Promise<ApprovalItem[]> {
  let q = c.admin
    .from("property_monthly_requisitions")
    .select("id, property_id, requisition_month, requisition_year, notes, status, created_at, updated_at, uploaded_by")
    .eq("organization_id", c.orgId)
    .eq("status", "pending_approval")
    .order("created_at", { ascending: false })
    .range(0, 499);
  if (c.propertyId) q = q.eq("property_id", c.propertyId);
  const list = await rows<any>(q);
  const parse = (n: unknown): any => {
    if (n && typeof n === "object") return n;
    try { return typeof n === "string" ? JSON.parse(n) : {}; } catch { return {}; }
  };
  const mine = list
    .map((r) => ({ r, n: parse(r.notes) }))
    .filter(({ n }) => (n?.approver_info?.id || n?.approver_info?.approver_id) === c.userId);
  if (!mine.length) return [];
  const uploaderIds = [...new Set(mine.map(({ r }) => r.uploaded_by).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (uploaderIds.length) {
    const us = await rows<any>(c.admin.from("users").select("id, full_name").in("id", uploaderIds));
    for (const u of us) if (u.full_name) names.set(u.id, u.full_name);
  }
  return mine.map(({ r, n }) => {
    const month = MONTH_SHORT[Math.max(0, Math.min(11, Number(r.requisition_month || 1) - 1))];
    const quoted = num(n?.vendor_quotation?.total_quoted_amount);
    const estimated = num(n?.total_estimated_amount);
    return {
      kind: "requisition" as const,
      id: r.id,
      ref: `REQ ${month} ${r.requisition_year ?? ""}`.trim(),
      // The ref already carries the month ("REQ Nov 2026"), so the title does not repeat it.
      title: "Monthly requisition",
      propertyId: r.property_id ?? null,
      propertyName: r.property_id ? c.nameOf.get(r.property_id) || null : null,
      party: (r.uploaded_by && names.get(r.uploaded_by)) || n?.vendor_quotation?.vendor_name || null,
      amount: quoted > 0 ? Math.round(quoted) : estimated > 0 ? Math.round(estimated) : null,
      // vendor_quotation.vendor_name is often the placeholder "Vendor Quote" (the quotation's reference), not a vendor.
      meta: (() => {
        const v = String(n?.vendor_quotation?.vendor_name || "").trim();
        return v && !/^vendor\s*quote$/i.test(v) ? `Vendor: ${v}` : null;
      })(),
      createdAt: r.updated_at || r.created_at || null,
      canAct: true,
      actionId: null,
      status: "pending_approval",
      organizationId: c.orgId,
    };
  });
}
async function approvalsDetail(c: Ctx): Promise<ApprovalsDetail> {
  let ok = 0;
  const part = <T,>(label: string, p: Promise<T[]>) =>
    p.then((v) => { ok++; return v; }).catch((e) => {
      console.error(`[ops-detail] approvals ${label}:`, e instanceof Error ? e.message : e);
      return [] as T[];
    });
  // POs only for people who approve them (web GET /api/po-approver/queue: "Org super admin only"). Owner 2026-11-24:
  // an Ops Super Admin saw all 187 org POs waiting for approval in "Everything waiting on you" with no way to act.
  const [po, pc, mr, rq] = await Promise.all([
    isPoApprover(c) ? part("po", poApprovals(c)) : part("po", Promise.resolve([] as ApprovalItem[])),
    part("petty_cash", pcWaiting(c)),
    part("material", loadMaterial(c).then((list) => materialApprovals(c, list))),
    part("requisition", requisitionApprovals(c)),
  ]);
  if (!ok) return EMPTY.approvals();
  const items = [...po, ...pc, ...mr, ...rq].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return {
    available: true,
    items,
    counts: { all: items.length, po: po.length, petty_cash: pc.length, material: mr.length, requisition: rq.length },
  };
}
