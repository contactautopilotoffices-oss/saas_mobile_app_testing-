/**
 * PDF version of the Property Overview report (web PropertyOverviewReport "download pdf",
 * which snapshots the page with html2canvas). Here the same content is laid out as HTML for
 * react-native-html-to-pdf (services/reportsService shareHtmlAsPdf): banner, headline tiles,
 * scorecard, for the portfolio the module usage and report card, then every module with its
 * figures and charts drawn as plain HTML bars. Figures come from the same API response and
 * the same helpers as the screen.
 */
import { escapeHtml as e, type PropertyOverviewReport } from '@/services/reportsService';
import {
  ACTIVITY_COLUMNS, BAND_LEGEND, C, GOOD_AT, MODULE_SCORES, S, STATUS, USAGE_MODULES, WEEKDAYS, band, buildReportCards,
  buildScorecard, fmtDay, fmtHours, fmtMetric, fmtPct, fmtRange, inr, moduleSentence, n0, n1, rateOf, rateParts, share,
  reasonOf, statusOf, titleCase, usageRows, type Count,
} from '@/components/reports/propertyOverviewLogic';

const CSS = `
  * { box-sizing: border-box; }
  body { font-family: Helvetica, Arial, sans-serif; color: #1A2332; margin: 0; padding: 22px 26px; font-size: 10px; }
  .banner { background: #1E293B; color: #fff; border-radius: 10px; padding: 14px 16px; display: flex; justify-content: space-between; margin-bottom: 12px; }
  .banner h1 { margin: 0; font-size: 18px; color: #fff; }
  .banner .s { color: #CBD5E1; font-size: 9px; margin-top: 2px; }
  .banner .r { text-align: right; }
  .banner .k { color: #CBD5E1; font-size: 8px; font-weight: bold; letter-spacing: .6px; }
  .tiles { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
  .tile { width: 24%; border: 1px solid #E2E8F0; border-radius: 8px; padding: 7px 9px; }
  .tile .v { font-size: 14px; font-weight: bold; }
  .tile .p, .muted { color: #64748B; font-size: 8px; }
  .tile .l { color: #64748B; font-size: 9px; }
  .card { border: 1px solid #E2E8F0; border-radius: 10px; padding: 12px 14px; margin-bottom: 10px; page-break-inside: avoid; }
  .card h2 { font-size: 12px; margin: 0 0 8px; }
  .sec { font-size: 8px; font-weight: bold; color: #64748B; letter-spacing: .6px; text-transform: uppercase; margin: 10px 0 2px; }
  .note { font-size: 8px; color: #64748B; margin-bottom: 5px; }
  .stats { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-bottom: 6px; }
  .stat .v { font-size: 13px; font-weight: bold; }
  .stat .l { font-size: 8px; color: #64748B; }
  .row { display: flex; align-items: center; gap: 6px; margin-bottom: 3px; }
  .row .n { width: 120px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .row .t { flex: 1; height: 8px; background: #F1F5F9; border-radius: 4px; overflow: hidden; display: flex; position: relative; }
  .row .t span { display: block; height: 100%; }
  .row .x { min-width: 70px; text-align: right; font-weight: bold; }
  .target { position: absolute; top: 0; bottom: 0; left: ${GOOD_AT}%; border-left: 1px dashed #475569; }
  .mix { display: flex; height: 9px; border-radius: 5px; overflow: hidden; background: #F1F5F9; margin: 3px 0 4px; }
  .mix span { display: block; height: 100%; }
  .legend { display: flex; flex-wrap: wrap; gap: 3px 12px; font-size: 8px; color: #475569; }
  .sw { display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-right: 3px; vertical-align: middle; }
  .cols { display: flex; align-items: flex-end; height: 70px; gap: 1px; border-bottom: 1px solid #E2E8F0; }
  .cols div { flex: 1; display: flex; flex-direction: column-reverse; height: 100%; }
  .cols span { display: block; width: 100%; }
  .axis { display: flex; justify-content: space-between; font-size: 7px; color: #94A3B8; margin-top: 2px; }
  .hm { border-collapse: collapse; }
  .hm td { width: 12px; height: 10px; padding: 0; border: 1px solid #fff; }
  .hm th { font-size: 7px; color: #64748B; font-weight: normal; padding: 0 3px 0 0; text-align: left; }
  table.g { width: 100%; border-collapse: collapse; font-size: 8px; }
  table.g th { text-align: left; color: #475569; border-bottom: 1px solid #E2E8F0; padding: 3px; }
  table.g td { padding: 3px; border-bottom: 1px solid #F1F5F9; }
  .pill { display: inline-block; border-radius: 8px; padding: 1px 5px; font-weight: bold; }
  .grid2 { display: flex; gap: 12px; } .grid2 > div { flex: 1; min-width: 0; }
  .unavail { color: #94A3B8; font-style: italic; }
  .foot { font-size: 8px; color: #94A3B8; margin-top: 8px; }
`;

