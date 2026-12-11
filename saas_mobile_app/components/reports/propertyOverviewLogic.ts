/**
 * Property Overview report: the analyst layer of web saas_one
 * frontend/components/reports/PropertyOverviewReport.tsx, ported as-is (no React).
 * Date presets, formatters, the one 90 / 70 colour baseline, the health scorecard, the
 * per-property report cards and the rule-based "Analyse" sentences. The screen
 * (app/property/[propertyId]/reports/property-overview) and the PDF use these, so the
 * phone shows the same numbers and the same sentences as web.
 */
import type { OverviewMetricUnit, PropertyOverviewReport } from '@/services/reportsService';

export type Preset = 'mtd' | 'last_month' | '30' | '90' | 'custom';
export const PRESETS: { id: Preset; label: string }[] = [
  { id: 'mtd', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: '30', label: 'Last 30 days' },
  { id: '90', label: 'Last 90 days' },
  { id: 'custom', label: 'Custom' },
];

// ── palette (web: validated with the dataviz checker) ──────────────────────────
/** Categorical hues in fixed order: a series keeps its colour whatever else is on the chart. */
export const C = { blue: '#2563eb', amber: '#d97706', cyan: '#0891b2', red: '#dc2626', violet: '#7c3aed', magenta: '#be185d' };
/** Status colours are reserved for state (good / warning / bad) and never reused for a series. */
export const S = { good: '#059669', warn: '#d97706', bad: '#dc2626', neutral: '#94a3b8' };

const IST_OFFSET_MS = 330 * 60 * 1000;
export function todayIst(): string { return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10); }
export function addDays(day: string, n: number): string { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export function presetRange(p: Preset): { from: string; to: string } {
  const today = todayIst();
  if (p === 'mtd') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (p === 'last_month') {
    const lastMonthEnd = addDays(`${today.slice(0, 7)}-01`, -1);
    return { from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd };
  }
  if (p === '30') return { from: addDays(today, -29), to: today };
  return { from: addDays(today, -89), to: today };
}

export const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const n0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
export const n1 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function fmtDay(d: string) { return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); }
export function fmtRange(from: string, to: string) { return `${fmtDay(from)} to ${fmtDay(to)} ${to.slice(0, 4)}`; }
export function fmtPct(v: number | null) { return v === null ? 'no data' : `${n1.format(Math.min(100, v))}%`; }
/** One baseline for every rate in the report: Good at 90% or more, Okay from 70%, Needs attention below 70%. */
export const GOOD_AT = 90;
export const OKAY_AT = 70;
export type Band = 'good' | 'warn' | 'bad' | 'default';
export function band(v: number | null): Band { if (v === null || !Number.isFinite(v)) return 'default'; return v >= GOOD_AT ? 'good' : v >= OKAY_AT ? 'warn' : 'bad'; }
export function rateOf(num: number, den: number): number | null { return den > 0 ? (num / den) * 100 : null; }
export function fmtHours(h: number | null) { if (h === null) return 'no data'; return h < 48 ? `${n1.format(h)} h` : `${n1.format(h / 24)} d`; }
export function titleCase(s: string) { return s.replace(/\b\w/g, c => c.toUpperCase()); }
export function share(part: number, whole: number) { return whole > 0 ? Math.round((part / whole) * 100) : 0; }
/** The two numbers behind a rate, for the line under it: "48 of 64". */
export function rateParts(num: number, den: number): string { return den > 0 ? `${n0.format(num)} of ${n0.format(den)}` : 'no data'; }

export const BAND_LEGEND = [
  { label: `Good: ${GOOD_AT}% or more`, color: S.good },
  { label: `Okay: ${OKAY_AT} to ${GOOD_AT - 1}%`, color: S.warn },
  { label: `Needs attention: below ${OKAY_AT}%`, color: S.bad },
  { label: 'No data', color: S.neutral },
];

