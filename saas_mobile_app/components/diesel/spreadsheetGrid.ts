/**
 * Pure state engine of the diesel spreadsheet logger — port of the month-state logic in
 * saas_one frontend/components/diesel/DieselSpreadsheetLogger.tsx (fetchMonthlyReadings
 * carry-forward, applyBatchValues recalculation, the grid's derived cells, handleSaveAll payload).
 */

export type DieselField =
  | 'closing_hours' | 'closing_kwh' | 'diesel_added_litres' | 'closing_diesel_level' | 'notes'
  | 'opening_diesel_level' | 'opening_kwh' | 'opening_hours';

export interface GridGenerator {
  id: string;
  name: string;
  initial_kwh_reading?: number | null;
  initial_run_hours?: number | null;
  initial_diesel_level?: number | null;
}

export interface GridDieselReading {
  id?: string;
  generator_id: string;
  reading_date: string;
  opening_hours: number | string;
  closing_hours: number | string | null;
  opening_kwh: number | string;
  closing_kwh: number | string | null;
  opening_diesel_level: number | string;
  closing_diesel_level: number | string | null;
  diesel_added_litres: number | string;
  computed_consumed_litres?: number | null;
  notes?: string | null;
}

export type DieselMonthState = Record<string, Record<string, GridDieselReading>>;

