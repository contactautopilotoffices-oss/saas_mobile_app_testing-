import { useTheme } from '@/context';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator, Modal, Platform } from 'react-native';
import { toast } from '@/lib/toast';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import {
  Package,
  AlertTriangle,
  ArrowUpCircle,
  ArrowDownCircle,
  TrendingUp,
  BarChart3,
  Activity,
  ShieldAlert,
  Box,
  Calendar,
} from 'lucide-react-native';
import { stockService, type StockItem, type StockMovement, type StockItemSource } from '@/services/stockService';
import { downloadStockFile } from './stockFiles';

/**
 * Stock Reports (web StockReportView): date range pills, KPIs, daily activity,
 * low stock alerts, most active items (with who moved them), category breakdown,
 * out of stock, and Export to Excel. The workbook is built on the server
 * (GET /api/stock/reports/export, exceljs) with the same sheet layout as web and
 * handed to the share sheet.
 *
 * Days are IST business days on both the screen and the export.
 */

type RangeKind = 'today' | '7d' | '30d' | 'this_month' | 'all' | 'custom';

const RANGES: { id: RangeKind; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: 'this_month', label: 'Month' },
  { id: 'all', label: 'All' },
  { id: 'custom', label: 'Custom' },
];

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const istYmd = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const istStart = (ymd: string) => new Date(`${ymd}T00:00:00+05:30`);
const addDays = (ymd: string, n: number) => istYmd(new Date(istStart(ymd).getTime() + n * DAY_MS));

/** [start, end] instants of a range (web: startOfDay/endOfDay of the same days). */
function rangeBounds(range: RangeKind, customStart: string, customEnd: string): { start?: string; end?: string } {
  if (range === 'all') return {};
  const today = istYmd(new Date());
  let startYmd = today;
  let endYmd = today;
  if (range === '7d') startYmd = addDays(today, -6);
  else if (range === '30d') startYmd = addDays(today, -29);
  else if (range === 'this_month') startYmd = `${today.slice(0, 7)}-01`;
  else if (range === 'custom') {
    startYmd = customStart;
    endYmd = customEnd;
  }
  return {
    start: istStart(startYmd).toISOString(),
    end: new Date(istStart(addDays(endYmd, 1)).getTime() - 1).toISOString(),
  };
}

function ymdToDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}
function dateToYmd(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function formatYmd(ymd: string): string {
  return ymdToDate(ymd).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function DateField({ value, onChange, maxDate }: { value: string; onChange: (v: string) => void; maxDate?: string }) {
  const { isDark, A, styles } = useReportTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => ymdToDate(value));
  return (
    <>
      <TouchableOpacity
        style={styles.dateChip}
        onPress={() => {
          setDraft(ymdToDate(value));
          setOpen(true);
        }}
      >
        <Calendar size={13} color={isDark ? 'rgba(255,255,255,0.6)' : '#4B5563'} />
        <Text style={styles.dateChipText}>{formatYmd(value)}</Text>
      </TouchableOpacity>
      {open && Platform.OS !== 'ios' && (
        <DateTimePicker
          value={ymdToDate(value)}
          mode="date"
          maximumDate={maxDate ? ymdToDate(maxDate) : undefined}
          onChange={(event: DateTimePickerEvent, date?: Date) => {
            setOpen(false);
            if (event.type === 'set' && date) onChange(dateToYmd(date));
          }}
        />
      )}
      {Platform.OS === 'ios' && (
        <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
          <View style={styles.pickerOverlay}>
            <View style={styles.pickerSheet}>
              <View style={styles.pickerHeader}>
                <TouchableOpacity onPress={() => setOpen(false)}>
                  <Text style={styles.pickerBtn}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    setOpen(false);
                    onChange(dateToYmd(draft));
                  }}
                >
                  <Text style={[styles.pickerBtn, { color: A.blue }]}>Done</Text>
                </TouchableOpacity>
              </View>
              <DateTimePicker
                value={draft}
                mode="date"
                display="spinner"
                themeVariant={isDark ? 'dark' : 'light'}
                maximumDate={maxDate ? ymdToDate(maxDate) : undefined}
                onChange={(_e: DateTimePickerEvent, date?: Date) => date && setDraft(date)}
              />
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

interface Props {
  propertyId: string;
  /** Report on this list instead of the one the property uses (Old Stock tab). */
  itemSource?: StockItemSource;
  /** Bump to reload (e.g. after a movement). */
  refreshKey?: number;
  title?: string;
}

// Accent colours used for icons, chart bars and coloured text. Dark keeps the
// original pastels; light uses deeper shades that stay readable on white.
const ACCENT_DARK = { blue: '#60A5FA', green: '#34D399', red: '#F87171', orange: '#FB923C', violet: '#A78BFA', indigo: '#818CF8' };
const ACCENT_LIGHT: typeof ACCENT_DARK = { blue: '#2563EB', green: '#047857', red: '#DC2626', orange: '#C2410C', violet: '#7C3AED', indigo: '#4F46E5' };
function useReportTheme() {
  const { isDark } = useTheme();
  return { isDark, A: isDark ? ACCENT_DARK : ACCENT_LIGHT, styles: isDark ? STYLES_DARK : STYLES_LIGHT };
}

const NO_ITEMS: StockItem[] = [];
const NO_MOVEMENTS: StockMovement[] = [];
const errorMessage = (err: unknown, fallback: string) =>
  typeof err === 'string' ? err : (err as { message?: string } | null | undefined)?.message || fallback;

export default function StockReportView({ propertyId, itemSource, refreshKey = 0, title = 'Stock Analytics' }: Props) {
  const { isDark, A, styles } = useReportTheme();
  const queryClient = useQueryClient();
  const [dateRange, setDateRange] = useState<RangeKind>('30d');
  const today = istYmd(new Date());
  const [customStart, setCustomStart] = useState(addDays(today, -7));
  const [customEnd, setCustomEnd] = useState(today);
  const [isExporting, setIsExporting] = useState(false);

  const source = itemSource ?? 'default';
  // Relative ranges resolve against today (IST), so today is part of the key;
  // custom bounds only matter for the custom range.
  const rangeStartKey = dateRange === 'custom' ? customStart : '';
  const rangeEndKey = dateRange === 'custom' ? customEnd : '';
  const itemsKey = ['stock', propertyId, 'report', source, 'items'] as const;
  const movementsKey = ['stock', propertyId, 'report', source, 'movements', dateRange, rangeStartKey, rangeEndKey, today] as const;

  const itemsQuery = useServerQuery<StockItem[]>(
    itemsKey,
    async () => {
      const res = await stockService.getItems(propertyId, { source: itemSource });
      if (!res.success) throw new Error(errorMessage(res.error, 'Failed to load stock items'));
      return res.data ?? [];
    },
    { enabled: !!propertyId }
  );
  const movementsQuery = useServerQuery<StockMovement[]>(
    movementsKey,
    async () => {
      const { start, end } = rangeBounds(dateRange, customStart, customEnd);
      // Web reads up to 1000 movements ("All" is capped at 1000 newest).
      const res = await stockService.getMovements(propertyId, 1000, { startDate: start, endDate: end, source: itemSource });
      if (!res.success) throw new Error(errorMessage(res.error, 'Failed to load stock movements'));
      return res.data ?? [];
    },
    // Keep the current report on screen while a new range loads.
    { enabled: !!propertyId, placeholderData: keepPreviousData }
  );
  const items = itemsQuery.data ?? NO_ITEMS;
  const movements = movementsQuery.data ?? NO_MOVEMENTS;
  const isLoading = itemsQuery.isLoading || movementsQuery.isLoading;
  const loadError = itemsQuery.error?.message || movementsQuery.error?.message || '';

  // refreshKey bumps (e.g. after a movement) invalidate this report's cache.
  const lastRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (lastRefreshKey.current === refreshKey) return;
    lastRefreshKey.current = refreshKey;
    queryClient.invalidateQueries({ queryKey: ['stock', propertyId, 'report', source] });
  }, [refreshKey, propertyId, source, queryClient]);

  const handleExport = async () => {
    if (dateRange === 'custom' && customStart > customEnd) {
      toast.warning('Start date must be before end date');
      return;
    }
    if (isExporting) return;
    setIsExporting(true);
    try {
      const qs = new URLSearchParams({ propertyId, range: dateRange });
      if (dateRange === 'custom') {
        qs.set('start', customStart);
        qs.set('end', customEnd);
      }
      if (itemSource) qs.set('source', itemSource);
      await downloadStockFile(`/api/stock/reports/export?${qs.toString()}`, 'Stock_Report.xlsx');
    } catch (err: any) {
      toast.fromError(err, "Couldn't export the report.");
    } finally {
      setIsExporting(false);
    }
  };

  // ---- Computed analytics (same rules as web) ----
  const abs = (m: StockMovement) => Math.abs(Number(m.quantity_change) || 0);
  const totalItems = items.length;
  const totalUnits = items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
  const lowStockItems = items.filter((i) => i.quantity <= (i.min_threshold || 5));
  const outOfStockItems = items.filter((i) => Number(i.quantity) === 0);
  const added = movements.filter((m) => m.action === 'add');
  const removed = movements.filter((m) => m.action === 'remove');
  const totalAdded = added.reduce((s, m) => s + abs(m), 0);
  const totalRemoved = removed.reduce((s, m) => s + abs(m), 0);
  const netChange = totalAdded - totalRemoved;
  const fmt = (n: number) => (n % 1 === 0 ? String(n) : String(parseFloat(n.toFixed(2))));

  const categoryMap = useMemo(() => {
    const map: Record<string, { count: number; totalQty: number; lowStock: number }> = {};
    items.forEach((item) => {
      const cat = item.category || 'Uncategorized';
      if (!map[cat]) map[cat] = { count: 0, totalQty: 0, lowStock: 0 };
      map[cat].count++;
      map[cat].totalQty += Number(item.quantity) || 0;
      if (item.quantity <= (item.min_threshold || 5)) map[cat].lowStock++;
    });
    return Object.entries(map).sort((a, b) => b[1].count - a[1].count);
  }, [items]);

  const topMovers = useMemo(() => {
    const map: Record<string, { name: string; unit: string; added: number; removed: number; total: number; user_name: string }> = {};
    movements.forEach((m) => {
      const key = m.item_id || 'deleted';
      const userName = m.users?.full_name || 'Unknown';
      if (!map[key]) {
        map[key] = { name: m.stock_items?.name || 'Unknown', unit: m.stock_items?.unit || 'units', added: 0, removed: 0, total: 0, user_name: userName };
      }
      const a = abs(m);
      if (m.action === 'add') map[key].added += a;
      else if (m.action === 'remove') map[key].removed += a;
      map[key].total += a;
    });
    return Object.entries(map).sort((a, b) => b[1].total - a[1].total).slice(0, 5);
  }, [movements]);

  const dailyActivity = useMemo(() => {
    const map: Record<string, { added: number; removed: number; label: string }> = {};
    movements.forEach((m) => {
      const day = istYmd(new Date(m.created_at));
      if (!map[day]) map[day] = { added: 0, removed: 0, label: String(Number(day.slice(8, 10))) };
      if (m.action === 'add') map[day].added += abs(m);
      else if (m.action === 'remove') map[day].removed += abs(m);
    });
    // Oldest to newest, last 14 days with activity (web: reverse of newest-first, first 14).
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b)).slice(-14);
  }, [movements]);
  const maxDaily = Math.max(1, ...dailyActivity.map(([, d]) => Math.max(d.added, d.removed)));

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.titleRow}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
          <BarChart3 size={18} color={A.blue} />
          <Text style={styles.title}>{title}</Text>
        </View>
        <TouchableOpacity style={[styles.exportBtn, isExporting && { opacity: 0.6 }]} onPress={handleExport} disabled={isExporting}>
          {isExporting ? <ActivityIndicator size="small" color="#FFF" /> : <ArrowDownCircle size={14} color="#FFF" />}
          <Text style={styles.exportText}>Export</Text>
        </TouchableOpacity>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills}>
        {RANGES.map((r) => (
          <TouchableOpacity key={r.id} style={[styles.pill, dateRange === r.id && styles.pillActive]} onPress={() => setDateRange(r.id)}>
            <Text style={[styles.pillText, dateRange === r.id && styles.pillTextActive]}>{r.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {dateRange === 'custom' && (
        <View style={styles.customRow}>
          <DateField value={customStart} onChange={setCustomStart} maxDate={today} />
          <Text style={styles.to}>TO</Text>
          <DateField value={customEnd} onChange={setCustomEnd} maxDate={today} />
        </View>
      )}

      {isLoading ? (
        <View style={{ paddingVertical: 50 }}>
          <ActivityIndicator color={A.blue} />
        </View>
      ) : (
        <>
          {loadError ? <Text style={[styles.empty, { color: A.red }]}>{loadError}</Text> : null}
          <View style={styles.kpiGrid}>
            <Kpi icon={<Package size={16} color={A.blue} />} label="Total Items" value={String(totalItems)} sub={`${fmt(totalUnits)} total units`} />
            <Kpi icon={<ArrowUpCircle size={16} color={A.green} />} label="Added" value={`+${fmt(totalAdded)}`} valueColor={A.green} sub={`${added.length} movements`} />
            <Kpi icon={<ArrowDownCircle size={16} color={A.red} />} label="Removed" value={`−${fmt(totalRemoved)}`} valueColor={A.red} sub={`${removed.length} movements`} />
            <Kpi
              icon={<TrendingUp size={16} color={A.violet} />}
              label="Net Change"
              value={`${netChange >= 0 ? '+' : ''}${fmt(netChange)}`}
              valueColor={netChange >= 0 ? A.green : A.red}
              sub={`${movements.length} total movements`}
            />
          </View>

          {dailyActivity.length > 0 && (
            <View style={styles.card}>
              <SectionTitle icon={<Activity size={15} color={A.blue} />} text="Daily Movement Activity" />
              <View style={styles.chart}>
                {dailyActivity.map(([day, d]) => (
                  <View key={day} style={styles.barCol}>
                    <View style={styles.barArea}>
                      <View style={[styles.bar, { backgroundColor: A.green, height: `${Math.max(2, (d.added / maxDaily) * 100)}%` }]} />
                      <View style={[styles.bar, { backgroundColor: A.red, height: `${Math.max(2, (d.removed / maxDaily) * 100)}%` }]} />
                    </View>
                    <Text style={styles.barLabel}>{d.label}</Text>
                  </View>
                ))}
              </View>
              <View style={styles.legend}>
                <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: A.green }]} /><Text style={styles.legendText}>Added</Text></View>
                <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: A.red }]} /><Text style={styles.legendText}>Removed</Text></View>
              </View>
            </View>
          )}

          <View style={styles.card}>
            <SectionTitle
              icon={<ShieldAlert size={15} color={A.orange} />}
              text="Low Stock Alerts"
              badge={lowStockItems.length > 0 ? String(lowStockItems.length) : undefined}
            />
            {lowStockItems.length === 0 ? (
              <Text style={styles.empty}>All items are well stocked</Text>
            ) : (
              lowStockItems.slice(0, 50).map((item) => (
                <View key={item.id} style={styles.alertRow}>
                  <AlertTriangle size={14} color={item.quantity === 0 ? A.red : A.orange} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.rowName} numberOfLines={1}>{item.name}</Text>
                    <Text style={styles.rowMeta}>{item.item_code}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[styles.rowValue, { color: item.quantity === 0 ? A.red : A.orange }]}>
                      {item.quantity === 0 ? 'OUT' : fmt(Number(item.quantity))}
                    </Text>
                    <Text style={styles.rowMeta}>min: {item.min_threshold || 5}</Text>
                  </View>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <SectionTitle icon={<TrendingUp size={15} color={A.blue} />} text="Most Active Items" />
            {topMovers.length === 0 ? (
              <Text style={styles.empty}>No movements in this period</Text>
            ) : (
              topMovers.map(([id, d], index) => (
                <View key={id} style={styles.alertRow}>
                  <View style={styles.rank}><Text style={styles.rankText}>#{index + 1}</Text></View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.rowName} numberOfLines={1}>{d.name}</Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      <Text style={{ color: A.green }}>+{fmt(d.added)}</Text>
                      {' / '}
                      <Text style={{ color: A.red }}>{'−'}{fmt(d.removed)}</Text>
                      {` ${d.unit} • `}
                      <Text style={{ color: A.blue }}>{d.user_name}</Text>
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.rowValue}>{fmt(d.total)}</Text>
                    <Text style={styles.rowMeta}>{d.unit} moved</Text>
                  </View>
                </View>
              ))
            )}
          </View>

          {categoryMap.length > 0 && (
            <View style={styles.card}>
              <SectionTitle icon={<Box size={15} color={A.indigo} />} text="Category Breakdown" />
              {categoryMap.map(([category, d]) => (
                <View key={category} style={styles.alertRow}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.rowName} numberOfLines={1}>{category}</Text>
                    <Text style={styles.rowMeta}>{`${d.count} items • ${fmt(d.totalQty)} total units`}</Text>
                  </View>
                  {d.lowStock > 0 && (
                    <View style={styles.badge}><Text style={styles.badgeText}>{d.lowStock} low</Text></View>
                  )}
                </View>
              ))}
            </View>
          )}

          {outOfStockItems.length > 0 && (
            <View style={[styles.card, { borderColor: 'rgba(239,68,68,0.35)', backgroundColor: 'rgba(239,68,68,0.08)' }]}>
              <SectionTitle icon={<AlertTriangle size={15} color={A.red} />} text={`Out of Stock (${outOfStockItems.length})`} />
              <View style={styles.tags}>
                {outOfStockItems.map((item) => (
                  <View key={item.id} style={styles.tag}><Text style={styles.tagText}>{item.name}</Text></View>
                ))}
              </View>
            </View>
          )}
        </>
      )}
    </View>
  );
}

