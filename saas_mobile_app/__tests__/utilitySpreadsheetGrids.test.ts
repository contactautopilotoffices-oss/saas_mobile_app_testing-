import {
  buildMonthState, applyValue, clearMeterColumn, savePayload, type GridMeter, type GridReading,
} from '../components/electricity/spreadsheetGrid';
import {
  buildDieselMonth, applyDieselValues, derived, dieselSavePayload, previousWindow, dieselMonthCsv, type GridGenerator,
} from '../components/diesel/spreadsheetGrid';
import { applyMeterConstant } from '../components/electricity/spreadsheetGrid';

/** Behaviour pinned to web ElectricitySpreadsheetLogger / DieselSpreadsheetLogger. */
describe('Electricity spreadsheet grid (web ElectricitySpreadsheetLogger)', () => {
  const meters: GridMeter[] = [{ id: 'm1', name: 'Main', meter_constant: 2, groupName: 'Ground' }];
  const prevMonth: GridReading = {
    meter_id: 'm1', reading_date: '2026-10-31', initial_reading: 90, final_reading: 100,
    consumption: 20, meter_constant_used: 2, is_rollover: false,
  };

  it('seeds day 1 INITIAL from the latest pre-month FINAL', () => {
    const st = buildMonthState([prevMonth], '2026-11', meters);
    expect(st['2026-11-01'].m1.initial_reading).toBe(100);
    expect(st['2026-11-02'].m1).toBeUndefined();
  });

  it('computes consumption x constant and carries FINAL into the next INITIAL', () => {
    let st = buildMonthState([prevMonth], '2026-11', meters);
    st = applyValue(st, '2026-11-01', 'm1', 'final_reading', '110', 2);
    expect(st['2026-11-01'].m1.consumption).toBe(20);
    expect(st['2026-11-02'].m1.initial_reading).toBe('110');
  });

  it('flags a FINAL below the INITIAL as a rollover', () => {
    let st = buildMonthState([prevMonth], '2026-11', meters);
    st = applyValue(st, '2026-11-01', 'm1', 'final_reading', '5', 2);
    expect(st['2026-11-01'].m1.is_rollover).toBe(true);
  });

  it('saves only rows with both INITIAL and FINAL, parsed to numbers', () => {
    let st = buildMonthState([prevMonth], '2026-11', meters);
    st = applyValue(st, '2026-11-01', 'm1', 'final_reading', '110', 2);
    const rows = savePayload(st).filter((r) => r.reading_date.startsWith('2026-11'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ initial_reading: 100, final_reading: 110, consumption: 20 });
  });

  it('clearing a meter column blanks its FINAL readings', () => {
    let st = buildMonthState([prevMonth], '2026-11', meters);
    st = applyValue(st, '2026-11-01', 'm1', 'final_reading', '110', 2);
    st = clearMeterColumn(st, 'm1');
    expect(st['2026-11-01'].m1.final_reading).toBeNull();
    expect(savePayload(st).filter((r) => r.reading_date.startsWith('2026-11'))).toHaveLength(0);
  });
});

describe('Diesel spreadsheet grid (web DieselSpreadsheetLogger)', () => {
  const gens: GridGenerator[] = [{ id: 'g1', name: 'DG 1', initial_run_hours: 10, initial_kwh_reading: 500, initial_diesel_level: 200 }];

  it('uses generator initial values when there is no history', () => {
    const st = buildDieselMonth('2026-11', gens, [], []);
    expect(st['2026-11-01'].g1).toMatchObject({ opening_hours: 10, opening_kwh: 500, opening_diesel_level: 200 });
  });

  it('carries closings forward and derives run hours, kWh and litres', () => {
    let st = buildDieselMonth('2026-11', gens, [], []);
    st = applyDieselValues(st, '2026-11', gens, [
      { dateStr: '2026-11-01', genId: 'g1', field: 'closing_hours', value: '12.5' },
      { dateStr: '2026-11-01', genId: 'g1', field: 'diesel_added_litres', value: '50' },
      { dateStr: '2026-11-01', genId: 'g1', field: 'closing_diesel_level', value: '220' },
    ]);
    expect(st['2026-11-02'].g1.opening_hours).toBe(12.5);
    expect(st['2026-11-02'].g1.opening_diesel_level).toBe(220);
    expect(derived(st['2026-11-01'].g1)).toMatchObject({ runH: 2.5, consD: 30 });
  });

  it('saves rows that carry data, not blank future days', () => {
    let st = buildDieselMonth('2026-11', gens, [], []);
    st = applyDieselValues(st, '2026-11', gens, [{ dateStr: '2026-11-03', genId: 'g1', field: 'closing_hours', value: '11' }]);
    const rows = dieselSavePayload(st, new Set());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reading_date: '2026-11-03', opening_hours: 10, closing_hours: 11, closing_diesel_level: null, computed_consumed_litres: null });
  });

  it('reads prior history from the 1st of the previous month', () => {
    expect(previousWindow('2026-01')).toEqual({ from: '2025-12-01', to: '2026-01-01' });
  });
});

describe('Spreadsheet extras (web parity)', () => {
  it('a new meter constant recomputes consumption on loaded rows', () => {
    const meters: GridMeter[] = [{ id: 'm1', name: 'Main', meter_constant: 1, groupName: 'G' }];
    let st = buildMonthState([], '2026-11', meters);
    st = applyValue(st, '2026-11-02', 'm1', 'initial_reading', '100', 1);
    st = applyValue(st, '2026-11-02', 'm1', 'final_reading', '110', 1);
    st = applyMeterConstant(st, 'm1', 3);
    expect(st['2026-11-02'].m1).toMatchObject({ meter_constant_used: 3, consumption: 30 });
  });

  it('diesel CSV has web columns and cost = litres x rate', () => {
    const gens: GridGenerator[] = [{ id: 'g1', name: 'DG 1', initial_diesel_level: 100 }];
    let st = buildDieselMonth('2026-02', gens, [], []);
    st = applyDieselValues(st, '2026-02', gens, [{ dateStr: '2026-02-01', genId: 'g1', field: 'closing_diesel_level', value: '90' }]);
    const lines = dieselMonthCsv('2026-02', gens, st, { g1: 95 }).trim().split('\n');
    expect(lines).toHaveLength(1 + 28);
    expect(lines[0].startsWith('Date,Day,Generator Name')).toBe(true);
    expect(lines[1]).toBe('2026-02-01,Sun,"DG 1",0,0,0,0,0,0,100,0,90,10,95,950.00,""');
  });
});