const given = (v: unknown) => v !== '' && v !== null && v !== undefined;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function daysOfMonth(month: string): string[] {
  const [y, m] = month.split('-');
  const count = new Date(Date.UTC(parseInt(y, 10), parseInt(m, 10), 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${y}-${m}-${String(i + 1).padStart(2, '0')}`);
}

/** Web's prior-readings window: from the 1st of the previous month up to the 1st of this one. */
export function previousWindow(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  return { from: prev, to: `${month}-01` };
}

/** Web fetchMonthlyReadings processing: every generator gets a row per day, openings carried. */
export function buildDieselMonth(
  month: string,
  generators: GridGenerator[],
  monthReadings: GridDieselReading[],
  prevReadings: GridDieselReading[],
): DieselMonthState {
  const days = daysOfMonth(month);
  const raw: DieselMonthState = {};
  days.forEach((d) => { raw[d] = {}; });
  monthReadings.forEach((r) => {
    if (!raw[r.reading_date]) raw[r.reading_date] = {};
    raw[r.reading_date][r.generator_id] = r;
  });

  const last: Record<string, { hours: number; kwh: number; diesel: number }> = {};
  generators.forEach((g) => {
    last[g.id] = { hours: g.initial_run_hours || 0, kwh: g.initial_kwh_reading || 0, diesel: g.initial_diesel_level || 0 };
  });

  [...prevReadings].sort((a, b) => a.reading_date.localeCompare(b.reading_date)).forEach((r) => {
    if (!last[r.generator_id]) return;
    if (given(r.closing_hours) && !isNaN(Number(r.closing_hours))) last[r.generator_id].hours = Number(r.closing_hours);
    if (given(r.closing_kwh) && !isNaN(Number(r.closing_kwh))) last[r.generator_id].kwh = Number(r.closing_kwh);
    if (given(r.closing_diesel_level) && !isNaN(Number(r.closing_diesel_level))) last[r.generator_id].diesel = Number(r.closing_diesel_level);
  });

  const out: DieselMonthState = {};
  days.forEach((d, idx) => {
    out[d] = {};
    generators.forEach((g) => {
      const existing = raw[d]?.[g.id];
      if (idx === 0 && existing) {
        if (existing.opening_hours !== null && existing.opening_hours !== undefined) last[g.id].hours = r2(Number(existing.opening_hours));
        if (existing.opening_kwh !== null && existing.opening_kwh !== undefined) last[g.id].kwh = r2(Number(existing.opening_kwh));
        if (existing.opening_diesel_level !== null && existing.opening_diesel_level !== undefined) last[g.id].diesel = r2(Number(existing.opening_diesel_level));
      }
      const open = { ...last[g.id] };
      if (existing) {
        const closingHours = given(existing.closing_hours) ? existing.closing_hours : '';
        const closingKwh = given(existing.closing_kwh) ? existing.closing_kwh : '';
        const closingDiesel = given(existing.closing_diesel_level) ? existing.closing_diesel_level : '';
        out[d][g.id] = {
          id: existing.id,
          generator_id: g.id,
          reading_date: d,
          opening_hours: open.hours,
          closing_hours: closingHours,
          opening_kwh: open.kwh,
          closing_kwh: closingKwh,
          opening_diesel_level: open.diesel,
          closing_diesel_level: closingDiesel,
          diesel_added_litres: existing.diesel_added_litres !== undefined ? existing.diesel_added_litres : 0,
          notes: existing.notes || '',
        };
        if (closingHours !== '' && !isNaN(Number(closingHours))) last[g.id].hours = r2(Number(closingHours));
        if (closingKwh !== '' && !isNaN(Number(closingKwh))) last[g.id].kwh = r2(Number(closingKwh));
        if (closingDiesel !== '' && !isNaN(Number(closingDiesel))) last[g.id].diesel = r2(Number(closingDiesel));
      } else {
        out[d][g.id] = {
          generator_id: g.id, reading_date: d,
          opening_hours: open.hours, closing_hours: '',
          opening_kwh: open.kwh, closing_kwh: '',
          opening_diesel_level: open.diesel, closing_diesel_level: '',
          diesel_added_litres: 0, notes: '',
        };
      }
    });
  });
  return out;
}

/** Web applyBatchValues: set the cells, then recompute every generator's openings chronologically. */
export function applyDieselValues(
  prev: DieselMonthState,
  month: string,
  generators: GridGenerator[],
  entries: { dateStr: string; genId: string; field: DieselField; value: string }[],
): DieselMonthState {
  const days = daysOfMonth(month);
  const next: DieselMonthState = {};
  Object.keys(prev).forEach((d) => { next[d] = { ...prev[d] }; });

  entries.forEach(({ dateStr, genId, field, value }) => {
    if (!next[dateStr]) next[dateStr] = {};
    const cur = next[dateStr][genId] || {
      generator_id: genId, reading_date: dateStr,
      opening_hours: 0, closing_hours: '', opening_kwh: 0, closing_kwh: '',
      opening_diesel_level: 0, closing_diesel_level: '', diesel_added_litres: 0, notes: '',
    };
    next[dateStr][genId] = { ...cur, [field]: value };
  });

  generators.forEach((g) => {
    const first = next[days[0]]?.[g.id];
    let hours: number | string = first?.opening_hours || g.initial_run_hours || 0;
    let kwh: number | string = first?.opening_kwh || g.initial_kwh_reading || 0;
    let diesel: number | string = first?.opening_diesel_level || g.initial_diesel_level || 0;
    days.forEach((d, idx) => {
      const row = next[d]?.[g.id];
      if (!row) return;
      const e = { ...row };
      if (idx === 0) {
        if (e.opening_hours !== null && e.opening_hours !== undefined && !isNaN(Number(e.opening_hours))) hours = r2(Number(e.opening_hours));
        if (e.opening_kwh !== null && e.opening_kwh !== undefined && !isNaN(Number(e.opening_kwh))) kwh = r2(Number(e.opening_kwh));
        if (e.opening_diesel_level !== null && e.opening_diesel_level !== undefined && !isNaN(Number(e.opening_diesel_level))) diesel = r2(Number(e.opening_diesel_level));
      }
      e.opening_hours = hours;
      e.opening_kwh = kwh;
      e.opening_diesel_level = diesel;
      if (given(e.closing_hours) && !isNaN(Number(e.closing_hours))) hours = r2(Number(e.closing_hours));
      if (given(e.closing_kwh) && !isNaN(Number(e.closing_kwh))) kwh = r2(Number(e.closing_kwh));
      if (given(e.closing_diesel_level) && !isNaN(Number(e.closing_diesel_level))) diesel = r2(Number(e.closing_diesel_level));
      next[d][g.id] = e;
    });
  });
  return next;
}

/** The grid's derived cells (web render): run hours, kWh, litres consumed — null until a closing is entered. */
export function derived(r: GridDieselReading | undefined) {
  if (!r) return { runH: null, runK: null, consD: null };
  const openH = Number(r.opening_hours) || 0;
  const closeH = given(r.closing_hours) ? Number(r.closing_hours) : null;
  const openK = Number(r.opening_kwh) || 0;
  const closeK = given(r.closing_kwh) ? Number(r.closing_kwh) : null;
  const openD = Number(r.opening_diesel_level) || 0;
  const addedD = Number(r.diesel_added_litres) || 0;
  const closeD = given(r.closing_diesel_level) ? Number(r.closing_diesel_level) : null;
  return {
    runH: closeH !== null ? r2(Math.max(0, closeH - openH)) : null,
    runK: closeK !== null ? r2(Math.max(0, closeK - openK)) : null,
    consD: closeD !== null ? r2(Math.max(0, (openD + addedD) - closeD)) : null,
  };
}

/** Web handleSaveAll row shape (numbers parsed, consumed litres clamped at 0). */
function toPayload(r: GridDieselReading, genId: string, dateStr: string) {
  const hasClosingDiesel = given(r.closing_diesel_level);
  const openingDiesel = Number(r.opening_diesel_level) || 0;
  const added = Number(r.diesel_added_litres) || 0;
  const closingDiesel = hasClosingDiesel ? Number(r.closing_diesel_level) : null;
  return {
    generator_id: genId,
    reading_date: dateStr,
    opening_hours: given(r.opening_hours) ? Number(r.opening_hours) : 0,
    closing_hours: given(r.closing_hours) ? Number(r.closing_hours) : null,
    opening_kwh: given(r.opening_kwh) ? Number(r.opening_kwh) : 0,
    closing_kwh: given(r.closing_kwh) ? Number(r.closing_kwh) : null,
    opening_diesel_level: openingDiesel,
    closing_diesel_level: closingDiesel,
    diesel_added_litres: added,
    computed_consumed_litres: closingDiesel !== null ? Math.max(0, (openingDiesel + added) - closingDiesel) : null,
    notes: r.notes || null,
  };
}

/**
 * Rows to save. Web posts every day of the month for every generator (its "has opening" test is
 * always true, so blank future days are written too). Mobile posts the rows that carry data — a
 * closing, litres added or a note — plus rows already saved (their openings may have shifted with
 * the carry-forward) and any row edited this session. Each row is built exactly as web builds it.
 */
export function dieselSavePayload(state: DieselMonthState, edited: Set<string>) {
  const out: ReturnType<typeof toPayload>[] = [];
  Object.keys(state).sort().forEach((dateStr) => {
    Object.keys(state[dateStr]).forEach((genId) => {
      const r = state[dateStr][genId];
      const hasData = given(r.closing_hours) || given(r.closing_kwh) || given(r.closing_diesel_level)
        || Number(r.diesel_added_litres) > 0 || !!(r.notes && String(r.notes).trim());
      if (hasData || r.id || edited.has(`${dateStr}::${genId}`)) out.push(toPayload(r, genId, dateStr));
    });
  });
  return out;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Web handleExportCSV: one line per generator per day of the month, same columns and maths. */
export function dieselMonthCsv(
  month: string,
  generators: { id: string; name: string }[],
  state: DieselMonthState,
  rates: Record<string, number>,
): string {
  let csv = 'Date,Day,Generator Name,Opening Hours,Closing Hours,Run Hours,Opening kWh,Closing kWh,kWh Consumed,Opening Tank Level (L),Added Today (L),Closing Level (L),Consumed Litres (L),Tariff Rate (Rs/L),Computed Cost (Rs),Notes\n';
  daysOfMonth(month).forEach((dateStr) => {
    const dayName = WEEKDAYS[new Date(`${dateStr}T00:00:00Z`).getUTCDay()];
    generators.forEach((gen) => {
      const r = state[dateStr]?.[gen.id];
      if (!r) return;
      const openH = Number(r.opening_hours) || 0;
      const closeH = r.closing_hours !== '' && r.closing_hours !== null ? Number(r.closing_hours) : openH;
      const runH = Math.max(0, closeH - openH);
      const openK = Number(r.opening_kwh) || 0;
      const closeK = r.closing_kwh !== '' && r.closing_kwh !== null ? Number(r.closing_kwh) : openK;
      const runK = Math.max(0, closeK - openK);
      const openD = Number(r.opening_diesel_level) || 0;
      const addedD = Number(r.diesel_added_litres) || 0;
      const closeD = r.closing_diesel_level !== '' && r.closing_diesel_level !== null ? Number(r.closing_diesel_level) : openD;
      const consD = Math.max(0, (openD + addedD) - closeD);
      const rate = rates[gen.id] || 0;
      const cost = consD * rate;
      csv += `${dateStr},${dayName},"${gen.name}",${openH},${closeH},${runH},${openK},${closeK},${runK},${openD},${addedD},${closeD},${consD},${rate},${cost.toFixed(2)},"${r.notes || ''}"\n`;
    });
  });
  return csv;
}
