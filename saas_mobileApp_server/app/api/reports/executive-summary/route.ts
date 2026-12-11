import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");

    if (!propertyId || propertyId === 'undefined' || propertyId === 'null') {
      return NextResponse.json({ error: 'propertyId is required' }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // Range mode (web ExecutiveSummaryPanel): startMonth/endMonth as YYYY-MM, default
    // last month to this month, and includeInternal (default off, like web's toggle).
    const now0 = new Date();
    const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const isYm = (v: string | null): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
    const startMonth = isYm(searchParams.get("startMonth"))
      ? searchParams.get("startMonth") as string
      : ym(new Date(now0.getFullYear(), now0.getMonth() - 1, 1));
    const endMonth = isYm(searchParams.get("endMonth"))
      ? searchParams.get("endMonth") as string
      : ym(new Date(now0.getFullYear(), now0.getMonth(), 1));
    const includeInternal = searchParams.get("includeInternal") === "true";
    if (startMonth > endMonth) {
      return NextResponse.json({ error: "startMonth must be on or before endMonth" }, { status: 400 });
    }

    // Paged past the 1000-row PostgREST cap so all-time totals are complete
    const tickets: any[] = [];
    for (let from = 0; from < 100000; from += 1000) {
      const { data, error: ticketsError } = await admin
        .from("tickets")
        .select("id, category, status, created_at, resolved_at, internal, floor_number, issue_category:category_id(name)")
        .eq("property_id", propertyId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (ticketsError) {
        console.error("[saas-mobile-server] executive summary tickets error:", ticketsError);
        return NextResponse.json({ error: "Failed to fetch tickets" }, { status: 500 });
      }
      tickets.push(...(data || []));
      if (!data || data.length < 1000) break;
    }

    const { data: property } = await admin
      .from("properties")
      .select("id, name, code")
      .eq("id", propertyId)
      .single();

    // Web excludes internal tickets in JS (`!t.internal`), so NULL counts as not internal
    const normalised = (tickets || []).filter((t: any) => !t.internal).map((t: any) => ({
      id: t.id,
      category: t.issue_category?.name || t.category || "Other",
      status: t.status,
      created_at: t.created_at,
      resolved_at: t.resolved_at ?? null,
    }));

    const now = new Date();
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const currMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const fmtMonth = (d: Date) => d.toLocaleDateString("en-US", { month: "long", year: "numeric" });

    // Same rules as web ExecutiveSummaryPanel: pending_validation counts as closed (and is
    // reported as pending); open is every other non-closed status.
    const getStats = (arr: typeof normalised) => {
      const total = arr.length;
      const isClosed = (s: string) => s === "resolved" || s === "closed" || s === "pending_validation";
      const closed = arr.filter(t => isClosed(t.status)).length;
      const pending = arr.filter(t => t.status === "pending_validation").length;
      const open = arr.filter(t => !isClosed(t.status)).length;
      const rate = total > 0 ? Math.round((closed / total) * 100) : 0;
      return { total, closed, open, pending, closureRate: rate };
    };

    // Web filters months with UTC getters; do the same so both apps agree
    const inMonth = (iso: string, month: Date) => {
      const d = new Date(iso);
      return d.getUTCMonth() === month.getMonth() && d.getUTCFullYear() === month.getFullYear();
    };
    const prevTickets = normalised.filter(t => inMonth(t.created_at, prevMonthStart));
    const currTickets = normalised.filter(t => inMonth(t.created_at, currMonthStart));

    const prevStats = getStats(prevTickets);
    const currStats = getStats(currTickets);

    // Top categories over the reporting period (both months), like web's period view
    const cats: Record<string, number> = {};
    [...prevTickets, ...currTickets].forEach(t => { const c = t.category || "Other"; cats[c] = (cats[c] || 0) + 1; });
    const topCategories = Object.entries(cats).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5);

    // One slot per calendar day of the month (was a fixed 30, which dropped the 31st)
    const daysInMonth = (m: Date) => new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    const getDailyTrend = (arr: typeof normalised, start: Date, days: number) => {
      const trend = new Array(days).fill(0);
      arr.forEach(t => {
        const day = new Date(t.created_at).getUTCDate();
        if (day >= 1 && day <= days) trend[day - 1]++;
      });
      return trend;
    };

    return NextResponse.json({
      property: property || { id: propertyId, name: "Property", code: "N/A" },
      allTimeTotal: normalised.length,
      prevMonth: { label: fmtMonth(prevMonthStart), ...prevStats },
      currMonth: { label: fmtMonth(currMonthStart), ...currStats },
      topCategories,
      trends: {
        prev: getDailyTrend(prevTickets, prevMonthStart, daysInMonth(prevMonthStart)),
        curr: getDailyTrend(currTickets, currMonthStart, daysInMonth(currMonthStart)),
      },
      range: buildRange(tickets, property, startMonth, endMonth, includeInternal),
    });
  } catch (error) {
    console.error("[saas-mobile-server] executive summary API error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ── Range view: port of web ExecutiveSummaryPanel.processData ──────────────────

interface RangeTicket {
  id: string;
  category: string;
  status: string;
  created_at: string;
  internal: boolean;
  floor_number: string | null;
}

const isClosedStatus = (s: string) => s === "resolved" || s === "closed" || s === "pending_validation";

function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let [y, m] = start.split("-").map(Number);
  const [ey, em] = end.split("-").map(Number);
  while ((y < ey || (y === ey && m <= em)) && out.length < 120) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

function monthDate(ymStr: string) {
  const [y, m] = ymStr.split("-").map(Number);
  return new Date(y, m - 1, 1);
}

/** Year-month of a timestamp in UTC, as web filters months with UTC getters. */
function utcYm(iso: string) {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function rangeLabel(start: string, end: string) {
  const s = monthDate(start);
  const e = monthDate(end);
  const short = (d: Date) => d.toLocaleDateString("en-US", { month: "short" });
  if (s.getFullYear() === e.getFullYear()) return `${short(s)}–${short(e)} ${e.getFullYear()}`;
  return `${short(s)} ${s.getFullYear()}–${short(e)} ${e.getFullYear()}`;
}

function buildRange(rawTickets: any[], property: any, start: string, end: string, includeInternal: boolean) {
  const normalised: RangeTicket[] = rawTickets.map((t: any) => ({
    id: t.id,
    category: t.issue_category?.name || t.category || "Other",
    status: t.status,
    created_at: t.created_at,
    internal: t.internal ?? false,
    floor_number: t.floor_number ?? null,
  }));
  const tickets = includeInternal ? normalised : normalised.filter(t => !t.internal);
  const months = monthsBetween(start, end);

  const monthsStats = months.map(mKey => {
    const d = monthDate(mKey);
    const mt = tickets.filter(t => utcYm(t.created_at) === mKey);
    const total = mt.length;
    const closed = mt.filter(t => isClosedStatus(t.status)).length;
    const pending = mt.filter(t => t.status === "pending_validation").length;
    const open = mt.filter(t => !isClosedStatus(t.status)).length;
    const rate = total > 0 ? (closed / total) * 100 : 0;
    const cats: Record<string, number> = {};
    mt.forEach(t => { const c = t.category || "Other"; cats[c] = (cats[c] || 0) + 1; });
    const topCategories = Object.entries(cats).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    return {
      label: d.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
      shortLabel: d.toLocaleDateString("en-US", { month: "short" }),
      yearMonth: mKey,
      total, closed, open, pending, rate, topCategories,
    };
  });

  const periodTickets = tickets.filter(t => { const k = utcYm(t.created_at); return k >= start && k <= end; });
  const periodTotal = monthsStats.reduce((s, m) => s + m.total, 0);
  const periodClosed = monthsStats.reduce((s, m) => s + m.closed, 0);
  const periodOpen = monthsStats.reduce((s, m) => s + m.open, 0);
  const periodPending = monthsStats.reduce((s, m) => s + m.pending, 0);
  const periodRate = periodTotal > 0 ? (periodClosed / periodTotal) * 100 : 0;
  const periodCats: Record<string, number> = {};
  periodTickets.forEach(t => { const c = t.category || "Other"; periodCats[c] = (periodCats[c] || 0) + 1; });
  const periodTopCategories = Object.entries(periodCats).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);

  // Daily trend across the period (web's sparkline data)
  const startD = monthDate(start);
  const endExclusive = monthDate(end);
  endExclusive.setMonth(endExclusive.getMonth() + 1);
  const totalDays = Math.ceil((endExclusive.getTime() - startD.getTime()) / 86400000);
  const startUtc = Date.UTC(startD.getFullYear(), startD.getMonth(), startD.getDate());
  const daily = new Array(Math.max(0, totalDays)).fill(0);
  periodTickets.forEach(t => {
    const d = new Date(t.created_at);
    const diff = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - startUtc) / 86400000);
    if (diff >= 0 && diff < totalDays) daily[diff]++;
  });

  // Floor vs categories: every floor ever used is on the axis, counts are for the period,
  // top 5 categories stacked (same rules and floor names as web).
  const isSSPlaza = String(property?.name || "").toLowerCase().includes("ss plaza");
  const floorName = (fStr: string | null) => {
    if (!fStr) return "Unspecified";
    if (fStr === "0") return "Ground";
    if (fStr === "-1") return "B1";
    if (fStr === "-2") return "B2";
    if (fStr === "4" && isSSPlaza) return "Cafeteria";
    return `F${fStr}`;
  };
  const floorKey = (t: RangeTicket) =>
    floorName(t.floor_number !== null && t.floor_number !== undefined && String(t.floor_number) !== "" ? String(t.floor_number) : null);
  const floorCats: Record<string, Record<string, number>> = {};
  tickets.forEach(t => { const f = floorKey(t); if (!floorCats[f]) floorCats[f] = {}; });
  periodTickets.forEach(t => {
    const f = floorKey(t);
    const c = t.category || "Other";
    if (!floorCats[f]) floorCats[f] = {};
    floorCats[f][c] = (floorCats[f][c] || 0) + 1;
  });
  const floorVal = (v: string) => {
    if (v === "B2") return -2;
    if (v === "B1") return -1;
    if (v === "Ground") return 0;
    if (v === "Cafeteria") return 4;
    return parseInt(v.replace("F", ""), 10);
  };
  const floors = Object.keys(floorCats).sort((a, b) => {
    if (a === "Unspecified") return 1;
    if (b === "Unspecified") return -1;
    return floorVal(a) - floorVal(b);
  });
  const allCats = new Set<string>();
  floors.forEach(f => Object.keys(floorCats[f]).forEach(c => allCats.add(c)));
  const top5 = Array.from(allCats)
    .map(c => ({ name: c, total: floors.reduce((sum, f) => sum + (floorCats[f][c] || 0), 0) }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)
    .map(c => c.name);
  const FLOOR_COLORS = ["#3B82F6", "#22C55E", "#F97316", "#8B5CF6", "#EAB308"];

  return {
    startMonth: start,
    endMonth: end,
    label: rangeLabel(start, end),
    includeInternal,
    allTimeTotal: tickets.length,
    months: monthsStats,
    period: {
      total: periodTotal,
      closed: periodClosed,
      open: periodOpen,
      pending: periodPending,
      rate: periodRate,
      topCategories: periodTopCategories,
      daily,
    },
    latest: monthsStats[monthsStats.length - 1] || null,
    floorChart: {
      labels: floors,
      series: top5.map((cat, i) => ({ label: cat, data: floors.map(f => floorCats[f][cat] || 0), color: FLOOR_COLORS[i % FLOOR_COLORS.length] })),
    },
  };
}