function Kpi({ icon, label, value, sub, valueColor }: { icon: React.ReactNode; label: string; value: string; sub: string; valueColor?: string }) {
  const { isDark, A, styles } = useReportTheme();
  return (
    <View style={styles.kpi}>
      <View style={styles.kpiIcon}>{icon}</View>
      <Text style={styles.kpiLabel}>{label}</Text>
      <Text style={[styles.kpiValue, valueColor ? { color: valueColor } : null]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={styles.kpiSub} numberOfLines={1}>{sub}</Text>
    </View>
  );
}

function SectionTitle({ icon, text, badge }: { icon: React.ReactNode; text: string; badge?: string }) {
  const { isDark, A, styles } = useReportTheme();
  return (
    <View style={styles.sectionTitle}>
      {icon}
      <Text style={styles.sectionText}>{text}</Text>
      {!!badge && <View style={[styles.badge, { marginLeft: 'auto' }]}><Text style={styles.badgeText}>{badge}</Text></View>}
    </View>
  );
}

const makeStyles = (isDark: boolean) => StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 16, fontFamily: 'Poppins-SemiBold' },
  exportBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#2563EB', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7 },
  exportText: { color: '#FFF', fontSize: 12, fontFamily: 'Urbanist-Bold' },
  pills: { gap: 6, backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)', borderRadius: 12, padding: 4 },
  pill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9 },
  pillActive: { backgroundColor: 'rgba(59,130,246,0.25)' },
  pillText: { color: isDark ? 'rgba(255,255,255,0.55)' : '#4B5563', fontSize: 12, fontFamily: 'Urbanist-Bold' },
  pillTextActive: { color: isDark ? '#93C5FD' : '#1D4ED8' },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  to: { color: isDark ? 'rgba(255,255,255,0.4)' : '#6B7280', fontSize: 10, fontFamily: 'Urbanist-Bold' },
  dateChip: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 9, borderRadius: 10, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.12)' },
  dateChipText: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 12, fontFamily: 'Urbanist-SemiBold' },
  pickerOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  pickerSheet: { backgroundColor: isDark ? '#13232f' : '#FFFFFF', paddingBottom: 30, borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  pickerHeader: { flexDirection: 'row', justifyContent: 'space-between', padding: 16 },
  pickerBtn: { color: isDark ? 'rgba(255,255,255,0.7)' : '#4B5563', fontSize: 15, fontFamily: 'Urbanist-Bold' },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpi: { width: '48%', flexGrow: 1, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)', borderRadius: 14, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)', padding: 12 },
  kpiIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.06)', alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  kpiLabel: { color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280', fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.6 },
  kpiValue: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 22, fontFamily: 'Poppins-SemiBold' },
  kpiSub: { color: isDark ? 'rgba(255,255,255,0.4)' : '#6B7280', fontSize: 11, fontFamily: 'Urbanist-Medium' },
  card: { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)', borderRadius: 14, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)', padding: 14 },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  sectionText: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 14, fontFamily: 'Urbanist-Bold' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', height: 120, gap: 4 },
  barCol: { flex: 1, alignItems: 'center', height: '100%' },
  barArea: { flex: 1, width: '100%', flexDirection: 'row', alignItems: 'flex-end', gap: 1 },
  bar: { flex: 1, borderTopLeftRadius: 2, borderTopRightRadius: 2, minHeight: 2 },
  barLabel: { color: isDark ? 'rgba(255,255,255,0.4)' : '#6B7280', fontSize: 10, marginTop: 3 },
  legend: { flexDirection: 'row', justifyContent: 'center', gap: 20, marginTop: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 2 },
  legendText: { color: isDark ? 'rgba(255,255,255,0.55)' : '#4B5563', fontSize: 11, fontFamily: 'Urbanist-Medium' },
  empty: { color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280', fontSize: 13, fontFamily: 'Urbanist-Medium', textAlign: 'center', paddingVertical: 14 },
  alertRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)' },
  rowName: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 13, fontFamily: 'Urbanist-SemiBold' },
  rowMeta: { color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280', fontSize: 11, fontFamily: 'Urbanist-Medium' },
  rowValue: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 14, fontFamily: 'Urbanist-Bold' },
  rank: { width: 30, height: 30, borderRadius: 9, backgroundColor: 'rgba(59,130,246,0.18)', alignItems: 'center', justifyContent: 'center' },
  rankText: { color: isDark ? '#93C5FD' : '#1D4ED8', fontSize: 11, fontFamily: 'Urbanist-Bold' },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: 'rgba(251,146,60,0.18)' },
  badgeText: { color: isDark ? '#FDBA74' : '#C2410C', fontSize: 11, fontFamily: 'Urbanist-Bold' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: isDark ? 'rgba(0,0,0,0.2)' : '#FFFFFF', borderWidth: 1, borderColor: 'rgba(239,68,68,0.35)' },
  tagText: { color: isDark ? '#FCA5A5' : '#DC2626', fontSize: 12, fontFamily: 'Urbanist-SemiBold' },
});

// Built once per theme (makeStyles is defined above, so these run after it).
const STYLES_DARK = makeStyles(true);
const STYLES_LIGHT = makeStyles(false);
