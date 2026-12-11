/**
 * Pure state engine of the electricity spreadsheet logger — a line-for-line port of the
 * month-state logic in saas_one frontend/components/electricity/ElectricitySpreadsheetLogger.tsx
 * (fetchReadings carry-forward, handleValueChange, handleClearMeterColumn, handleSave payload).
 * Kept framework-free so the phone screen and the tests share one implementation.
 */

export interface GridMeter {
  id: string;
  name: string;
  unit?: string | null;
  meter_constant: number;
  groupName: string;
  groupId?: string;
}

export interface GridReading {
  meter_id: string;
  reading_date: string;
  initial_reading: number | string | null;
  final_reading: number | string | null;
  consumption: number | null;
  meter_constant_used: number;
  is_rollover: boolean;
}

/** { 'YYYY-MM-DD': { meterId: GridReading } } */
export type MonthState = Record<string, Record<string, GridReading>>;

export interface DayInfo { dateStr: string; dateNum: number }

const blank = (v: unknown) => v === null || v === undefined || v === '';

/** All days of 'YYYY-MM' as YYYY-MM-DD strings (web daysInMonth). */
export function daysOfMonth(month: string): DayInfo[] {
  const [y, m] = month.split('-');
  const count = new Date(Date.UTC(parseInt(y, 10), parseInt(m, 10), 0)).getUTCDate();
  const out: DayInfo[] = [];
  for (let i = 1; i <= count; i++) out.push({ dateStr: `${y}-${m}-${String(i).padStart(2, '0')}`, dateNum: i });
  return out;
}

