/**
 * Building blocks of the Property Overview report screen (web PropertyOverviewReport.tsx:
 * Stat, ChartTitle, BandLegend, Ranking, Trend, StackedTrend, Mix, Heatmap, Scorecard,
 * ModuleCard and the Explore / Analyse drawer).
 *
 * Charts follow the existing mobile reports: daily trends use the shared SVG BarChart
 * (components/shared/ReportCharts), rankings / mixes / stacked days / heatmap are drawn
 * with plain Views. No chart library. Every visual has an Analyse button that opens a
 * sheet with web's rule-based sentences, the exact rows behind it and a CSV export.
 */
import React, { createContext, useContext, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { Sparkles, Download, ChevronRight } from 'lucide-react-native';
import AppSheet from '@/components/ui/AppSheet';
import { toast } from '@/lib/toast';
import { BarChart } from '@/components/shared/ReportCharts';
import { ActionButton, useReportColors } from '@/components/reports/ReportUi';
import { shareCsv, toCsv } from '@/services/reportsService';
import {
  BAND_LEGEND, C, GOOD_AT, S, STATUS, WEEKDAYS, analyse, band, fmtDay, heatmapTable, mixTable, n0, n1, rankingTable,
  scoreRowFormula, scoreRowTable, share, stackedTable, statusOf, titleCase, trendTable,
  type Count, type DrillKind, type DrillTable, type ScoreRow,
} from '@/components/reports/propertyOverviewLogic';

type Colors = ReturnType<typeof useReportColors>;
export type DrillSpec = { title: string; note?: string; table?: DrillTable; kind?: DrillKind; analysis?: string[]; render?: () => React.ReactNode };

const Ctx = createContext<{ open: (s: DrillSpec) => void; c: Colors; isDark: boolean }>({
  open: () => undefined, c: staticColors(false), isDark: false,
});
function staticColors(isDark: boolean): Colors {
  return {
    bg: isDark ? '#151B2B' : '#F8FAFC', card: isDark ? '#1E2535' : '#FFFFFF', border: isDark ? '#2D3748' : '#E2E8F0',
    text: isDark ? '#F8FAFC' : '#1A2332', sub: isDark ? '#708F96' : '#56707A', muted: isDark ? '#94A3B8' : '#475569',
    chipBg: isDark ? '#273042' : '#EEF2F5',
  };
}
export const useViz = () => useContext(Ctx);

/** Provider + the one drill sheet (web DrillDrawer). `period` is shown above the title. */
export function VizProvider({ isDark, period, children }: { isDark: boolean; period: string; children: React.ReactNode }) {
  const c = useReportColors(isDark);
  const [spec, setSpec] = useState<DrillSpec | null>(null);
  const [exporting, setExporting] = useState(false);
  const value = useMemo(() => ({ open: setSpec, c, isDark }), [c, isDark]);
  const lines = spec ? analyse(spec) : [];
  const exportCsv = async () => {
    if (!spec?.table) return;
    setExporting(true);
    try {
      await shareCsv(`${spec.title.replace(/[^a-z0-9]+/gi, '_')}.csv`, toCsv(spec.table.columns, spec.table.rows));
    } catch (e) {
      toast.fromError(e, "Couldn't create the CSV.");
    } finally {
      setExporting(false);
    }
  };
  return (
    <Ctx.Provider value={value}>
      {children}
      <AppSheet
        visible={!!spec}
        onClose={() => setSpec(null)}
        title={spec?.title}
        subtitle={period}
        maxHeight="88%"
        footer={spec?.table ? (
          <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingTop: 8 }}>
            <ActionButton label="Export CSV" icon={<Download size={14} color="#FFF" />} onPress={exportCsv} busy={exporting} />
          </View>
        ) : undefined}
      >
        {spec && (
          <View style={{ gap: 14 }}>
            {spec.note ? <Text style={[st.note, { color: c.muted }]}>{spec.note}</Text> : null}
            {lines.length > 0 && (
              <View style={[st.analysis, { backgroundColor: isDark ? 'rgba(99,102,241,0.12)' : '#EEF2FF', borderColor: isDark ? 'rgba(99,102,241,0.3)' : '#E0E7FF' }]}>
                <View style={st.analysisHead}>
                  <Sparkles size={14} color={isDark ? '#A5B4FC' : '#3730A3'} />
                  <Text style={[st.analysisTitle, { color: isDark ? '#C7D2FE' : '#312E81' }]}>Analysis</Text>
                </View>
                {lines.map((l, i) => <Text key={i} style={[st.analysisLine, { color: c.text }]}>{'•'} {l}</Text>)}
                <Text style={[st.tiny, { color: c.muted, marginTop: 6 }]}>
                  Every sentence is a count, sum, average, share, rank or difference taken from the rows shown below. Nothing is estimated or interpreted.
                </Text>
              </View>
            )}
            {spec.render ? <View>{spec.render()}</View> : null}
            {spec.table && (
              <View>
                <Text style={[st.chartTitle, { color: c.sub }]}>THE ROWS BEHIND THIS VISUAL</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator>
                  <View style={[st.table, { borderColor: c.border }]}>
                    <View style={[st.tr, { backgroundColor: c.chipBg }]}>
                      {spec.table.columns.map((col, i) => (
                        <Text key={`${col}-${i}`} style={[st.th, i === 0 ? st.first : st.cell, { color: c.muted }]}>{col}</Text>
                      ))}
                    </View>
                    {spec.table.rows.map((r, i) => (
                      <View key={i} style={[st.tr, i % 2 === 1 && { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#F8FAFC' }]}>
                        {r.map((v, j) => (
                          <Text key={j} style={[st.td, j === 0 ? st.first : st.cell, { color: j === 0 ? c.text : c.muted }]} numberOfLines={1}>
                            {v === null || v === undefined ? '–' : typeof v === 'number' ? n1.format(v) : v}
                          </Text>
                        ))}
                      </View>
                    ))}
                  </View>
                </ScrollView>
              </View>
            )}
            <BandLegend compact />
          </View>
        )}
      </AppSheet>
    </Ctx.Provider>
  );
}

/** Web ExploreButton: here one "Analyse" chip, which also lists the rows. */
export function AnalyseButton({ spec }: { spec: DrillSpec }) {
  const { open, c, isDark } = useViz();
  return (
    <TouchableOpacity
      onPress={() => open(spec)}
      accessibilityLabel={`Analyse ${spec.title}`}
      hitSlop={8}
      style={[st.analyseBtn, { borderColor: c.border, backgroundColor: c.card }]}
    >
      <Sparkles size={11} color={isDark ? '#A5B4FC' : '#4338CA'} />
      <Text style={[st.analyseText, { color: isDark ? '#A5B4FC' : '#4338CA' }]}>Analyse</Text>
    </TouchableOpacity>
  );
}

/** Chart heading with one plain line under it saying exactly what is counted, plus Analyse. */
export function ChartTitle({ title, note, spec }: { title: string; note?: string; spec?: DrillSpec }) {
  const { c } = useViz();
  return (
    <View style={st.chartHead}>
      <View style={{ flex: 1 }}>
        <Text style={[st.chartTitle, { color: c.sub }]}>{title.toUpperCase()}</Text>
        {note ? <Text style={[st.tiny, { color: c.muted }]}>{note}</Text> : null}
      </View>
      {spec ? <AnalyseButton spec={spec} /> : null}
    </View>
  );
}

export function BandLegend({ compact }: { compact?: boolean }) {
  const { c } = useViz();
  return (
    <View style={st.legend}>
      {BAND_LEGEND.map(i => (
        <View key={i.label} style={st.legendItem}>
          <View style={[st.dot, { backgroundColor: i.color }]} />
          <Text style={[compact ? st.tiny : st.small, { color: c.muted }]}>{i.label}</Text>
        </View>
      ))}
    </View>
  );
}

export function Empty({ text = 'nothing in this range' }: { text?: string }) {
  const { c } = useViz();
  return <Text style={[st.empty, { color: c.muted }]}>{text}</Text>;
}

const TONE = { good: '#047857', warn: '#B45309', bad: '#B91C1C' } as const;
export function Stat({ label, value, tone = 'default', parts }: { label: string; value: string | number; tone?: 'default' | 'good' | 'warn' | 'bad'; parts?: string }) {
  const { c } = useViz();
  return (
    <View style={st.stat}>
      <Text style={[st.statValue, { color: tone === 'default' ? c.text : TONE[tone] }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      {parts ? <Text style={[st.tiny, { color: c.muted }]}>{parts}</Text> : null}
      <Text style={[st.statLabel, { color: c.muted }]} numberOfLines={2}>{label}</Text>
    </View>
  );
}
export function StatGrid({ children }: { children: React.ReactNode }) {
  return <View style={st.statGrid}>{children}</View>;
}

/** Ranking: horizontal bars, one hue, value at the bar end. */
export function Ranking({ rows, color = C.blue, valueFormatter = (v: number) => n0.format(v), xLabel = 'Count', yLabel, title, note, bare }: {
  rows: Count[]; color?: string; valueFormatter?: (v: number) => string; xLabel?: string; yLabel?: string; title?: string; note?: string; bare?: boolean;
}) {
  const { c } = useViz();
  const max = Math.max(1, ...rows.map(r => r.count));
  const spec: DrillSpec | undefined = title ? { title, note, kind: 'ranking', table: rankingTable(rows, xLabel, yLabel) } : undefined;
  return (
    <View style={st.block}>
      {title && !bare ? <ChartTitle title={title} note={note} spec={spec} /> : null}
      {!rows.length ? <Empty /> : rows.map((r, i) => (
        <View key={`${r.name}-${i}`} style={st.rankRow}>
          <Text style={[st.rankName, { color: c.text }]} numberOfLines={1}>{titleCase(r.name)}</Text>
          <View style={[st.rankTrack, { backgroundColor: c.chipBg }]}>
            <View style={{ width: `${Math.max(0, (r.count / max) * 100)}%`, height: '100%', borderRadius: 4, backgroundColor: color }} />
          </View>
          <Text style={[st.rankVal, { color: c.text }]} numberOfLines={1}>{valueFormatter(r.count)}</Text>
        </View>
      ))}
      {rows.length > 0 && !bare ? <Text style={[st.tiny, { color: c.muted, textAlign: 'right' }]}>→ {xLabel}</Text> : null}
    </View>
  );
}

/** Daily series for the bar chart; ranges over 31 days are summed per 7-day block so bars stay readable. */
function bucketDaily<T extends { date: string }>(data: T[], keys: (keyof T & string)[]) {
  if (data.length <= 31) return { weekly: false, rows: data.map(d => ({ date: d.date, values: keys.map(k => Number(d[k]) || 0) })) };
  const rows: { date: string; values: number[] }[] = [];
  for (let i = 0; i < data.length; i += 7) {
    const chunk = data.slice(i, i + 7);
    rows.push({ date: chunk[0].date, values: keys.map(k => chunk.reduce((a, d) => a + (Number(d[k]) || 0), 0)) });
  }
  return { weekly: true, rows };
}
function axisLabels(dates: string[]) {
  const step = Math.max(1, Math.ceil(dates.length / 6));
  return dates.map((d, i) => (i % step === 0 ? fmtDay(d) : ''));
}

/** Trend: one or more series per day (web Trend; bar and area both drawn as bars here). */
export function Trend<T extends { date: string }>({ data, series, unit, title, note, xLabel = 'Day' }: {
  data: T[]; series: { key: keyof T & string; name: string; color: string }[]; unit?: string; title: string; note?: string; xLabel?: string;
}) {
  const { c } = useViz();
  const has = data.length > 0 && data.some(d => series.some(s => Number(d[s.key]) > 0));
  const chart = useMemo(() => {
    const b = bucketDaily(data, series.map(s => s.key));
    return {
      weekly: b.weekly,
      data: { labels: axisLabels(b.rows.map(r => r.date)), series: series.map((s, i) => ({ label: s.name, color: s.color, data: b.rows.map(r => Math.round(r.values[i] * 10) / 10) })) },
    };
  }, [data, series]);
  return (
    <View style={st.block}>
      <ChartTitle title={title} note={note} spec={{ title, note, kind: 'trend', table: trendTable(data, series, xLabel) }} />
      {!has ? <Empty /> : (
        <>
          <BarChart data={chart.data} />
          {(chart.weekly || unit) ? <Text style={[st.tiny, { color: c.muted, marginTop: -8 }]}>{[chart.weekly ? 'Each bar sums 7 days (range over 31 days)' : '', unit ? `Unit: ${unit}` : ''].filter(Boolean).join(' · ')}</Text> : null}
        </>
      )}
    </View>
  );
}

/** Stacked daily columns for a status mix over time (web StackedTrend). */
export function StackedTrend<T extends { date: string }>({ data, series, title, note, xLabel = 'Day' }: {
  data: T[]; series: { key: keyof T & string; name: string; color: string }[]; title: string; note?: string; xLabel?: string;
}) {
  const { c } = useViz();
  const has = data.length > 0 && data.some(d => series.some(s => Number(d[s.key]) > 0));
  const b = useMemo(() => bucketDaily(data, series.map(s => s.key)), [data, series]);
  const max = Math.max(1, ...b.rows.map(r => r.values.reduce((a, v) => a + v, 0)));
  const labels = axisLabels(b.rows.map(r => r.date));
  return (
    <View style={st.block}>
      <ChartTitle title={title} note={note} spec={{ title, note, kind: 'stacked', table: stackedTable(data, series, xLabel) }} />
      {!has ? <Empty /> : (
        <>
          <View style={st.stackWrap}>
            {b.rows.map((r, i) => (
              <View key={r.date} style={st.stackCol}>
                <View style={st.stackBar}>
                  {series.map((s, si) => r.values[si] > 0 ? (
                    <View key={s.key} style={{ height: `${(r.values[si] / max) * 100}%`, backgroundColor: s.color, borderTopWidth: 1, borderColor: c.card }} />
                  ) : null).reverse()}
                </View>
                <Text style={[st.stackLabel, { color: c.muted }]} numberOfLines={1}>{labels[i]}</Text>
              </View>
            ))}
          </View>
          <View style={st.legend}>
            {series.map(s => (
              <View key={s.key} style={st.legendItem}><View style={[st.dot, { backgroundColor: s.color }]} /><Text style={[st.tiny, { color: c.muted }]}>{s.name}</Text></View>
            ))}
          </View>
          {b.weekly ? <Text style={[st.tiny, { color: c.muted }]}>Each column sums 7 days (range over 31 days)</Text> : null}
        </>
      )}
    </View>
  );
}

/** Mix: one 100% bar split into segments, with a legend that carries the numbers. */
export function Mix({ parts, total, title, note }: { parts: { name: string; value: number; color: string }[]; total?: number; title: string; note?: string }) {
  const { c } = useViz();
  const sum = total ?? parts.reduce((s, p) => s + p.value, 0);
  return (
    <View style={st.block}>
      <ChartTitle title={title} note={note} spec={{ title, note, kind: 'mix', table: mixTable(parts, total) }} />
      {sum <= 0 ? <Empty /> : (
        <>
          <View style={[st.mixBar, { backgroundColor: c.chipBg }]}>
            {parts.filter(p => p.value > 0).map(p => (
              <View key={p.name} style={{ width: `${(p.value / sum) * 100}%`, backgroundColor: p.color, height: '100%' }} />
            ))}
          </View>
          <View style={st.mixLegend}>
            {parts.map(p => (
              <View key={p.name} style={st.mixItem}>
                <View style={[st.square, { backgroundColor: p.color }]} />
                <Text style={[st.small, { color: c.muted, flex: 1 }]} numberOfLines={1}>{titleCase(p.name)}</Text>
                <Text style={[st.smallBold, { color: c.text }]}>{n0.format(p.value)}</Text>
                <Text style={[st.small, { color: c.muted, width: 34, textAlign: 'right' }]}>{share(p.value, sum)}%</Text>
              </View>
            ))}
          </View>
        </>
      )}
    </View>
  );
}

/** Timing: weekday x hour grid, one hue light to dark (web Heatmap). */
export function Heatmap({ grid, title, note }: { grid: number[][]; title: string; note?: string }) {
  const { c } = useViz();
  const max = Math.max(0, ...grid.flat());
  return (
    <View style={st.block}>
      <ChartTitle title={title} note={note} spec={{ title, note, kind: 'heatmap', table: heatmapTable(grid) }} />
      {max === 0 ? <Empty /> : (
        <View>
          <View style={st.hmRow}>
            <View style={st.hmDay} />
            {Array.from({ length: 24 }, (_, h) => <Text key={h} style={[st.hmHour, { color: c.muted }]}>{h % 6 === 0 ? h : ''}</Text>)}
          </View>
          {grid.map((row, wd) => (
            <View key={wd} style={st.hmRow}>
              <Text style={[st.hmDay, st.tiny, { color: c.muted }]}>{WEEKDAYS[wd]}</Text>
              {row.map((v, h) => (
                <View key={h} style={[st.hmCell, { backgroundColor: v === 0 ? c.chipBg : `rgba(37, 99, 235, ${0.18 + 0.82 * (v / max)})` }]} />
              ))}
            </View>
          ))}
          <View style={[st.legend, { justifyContent: 'flex-end' }]}>
            <Text style={[st.tiny, { color: c.muted }]}>fewer</Text>
            {[0.18, 0.4, 0.6, 0.8, 1].map(a => <View key={a} style={[st.square, { backgroundColor: `rgba(37, 99, 235, ${a})` }]} />)}
            <Text style={[st.tiny, { color: c.muted }]}>more (max {max})</Text>
          </View>
        </View>
      )}
    </View>
  );
}

/** A rate bar against the 90% target line. */
export function RateBar({ value, color, height = 10 }: { value: number | null; color?: string; height?: number }) {
  const { c } = useViz();
  const col = color || STATUS[statusOf(value)].dot;
  return (
    <View style={[st.rateTrack, { height, backgroundColor: c.chipBg }]}>
      {value !== null && <View style={{ width: `${Math.max(0, Math.min(100, value))}%`, height: '100%', borderRadius: height / 2, backgroundColor: col }} />}
      <View style={[st.target, { left: `${GOOD_AT}%`, borderColor: c.muted }]} />
    </View>
  );
}

export function StatusPill({ value, compact, suffix = '%' }: { value: number | null; compact?: boolean; suffix?: string }) {
  const s = STATUS[statusOf(value)];
  return (
    <View style={[st.pill, { backgroundColor: s.bg }]}>
      <View style={[st.pillDot, { backgroundColor: s.dot }]} />
      <Text style={[st.pillText, { color: s.fg }]}>{value === null ? (compact ? '–' : 'no data') : `${n0.format(value)}${suffix}`}</Text>
    </View>
  );
}

/** Scorecard: every rate against the same target, each with the two numbers behind it. Tap a row to explore. */
export function Scorecard({ rows }: { rows: ScoreRow[] }) {
  const { open, c } = useViz();
  if (!rows.length) return <Empty text="no rate-based measures available" />;
  const openRow = (r: ScoreRow) => open({
    title: r.name, note: r.formula, kind: 'rate', table: scoreRowTable(r),
    render: () => (
      <View style={{ gap: 6 }}>
        <Text style={[st.big, { color: TONE[band(r.value) === 'good' ? 'good' : band(r.value) === 'warn' ? 'warn' : 'bad'] }]}>{n1.format(r.value)}%</Text>
        <Text style={[st.small, { color: c.muted }]}>{STATUS[statusOf(r.value)].label} · target {GOOD_AT}% · {n0.format(r.num)} {r.unit} out of {n0.format(r.den)}</Text>
        <RateBar value={r.value} color={S[band(r.value) === 'good' ? 'good' : band(r.value) === 'warn' ? 'warn' : 'bad']} />
        <Text style={[st.small, { color: c.muted }]}>{scoreRowFormula(r)}</Text>
      </View>
    ),
  });
  return (
    <View>
      {rows.map(r => {
        const b = band(r.value);
        const color = b === 'good' ? S.good : b === 'warn' ? S.warn : S.bad;
        return (
          <TouchableOpacity key={r.name} onPress={() => openRow(r)} activeOpacity={0.7} style={st.scoreRow} accessibilityLabel={`${r.name} ${n1.format(r.value)} percent`}>
            <View style={st.scoreTop}>
              <ChevronRight size={12} color={c.muted} />
              <Text style={[st.scoreName, { color: c.text }]} numberOfLines={1}>{r.name}</Text>
              <Text style={[st.smallBold, { color: c.text }]}>{n1.format(r.value)}%</Text>
              <Text style={[st.tiny, { color: c.muted }]}> {n0.format(r.num)} of {n0.format(r.den)} {r.unit}</Text>
            </View>
            <RateBar value={r.value} color={color} />
          </TouchableOpacity>
        );
      })}
      <Text style={[st.tiny, { color: c.muted, marginTop: 6 }]}>Tap a row to see its formula and numbers. The dashed line is the {GOOD_AT}% target.</Text>
    </View>
  );
}

/** One module's card (web ModuleCard): "Not set up" / "Could not load" when the section is unavailable. */
export function ModuleCard({ icon, title, section, children }: { icon: React.ReactNode; title: string; section: { available: boolean; truncated?: boolean; reason?: string }; children?: React.ReactNode }) {
  const { c } = useViz();
  return (
    <View style={[st.card, { backgroundColor: c.card, borderColor: c.border }]}>
      <View style={st.cardHead}>
        <View style={[st.iconChip, { backgroundColor: c.chipBg }]}>{icon}</View>
        <Text style={[st.cardTitle, { color: c.text }]}>{title}</Text>
        {section.available && section.truncated ? (
          <View style={st.partial}><Text style={st.partialText}>partial</Text></View>
        ) : null}
      </View>
      {section.available ? children : <Text style={[st.empty, { color: c.muted, textAlign: 'left' }]}>{section.reason}</Text>}
    </View>
  );
}

export function Card({ children }: { children: React.ReactNode }) {
  const { c } = useViz();
  return <View style={[st.card, { backgroundColor: c.card, borderColor: c.border }]}>{children}</View>;
}

export const vizStyles = StyleSheet.create({
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  iconChip: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 14, flex: 1 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  smallBold: { fontFamily: 'Poppins-SemiBold', fontSize: 12 },
  tiny: { fontFamily: 'Urbanist-Regular', fontSize: 11, lineHeight: 14 },
});

const st = StyleSheet.create({
  ...vizStyles,
  note: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  analysis: { borderWidth: 1, borderRadius: 14, padding: 12 },
  analysisHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  analysisTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 12 },
  analysisLine: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19, marginBottom: 3 },
  table: { borderWidth: 1, borderRadius: 10, overflow: 'hidden' },
  tr: { flexDirection: 'row' },
  th: { fontFamily: 'Poppins-SemiBold', fontSize: 10, paddingHorizontal: 8, paddingVertical: 6 },
  td: { fontFamily: 'Urbanist-Regular', fontSize: 11, paddingHorizontal: 8, paddingVertical: 5 },
  first: { width: 140, textAlign: 'left' },
  cell: { width: 82, textAlign: 'right' },
  analyseBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  analyseText: { fontFamily: 'Poppins-SemiBold', fontSize: 10 },
  chartHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 8 },
  chartTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 10, letterSpacing: 0.6 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4, marginTop: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  square: { width: 9, height: 9, borderRadius: 2 },
  empty: { fontFamily: 'Urbanist-Regular', fontStyle: 'italic', fontSize: 12, textAlign: 'center', paddingVertical: 14 },
  stat: { width: '31%', minWidth: 90, flexGrow: 1 },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  statValue: { fontFamily: 'Poppins-SemiBold', fontSize: 17 },
  statLabel: { fontFamily: 'Urbanist-Medium', fontSize: 11 },
  block: { marginBottom: 14 },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  rankName: { width: 110, fontFamily: 'Urbanist-Medium', fontSize: 12 },
  rankTrack: { flex: 1, height: 12, borderRadius: 4, overflow: 'hidden' },
  rankVal: { minWidth: 44, maxWidth: 96, textAlign: 'right', fontFamily: 'Poppins-SemiBold', fontSize: 11 },
  stackWrap: { flexDirection: 'row', alignItems: 'flex-end', height: 150, gap: 2 },
  stackCol: { flex: 1, alignItems: 'center', height: '100%' },
  stackBar: { flex: 1, width: '100%', justifyContent: 'flex-end', borderRadius: 3, overflow: 'hidden' },
  stackLabel: { fontFamily: 'Urbanist-Regular', fontSize: 10, marginTop: 2, width: 40, textAlign: 'center' },
  mixBar: { flexDirection: 'row', height: 12, borderRadius: 6, overflow: 'hidden', gap: 2 },
  mixLegend: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8, rowGap: 4 },
  mixItem: { width: '50%', flexDirection: 'row', alignItems: 'center', gap: 5, paddingRight: 8 },
  hmRow: { flexDirection: 'row', alignItems: 'center', gap: 1.5, marginBottom: 1.5 },
  hmDay: { width: 26 },
  hmHour: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 10, textAlign: 'left' },
  hmCell: { flex: 1, aspectRatio: 1, borderRadius: 2 },
  rateTrack: { borderRadius: 6, overflow: 'visible', position: 'relative', justifyContent: 'center' },
  target: { position: 'absolute', top: -3, bottom: -3, width: 0, borderLeftWidth: 1, borderStyle: 'dashed' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, alignSelf: 'flex-start' },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: 'Poppins-SemiBold', fontSize: 11 },
  scoreRow: { paddingVertical: 6 },
  scoreTop: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 5 },
  scoreName: { flex: 1, fontFamily: 'Urbanist-Medium', fontSize: 13 },
  big: { fontFamily: 'Poppins-Bold', fontSize: 34 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, marginBottom: 12 },
  partial: { backgroundColor: '#FFFBEB', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  partialText: { color: '#B45309', fontFamily: 'Poppins-SemiBold', fontSize: 10 },
});

