import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ArrowLeft, ChevronRight, FileText, CheckCircle, Clock, AlertCircle, Loader2, Download, Trash2, User, Upload } from 'lucide-react-native';
import { toast } from '@/lib/toast';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { useTheme } from '@/context';
import { queryKeys } from '@/utils/queryKeys';
import { ActionButton, Chip, ChipRow, R, useReportColors } from '@/components/reports/ReportUi';
import {
  SnagImportRow, SnagImportsPage, deleteSnagImport, getReportCapabilities, getSnagExportRows, listSnagImports,
  reportErrorMessage, shareCsv, toCsv,
} from '@/services/reportsService';
import { getIntakeCapability } from '@/components/snags/snagIntakeApi';

const PAGE_SIZE = 20;
const STATUS_FILTERS = ['all', 'completed', 'processing', 'pending', 'failed'] as const;

const STATUS_STYLE: Record<string, { color: string; Icon: any }> = {
  completed: { color: '#059669', Icon: CheckCircle },
  failed: { color: '#DC2626', Icon: AlertCircle },
  processing: { color: '#D97706', Icon: Loader2 },
  pending: { color: '#64748B', Icon: Clock },
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const today = () => new Date().toISOString().split('T')[0];
const floorText = (n: number | null) => (n !== null && n !== undefined ? `Floor ${n}` : 'Unspecified');

export default function SnagsReportScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const c = useReportColors(isDark);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>('all');
  const [exporting, setExporting] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const listKey = [...queryKeys.property.reportsSnags(propertyId), 'list', status];
  const query = useInfiniteQuery({
    queryKey: listKey,
    enabled: !!propertyId,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listSnagImports(propertyId, status, pageParam as number, PAGE_SIZE),
    getNextPageParam: (last: SnagImportsPage) => (last.offset + last.imports.length < last.total ? last.offset + last.imports.length : undefined),
    staleTime: 1000 * 60 * 5,
  });
  const caps = useQuery({
    queryKey: ['reports-capabilities', propertyId],
    queryFn: () => getReportCapabilities(propertyId),
    enabled: !!propertyId,
    staleTime: 1000 * 60 * 10,
  });

  // Web ImportReportsView "bulk snag import" → snags/intake; shown only to users the intake routes accept
  const intakeCap = useQuery({
    queryKey: ['snag-intake-capability', propertyId],
    queryFn: () => getIntakeCapability(propertyId),
    enabled: !!propertyId,
    staleTime: 1000 * 60 * 5,
  });
  const canImport = !!intakeCap.data?.canImport;
  const openIntake = () => router.push(`/property/${propertyId}/snags/intake` as any);

  const pages: SnagImportsPage[] = (query.data as { pages: SnagImportsPage[] } | undefined)?.pages || [];
  const imports: SnagImportRow[] = pages.flatMap(p => p.imports);
  const summary = pages[0]?.summary;
  const canDelete = !!caps.data?.canDeleteSnagImports;

  const onRefresh = () => { query.refetch(); };

  // Web handleExportReport: one import's tickets
  const exportOne = async (imp: SnagImportRow) => {
    setExporting(imp.id);
    try {
      const { tickets } = await getSnagExportRows(propertyId, { importId: imp.id });
      if (!tickets.length) throw new Error('No tickets found for this import');
      const csv = toCsv(
        ['ticket id', 'title', 'description', 'category', 'floor', 'location', 'status', 'priority', 'assigned to', 'created at'],
        tickets.map(t => [
          t.id, t.title, t.description?.replace(/,/g, ';') || '', t.category, floorText(t.floor_number), t.location || '-',
          t.status, t.priority, t.assigneeName || 'Unassigned', new Date(t.created_at).toLocaleString(),
        ]),
      );
      await shareCsv(`import_report_${imp.id.slice(0, 8)}_${today()}.csv`, csv);
    } catch (e) {
      toast.fromError(e, "Couldn't export the report.");
    } finally {
      setExporting(null);
    }
  };

  // Web handleExportAllReports: every import in the current filter, with its tickets
  const exportAll = async () => {
    setExporting('all');
    try {
      const { imports: all, tickets } = await getSnagExportRows(propertyId, { status });
      const rows: (string | number | null)[][] = [];
      all.forEach(imp => {
        tickets.filter(t => t.import_batch_id === imp.id).forEach(t => rows.push([
          new Date(imp.created_at).toLocaleDateString(), imp.filename, t.id, t.title, t.description?.replace(/,/g, ';') || '',
          t.category, floorText(t.floor_number), t.location || '-', t.status, t.priority, t.assigneeName || 'Unassigned',
          new Date(t.created_at).toLocaleString(),
        ]));
      });
      const csv = toCsv(
        ['import date', 'filename', 'ticket id', 'title', 'description', 'category', 'floor', 'location', 'status', 'priority', 'assigned to', 'created at'],
        rows,
      );
      await shareCsv(`all_imports_report_${today()}.csv`, csv);
    } catch (e) {
      toast.fromError(e, "Couldn't export the reports.");
    } finally {
      setExporting(null);
    }
  };

  const confirmDelete = (imp: SnagImportRow) => {
    Alert.alert(
      'Delete import?',
      'Are you sure you want to delete this import report? This will also delete all tickets created in this batch.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive', onPress: async () => {
            setDeleting(imp.id);
            try {
              await deleteSnagImport(imp.id);
              await queryClient.invalidateQueries({ queryKey: queryKeys.property.reportsSnags(propertyId) });
            } catch (e) {
              toast.fromError(e, "Couldn't delete the import.");
            } finally {
              setDeleting(null);
            }
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: c.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={onRefresh} tintColor={R.brand} />}
      >
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.back()} hitSlop={10}>
            <ArrowLeft size={20} color={c.text} strokeWidth={2} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: c.text }]}>Snag Reports</Text>
            <Text style={[styles.subtitle, { color: c.sub }]}>Bulk-imported defect reports</Text>
          </View>
        </View>

        <ChipRow>
          {STATUS_FILTERS.map(s => (
            <Chip key={s} label={s === 'all' ? 'All Status' : cap(s)} active={status === s} onPress={() => setStatus(s)} isDark={isDark} />
          ))}
        </ChipRow>

        {/* Summary cards (web: Total Imports, Snags Loaded, Successful, Failed) */}
        {summary && (
          <View style={styles.summary}>
            {[
              { label: 'Total Imports', value: summary.totalImports, color: c.text },
              { label: 'Snags Loaded', value: summary.snagsLoaded, color: c.text },
              { label: 'Successful', value: summary.completed, color: '#059669' },
              { label: 'Failed', value: summary.failed, color: '#EF4444' },
            ].map(s => (
              <View key={s.label} style={[styles.summaryCard, { backgroundColor: c.card, borderColor: c.border }]}>
                <Text style={[styles.summaryLabel, { color: s.color === c.text ? c.muted : s.color }]}>{s.label}</Text>
                <Text style={[styles.summaryValue, { color: s.color }]}>{s.value}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={{ marginBottom: 12, gap: 8 }}>
          {canImport && (
            <ActionButton
              label="New import"
              icon={<Upload size={14} color="#FFF" />}
              onPress={openIntake}
            />
          )}
          <ActionButton
            label="Export All (CSV)"
            icon={<Download size={14} color="#FFF" />}
            onPress={exportAll}
            busy={exporting === 'all'}
            disabled={exporting !== null || imports.length === 0}
          />
        </View>

        {query.isLoading && !query.data ? (
          <LoadingState variant="list" count={4} style={{ paddingHorizontal: 0 }} />
        ) : query.error && !query.data ? (
          <ErrorState error={query.error} fallback="We couldn't load the import history. Please try again." onRetry={() => query.refetch()} retrying={query.isFetching} />
        ) : imports.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: c.card, borderColor: c.border }]}>
            <FileText size={32} color={R.brand} strokeWidth={1.5} />
            <Text style={[styles.emptyTitle, { color: c.text }]}>
              {status !== 'all' ? `No imports with status "${status}" found` : 'No Snag Reports Yet'}
            </Text>
            <Text style={[styles.emptyDesc, { color: c.muted }]}>
              {canImport
                ? 'Snag reports are created when bulk ticket imports are processed. Tap "New import" to upload a snag list.'
                : 'Snag reports are created when bulk ticket imports are processed. Import tickets from the web dashboard to generate reports here.'}
            </Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {imports.map(imp => {
              const st = imp.status || (imp.completed_at ? 'completed' : 'pending');
              const style = STATUS_STYLE[st] || STATUS_STYLE.pending;
              const Icon = style.Icon;
              const isDone = st === 'completed';
              return (
                <View key={imp.id} style={[styles.importCard, { backgroundColor: c.card, borderColor: c.border }]}>
                  <TouchableOpacity
                    style={styles.importTop}
                    activeOpacity={0.7}
                    // Like web: only a completed import has a report to open
                    disabled={!isDone}
                    onPress={() => router.push(`/property/${propertyId}/reports/snags/${imp.id}` as any)}
                  >
                    <View style={[styles.iconWrap, { backgroundColor: '#F9731618' }]}>
                      <FileText size={18} color="#F97316" strokeWidth={1.5} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.importName, { color: c.text }]} numberOfLines={1}>{imp.filename}</Text>
                      <Text style={[styles.importMeta, { color: c.muted }]}>
                        {format(new Date(imp.created_at), 'dd/MM/yyyy | hh:mm a')}
                      </Text>
                      <View style={styles.importerRow}>
                        <User size={11} color={c.muted} />
                        <Text style={[styles.importMeta, { color: c.muted }]} numberOfLines={1}>
                          {imp.importer?.full_name || 'System'}{imp.importer?.email ? ` · ${imp.importer.email}` : ''}
                        </Text>
                      </View>
                    </View>
                    {isDone && <ChevronRight size={16} color={R.brand} strokeWidth={1.5} />}
                  </TouchableOpacity>
                  <View style={[styles.importBottom, { borderTopColor: c.border }]}>
                    <View style={[styles.statusPill, { backgroundColor: style.color + '18' }]}>
                      <Icon size={11} color={style.color} />
                      <Text style={[styles.statusText, { color: style.color }]}>{st}</Text>
                    </View>
                    <Text style={[styles.rows, { color: c.text }]}>
                      {imp.valid_rows} <Text style={{ color: c.muted, fontFamily: 'Urbanist-Regular' }}>valid / {imp.total_rows} rows</Text>
                    </Text>
                    <View style={{ flex: 1 }} />
                    <TouchableOpacity
                      onPress={() => exportOne(imp)}
                      disabled={exporting !== null || !isDone}
                      style={[styles.iconBtn, { backgroundColor: c.chipBg, opacity: exporting !== null || !isDone ? 0.4 : 1 }]}
                    >
                      {exporting === imp.id ? <ActivityIndicator size="small" color={R.brand} /> : <Download size={15} color={c.text} />}
                    </TouchableOpacity>
                    {canDelete && (
                      <TouchableOpacity
                        onPress={() => confirmDelete(imp)}
                        disabled={deleting !== null}
                        style={[styles.iconBtn, { backgroundColor: '#FEE2E2', opacity: deleting !== null ? 0.5 : 1 }]}
                      >
                        {deleting === imp.id ? <ActivityIndicator size="small" color="#DC2626" /> : <Trash2 size={15} color="#DC2626" />}
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })}
            {query.hasNextPage && (
              <TouchableOpacity
                style={[styles.loadMore, { borderColor: R.brand }]}
                onPress={() => query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
              >
                {query.isFetchingNextPage
                  ? <ActivityIndicator size="small" color={R.brand} />
                  : <Text style={[styles.loadMoreText, { color: c.sub }]}>Load More ({(pages[pages.length - 1]?.total || 0) - imports.length} remaining)</Text>}
              </TouchableOpacity>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, paddingBottom: 100 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  title: { fontSize: 22, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 13, fontFamily: 'Urbanist-Regular' },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 12 },
  summaryCard: { width: '48%', flexGrow: 1, borderWidth: 1, borderRadius: 12, padding: 12 },
  summaryLabel: { fontFamily: 'Poppins-SemiBold', fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 },
  summaryValue: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  loadingWrap: { alignItems: 'center', paddingTop: 40 },
  errorText: { color: '#EF4444', fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 16 },
  importCard: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  importTop: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  iconWrap: { width: 40, height: 40, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  importName: { fontFamily: 'Poppins-Medium', fontSize: 14, marginBottom: 2 },
  importMeta: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  importerRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  importBottom: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  statusText: { fontFamily: 'Poppins-SemiBold', fontSize: 10, textTransform: 'uppercase' },
  rows: { fontFamily: 'Poppins-SemiBold', fontSize: 12 },
  iconBtn: { width: 34, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  emptyCard: { borderRadius: 14, borderWidth: 1, padding: 32, alignItems: 'center', gap: 12, marginTop: 20 },
  emptyTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 16, textAlign: 'center' },
  emptyDesc: { fontFamily: 'Urbanist-Regular', fontSize: 13, textAlign: 'center', lineHeight: 20 },
  loadMore: { borderWidth: 2, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  loadMoreText: { color: R.brand, fontFamily: 'Poppins-SemiBold', fontSize: 13 },
});
