import {
  analyseHeatmap, analyseRanking, analyseRate, analyseTrend, band, buildReportCards, buildScorecard, fmtHours, moduleSentence,
  presetRange, rankingTable, reasonOf, scoreRowFormula, statusOf, trendTable, usageRows,
} from '../components/reports/propertyOverviewLogic';
import { propertyOverviewHtml } from '../components/reports/propertyOverviewHtml';
import type { PropertyOverviewReport } from '../services/reportsService';

// reportsService pulls in native modules (share sheet, file system); the PDF builder only needs escapeHtml.
jest.mock('@/services/reportsService', () => ({
  escapeHtml: (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
}));

/** Behaviour pinned to web frontend/components/reports/PropertyOverviewReport.tsx (#195). */
const off = { available: false as const, reason: 'Not set up for this property' };
function report(over: Partial<PropertyOverviewReport['sections']> = {}, comparative: PropertyOverviewReport['comparative'] = null): PropertyOverviewReport {
  const sections = {
    tickets: {
      available: true as const, total: 64, open: 10, closed: 48, pending_validation: 6, internal: 2, open_now: 12, sla_breached: 4,
      closure_rate: 75, avg_resolution_hours: 30, by_category: [{ name: 'electrical', count: 20 }], by_priority: [{ name: 'high', count: 10 }],
      by_status: [{ name: 'closed', count: 48 }], by_floor: [{ name: 'Floor 1', count: 64 }],
      daily: [{ date: '2026-11-01', raised: 4, closed: 2 }], heatmap: Array.from({ length: 7 }, () => Array(24).fill(0)), resolution_buckets: [],
    },
    guest_requests: off, sop: { available: true as const, scheduled: 100, completed: 95, late: 5, missed: 3, pending: 2, completion_rate: 95, templates: 4, daily: [] },
    ppm: { available: true as const, total: 10, done: 6, pending: 4, postponed: 0, skipped: 0, compliance: 60, overdue_now: 1, by_system: [] },
    electricity: off, diesel: off, water: { available: true as const, sources: 0, readings: 0, days_logged: 0, days_in_range: 30, quantity: 0, cost: 0, daily: [], by_source: [] },
    stock: off, assets: off, amc: off, visitors: off, meeting_rooms: off, petty_cash: off, procurement: off,
    requisitions: { available: true as const, months_in_range: 2, expected: 2, submitted: 3, acknowledged: 1, missing_months: [] },
    roster: { available: true as const, shifts: 0, staff_rostered: 0, reliever_shifts: 0, days_covered: 0, days_in_range: 30 },
    tasks: off, audit: { available: true as const, items: 12, compliant: 8, pending_review: 1, missing: 1, not_applicable: 2, compliance: 80 },
    team: off,
    ...over,
  } as PropertyOverviewReport['sections'];
  return {
    scope: comparative ? 'organization' : 'property',
    property: { id: 'p1', name: 'Tower <A>', code: 'TA', address: null, city: 'Pune', is_active: true },
    properties: comparative ? [{ id: 'p1', name: 'Tower A', city: null }, { id: 'p2', name: 'Tower B', city: null }] : [{ id: 'p1', name: 'Tower A', city: null }],
    comparative, range: { from: '2026-11-01', to: '2026-11-30', days: 30 }, generated_at: '2026-11-17T06:00:00Z', sections,
  };
}

describe('Property Overview scorecard (web buildScorecard)', () => {
  it('lists every rate with its two numbers, skips empty denominators and caps requisitions at expected', () => {
    const rows = buildScorecard(report());
    expect(rows.map(r => r.name)).toEqual(['Request closure', 'SLA met', 'Checklist completion', 'PPM compliance', 'Audit compliance', 'Requisitions submitted']);
    expect(rows[0]).toMatchObject({ num: 48, den: 64, value: 75 });
    expect(rows[1]).toMatchObject({ num: 60, den: 64 });
    expect(rows.find(r => r.name === 'Audit compliance')).toMatchObject({ num: 8, den: 10, value: 80 });
    expect(rows.find(r => r.name === 'Requisitions submitted')).toMatchObject({ num: 2, den: 2, value: 100 });
    expect(scoreRowFormula(rows[0])).toBe('48 ÷ 64 × 100 = 75%. To reach 90% this period needed 10 more closed.');
  });

  it('uses one 90 / 70 baseline', () => {
    expect([band(90), band(89.9), band(70), band(69.9), band(null)]).toEqual(['good', 'warn', 'warn', 'bad', 'default']);
    expect([statusOf(95), statusOf(75), statusOf(10), statusOf(null)]).toEqual(['good', 'okay', 'attention', 'none']);
    expect(fmtHours(30)).toBe('30 h');
    expect(fmtHours(72)).toBe('3 d');
  });

  it('reports why a section is missing', () => {
    expect(reasonOf(off)).toBe('Not set up for this property');
    expect(reasonOf({ available: true })).toBe('');
  });
});

describe('Property comparison (web buildReportCards)', () => {
  const values = {
    p1: { tickets_closure: 95, sop_completion: 50, tickets_closure_num: 19, tickets_closure_den: 20, use_tickets: 20, use_sop: 4 },
    p2: { tickets_closure: 80, sop_completion: null, use_tickets: 5 },
  };
  it('averages only the modules a property uses and ranks best first', () => {
    const cards = buildReportCards([{ id: 'p2', name: 'B' }, { id: 'p1', name: 'A' }], values);
    expect(cards.map(c => [c.name, c.overall, c.scored, c.good, c.attention])).toEqual([['B', 80, 1, 0, 0], ['A', 73, 2, 1, 1]]);
    expect(moduleSentence(cards, { key: 'tickets_closure', module: 'Requests', question: '' })).toBe('best is A at 95%; 1 of 2 are good and the rest are okay.');
    expect(moduleSentence(cards, { key: 'sop_completion', module: 'Checklists', question: '' })).toBe('best is A at 50%, while A needs attention at 50%.');
  });
  it('counts a property as using a module when it has an entry', () => {
    const rows = usageRows([{ id: 'p1' }, { id: 'p2' }], values);
    expect(rows.find(r => r.m.key === 'use_tickets')).toMatchObject({ using: 2, total: 25 });
    expect(rows.find(r => r.m.key === 'use_sop')).toMatchObject({ using: 1, total: 4 });
  });
});

describe('Analyse sentences (web analyse*)', () => {
  it('ranking', () => {
    const lines = analyseRanking(rankingTable([{ name: 'a', count: 6 }, { name: 'b', count: 3 }, { name: 'c', count: 1 }, { name: 'd', count: 0 }]));
    expect(lines[0]).toBe('4 items, 10 in total. A is the largest at 6 (60% of the total).');
    expect(lines[1]).toBe('The top three (A, B, C) make up 100% of the total.');
    expect(lines[3]).toBe('1 item has nothing recorded: D.');
  });
  it('trend with two series', () => {
    const data = [1, 2, 3, 4].map((v, i) => ({ date: `2026-11-0${i + 1}`, raised: v, closed: 1 }));
    const lines = analyseTrend(trendTable(data, [{ key: 'raised', name: 'Raised' }, { key: 'closed', name: 'Closed' }]), false);
    expect(lines[0]).toBe('Raised: 10 in total, about 2.5 per day. Highest on 4 Nov (4), lowest on 1 Nov (1).');
    expect(lines[1]).toBe('Raised in the second half of the period is up 133% compared with the first half (1.5 vs 3.5 per day).');
    expect(lines[lines.length - 1]).toBe('Raised (10) exceeds Closed (4) by 6 over the period.');
  });
  it('rate and heatmap', () => {
    expect(analyseRate({ columns: [], rows: [['SLA met', 48, 64, 75]] })[1]).toBe('To reach 90% in this period, 10 more would have been needed (58 of 64).');
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    grid[1][10] = 3;
    expect(analyseHeatmap({ columns: [], rows: grid.map((r, i) => [['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i], ...r, r.reduce((a: number, b: number) => a + b, 0)]) })[1])
      .toBe('The peak hour is 10:00 to 11:00 with 3 requests across the period.');
  });
});

describe('Presets and PDF', () => {
  it('this month starts on the 1st (IST)', () => {
    const r = presetRange('mtd');
    expect(r.from.endsWith('-01')).toBe(true);
    expect(r.from <= r.to).toBe(true);
    const last = presetRange('last_month');
    expect(last.from.endsWith('-01')).toBe(true);
    expect(last.to < r.from).toBe(true);
  });
  it('renders escaped HTML with the scorecard and the portfolio comparison', () => {
    const html = propertyOverviewHtml(report({}, { metrics: [], values: { p1: { tickets_closure: 95 }, p2: { tickets_closure: 60 } } }));
    expect(html).toContain('Tower &lt;A&gt;');
    expect(html).toContain('Operational health scorecard');
    expect(html).toContain('How each property is doing');
    expect(html).toContain('Not set up for this property');
  });
});
