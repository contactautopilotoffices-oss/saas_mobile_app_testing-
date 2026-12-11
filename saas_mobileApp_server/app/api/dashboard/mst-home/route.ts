import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { istToday } from "@/lib/utilities/readingRules";

/**
 * GET /api/dashboard/mst-home?propertyId=…  — the MST home (Figma 04_01), one small response.
 * Only data that exists today (2026-11-23 audit); no invented schedules:
 *  - me: name, photo, skills (mst_skills.skill_code)
 *  - shift: on duty (resolver_stats.is_checked_in), since (open shift_logs.check_in_at), today's rostered
 *    shift (staff_rosters + shift_configurations, as lib/ops/rosterNow)
 *  - counts for tickets assigned to me: overdue (active + past SLA, same rule as the tickets "SLA breached"
 *    filter), open (active), closed today (resolved today), average hours for those
 *  - assigned: my active tickets, reopened first (validate rejected → open), then priority, then SLA
 *  - readings: what was logged today per electricity meter, generator and water source (reading_date = today IST)
 * The old /api/dashboard/mst returned every ticket of the property (select *); this one returns ~1 KB.
 */
const ACTIVE = ["open", "waitlist", "blocked", "assigned", "in_progress", "paused", "work_started"];
const RANK: Record<string, number> = { critical: 0, urgent: 0, high: 1, medium: 2, low: 3 };