/** Web "How this report is calculated": the same rules for every visual. */
export const HOW_CALCULATED: { title: string; text: string }[] = [
  { title: 'Period.', text: 'Only records created, due or planned inside the chosen dates count. Days are Indian time.' },
  { title: 'Rates.', text: `Every percentage is shown with its two numbers, for example 75% (48 of 64), and uses the same bands: Good ${GOOD_AT}% or more, Okay ${OKAY_AT} to ${GOOD_AT - 1}%, Needs attention below ${OKAY_AT}%.` },
  { title: 'Counts.', text: 'Totals such as requests raised, visitors or spend are never coloured. A high or low count is not good or bad on its own.' },
  { title: 'Current state.', text: 'Stock levels, assets, AMC, audit, team, open now and overdue now are as of today, not the period.' },
  { title: 'No data.', text: 'A module with no records at a property shows a dash and is left out of that property’s score, never counted as zero.' },
  { title: 'Readings.', text: 'A day without a meter or generator reading counts as a missed day, even if nothing ran.' },
  { title: 'Go deeper.', text: 'Every chart has an Analyse button that writes out what it shows and lists the exact rows behind it, with a CSV export. Scorecard rows, property names and module headings open the same way.' },
];

// ── drill-down: the rows behind a visual, and plain sentences worked out from them ──
export type DrillTable = { columns: string[]; rows: (string | number | null)[][] };
export type DrillKind = 'trend' | 'stacked' | 'ranking' | 'mix' | 'heatmap' | 'rate' | 'custom';