const toneColor = (v: number | null) => { const b = band(v); return b === 'good' ? '#047857' : b === 'warn' ? '#B45309' : b === 'bad' ? '#B91C1C' : '#1A2332'; };
const bandFill = (v: number | null) => { const b = band(v); return b === 'good' ? S.good : b === 'warn' ? S.warn : S.bad; };

function stats(items: { label: string; value: string; parts?: string; color?: string }[]) {
  return `<div class="stats">${items.map(i => `<div class="stat"><div class="v" style="color:${i.color || '#1A2332'}">${e(i.value)}</div>${i.parts ? `<div class="muted">${e(i.parts)}</div>` : ''}<div class="l">${e(i.label)}</div></div>`).join('')}</div>`;
}
function head(title: string, note?: string) {
  return `<div class="sec">${e(title)}</div>${note ? `<div class="note">${e(note)}</div>` : ''}`;
}
function ranking(title: string, note: string, rows: Count[], color: string = C.blue, fmt: (v: number) => string = v => n0.format(v)) {
  const max = Math.max(1, ...rows.map(r => r.count));
  const body = rows.length ? rows.map(r => `<div class="row"><div class="n">${e(titleCase(r.name))}</div><div class="t"><span style="width:${(r.count / max) * 100}%;background:${color}"></span></div><div class="x">${e(fmt(r.count))}</div></div>`).join('') : '<div class="unavail">nothing in this range</div>';
  return head(title, note) + body;
}
function mix(title: string, note: string, parts: { name: string; value: number; color: string }[], total?: number) {
  const sum = total ?? parts.reduce((s, p) => s + p.value, 0);
  if (sum <= 0) return head(title, note) + '<div class="unavail">nothing in this range</div>';
  return head(title, note)
    + `<div class="mix">${parts.filter(p => p.value > 0).map(p => `<span style="width:${(p.value / sum) * 100}%;background:${p.color}"></span>`).join('')}</div>`
    + `<div class="legend">${parts.map(p => `<span><span class="sw" style="background:${p.color}"></span>${e(titleCase(p.name))} <b>${n0.format(p.value)}</b> (${share(p.value, sum)}%)</span>`).join('')}</div>`;
}
function columns<T extends { date: string }>(title: string, note: string, data: T[], series: { key: keyof T & string; name: string; color: string }[], stacked = false) {
  const has = data.some(d => series.some(s => Number(d[s.key]) > 0));
  if (!data.length || !has) return head(title, note) + '<div class="unavail">nothing in this range</div>';
  const max = Math.max(1, ...data.map(d => stacked ? series.reduce((a, s) => a + (Number(d[s.key]) || 0), 0) : Math.max(...series.map(s => Number(d[s.key]) || 0))));
  const cols = data.map(d => {
    if (stacked) return `<div>${series.map(s => `<span style="height:${((Number(d[s.key]) || 0) / max) * 100}%;background:${s.color}"></span>`).join('')}</div>`;
    return `<div style="flex-direction:row;align-items:flex-end">${series.map(s => `<span style="flex:1;width:auto;height:${((Number(d[s.key]) || 0) / max) * 100}%;background:${s.color}"></span>`).join('')}</div>`;
  }).join('');
  const totals = series.map(s => `<span><span class="sw" style="background:${s.color}"></span>${e(s.name)} ${n1.format(data.reduce((a, d) => a + (Number(d[s.key]) || 0), 0))}</span>`).join('');
  return head(title, note) + `<div class="cols">${cols}</div><div class="axis"><span>${e(fmtDay(data[0].date))}</span><span>max ${n1.format(max)}</span><span>${e(fmtDay(data[data.length - 1].date))}</span></div><div class="legend">${totals}</div>`;
}
function heatmap(grid: number[][]) {
  const max = Math.max(0, ...grid.flat());
  if (max === 0) return head('When requests come in (weekday by hour)') + '<div class="unavail">nothing in this range</div>';
  const hours = `<tr><th></th>${Array.from({ length: 24 }, (_, h) => `<th>${h % 3 === 0 ? h : ''}</th>`).join('')}</tr>`;
  const rows = grid.map((row, wd) => `<tr><th>${WEEKDAYS[wd]}</th>${row.map(v => `<td style="background:${v === 0 ? '#F1F5F9' : `rgba(37,99,235,${(0.18 + 0.82 * (v / max)).toFixed(2)})`}"></td>`).join('')}</tr>`).join('');
  return head('When requests come in (weekday by hour)', `Tickets created per weekday and hour (IST). Darker = more (max ${max}).`) + `<table class="hm">${hours}${rows}</table>`;
}
function pill(v: number | null, suffix = '%') {
  const s = STATUS[statusOf(v)];
  return `<span class="pill" style="background:${s.bg};color:${s.fg}">${v === null ? '–' : `${n0.format(v)}${suffix}`}</span>`;
}
function card(title: string, section: { available: boolean; truncated?: boolean; reason?: string }, body: () => string) {
  return `<div class="card"><h2>${e(title)}${section.available && section.truncated ? ' <span class="pill" style="background:#FFFBEB;color:#B45309">partial</span>' : ''}</h2>${section.available ? body() : `<div class="unavail">${e(section.reason || '')}</div>`}</div>`;
}

