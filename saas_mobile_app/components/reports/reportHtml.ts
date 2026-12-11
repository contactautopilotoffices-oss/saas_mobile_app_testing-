/**
 * HTML versions of the web reports, for react-native-html-to-pdf.
 *   ticketsReportHtml     web requests/page.tsx handleDirectDownloadPDF / handleDownloadSelectedPDF
 *                         (summary page with KPIs, floor + category breakdown, then one page per
 *                         ticket with details and before/after photos) and the snag report print view
 *   executiveSummaryHtml  web ExecutiveSummaryPanel "Download PDF"
 */
import type { SnagTicket } from '@/utils/api/mobileApi';
import { escapeHtml as e, formatReportDate, formatReportTime, type ExecutiveSummary } from '@/services/reportsService';
import { resolveStorageUrl } from '@/lib/storageUrl';

const BRAND = '#708F96';
// Header fill under white text: #708F96 is only ~3.5:1 with white; #4F6E75 is ~5.5:1.
const BRAND_FILL = '#4F6E75';
const GOLD = '#AA895F';

export interface PdfKpi { label: string; value: string | number; color: string }

const BASE_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Helvetica, Arial, sans-serif; color: #1e1e1e; margin: 0; padding: 0; }
  .page { padding: 28px 32px; page-break-after: always; }
  .page:last-child { page-break-after: auto; }
  h1 { font-size: 22px; color: ${BRAND}; margin: 0 0 6px; border-left: 4px solid ${GOLD}; padding-left: 10px; }
  .sub { font-size: 11px; color: #646464; margin-bottom: 18px; }
  .kpis { display: flex; gap: 10px; margin-bottom: 22px; }
  .kpi { flex: 1; border: 1px solid #f0f0f0; border-radius: 6px; padding: 10px; text-align: center; }
  .kpi .v { font-size: 20px; font-weight: bold; }
  .kpi .l { font-size: 8px; font-weight: bold; color: #969696; letter-spacing: .5px; margin-top: 4px; text-transform: uppercase; }
  .cols { display: flex; gap: 18px; }
  .col { flex: 1; }
  .sec { font-size: 10px; font-weight: bold; color: #505050; letter-spacing: .6px; margin: 0 0 8px; text-transform: uppercase; }
  .row { margin-bottom: 7px; font-size: 9px; }
  .row .top { display: flex; justify-content: space-between; margin-bottom: 2px; }
  .bar { height: 6px; background: #f0f0f0; border-radius: 3px; overflow: hidden; display: flex; }
  .bar span { display: block; height: 100%; }
  .thead { background: ${BRAND_FILL}; color: #fff; padding: 10px 14px; display: flex; justify-content: space-between; font-size: 11px; font-weight: bold; }
  .thead.open { background: ${GOLD}; }
  .title { font-size: 15px; margin: 14px 0; }
  .grid { display: flex; flex-wrap: wrap; background: #f9fafb; border-radius: 6px; padding: 10px 14px; margin-bottom: 14px; }
  .grid div { width: 50%; padding: 5px 0; }
  .grid .k { display: block; color: ${GOLD}; font-size: 8px; font-weight: bold; letter-spacing: .6px; text-transform: uppercase; }
  .grid .val { font-size: 11px; }
  .desc { font-size: 10px; color: #444; margin-bottom: 14px; white-space: pre-wrap; }
  .photos { display: flex; gap: 12px; }
  .photo { flex: 1; position: relative; height: 230px; border: 1px solid #e5e7eb; border-radius: 6px; overflow: hidden; background: #f3f4f6; }
  .photo img { width: 100%; height: 100%; object-fit: cover; }
  .photo .tag { position: absolute; top: 6px; left: 6px; background: rgba(0,0,0,.7); color: #fff; font-size: 9px; padding: 2px 8px; border-radius: 3px; }
  .photo .tag.after { background: #27AE60; }
  .photo .none { position: absolute; top: 0; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: center; color: #9ca3af; font-size: 11px; }
  .floor { font-size: 12px; font-weight: bold; color: ${BRAND}; text-transform: capitalize; margin: 0 0 8px; }
  .foot { font-size: 9px; color: #9ca3af; text-align: center; margin-top: 18px; }
  table { width: 100%; border-collapse: collapse; font-size: 9px; }
  th { background: #1e3a8a; color: #fff; text-align: left; padding: 6px; }
  td { padding: 6px; border-bottom: 1px solid #e2e8f0; color: #475569; }
  tr.total td { font-weight: bold; color: #1e3a8a; background: #f8fafc; border-top: 2px solid #1e3a8a; }
`;

function doc(body: string, extraCss = '') {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><style>${BASE_CSS}${extraCss}</style></head><body>${body}</body></html>`;
}

function kpiRow(kpis: PdfKpi[]) {
  return `<div class="kpis">${kpis.map(k => `<div class="kpi"><div class="v" style="color:${k.color}">${e(k.value)}</div><div class="l">${e(k.label)}</div></div>`).join('')}</div>`;
}

function floorBreakdown(tickets: SnagTicket[]) {
  const map: Record<string, number> = {};
  tickets.forEach(t => { const f = t.floorLabel || 'Unspecified'; map[f] = (map[f] || 0) + 1; });
  const rows = Object.entries(map).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
  const max = rows[0]?.count || 1;
  if (!rows.length) return '<div class="row">No floor data</div>';
  return rows.map(r => `
    <div class="row"><div class="top"><span style="text-transform:capitalize">${e(r.label)}</span><b>${r.count}</b></div>
    <div class="bar"><span style="width:${(r.count / max) * 100}%;background:${BRAND}"></span></div></div>`).join('');
}

function categoryBreakdown(tickets: SnagTicket[]) {
  const map: Record<string, { open: number; closed: number; total: number }> = {};
  tickets.forEach(t => {
    const c = t.category || 'Other';
    if (!map[c]) map[c] = { open: 0, closed: 0, total: 0 };
    map[c].total++;
    if (t.status === 'closed' || t.status === 'resolved') map[c].closed++; else map[c].open++;
  });
  const rows = Object.entries(map).map(([label, v]) => ({ label, ...v })).sort((a, b) => b.total - a.total);
  const max = rows[0]?.total || 1;
  if (!rows.length) return '<div class="row">No category data</div>';
  return rows.map(r => `
    <div class="row"><div class="top"><span>${e(r.label)}</span><span>${r.closed} closed · ${r.open} open &nbsp;<b>${r.total}</b></span></div>
    <div class="bar"><span style="width:${(r.closed / max) * 100}%;background:#34D399"></span><span style="width:${(r.open / max) * 100}%;background:#F87171"></span></div></div>`).join('');
}

function ticketPage(t: SnagTicket, photo: { before: string | null; after: string | null } | undefined) {
  const isOpen = t.status === 'open' || t.status === 'in_progress' || t.status === 'waitlist';
  const closed = t.status === 'closed' || t.status === 'resolved';
  const before = photo?.before ?? resolveStorageUrl(t.beforePhoto);
  const after = photo?.after ?? resolveStorageUrl(t.afterPhoto);
  const cell = (k: string, v: string) => `<div><span class="k">${k}</span><span class="val">${e(v)}</span></div>`;
  return `
  <div class="page">
    <div class="thead ${isOpen ? 'open' : ''}"><span>${e(t.ticketNumberDisplay)} | ${e(t.category || 'Other')}</span><span>${e(t.status.toUpperCase().replace(/_/g, ' '))}</span></div>
    <div class="title">${e(t.title || t.description?.slice(0, 120) || 'Untitled')}</div>
    <div class="grid">
      ${cell('Contact Person', t.spocName || '-')}${cell('Assigned To', t.assigneeName || '-')}
      ${cell('Floor', t.floorLabel || '-')}${cell('Location', t.location || '-')}
      ${cell('Reported Date', formatReportDate(t.reportedDate))}${cell('Closure Date', formatReportDate(t.closedDate))}
      ${cell('Reported Time', formatReportTime(t.reportedDate))}${cell('Closure Time', formatReportTime(t.closedDate))}
    </div>
    ${t.description && t.description !== t.title ? `<div class="desc">${e(t.description)}</div>` : ''}
    <div class="photos">
      <div class="photo">${before ? `<img src="${e(before)}"/>` : '<div class="none">No Photo</div>'}<span class="tag">BEFORE</span></div>
      <div class="photo">${after ? `<img src="${e(after)}"/>` : `<div class="none">${closed ? 'No Photo' : 'In Progress'}</div>`}<span class="tag after">AFTER</span></div>
    </div>
  </div>`;
}

export function ticketsReportHtml(opts: {
  title: string;
  subtitle: string;
  kpis: PdfKpi[];
  tickets: SnagTicket[];
  photos?: Record<string, { before: string | null; after: string | null }>;
  footer?: string;
}) {
  const summary = `
  <div class="page">
    <h1>${e(opts.title)}</h1>
    <div class="sub">${e(opts.subtitle)}</div>
    ${kpiRow(opts.kpis)}
    <div class="cols">
      <div class="col"><p class="sec">Tickets by floor</p>${floorBreakdown(opts.tickets)}</div>
      <div class="col"><p class="sec">Tickets by category</p>${categoryBreakdown(opts.tickets)}</div>
    </div>
    ${opts.footer ? `<div class="foot">${e(opts.footer)}</div>` : ''}
  </div>`;
  return doc(summary + opts.tickets.map(t => ticketPage(t, opts.photos?.[t.id])).join(''));
}

export function executiveSummaryHtml(data: ExecutiveSummary) {
  const r = data.range;
  const property = data.property?.name || '';
  const rateStr = `${r.period.rate.toFixed(1)}%`;
  const status = (rate: number, total = false) => rate >= 95
    ? '<b style="color:#16a34a">Excellent</b>'
    : (rate >= 80 || total)
      ? '<b style="color:#d97706">Needs Attention</b>'
      : '<b style="color:#dc2626">Critical</b>';
  const catBars = (title: string, cats: { name: string; count: number }[]) => {
    const top = cats.slice(0, 7);
    const max = top[0]?.count || 1;
    return `<div class="col"><p class="sec">${e(title)}</p>${top.length ? top.map(c => `
      <div class="row"><div class="top"><span>${e(c.name)}</span><b>${c.count}</b></div>
      <div class="bar"><span style="width:${(c.count / max) * 100}%;background:#3B82F6"></span></div></div>`).join('') : '<div class="row">No tickets</div>'}</div>`;
  };
  const monthMax = Math.max(1, ...r.months.map(m => m.total));
  const volume = r.months.map(m => `
    <div class="row"><div class="top"><span>${e(m.label)}</span><span>${m.closed} closed · ${m.open} open &nbsp;<b>${m.total}</b></span></div>
    <div class="bar"><span style="width:${(m.closed / monthMax) * 100}%;background:#22C55E"></span><span style="width:${(m.open / monthMax) * 100}%;background:#F97316"></span></div></div>`).join('');
  const closure = r.months.map(m => `
    <div class="row"><div class="top"><span>${e(m.label)}</span><b>${m.rate.toFixed(1)}%</b></div>
    <div class="bar"><span style="width:${Math.min(100, m.rate)}%;background:${m.rate >= 95 ? '#22C55E' : m.rate >= 80 ? '#EAB308' : '#EF4444'}"></span></div></div>`).join('');
  const floorRows = r.floorChart.labels.map((f, i) => {
    const total = r.floorChart.series.reduce((s, x) => s + (x.data[i] || 0), 0);
    return { f, i, total };
  });
  const floorMax = Math.max(1, ...floorRows.map(x => x.total));
  const floorHtml = floorRows.map(({ f, i, total }) => `
    <div class="row"><div class="top"><span>${e(f)}</span><b>${total}</b></div>
    <div class="bar">${r.floorChart.series.map(s => `<span style="width:${((s.data[i] || 0) / floorMax) * 100}%;background:${s.color}"></span>`).join('')}</div></div>`).join('');
  const legend = r.floorChart.series.map(s => `<span style="margin-right:8px"><span style="display:inline-block;width:8px;height:8px;background:${s.color};margin-right:3px"></span>${e(s.label)}</span>`).join('');
  const topPeriod = r.period.topCategories[0];

  const body = `
  <div class="page">
    <h1>FMS Executive Impact Dashboard</h1>
    <div class="sub">${e(property.toUpperCase())} · FACILITY MANAGEMENT PERFORMANCE · ${e(r.label)}${r.includeInternal ? ' · including internal tickets' : ''}</div>
    ${kpiRow([
      { label: `Total tickets (${r.label})`, value: r.period.total, color: '#1e3a8a' },
      { label: 'Open / WIP tickets', value: r.period.open, color: '#f97316' },
      { label: 'Closed (incl. pending validation)', value: r.period.closed, color: '#22c55e' },
      { label: 'Closure rate (target 95%)', value: rateStr, color: r.period.rate >= 95 ? '#22c55e' : '#1e3a8a' },
    ])}
    <div class="sub">All time total: ${r.allTimeTotal}</div>
    <div class="cols">
      <div class="col"><p class="sec">Monthly ticket volume</p>${volume}</div>
      <div class="col"><p class="sec">Closure rate performance</p>${closure}</div>
    </div>
    <div class="cols" style="margin-top:12px">
      ${catBars('Top categories · full period', r.period.topCategories)}
      ${catBars(`Top categories · ${r.latest?.shortLabel || ''}`, r.latest?.topCategories || [])}
      <div class="col"><p class="sec">Floor vs categories · ${e(r.label)}</p><div class="row">${legend}</div>${floorHtml || '<div class="row">No floor data</div>'}</div>
    </div>
    <p class="sec" style="margin-top:14px;color:#1e3a8a">Monthly performance summary · ${e(r.label)}</p>
    <table>
      <tr>${['Month', 'Total', 'Closed', 'Open/WIP', 'Pending', 'Closure Rate', 'Top Category', 'Status'].map(h => `<th>${h}</th>`).join('')}</tr>
      ${r.months.map(m => `<tr><td><b>${e(m.label)}</b></td><td>${m.total}</td><td>${m.closed}</td><td>${m.open}</td><td>${m.pending}</td><td><b>${m.rate.toFixed(1)}%</b></td><td>${m.topCategories[0] ? `${e(m.topCategories[0].name)} (${m.topCategories[0].count})` : '—'}</td><td>${status(m.rate)}</td></tr>`).join('')}
      <tr class="total"><td>TOTAL</td><td>${r.period.total}</td><td>${r.period.closed}</td><td>${r.period.open}</td><td>${r.period.pending}</td><td>${rateStr}</td><td>${e(topPeriod?.name || 'N/A')}</td><td>${status(r.period.rate, true)}</td></tr>
    </table>
    <div class="foot">FMS Impact Report · ${e(property)} · Generated: ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} · Ticket Management System</div>
  </div>`;
  return doc(body);
}