const num = (v: string | number | null) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
function pctChange(a: number, b: number): string | null {
  if (a <= 0) return null;
  const d = ((b - a) / a) * 100;
  return `${d >= 0 ? 'up' : 'down'} ${n0.format(Math.abs(d))}%`;
}
export function analyseTrend(t: DrillTable, stacked: boolean): string[] {
  const out: string[] = [];
  const labels = t.rows.map(r => String(r[0]));
  const seriesCols = t.columns.slice(1, stacked ? -1 : undefined);
  const days = t.rows.length;
  const totals = seriesCols.map((c, i) => ({ name: c, values: t.rows.map(r => num(r[i + 1])) }));
  for (const sr of totals) {
    const total = sr.values.reduce((a, b) => a + b, 0);
    if (total === 0) { out.push(`${sr.name}: nothing recorded in these ${days} days.`); continue; }
    const avg = total / days;
    const maxI = sr.values.indexOf(Math.max(...sr.values));
    const minI = sr.values.indexOf(Math.min(...sr.values));
    const zeros = sr.values.filter(v => v === 0).length;
    const half = Math.floor(days / 2);
    const first = sr.values.slice(0, half).reduce((a, b) => a + b, 0) / Math.max(1, half);
    const second = sr.values.slice(half).reduce((a, b) => a + b, 0) / Math.max(1, days - half);
    const change = days >= 4 ? pctChange(first, second) : null;
    out.push(`${sr.name}: ${n0.format(total)} in total, about ${n1.format(avg)} per day. Highest on ${labels[maxI]} (${n0.format(sr.values[maxI])}), lowest on ${labels[minI]} (${n0.format(sr.values[minI])}).`);
    if (change) out.push(`${sr.name} in the second half of the period is ${change} compared with the first half (${n1.format(first)} vs ${n1.format(second)} per day).`);
    if (zeros > 0) out.push(`${sr.name} has ${zeros} day${zeros === 1 ? '' : 's'} with nothing recorded (${share(zeros, days)}% of the period).`);
  }
  if (totals.length === 2) {
    const [a, b] = totals.map(x => x.values.reduce((p, q) => p + q, 0));
    const diff = a - b;
    if (diff !== 0) out.push(`${diff > 0 ? totals[0].name : totals[1].name} (${n0.format(Math.max(a, b))}) exceeds ${diff > 0 ? totals[1].name : totals[0].name} (${n0.format(Math.min(a, b))}) by ${n0.format(Math.abs(diff))} over the period.`);
    else out.push(`${totals[0].name} and ${totals[1].name} are equal over the period (${n0.format(a)} each).`);
  }
  if (stacked) {
    const totalCol = t.rows.map(r => num(r[r.length - 1]));
    const grand = totalCol.reduce((a, b) => a + b, 0);
    if (grand > 0) {
      const parts = seriesCols.map((c, i) => ({ name: c, v: t.rows.reduce((a, r) => a + num(r[i + 1]), 0) })).sort((x, y) => y.v - x.v);
      out.push(`Across all ${n0.format(grand)}: ${parts.map(p => `${p.name} ${n0.format(p.v)} (${share(p.v, grand)}%)`).join(', ')}.`);
    }
  }
  return out;
}
export function analyseRanking(t: DrillTable): string[] {
  const rows = t.rows.map(r => ({ name: String(r[0]), v: num(r[1]) })).filter(r => r.v !== null);
  const total = rows.reduce((a, r) => a + r.v, 0);
  if (!rows.length || total === 0) return ['Nothing recorded for this visual in the period.'];
  const sorted = [...rows].sort((a, b) => b.v - a.v);
  const out: string[] = [];
  out.push(`${sorted.length} item${sorted.length === 1 ? '' : 's'}, ${n1.format(total)} in total. ${sorted[0].name} is the largest at ${n1.format(sorted[0].v)} (${share(sorted[0].v, total)}% of the total).`);
  if (sorted.length >= 3) {
    const top3 = sorted.slice(0, 3).reduce((a, r) => a + r.v, 0);
    out.push(`The top three (${sorted.slice(0, 3).map(r => r.name).join(', ')}) make up ${share(top3, total)}% of the total.`);
  }
  if (sorted.length >= 2) {
    const last = sorted[sorted.length - 1];
    out.push(`${last.name} is the smallest at ${n1.format(last.v)}; the largest is ${last.v > 0 ? `${n1.format(sorted[0].v / last.v)} times` : 'infinitely'} bigger.`);
  }
  const zeros = rows.filter(r => r.v === 0);
  if (zeros.length) out.push(`${zeros.length} item${zeros.length === 1 ? ' has' : 's have'} nothing recorded: ${zeros.map(r => r.name).join(', ')}.`);
  return out;
}
export function analyseMix(t: DrillTable): string[] {
  const rows = t.rows.map(r => ({ name: String(r[0]), v: num(r[1]), pct: num(r[2]) }));
  const total = rows.reduce((a, r) => a + r.v, 0);
  if (!total) return ['Nothing recorded for this visual in the period.'];
  const sorted = [...rows].sort((a, b) => b.v - a.v);
  const out = [`${sorted[0].name} is the biggest part at ${sorted[0].pct}% (${n0.format(sorted[0].v)} of ${n0.format(total)}).`];
  if (sorted.length > 1) out.push(`Remaining parts: ${sorted.slice(1).map(r => `${r.name} ${r.pct}%`).join(', ')}.`);
  return out;
}
export function analyseHeatmap(t: DrillTable): string[] {
  const rows = t.rows.map(r => ({ day: String(r[0]), hours: r.slice(1, 25).map(num), total: num(r[25]) }));
  const grand = rows.reduce((a, r) => a + r.total, 0);
  if (!grand) return ['No requests recorded in the period.'];
  const busiestDay = [...rows].sort((a, b) => b.total - a.total)[0];
  const quietestDay = [...rows].sort((a, b) => a.total - b.total)[0];
  const byHour = Array.from({ length: 24 }, (_, h) => rows.reduce((a, r) => a + r.hours[h], 0));
  const peakHour = byHour.indexOf(Math.max(...byHour));
  const office = byHour.slice(9, 18).reduce((a, b) => a + b, 0);
  const night = [...byHour.slice(0, 7), ...byHour.slice(21)].reduce((a, b) => a + b, 0);
  const weekend = rows.filter(r => r.day === 'Sat' || r.day === 'Sun').reduce((a, r) => a + r.total, 0);
  return [
    `${busiestDay.day} is the busiest weekday with ${n0.format(busiestDay.total)} requests (${share(busiestDay.total, grand)}%); ${quietestDay.day} is the quietest with ${n0.format(quietestDay.total)}.`,
    `The peak hour is ${peakHour}:00 to ${peakHour + 1}:00 with ${n0.format(byHour[peakHour])} requests across the period.`,
    `${share(office, grand)}% of requests arrive between 9:00 and 18:00; ${share(night, grand)}% arrive at night (before 7:00 or after 21:00); ${share(weekend, grand)}% arrive on weekends.`,
  ];
}
export function analyseRate(t: DrillTable): string[] {
  const r = t.rows[0];
  if (!r) return [];
  const nume = num(r[1]); const den = num(r[2]); const rate = num(r[3]);
  const st = statusOf(rate);
  const need = Math.max(0, Math.ceil(den * GOOD_AT / 100) - nume);
  const out = [`${String(r[0])} is ${n1.format(rate)}%: ${n0.format(nume)} out of ${n0.format(den)}. That is ${STATUS[st].label.toLowerCase()} against the ${GOOD_AT}% target.`];
  if (st !== 'good') out.push(`To reach ${GOOD_AT}% in this period, ${n0.format(need)} more would have been needed (${n0.format(nume + need)} of ${n0.format(den)}).`);
  else out.push(`It is ${n1.format(rate - GOOD_AT)} points above the target. The margin is ${n0.format(nume - Math.ceil(den * GOOD_AT / 100))} ${den === 1 ? '' : 'items'}.`);
  if (den > 0 && den < 10) out.push(`The denominator is ${n0.format(den)}, so each single item changes this rate by ${n1.format(100 / den)} points.`);
  return out;
}
export function analyse(spec: { analysis?: string[]; table?: DrillTable; kind?: DrillKind }): string[] {
  if (spec.analysis) return spec.analysis;
  if (!spec.table) return [];
  switch (spec.kind) {
    case 'trend': return analyseTrend(spec.table, false);
    case 'stacked': return analyseTrend(spec.table, true);
    case 'ranking': return analyseRanking(spec.table);
    case 'mix': return analyseMix(spec.table);
    case 'heatmap': return analyseHeatmap(spec.table);
    case 'rate': return analyseRate(spec.table);
    default: return [];
  }
}