export function propertyOverviewHtml(r: PropertyOverviewReport): string {
  const s = r.sections;
  const parts: string[] = [];

  parts.push(`<div class="banner"><div><h1>${e(r.property.name)}</h1><div class="s">${e(r.scope === 'organization'
    ? `All properties · cumulative across ${r.properties.length} ${r.properties.length === 1 ? 'property' : 'properties'}`
    : [r.property.code, r.property.city, r.property.address].filter(Boolean).join(' · '))}</div></div>
    <div class="r"><div class="k">${r.scope === 'organization' ? 'PORTFOLIO REPORT' : 'PROPERTY REPORT'}</div><div style="font-size:12px;font-weight:bold">${e(fmtRange(r.range.from, r.range.to))}</div>
    <div class="s">${r.range.days} days · generated ${e(new Date(r.generated_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))}</div></div></div>`);

  const tiles = [
    { label: 'requests raised', value: s.tickets.available ? n0.format(s.tickets.total) : 'no data' },
    { label: 'open requests now', value: s.tickets.available ? n0.format(s.tickets.open_now) : 'no data' },
    { label: 'checklist completion', value: s.sop.available ? fmtPct(rateOf(s.sop.completed, s.sop.scheduled)) : 'no data', sub: s.sop.available ? rateParts(s.sop.completed, s.sop.scheduled) : '' },
    { label: 'ppm compliance', value: s.ppm.available ? fmtPct(rateOf(s.ppm.done, s.ppm.total)) : 'no data', sub: s.ppm.available ? rateParts(s.ppm.done, s.ppm.total) : '' },
    { label: `electricity ${s.electricity.available ? s.electricity.unit_label : ''}`.trim(), value: s.electricity.available ? n0.format(s.electricity.units) : 'no data' },
    { label: 'diesel litres', value: s.diesel.available ? n0.format(s.diesel.litres) : 'no data' },
    { label: 'visitors', value: s.visitors.available ? n0.format(s.visitors.total) : 'no data' },
    { label: 'petty cash paid', value: s.petty_cash.available ? inr.format(s.petty_cash.paid_amount) : 'no data' },
  ];
  parts.push(`<div class="tiles">${tiles.map(t => `<div class="tile"><div class="v">${e(t.value)}</div>${'sub' in t && t.sub ? `<div class="p">${e(t.sub)}</div>` : ''}<div class="l">${e(t.label)}</div></div>`).join('')}</div>`);

  const legend = `<div class="legend">${BAND_LEGEND.map(b => `<span><span class="sw" style="background:${b.color}"></span>${e(b.label)}</span>`).join('')}</div>`;
  const score = buildScorecard(r);
  parts.push(`<div class="card"><h2>Operational health scorecard</h2><div class="note">Every rate for the period against one target of ${GOOD_AT}%. Each row shows the two numbers it was worked out from. The dashed line is the target.</div>${legend}<div style="height:6px"></div>
    ${score.length ? score.map(x => `<div class="row"><div class="n">${e(x.name)}</div><div class="t"><span style="width:${x.value}%;background:${bandFill(x.value)}"></span><i class="target"></i></div><div class="x" style="min-width:150px">${n1.format(x.value)}% <span class="muted">${n0.format(x.num)} of ${n0.format(x.den)} ${e(x.unit)}</span></div></div>`).join('') : '<div class="unavail">no rate-based measures available</div>'}</div>`);

  if (r.comparative && r.properties.length > 1) {
    const values = r.comparative.values;
    const N = r.properties.length;
    const usage = usageRows(r.properties, values);
    parts.push(`<div class="card"><h2>Which modules the properties are using</h2><div class="note">A property counts as using a module when it has at least one entry in the period (${r.range.days} days). The bar is properties using it ÷ ${N} properties.</div>
      ${usage.map(u => { const p = Math.round((u.using / Math.max(1, N)) * 100); return `<div class="row"><div class="n">${e(u.m.label)}</div><div class="t"><span style="width:${p}%;background:${bandFill(p)}"></span></div><div class="x" style="min-width:150px">${u.using} of ${N} <span class="muted">· ${n0.format(u.total)} ${e(u.m.entry)}</span></div></div>`; }).join('')}</div>`);

    const cards = buildReportCards(r.properties, values);
    const inUse = MODULE_SCORES.filter(m => cards.some(x => x.scores[m.key] !== null));
    const best = cards.filter(x => x.overall !== null).slice(0, 3);
    parts.push(`<div class="card"><h2>How each property is doing</h2>
      <div class="note">Each module gets a score out of 100 for every property; the overall score is the average of the modules that property uses. Good is ${GOOD_AT} or more, Okay is 70 to ${GOOD_AT - 1}, Needs attention is below 70.</div>
      <div class="sec">Doing best</div>${best.length ? best.map((x, i) => `<div>${i + 1}. <b>${e(x.name)}</b> · ${x.overall} / 100 · good in ${x.good} of ${x.scored} modules</div>`).join('') : '<div class="unavail">No property has enough data yet.</div>'}
      <div class="sec">Module by module</div>${inUse.length ? inUse.map(m => `<div style="margin-bottom:2px"><b>${e(m.module)}</b> <span class="muted">(${e(m.question)})</span>: ${e(moduleSentence(cards, m) || '')}</div>`).join('') : '<div class="unavail">No module has data for more than one property yet.</div>'}
      <div class="sec">Report card</div>
      <table class="g"><tr><th>Property</th><th>Overall</th>${inUse.map(m => `<th>${e(m.module)}</th>`).join('')}</tr>
      ${cards.map(x => `<tr><td>${e(x.name)}</td><td>${pill(x.overall, ' / 100')}</td>${inUse.map(m => `<td>${pill(x.scores[m.key])}</td>`).join('')}</tr>`).join('')}</table>
      <div class="sec">Activity in the period</div>
      <table class="g"><tr><th>Property</th>${ACTIVITY_COLUMNS.map(a => `<th>${e(a.label)}</th>`).join('')}</tr>
      ${cards.map(x => `<tr><td>${e(x.name)}</td>${ACTIVITY_COLUMNS.map(a => `<td>${e(fmtMetric(values[x.id]?.[a.key] ?? null, a.unit))}</td>`).join('')}</tr>`).join('')}</table>
      <div class="sec">Entries per module</div>
      <table class="g"><tr><th>Property</th>${USAGE_MODULES.map(m => `<th>${e(m.label)}</th>`).join('')}</tr>
      ${r.properties.map(p => `<tr><td>${e(p.name)}</td>${USAGE_MODULES.map(m => { const v = Number(values[p.id]?.[m.key] ?? 0); return `<td>${v > 0 ? n0.format(v) : '–'}</td>`; }).join('')}</tr>`).join('')}</table>
    </div>`);
  }

  const t = s.tickets;
  parts.push(card('Requests & tickets', t, () => t.available ? stats([
    { label: 'raised', value: n0.format(t.total) },
    { label: 'closed', value: n0.format(t.closed), color: '#047857' },
    { label: 'still open', value: n0.format(t.open), color: t.open > 0 ? '#B45309' : undefined },
    { label: 'pending validation', value: n0.format(t.pending_validation) },
    { label: 'closure rate', value: fmtPct(rateOf(t.closed, t.total)), parts: rateParts(t.closed, t.total), color: toneColor(rateOf(t.closed, t.total)) },
    { label: 'avg time to close', value: fmtHours(t.avg_resolution_hours) },
    { label: 'sla breached', value: n0.format(t.sla_breached), color: t.sla_breached > 0 ? '#B91C1C' : '#047857' },
    { label: 'internal', value: n0.format(t.internal) },
    { label: 'open now (all time)', value: n0.format(t.open_now) },
  ]) + columns('Raised vs closed per day', 'Blue = tickets created that day. Amber = tickets resolved that day.', t.daily, [{ key: 'raised', name: 'Raised', color: C.blue }, { key: 'closed', name: 'Closed', color: C.amber }])
    + `<div class="grid2"><div>${ranking('How long requests take to close', 'Closed tickets, by hours from created to resolved', t.resolution_buckets, C.cyan)}</div><div>${ranking('By category', 'Tickets raised in the period, per category', t.by_category)}</div></div>`
    + `<div class="grid2"><div>${ranking(r.scope === 'organization' ? 'By property' : 'By floor', 'Tickets raised in the period', t.by_floor, C.violet)}</div><div>`
    + mix('Priority mix', 'Tickets raised, split by priority', ['urgent', 'high', 'medium', 'low'].map((p, i) => ({ name: p, value: t.by_priority.find(x => x.name === p)?.count || 0, color: [C.red, C.amber, C.blue, C.cyan][i] })), t.total)
    + mix('Status mix', 'Tickets raised, split by current status', t.by_status.slice(0, 6).map((x, i) => ({ name: x.name.replace(/_/g, ' '), value: x.count, color: [C.blue, C.amber, C.cyan, C.violet, C.magenta, C.red][i] })), t.total)
    + `</div></div>` + heatmap(t.heatmap) : ''));

  const util: string[] = [];
  const el = s.electricity, di = s.diesel, wa = s.water;
  util.push(`<div class="sec" style="color:#1A2332">Electricity</div>` + (el.available ? stats([
    { label: el.unit_label, value: n0.format(el.units) }, { label: 'cost', value: inr.format(el.cost) },
    { label: 'days logged', value: `${el.days_logged}/${el.days_in_range}`, color: toneColor(rateOf(el.days_logged, el.days_in_range)) },
  ]) + columns('Units per day (main meters)', 'A zero day means no reading was entered.', el.daily, [{ key: 'units', name: 'Units', color: C.blue }])
    + ranking('By main meter', 'Units per main meter', el.by_meter.map(m => ({ name: m.name, count: m.units }))) : `<div class="unavail">${e(reasonOf(el))}</div>`));
  util.push(`<div class="sec" style="color:#1A2332">Diesel</div>` + (di.available ? stats([
    { label: 'litres', value: n0.format(di.litres) }, { label: 'cost', value: inr.format(di.cost) },
    { label: 'days logged', value: `${di.days_logged}/${di.days_in_range}`, color: toneColor(rateOf(di.days_logged, di.days_in_range)) },
  ]) + columns('Litres per day', 'A zero day means no reading was entered.', di.daily, [{ key: 'litres', name: 'Litres', color: C.amber }])
    + ranking('By generator', 'Litres per generator', di.by_generator.map(g => ({ name: g.name, count: g.litres })), C.amber) : `<div class="unavail">${e(reasonOf(di))}</div>`));
  util.push(`<div class="sec" style="color:#1A2332">Water</div>` + (wa.available ? stats([
    { label: 'quantity', value: n0.format(wa.quantity) }, { label: 'cost', value: inr.format(wa.cost) },
    { label: 'days logged', value: `${wa.days_logged}/${wa.days_in_range}`, color: toneColor(rateOf(wa.days_logged, wa.days_in_range)) },
  ]) + columns('Quantity per day', 'Water quantity summed per reading date', wa.daily, [{ key: 'quantity', name: 'Quantity', color: C.cyan }])
    + ranking('By source', 'Quantity per water source', wa.by_source.map(x => ({ name: x.name, count: x.quantity })), C.cyan) : `<div class="unavail">${e(reasonOf(wa))}</div>`));
  if (el.available || di.available || wa.available) {
    util.push(mix('Utility spend split', 'Electricity cost + diesel cost + water cost for the period = 100%', [
      { name: 'Electricity', value: el.available ? el.cost : 0, color: C.blue },
      { name: 'Diesel', value: di.available ? di.cost : 0, color: C.amber },
      { name: 'Water', value: wa.available ? wa.cost : 0, color: C.cyan },
    ]));
  }
  parts.push(`<div class="card"><h2>Utilities</h2>${util.join('')}</div>`);

  const sop = s.sop;
  parts.push(card('SOP checklists', sop, () => sop.available ? stats([
    { label: 'completion', value: fmtPct(rateOf(sop.completed, sop.scheduled)), parts: rateParts(sop.completed, sop.scheduled), color: toneColor(rateOf(sop.completed, sop.scheduled)) },
    { label: 'scheduled', value: n0.format(sop.scheduled) }, { label: 'completed', value: n0.format(sop.completed), color: '#047857' },
    { label: 'completed late', value: n0.format(sop.late) }, { label: 'missed', value: n0.format(sop.missed), color: sop.missed > 0 ? '#B91C1C' : undefined },
    { label: 'active templates', value: n0.format(sop.templates) },
  ]) + columns('Checklist outcomes per day', 'Checklists due each day: on time, late, missed, pending', sop.daily, [
    { key: 'on_time', name: 'On time', color: C.blue }, { key: 'late', name: 'Late', color: C.amber },
    { key: 'missed', name: 'Missed', color: C.red }, { key: 'pending', name: 'Pending', color: S.neutral },
  ], true) : ''));

  const ppm = s.ppm;
  parts.push(card('Planned maintenance (PPM)', ppm, () => ppm.available ? stats([
    { label: 'compliance', value: fmtPct(rateOf(ppm.done, ppm.total)), parts: rateParts(ppm.done, ppm.total), color: toneColor(rateOf(ppm.done, ppm.total)) },
    { label: 'overdue now', value: n0.format(ppm.overdue_now), color: ppm.overdue_now > 0 ? '#B91C1C' : '#047857' },
  ]) + mix('Planned work by status', 'Maintenance jobs planned in the period, by status', [
    { name: 'Done', value: ppm.done, color: C.blue }, { name: 'Pending', value: ppm.pending, color: C.amber },
    { name: 'Postponed', value: ppm.postponed, color: C.violet }, { name: 'Skipped', value: ppm.skipped, color: S.neutral },
  ], ppm.total) + head('By system', 'Jobs planned per system: done (blue) vs still open (amber)')
    + (ppm.by_system.length ? (() => { const max = Math.max(1, ...ppm.by_system.map(x => x.total)); return ppm.by_system.map(x => `<div class="row"><div class="n">${e(x.name)}</div><div class="t"><span style="width:${(x.done / max) * 100}%;background:${C.blue}"></span><span style="width:${((x.total - x.done) / max) * 100}%;background:${C.amber}"></span></div><div class="x">${x.done}/${x.total}</div></div>`).join(''); })() : '<div class="unavail">nothing in this range</div>') : ''));

  const v = s.visitors;
  parts.push(card('Visitors', v, () => v.available ? stats([
    { label: 'visitors', value: n0.format(v.total) }, { label: 'per day', value: n1.format(v.per_day) },
    { label: 'checked out', value: n0.format(v.checked_out), color: '#047857' }, { label: 'not checked out', value: n0.format(v.checked_in), color: v.checked_in > 0 ? '#B45309' : undefined },
  ]) + columns('Visitors per day', 'Visitor check-ins per day', v.daily, [{ key: 'visitors', name: 'Visitors', color: C.violet }])
    + ranking('By weekday', 'Check-ins per weekday across the period', [1, 2, 3, 4, 5, 6, 0].map(i => ({ name: WEEKDAYS[i], count: v.by_weekday[i] })), C.violet) : ''));

  const mr = s.meeting_rooms;
  parts.push(card('Meeting rooms', mr, () => mr.available ? stats([
    { label: 'bookings', value: n0.format(mr.bookings) }, { label: 'hours booked', value: n1.format(mr.hours_booked) },
    { label: 'confirmed', value: n0.format(mr.confirmed), color: '#047857' }, { label: 'cancelled', value: n0.format(mr.cancelled) },
  ]) + columns('Hours booked per day', 'Confirmed bookings only', mr.daily, [{ key: 'hours', name: 'Hours', color: C.magenta }])
    + ranking('By room', 'Confirmed hours per room', mr.by_room.map(x => ({ name: x.name, count: x.hours })), C.magenta, x => `${n1.format(x)} h`) : ''));

  const st = s.stock;
  parts.push(card('Stock & consumables', st, () => st.available ? stats([
    { label: 'items tracked', value: n0.format(st.items) }, { label: 'below threshold', value: n0.format(st.low_stock), color: st.low_stock > 0 ? '#B45309' : '#047857' },
    { label: 'added', value: n0.format(st.added) }, { label: 'consumed', value: n0.format(st.removed) },
  ]) + columns('Added vs consumed per day', 'Stock added vs stock removed, per day', st.daily, [{ key: 'added', name: 'Added', color: C.blue }, { key: 'removed', name: 'Consumed', color: C.amber }])
    + head('Low stock items', 'Current quantity against the item minimum (10 when none is set)')
    + (st.low_stock_items.length ? st.low_stock_items.map(i => `<div class="row"><div class="n">${e(i.name)}</div><div class="t"><span style="width:${Math.min(100, (i.quantity / Math.max(1, i.min)) * 100)}%;background:${S.bad}"></span></div><div class="x" style="color:#B91C1C">${i.quantity} / min ${i.min}</div></div>`).join('') : '<div class="unavail">every item is above its minimum</div>') : ''));

  const as = s.assets;
  parts.push(card('Assets', as, () => as.available ? stats([
    { label: 'registered', value: n0.format(as.total) }, { label: 'purchase value', value: inr.format(as.purchase_value) },
    { label: 'warranty ends in 90d', value: n0.format(as.warranty_expiring_90d) }, { label: 'events in range', value: n0.format(as.events_in_range) },
  ]) + mix('Status mix', 'All registered assets, split by status', [
    { name: 'Active', value: as.active, color: C.blue }, { name: 'Under repair', value: as.under_repair, color: C.amber }, { name: 'Inactive / disposed', value: as.inactive, color: S.neutral },
  ], as.total) + ranking('By category', 'Registered assets per category', as.by_category) : ''));

  const amc = s.amc;
  parts.push(card('AMC contracts', amc, () => amc.available ? stats([
    { label: 'contracts', value: n0.format(amc.total) }, { label: 'contract value', value: inr.format(amc.total_value) },
  ]) + mix('Contract status', 'All contracts by end date', [
    { name: 'Active', value: Math.max(0, amc.active - amc.expiring_60d), color: C.blue }, { name: 'Expiring in 60d', value: amc.expiring_60d, color: C.amber }, { name: 'Expired', value: amc.expired, color: C.red },
  ], amc.total) + (amc.expiring_list.length ? head('Expiring soon') + amc.expiring_list.map(x => `<div>${e(x.system)} · ${e(x.vendor)} — <b>${e(fmtDay(x.ends))}</b></div>`).join('') : '') : ''));

  const pc = s.petty_cash;
  parts.push(card('Petty cash', pc, () => pc.available ? stats([
    { label: 'requests', value: n0.format(pc.requests) }, { label: 'awaiting approval', value: n0.format(pc.pending_approval), color: pc.pending_approval > 0 ? '#B45309' : undefined },
  ]) + ranking('Requested to paid', 'Sum of amounts on requests created in the period', [
    { name: 'Requested', count: pc.requested_amount }, { name: 'Approved', count: pc.approved_amount }, { name: 'Paid', count: pc.paid_amount },
  ], C.blue, x => inr.format(x)) + mix('By status', 'Requests created in the period, by status', pc.by_status.slice(0, 6).map((x, i) => ({ name: x.name, value: x.count, color: [C.blue, C.cyan, C.amber, C.violet, C.red, C.magenta][i] })), pc.requests) : ''));

  const pr = s.procurement;
  parts.push(card('Procurement (material requests)', pr, () => pr.available ? stats([
    { label: 'requests', value: n0.format(pr.requests) }, { label: 'value', value: inr.format(pr.total_amount) },
  ]) + ranking('Pending, approved, delivered', 'Material requests created in the period, by status', [
    { name: 'Pending', count: pr.pending }, { name: 'Approved / ordered', count: pr.approved }, { name: 'Delivered', count: pr.delivered }, { name: 'Rejected', count: pr.rejected },
  ], C.cyan) : ''));

  const g = s.guest_requests;
  parts.push(card('Guest requests (QR)', g, () => g.available ? stats([
    { label: 'received', value: n0.format(g.total) }, { label: 'pending', value: n0.format(g.pending), color: g.pending > 0 ? '#B45309' : undefined },
  ]) + mix('Status', 'Guest QR requests received in the period', [
    { name: 'Resolved', value: g.resolved, color: C.blue }, { name: 'In progress', value: g.in_progress, color: C.cyan }, { name: 'Pending', value: g.pending, color: C.amber },
  ], g.total) + ranking('By category', 'Guest requests received, per category', g.by_category) : ''));

  const tk = s.tasks;
  parts.push(card('Task manager (property team)', tk, () => tk.available ? stats([
    { label: 'tasks assigned', value: n0.format(tk.total) },
    { label: 'completion', value: fmtPct(rateOf(tk.completed, tk.total)), parts: rateParts(tk.completed, tk.total), color: toneColor(rateOf(tk.completed, tk.total)) },
  ]) + mix('Status', 'Tasks assigned to the property team in the period', [
    { name: 'Completed', value: tk.completed, color: C.blue }, { name: 'In progress', value: tk.in_progress, color: C.cyan }, { name: 'Pending', value: tk.pending, color: C.amber },
  ], tk.total) : ''));

  const rq = s.requisitions;
  parts.push(card('Monthly requisitions', rq, () => rq.available ? stats([
    { label: 'months in range', value: n0.format(rq.months_in_range) },
    { label: 'submitted', value: n0.format(rq.submitted), color: rq.submitted >= rq.months_in_range ? '#047857' : '#B45309' },
  ]) + mix('Submission state', 'Months in the period: acknowledged, uploaded, or missing', [
    { name: 'Acknowledged', value: rq.acknowledged, color: C.blue },
    { name: 'Uploaded', value: Math.max(0, rq.submitted - rq.acknowledged), color: C.cyan },
    { name: 'Missing', value: rq.missing_months.length, color: C.red },
  ], rq.months_in_range) + (rq.missing_months.length ? `<div class="note" style="margin-top:4px">Not submitted: ${e(rq.missing_months.join(', '))}</div>` : '') : ''));

  const ro = s.roster;
  parts.push(card('Staff roster', ro, () => ro.available ? stats([
    { label: 'shifts rostered', value: n0.format(ro.shifts) }, { label: 'staff rostered', value: n0.format(ro.staff_rostered) },
    { label: 'days covered', value: `${ro.days_covered} / ${ro.days_in_range}`, color: toneColor(rateOf(ro.days_covered, ro.days_in_range)) },
    { label: 'reliever shifts', value: n0.format(ro.reliever_shifts) },
  ]) + mix('Regular vs reliever shifts', 'Roster entries in the period', [
    { name: 'Regular', value: ro.shifts - ro.reliever_shifts, color: C.blue }, { name: 'Reliever', value: ro.reliever_shifts, color: C.amber },
  ], ro.shifts) : ''));

  const au = s.audit;
  parts.push(card('Statutory audit (current)', au, () => au.available ? stats([
    { label: 'compliance', value: fmtPct(rateOf(au.compliant, au.items - au.not_applicable)), parts: rateParts(au.compliant, au.items - au.not_applicable), color: toneColor(rateOf(au.compliant, au.items - au.not_applicable)) },
    { label: 'items', value: n0.format(au.items) },
  ]) + mix('Item status', 'All audit items, current state', [
    { name: 'Compliant', value: au.compliant, color: C.blue }, { name: 'Pending review', value: au.pending_review, color: C.amber },
    { name: 'Missing', value: au.missing, color: C.red }, { name: 'Not applicable', value: au.not_applicable, color: S.neutral },
  ], au.items) : ''));

  const tm = s.team;
  parts.push(card('Property team', tm, () => tm.available ? stats([{ label: 'active members', value: n0.format(tm.members) }])
    + ranking('By role', 'Active members, by role', tm.by_role, C.violet) : ''));

  parts.push(`<div class="foot">Range figures count records created or planned within the selected dates (IST). Assets, AMC, stock levels, audit and team show the current state. Modules shown as "not set up" have no data for this property.</div>`);

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><style>${CSS}</style></head><body>${parts.join('')}</body></html>`;
}