export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const propertyId = new URL(request.url).searchParams.get("propertyId");
  if (!propertyId || propertyId === "undefined" || propertyId === "null") {
    return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
  }
  const userId = auth.user.id;
  const access = await getPropertyAccess(userId, propertyId);
  if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const admin = createAdminClient();
  const today = istToday();
  const yesterday = istToday(Date.now() - 24 * 3_600_000);
  const dayStartUtc = new Date(`${today}T00:00:00+05:30`).toISOString();
  const nowIso = new Date().toISOString();

  const [me, skills, stats, shiftLog, roster, active, closedToday, meters, gens, sources] = await Promise.all([
    admin.from("users").select("full_name, user_photo_url").eq("id", userId).maybeSingle(),
    admin.from("mst_skills").select("skill_code").eq("user_id", userId),
    admin.from("resolver_stats").select("is_checked_in").eq("user_id", userId).eq("property_id", propertyId).limit(1),
    admin
      .from("shift_logs")
      .select("check_in_at")
      .eq("user_id", userId)
      .eq("property_id", propertyId)
      .eq("status", "active")
      .order("check_in_at", { ascending: false })
      .limit(1),
    // Today's and yesterday's rows: a night shift that started yesterday is still today's shift.
    admin
      .from("staff_rosters")
      .select("roster_date, shift:shift_configurations(name, code, start_time, end_time, is_working_day)")
      .eq("user_id", userId)
      .eq("property_id", propertyId)
      .in("roster_date", [today, yesterday])
      .limit(2),
    admin
      .from("tickets")
      .select("id, title, priority, status, ticket_number, floor_number, sla_deadline, sla_breached, validation_status, created_at")
      .eq("property_id", propertyId)
      .eq("assigned_to", userId)
      .in("status", ACTIVE)
      .limit(500),
    admin
      .from("tickets")
      .select("id, created_at, resolved_at, status")
      .eq("property_id", propertyId)
      .eq("assigned_to", userId)
      .gte("resolved_at", dayStartUtc)
      .limit(500),
    admin.from("electricity_meters").select("id, name").eq("property_id", propertyId).is("deleted_at", null),
    admin.from("generators").select("id, name").eq("property_id", propertyId),
    admin.from("water_sources").select("id, name").eq("property_id", propertyId).eq("is_active", true),
  ]);

  const meterIds = (meters.data ?? []).map((m: any) => m.id);
  const genIds = (gens.data ?? []).map((g: any) => g.id);
  const sourceIds = (sources.data ?? []).map((s: any) => s.id);
  const [eToday, dToday, wToday] = await Promise.all([
    meterIds.length
      ? admin.from("electricity_readings").select("meter_id, created_at").eq("property_id", propertyId).eq("reading_date", today).in("meter_id", meterIds)
      : Promise.resolve({ data: [] as any[] }),
    genIds.length
      ? admin.from("diesel_readings").select("generator_id, created_at").eq("property_id", propertyId).eq("reading_date", today).in("generator_id", genIds)
      : Promise.resolve({ data: [] as any[] }),
    sourceIds.length
      ? admin.from("water_readings").select("source_id, created_at").eq("reading_date", today).in("source_id", sourceIds)
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const rows = (active.data ?? []) as any[];
  const isOverdue = (t: any) => t.sla_breached === true || (t.sla_deadline && t.sla_deadline < nowIso);
  const reopened = (t: any) => t.validation_status === "rejected";
  const assigned = [...rows]
    .sort(
      (a, b) =>
        Number(reopened(b)) - Number(reopened(a)) ||
        (RANK[String(a.priority).toLowerCase()] ?? 9) - (RANK[String(b.priority).toLowerCase()] ?? 9) ||
        String(a.sla_deadline ?? "9999").localeCompare(String(b.sla_deadline ?? "9999")),
    )
    .slice(0, 10)
    .map((t) => ({
      id: t.id,
      title: t.title || "Untitled ticket",
      priority: String(t.priority || "medium").toLowerCase(),
      status: t.status,
      number: t.ticket_number ?? null,
      floor: t.floor_number ?? null,
      slaDeadline: t.sla_deadline ?? null,
      overdue: !!isOverdue(t),
      reopened: reopened(t),
    }));

  const closed = (closedToday.data ?? []) as any[];
  const hours = closed
    .map((t) => (t.resolved_at && t.created_at ? (new Date(t.resolved_at).getTime() - new Date(t.created_at).getTime()) / 3_600_000 : null))
    .filter((h): h is number => h != null && h >= 0);

  // Yesterday's overnight shift (end before start) that has not ended yet wins; else today's row.
  const rows2 = (roster.data ?? []) as any[];
  const nowIstMin = (() => {
    const d = new Date(Date.now() + 330 * 60000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  })();
  const toMin = (t: string | null) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);
  const y = rows2.find((r) => r.roster_date === yesterday && r.shift);
  const yEnd = toMin(y?.shift?.end_time ?? null);
  const yStart = toMin(y?.shift?.start_time ?? null);
  const yRunning = y && y.shift?.is_working_day !== false && yEnd != null && yStart != null && yEnd <= yStart && nowIstMin < yEnd;
  const pick = yRunning ? y : rows2.find((r) => r.roster_date === today) ?? null;
  const shift = pick?.shift ?? null;
  const loggedBy = (list: any[] | null | undefined, key: string) => new Set((list ?? []).map((r: any) => r[key]));
  const eSet = loggedBy(eToday.data as any[], "meter_id");
  const dSet = loggedBy(dToday.data as any[], "generator_id");
  const wSet = loggedBy(wToday.data as any[], "source_id");

  return NextResponse.json({
    success: true,
    data: {
      me: {
        name: (me.data as any)?.full_name ?? null,
        photo: (me.data as any)?.user_photo_url ?? null,
        skills: ((skills.data ?? []) as any[]).map((s) => s.skill_code).filter(Boolean),
      },
      shift: {
        onDuty: !!(stats.data as any[])?.[0]?.is_checked_in,
        since: (shiftLog.data as any[])?.[0]?.check_in_at ?? null,
        rostered: shift
          ? { name: shift.name ?? shift.code ?? null, start: shift.start_time ?? null, end: shift.end_time ?? null, working: shift.is_working_day !== false, date: pick.roster_date }
          : null,
      },
      counts: {
        overdue: rows.filter(isOverdue).length,
        open: rows.length,
        closedToday: closed.length,
        avgHoursToday: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
      },
      assigned,
      readings: {
        electricity: (meters.data ?? []).map((m: any) => ({ id: m.id, name: m.name, logged: eSet.has(m.id) })),
        diesel: (gens.data ?? []).map((g: any) => ({ id: g.id, name: g.name, logged: dSet.has(g.id) })),
        water: (sources.data ?? []).map((s: any) => ({ id: s.id, name: s.name, logged: wSet.has(s.id) })),
      },
    },
  });
}