// ── the rows behind each visual (web: the `table` each chart hands to Explore) ──
export type Count = { name: string; count: number };
export function rankingTable(rows: Count[], xLabel = 'Count', yLabel?: string): DrillTable {
  return { columns: [yLabel || 'Item', xLabel], rows: rows.map(r => [titleCase(r.name), r.count]) };
}
export function trendTable<T extends { date: string }>(data: T[], series: { key: keyof T & string; name: string }[], xLabel = 'Day'): DrillTable {
  return { columns: [xLabel, ...series.map(x => x.name)], rows: data.map(d => [fmtDay(d.date), ...series.map(x => Number(d[x.key]))]) };
}
export function stackedTable<T extends { date: string }>(data: T[], series: { key: keyof T & string; name: string }[], xLabel = 'Day'): DrillTable {
  return {
    columns: [xLabel, ...series.map(x => x.name), 'Total'],
    rows: data.map(d => [fmtDay(d.date), ...series.map(x => Number(d[x.key])), series.reduce((a, x) => a + Number(d[x.key]), 0)]),
  };
}
export function mixTable(parts: { name: string; value: number }[], total?: number): DrillTable {
  const sum = total ?? parts.reduce((a, q) => a + q.value, 0);
  return { columns: ['Part', 'Count', 'Share %'], rows: parts.map(x => [titleCase(x.name), x.value, share(x.value, sum)]) };
}
export function heatmapTable(grid: number[][]): DrillTable {
  return {
    columns: ['Weekday', ...Array.from({ length: 24 }, (_, h) => `${h}:00`), 'Total'],
    rows: grid.map((row, wd) => [WEEKDAYS[wd], ...row, row.reduce((a, b) => a + b, 0)]),
  };
}