/** Next calendar day of a YYYY-MM-DD (web: new Date(dateStr) + 1 day, ISO date). */
export function nextDay(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Web fetchReadings: index the month's rows, seed from the latest pre-month reading, then walk
 * the month carrying the last FINAL into the next INITIAL — but only up to the day after the
 * last recorded final (or day 1 when nothing is recorded yet).
 */
export function buildMonthState(data: GridReading[], month: string, meters: GridMeter[]): MonthState {
  const days = daysOfMonth(month);
  const state: MonthState = {};
  days.forEach((d) => { state[d.dateStr] = {}; });
  data.forEach((r) => {
    if (!state[r.reading_date]) state[r.reading_date] = {};
    state[r.reading_date][r.meter_id] = { ...r };
  });

  const lastKnownFinal: Record<string, number> = {};
  const monthStart = `${month}-01`;
  data
    .filter((r) => r.reading_date < monthStart)
    .sort((a, b) => a.reading_date.localeCompare(b.reading_date))
    .forEach((r) => {
      const finalVal = !blank(r.final_reading) ? Number(r.final_reading) : null;
      const initVal = !blank(r.initial_reading) ? Number(r.initial_reading) : null;
      if (finalVal !== null && !isNaN(finalVal)) lastKnownFinal[r.meter_id] = finalVal;
      else if (initVal !== null && !isNaN(initVal)) lastKnownFinal[r.meter_id] = initVal;
    });

  let maxDateWithReading: string | null = null;
  data.forEach((r) => {
    if (r.reading_date >= monthStart && !blank(r.final_reading)) {
      if (!maxDateWithReading || r.reading_date > maxDateWithReading) maxDateWithReading = r.reading_date;
    }
  });

  days.forEach((day) => {
    meters.forEach((m) => {
      const existing = state[day.dateStr][m.id];
      if (existing) {
        if (day.dateNum === 1 && lastKnownFinal[m.id] !== undefined) {
          existing.initial_reading = lastKnownFinal[m.id];
        } else if ((!existing.initial_reading || Number(existing.initial_reading) === 0) && lastKnownFinal[m.id] !== undefined) {
          existing.initial_reading = lastKnownFinal[m.id];
        }
        if (!blank(existing.initial_reading) && !blank(existing.final_reading)) {
          const initVal = Number(existing.initial_reading);
          const finalVal = Number(existing.final_reading);
          if (!isNaN(initVal) && !isNaN(finalVal)) {
            const diff = finalVal - initVal;
            existing.consumption = diff >= 0 ? Number((diff * (existing.meter_constant_used || m.meter_constant)).toFixed(2)) : null;
          }
        }
        if (!blank(existing.final_reading) && !isNaN(Number(existing.final_reading))) {
          lastKnownFinal[m.id] = Number(existing.final_reading);
        } else if (!blank(existing.initial_reading) && !isNaN(Number(existing.initial_reading))) {
          lastKnownFinal[m.id] = Number(existing.initial_reading);
        }
      } else {
        const isNextDayAfterLastReading = maxDateWithReading
          ? new Date(`${day.dateStr}T00:00:00Z`).getTime() <= new Date(`${maxDateWithReading}T00:00:00Z`).getTime() + 86400000
          : day.dateNum === 1;
        if (lastKnownFinal[m.id] !== undefined && isNextDayAfterLastReading) {
          state[day.dateStr][m.id] = {
            meter_id: m.id,
            reading_date: day.dateStr,
            initial_reading: lastKnownFinal[m.id],
            final_reading: null,
            consumption: null,
            meter_constant_used: m.meter_constant,
            is_rollover: false,
          };
        }
      }
    });
  });
  return state;
}

function recompute(r: GridReading): GridReading {
  if (!blank(r.initial_reading) && !blank(r.final_reading)) {
    const initVal = typeof r.initial_reading === 'string' ? parseFloat(r.initial_reading) : (r.initial_reading as number);
    const finalVal = typeof r.final_reading === 'string' ? parseFloat(r.final_reading) : (r.final_reading as number);
    if (!isNaN(initVal) && !isNaN(finalVal)) {
      const diff = finalVal - initVal;
      if (diff < 0) {
        r.is_rollover = true; // web: auto-detect rollover; consumption left as it was
      } else {
        r.is_rollover = false;
        r.consumption = Number((diff * r.meter_constant_used).toFixed(2));
      }
    } else {
      r.consumption = null;
    }
  } else {
    r.consumption = null;
  }
  return r;
}

/** Web handleValueChange (single cell) including the next-day INITIAL auto-fill. */
export function applyValue(
  prev: MonthState,
  dateStr: string,
  meterId: string,
  field: 'initial_reading' | 'final_reading',
  valueStr: string,
  meterConstant: number,
): MonthState {
  const val = valueStr === '' ? null : valueStr;
  const state: MonthState = { ...prev };
  state[dateStr] = { ...(state[dateStr] || {}) };
  const current = state[dateStr][meterId] || {
    meter_id: meterId, reading_date: dateStr, initial_reading: null, final_reading: null,
    consumption: null, meter_constant_used: meterConstant, is_rollover: false,
  };
  state[dateStr][meterId] = recompute({ ...current, [field]: val });

  const nextDateStr = nextDay(dateStr);
  if (state[nextDateStr]) {
    state[nextDateStr] = { ...state[nextDateStr] };
    const nd = { ...(state[nextDateStr][meterId] || {
      meter_id: meterId, reading_date: nextDateStr, initial_reading: null, final_reading: null,
      consumption: null, meter_constant_used: meterConstant, is_rollover: false,
    }) };
    if (field === 'final_reading' || (field === 'initial_reading' && blank(nd.initial_reading))) {
      nd.initial_reading = val;
      if (!blank(nd.final_reading)) {
        const initVal = !blank(val) ? parseFloat(val as string) : NaN;
        const finalVal = typeof nd.final_reading === 'string' ? parseFloat(nd.final_reading) : (nd.final_reading as number);
        if (!isNaN(initVal) && !isNaN(finalVal)) {
          const diff = finalVal - initVal;
          nd.consumption = diff >= 0 ? Number((diff * nd.meter_constant_used).toFixed(2)) : null;
        } else {
          nd.consumption = null;
        }
      } else {
        nd.consumption = null;
      }
      state[nextDateStr][meterId] = nd;
    }
  }
  return state;
}

/** Web handleClearMeterColumn: blank the meter's FINAL readings for the whole month. */
export function clearMeterColumn(prev: MonthState, meterId: string): MonthState {
  const state: MonthState = {};
  Object.keys(prev).forEach((dateStr) => {
    state[dateStr] = { ...prev[dateStr] };
    const r = state[dateStr][meterId];
    if (r) state[dateStr][meterId] = { ...r, final_reading: null, consumption: null, is_rollover: false };
  });
  return state;
}

/** Web handleSave: every row with both INITIAL and FINAL, numbers parsed. */
export function savePayload(state: MonthState): GridReading[] {
  const out: GridReading[] = [];
  Object.values(state).forEach((day) => {
    Object.values(day).forEach((r) => {
      if (!blank(r.initial_reading) && !blank(r.final_reading)) {
        out.push({
          ...r,
          initial_reading: typeof r.initial_reading === 'string' ? parseFloat(r.initial_reading) : r.initial_reading,
          final_reading: typeof r.final_reading === 'string' ? parseFloat(r.final_reading) : r.final_reading,
        });
      }
    });
  });
  return out;
}

/** Web "Update Constant": every loaded row of the meter takes the new constant, consumption recomputed. */
export function applyMeterConstant(prev: MonthState, meterId: string, constant: number): MonthState {
  const state: MonthState = {};
  Object.keys(prev).forEach((dateStr) => {
    state[dateStr] = { ...prev[dateStr] };
    const r = state[dateStr][meterId];
    if (!r) return;
    const reading = { ...r, meter_constant_used: constant };
    if (reading.initial_reading !== null && reading.final_reading !== null) {
      const diff = Number(reading.final_reading) - Number(reading.initial_reading);
      if (diff >= 0) {
        reading.consumption = Number((diff * constant).toFixed(2));
        reading.is_rollover = false;
      } else {
        reading.is_rollover = true;
      }
    }
    state[dateStr][meterId] = reading;
  });
  return state;
}
