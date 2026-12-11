/**
 * Who is on site right now according to the roster (owner, 2026-11-19: "show the roster data, use the
 * current time and show how many are on site as per roster"). No check-ins are used.
 *
 * Tables (saas_one backend/db/migrations/roster_management.sql):
 *   staff_rosters(user_id, property_id, roster_date, shift_id)       one shift per user per day
 *   shift_configurations(id, code, name, start_time, end_time, is_working_day)
 *     start/end are local `time` values (IST); is_working_day=false for W/O and Leave.
 *
 * Rules, at the current IST wall-clock time `now`:
 *   on shift  today's working row with start <= now < end; an overnight shift (end <= start) from
 *             today with now >= start, or from yesterday with now < end
 *   later     today's working row that has not started yet (now < start)
 *   ended     today's (day) shift that is already over (now >= end)
 *   no time   working row whose shift has no start/end (or no shift): rostered, never "on site"
 *   off       today's non-working row (W/O, Leave)
 * "Rostered" = everyone working today plus yesterday's overnight shifts still running.
 */
type Admin = { from: (table: string) => any };

export interface RosterPerson {
  userId: string;
  propertyId: string;
  shiftName: string | null;
  start: string | null; // HH:MM
  end: string | null;
}

export interface RosterNow {
  available: boolean;
  nowTime: string; // HH:MM IST
  rostered: number;
  onShift: RosterPerson[];
  later: number;
  ended: number;
  noTime: number;
  off: number;
  perProperty: Map<string, { onShift: number; rostered: number; later: number }>;
}

const hm = (t: string | null | undefined) => (t ? String(t).slice(0, 5) : null);

function istNow() {
  const d = new Date(Date.now() + 330 * 60_000).toISOString();
  return { today: d.slice(0, 10), time: d.slice(11, 19), yesterday: new Date(Date.now() + 330 * 60_000 - 86_400_000).toISOString().slice(0, 10) };
}

/**
 * Every row of a query, paged in 1,000-row chunks (PostgREST caps a single response at 1,000 rows,
 * so one big .range() silently stopped at 1,000). Same paging as web app/api/roster/route.ts (f6075e1f).
 * `build` must return a fresh, stably ordered query each call.
 */
async function all(build: () => any): Promise<any[]> {
  const out: any[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build().range(from, from + pageSize - 1);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    if (!data || data.length === 0) break;
    out.push(...data);
    if (data.length < pageSize) break;
  }
  return out;
}

export async function rosterNow(admin: Admin, propertyIds: string[]): Promise<RosterNow> {
  const { today, yesterday, time: now } = istNow();
  const [rows, shifts] = await Promise.all([
    all(() => admin.from("staff_rosters").select("id, user_id, property_id, roster_date, shift_id").in("property_id", propertyIds).in("roster_date", [today, yesterday]).order("id", { ascending: true })),
    all(() => admin.from("shift_configurations").select("id, code, name, start_time, end_time, is_working_day").in("property_id", propertyIds).order("id", { ascending: true })),
  ]);
  const shiftOf = new Map(shifts.map((s: any) => [s.id, s]));

  const out: RosterNow = { available: false, nowTime: now.slice(0, 5), rostered: 0, onShift: [], later: 0, ended: 0, noTime: 0, off: 0, perProperty: new Map() };
  const prop = (id: string) => {
    let e = out.perProperty.get(id);
    if (!e) { e = { onShift: 0, rostered: 0, later: 0 }; out.perProperty.set(id, e); }
    return e;
  };
  const seenOnShift = new Set<string>(); // a person can only be on site once

  for (const r of rows) {
    const s: any = r.shift_id ? shiftOf.get(r.shift_id) : null;
    const working = !s || s.is_working_day !== false;
    const start = s?.start_time ? String(s.start_time) : null;
    const end = s?.end_time ? String(s.end_time) : null;
    const overnight = !!(start && end && end <= start);
    const person: RosterPerson = { userId: r.user_id, propertyId: r.property_id, shiftName: s?.name ?? null, start: hm(start), end: hm(end) };

    if (r.roster_date === yesterday) {
      // Only yesterday's overnight shifts still running matter today.
      if (working && overnight && now < (end as string) && !seenOnShift.has(r.user_id)) {
        seenOnShift.add(r.user_id);
        out.onShift.push(person);
        out.rostered++;
        const e = prop(r.property_id); e.onShift++; e.rostered++;
      }
      continue;
    }

    if (!working) { out.off++; continue; }
    out.rostered++;
    const e = prop(r.property_id);
    e.rostered++;
    if (!start || !end) { out.noTime++; continue; }
    const on = overnight ? now >= start : now >= start && now < end;
    if (on) {
      if (!seenOnShift.has(r.user_id)) {
        seenOnShift.add(r.user_id);
        out.onShift.push(person);
        e.onShift++;
      }
    } else if (now < start) {
      out.later++; e.later++;
    } else {
      out.ended++;
    }
  }
  out.available = out.rostered > 0 || out.off > 0;
  return out;
}