// ── scorecard ─────────────────────────────────────────────────────────────────
export type ScoreRow = { name: string; value: number; num: number; den: number; unit: string; formula: string };
export function buildScorecard(r: PropertyOverviewReport): ScoreRow[] {
  const s = r.sections;
  const rows: ScoreRow[] = [];
  const add = (name: string, num: number, den: number, unit: string, formula: string) => { if (den > 0) rows.push({ name, value: Math.max(0, Math.min(100, (num / den) * 100)), num, den, unit, formula }); };
  if (s.tickets.available) {
    add('Request closure', s.tickets.closed, s.tickets.total, 'closed', 'Requests closed ÷ requests raised in the period');
    add('SLA met', s.tickets.total - s.tickets.sla_breached, s.tickets.total, 'within SLA', 'Requests not breaching SLA ÷ requests raised in the period');
  }
  if (s.sop.available) add('Checklist completion', s.sop.completed, s.sop.scheduled, 'completed', 'Checklists completed ÷ checklists due in the period');
  if (s.ppm.available) add('PPM compliance', s.ppm.done, s.ppm.total, 'done', 'Maintenance jobs done ÷ jobs planned in the period');
  if (s.tasks.available) add('Task completion', s.tasks.completed, s.tasks.total, 'completed', 'Tasks completed ÷ tasks assigned to the property team in the period');
  if (s.audit.available) add('Audit compliance', s.audit.compliant, s.audit.items - s.audit.not_applicable, 'compliant', 'Compliant audit items ÷ (all items − not applicable), current state');
  if (s.roster.available && s.roster.shifts > 0) add('Roster coverage', s.roster.days_covered, s.roster.days_in_range, 'days', 'Days with at least one rostered shift ÷ days in the period');
  if (s.electricity.available && s.electricity.readings > 0) add('Electricity logging', s.electricity.days_logged, s.electricity.days_in_range, 'days', 'Days with at least one electricity reading ÷ days in the period');
  if (s.diesel.available && s.diesel.readings > 0) add('Diesel logging', s.diesel.days_logged, s.diesel.days_in_range, 'days', 'Days with at least one diesel reading ÷ days in the period. A day the generator did not run still counts as missing.');
  if (s.water.available && s.water.sources > 0) add('Water logging', s.water.days_logged, s.water.days_in_range, 'days', 'Days with at least one water reading ÷ days in the period');
  if (s.requisitions.available) add('Requisitions submitted', Math.min(s.requisitions.submitted, s.requisitions.expected ?? s.requisitions.months_in_range), s.requisitions.expected ?? s.requisitions.months_in_range, 'months', 'Monthly requisitions submitted ÷ months expected in the period (months × properties)');
  return rows;
}
export function scoreRowTable(r: ScoreRow): DrillTable {
  return { columns: ['Measure', 'Numerator', 'Denominator', 'Rate %'], rows: [[r.name, r.num, r.den, Math.round(r.value * 10) / 10]] };
}
/** Web Scorecard drill: "48 ÷ 64 × 100 = 75%. To reach 90% this period needed 10 more closed." */
export function scoreRowFormula(r: ScoreRow): string {
  return `${r.num} ÷ ${r.den} × 100 = ${n1.format(r.value)}%. To reach ${GOOD_AT}% this period needed ${Math.max(0, Math.ceil(r.den * GOOD_AT / 100) - r.num)} more ${r.unit}.`;
}

// ── property comparison (organisation scope) ─────────────────────────────────
export function fmtMetric(v: number | null, unit: OverviewMetricUnit): string {
  if (v === null || v === undefined) return 'no data';
  switch (unit) {
    case 'pct': return `${n1.format(v)}%`;
    case 'inr': return inr.format(v);
    case 'hours': return fmtHours(v);
    case 'days': return `${n0.format(v)} d`;
    default: return n0.format(v);
  }
}

/** The one rate that tells a non-technical reader how a module is going at a property. Higher is always better here. */
export const MODULE_SCORES: { key: string; module: string; question: string }[] = [
  { key: 'tickets_closure', module: 'Requests', question: 'share of requests closed' },
  { key: 'guest_resolved', module: 'Guest requests', question: 'share of guest requests resolved' },
  { key: 'sop_completion', module: 'Checklists', question: 'share of checklists completed' },
  { key: 'ppm_compliance', module: 'Maintenance', question: 'share of planned maintenance done' },
  { key: 'elec_logging', module: 'Electricity', question: 'days with a meter reading' },
  { key: 'diesel_logging', module: 'Diesel', question: 'days with a diesel reading' },
  { key: 'water_logging', module: 'Water', question: 'days with a water reading' },
  { key: 'stock_activity', module: 'Stock', question: 'days stock was updated' },
  { key: 'req_submitted', module: 'Requisitions', question: 'monthly requisitions submitted' },
  { key: 'roster_coverage', module: 'Roster', question: 'days with a roster' },
  { key: 'tasks_completion', module: 'Tasks', question: 'share of tasks completed' },
  { key: 'audit_compliance', module: 'Audit', question: 'share of audit items compliant' },
];
/** Plain numbers shown without judgement: activity, not performance. */
export const ACTIVITY_COLUMNS: { key: string; label: string; unit: OverviewMetricUnit }[] = [
  { key: 'tickets_total', label: 'Requests raised', unit: 'count' },
  { key: 'tickets_open_now', label: 'Open now', unit: 'count' },
  { key: 'tickets_hours', label: 'Avg time to close', unit: 'hours' },
  { key: 'visitors_total', label: 'Visitors', unit: 'count' },
  { key: 'rooms_hours', label: 'Room hours', unit: 'hours' },
  { key: 'petty_paid', label: 'Petty cash paid', unit: 'inr' },
  { key: 'assets_repair', label: 'Assets in repair', unit: 'count' },
  { key: 'amc_expiring', label: 'AMC ending soon', unit: 'count' },
  { key: 'team_members', label: 'Team', unit: 'count' },
];
/** Which modules each property actually uses: an entry in the period means the module is in use there. */
export const USAGE_MODULES: { key: string; label: string; entry: string }[] = [
  { key: 'use_tickets', label: 'Requests', entry: 'tickets raised' },
  { key: 'use_guest', label: 'Guest requests', entry: 'QR requests' },
  { key: 'use_sop', label: 'Checklists', entry: 'checklists due' },
  { key: 'use_ppm', label: 'Maintenance', entry: 'jobs planned' },
  { key: 'use_elec', label: 'Electricity', entry: 'readings' },
  { key: 'use_diesel', label: 'Diesel', entry: 'readings' },
  { key: 'use_water', label: 'Water', entry: 'readings' },
  { key: 'use_stock', label: 'Stock', entry: 'movements' },
  { key: 'use_visitors', label: 'Visitors', entry: 'check-ins' },
  { key: 'use_rooms', label: 'Meeting rooms', entry: 'bookings' },
  { key: 'use_petty', label: 'Petty cash', entry: 'requests' },
  { key: 'use_proc', label: 'Procurement', entry: 'material requests' },
  { key: 'use_req', label: 'Requisitions', entry: 'submissions' },
  { key: 'use_roster', label: 'Roster', entry: 'shifts' },
  { key: 'use_tasks', label: 'Tasks', entry: 'tasks assigned' },
  { key: 'use_assets', label: 'Assets', entry: 'assets registered' },
  { key: 'use_audit', label: 'Audit', entry: 'audit items' },
];

export type Status = 'good' | 'okay' | 'attention' | 'none';
export const STATUS: Record<Status, { label: string; bg: string; fg: string; dot: string }> = {
  good: { label: 'Good', bg: '#ECFDF5', fg: '#065F46', dot: S.good },
  okay: { label: 'Okay', bg: '#FFFBEB', fg: '#92400E', dot: S.warn },
  attention: { label: 'Needs attention', bg: '#FEF2F2', fg: '#991B1B', dot: S.bad },
  none: { label: 'No data', bg: '#F8FAFC', fg: '#94A3B8', dot: S.neutral },
};
export function statusOf(v: number | null): Status {
  if (v === null || v === undefined) return 'none';
  return v >= GOOD_AT ? 'good' : v >= OKAY_AT ? 'okay' : 'attention';
}
function clampPct(v: number | null): number | null { return v === null || v === undefined ? null : Math.max(0, Math.min(100, v)); }

export type ReportCard = { id: string; name: string; overall: number | null; scored: number; good: number; attention: number; scores: Record<string, number | null> };
export function buildReportCards(properties: { id: string; name: string }[], values: Record<string, Record<string, number | null>>): ReportCard[] {
  return properties.map(p => {
    const scores: Record<string, number | null> = {};
    let sum = 0, n = 0, good = 0, attention = 0;
    for (const m of MODULE_SCORES) {
      const v = clampPct(values[p.id]?.[m.key] ?? null);
      scores[m.key] = v;
      if (v === null) continue;
      sum += v; n++;
      const st = statusOf(v);
      if (st === 'good') good++;
      if (st === 'attention') attention++;
    }
    return { id: p.id, name: p.name, overall: n ? Math.round(sum / n) : null, scored: n, good, attention, scores };
  }).sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1) || b.scored - a.scored);
}

type Values = Record<string, Record<string, number | null>>;
/** "48 of 64" behind a property's module score, when the server sent both numbers. */
export function partsOf(values: Values, pid: string, key: string): string | undefined {
  const a = values[pid]?.[`${key}_num`]; const b = values[pid]?.[`${key}_den`];
  return typeof a === 'number' && typeof b === 'number' ? `${n0.format(a)} of ${n0.format(b)}` : undefined;
}

/** Web PropertyComparison openProperty: one property's module scores, in sentences. */
export function propertyAnalysis(c: ReportCard, cards: ReportCard[]): string[] {
  const used = MODULE_SCORES.filter(m => c.scores[m.key] !== null);
  const strong = used.filter(m => statusOf(c.scores[m.key]) === 'good').map(m => m.module);
  const weak = used.filter(m => statusOf(c.scores[m.key]) === 'attention').map(m => `${m.module} (${n0.format(c.scores[m.key] ?? 0)}%)`);
  const okay = used.filter(m => statusOf(c.scores[m.key]) === 'okay').map(m => `${m.module} (${n0.format(c.scores[m.key] ?? 0)}%)`);
  const unused = MODULE_SCORES.filter(m => c.scores[m.key] === null).map(m => m.module);
  const rank = cards.findIndex(x => x.id === c.id) + 1;
  const lines = [`${c.name} scores ${c.overall === null ? 'no data' : `${c.overall} / 100`}, ranked ${rank} of ${cards.length} properties, from ${used.length} modules with data.`];
  if (strong.length) lines.push(`Good in ${strong.length}: ${strong.join(', ')}.`);
  if (okay.length) lines.push(`Okay but below target in ${okay.length}: ${okay.join(', ')}.`);
  if (weak.length) lines.push(`Needs attention in ${weak.length}: ${weak.join(', ')}.`);
  if (unused.length) lines.push(`Not using: ${unused.join(', ')}. These are left out of the score.`);
  return lines;
}
export function propertyTable(c: ReportCard, values: Values): DrillTable {
  return {
    columns: ['Module', 'Score %', 'Numerator', 'Denominator'],
    rows: MODULE_SCORES.map(m => [m.module, c.scores[m.key], (values[c.id]?.[`${m.key}_num`] ?? null) as number | null, (values[c.id]?.[`${m.key}_den`] ?? null) as number | null]),
  };
}

/** Web PropertyComparison openModule: every property ranked on one module, best first. */
export function moduleRows(cards: ReportCard[], key: string): ReportCard[] {
  return [...cards].filter(c => c.scores[key] !== null).sort((a, b) => (b.scores[key] ?? 0) - (a.scores[key] ?? 0));
}
export function moduleAnalysis(m: { key: string; module: string }, rows: ReportCard[], properties: { id: string; name: string }[]): string[] {
  if (!rows.length) return ['No property has data for this module in the period.'];
  const vals = rows.map(c => c.scores[m.key] ?? 0);
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const good = rows.filter(c => statusOf(c.scores[m.key]) === 'good');
  const weak = rows.filter(c => statusOf(c.scores[m.key]) === 'attention');
  const lines = [`${rows.length} of ${properties.length} properties use ${m.module}. Average score ${n0.format(avg)}%, ranging from ${n0.format(vals[vals.length - 1])}% (${rows[rows.length - 1].name}) to ${n0.format(vals[0])}% (${rows[0].name}).`];
  lines.push(`${good.length} ${good.length === 1 ? 'is' : 'are'} at or above the ${GOOD_AT}% target${good.length ? `: ${good.map(c => c.name).join(', ')}` : ''}.`);
  if (weak.length) lines.push(`${weak.length} need${weak.length === 1 ? 's' : ''} attention: ${weak.map(c => `${c.name} (${n0.format(c.scores[m.key] ?? 0)}%)`).join(', ')}.`);
  lines.push(`The gap between the highest and the lowest property is ${n0.format(vals[0] - vals[vals.length - 1])} points.`);
  const notUsing = properties.filter(p => !rows.some(c => c.id === p.id)).map(p => p.name);
  if (notUsing.length) lines.push(`Not using it: ${notUsing.join(', ')}.`);
  return lines;
}
export function moduleTable(rows: ReportCard[], key: string, values: Values): DrillTable {
  return {
    columns: ['Property', 'Score %', 'Numerator', 'Denominator'],
    rows: rows.map(c => [c.name, c.scores[key], (values[c.id]?.[`${key}_num`] ?? null) as number | null, (values[c.id]?.[`${key}_den`] ?? null) as number | null]),
  };
}

/** Web "Module by module": one plain sentence per module in use. */
export function moduleSentence(cards: ReportCard[], m: { key: string; module: string; question: string }): string | null {
  const have = cards.filter(c => c.scores[m.key] !== null);
  if (!have.length) return null;
  const top = [...have].sort((a, b) => (b.scores[m.key] ?? 0) - (a.scores[m.key] ?? 0))[0];
  const low = [...have].sort((a, b) => (a.scores[m.key] ?? 0) - (b.scores[m.key] ?? 0))[0];
  const goodCount = have.filter(c => statusOf(c.scores[m.key]) === 'good').length;
  const attentionCount = have.filter(c => statusOf(c.scores[m.key]) === 'attention').length;
  const total = have.length;
  if (goodCount === total) return `all ${total} properties are doing well.`;
  let s = `best is ${top.name} at ${n0.format(top.scores[m.key] ?? 0)}%`;
  if (attentionCount > 0) {
    s += `, while ${attentionCount === 1 ? low.name : `${attentionCount} properties`} need${attentionCount === 1 ? 's' : ''} attention`;
    s += attentionCount > 1 ? `, lowest ${low.name} at ${n0.format(low.scores[m.key] ?? 0)}%` : ` at ${n0.format(low.scores[m.key] ?? 0)}%`;
  } else {
    s += `; ${goodCount} of ${total} are good and the rest are okay`;
  }
  return `${s}.`;
}

/** Web UsageAcrossProperties: per module, how many properties have at least one entry, and the total entries. */
export function usageRows(properties: { id: string }[], values: Values) {
  return USAGE_MODULES.map(m => {
    const per = properties.map(p => Number(values[p.id]?.[m.key] ?? 0));
    return { m, using: per.filter(x => x > 0).length, total: per.reduce((a, x) => a + x, 0) };
  });
}
export function usageModuleRanking(properties: { id: string; name: string }[], values: Values, key: string): Count[] {
  return properties.map(p => ({ name: p.name, count: Number(values[p.id]?.[key] ?? 0) })).sort((a, b) => b.count - a.count);
}

/** Why a section is not shown ("Not set up for this property" / "Could not load"). */
export function reasonOf(sec: { available: boolean } | { reason: string }): string {
  return 'reason' in sec ? sec.reason : '';
}
