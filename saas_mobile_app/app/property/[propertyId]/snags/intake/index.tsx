/**
 * Snag Intake (web: app/property/[propertyId]/snags/intake → SnagIntakeDashboard).
 *
 * upload (pick CSV / .xlsx → server preview) → preview (row errors, Import) →
 * dashboard (departments as lanes, tap-to-move, multi-select + assign).
 *
 * Reached from Reports → Snag Reports → "New import" (web: ImportReportsView
 * "bulk snag import"). Only users the server allows (property access + admin role)
 * get past the access check; every route re-checks.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, BackHandler } from 'react-native';
import { Stack, useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import PressableScale from '@/components/ui/PressableScale';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { queryKeys } from '@/utils/queryKeys';
import SnagUploader from '@/components/snags/SnagUploader';
import SnagPreviewTable from '@/components/snags/SnagPreviewTable';
import SnagIntakeDashboard from '@/components/snags/SnagIntakeDashboard';
import {
  ImportResult, IntakeTicket, PickedSnagFile, SnagPreview, getIntakeCapability, importSnagFile, pickSnagFile, previewSnagFile,
} from '@/components/snags/snagIntakeApi';

type View_ = 'upload' | 'preview' | 'dashboard';

const SUBTITLE: Record<View_, string> = {
  upload: 'Upload CSV/Excel to import snags',
  preview: 'Review classification before importing',
  dashboard: 'Move tickets between departments or assign to MSTs',
};

export default function SnagIntakeScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  // Light mode: tertiary / brand teal are below 4.5:1 on white, so text uses darker tokens.
  const mutedText = isDark ? colors.textTertiary : colors.textSecondary;
  const linkText = isDark ? colors.primary : '#56707A';
  const queryClient = useQueryClient();

  const [view, setView] = useState<View_>('upload');
  const [file, setFile] = useState<PickedSnagFile | null>(null);
  const [preview, setPreview] = useState<SnagPreview | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [tickets, setTickets] = useState<IntakeTicket[]>([]);
  const importingRef = useRef(false);

  const cap = useQuery({
    queryKey: ['snag-intake-capability', propertyId],
    queryFn: () => getIntakeCapability(propertyId),
    enabled: !!propertyId,
    staleTime: 5 * 60 * 1000,
  });

  // Back from the preview returns to the upload step (web "Cancel")
  const goBack = useCallback(() => {
    if (view === 'preview' && !importing) {
      setView('upload');
      setPreview(null);
      return true;
    }
    if (importing) return true;
    router.back();
    return true;
  }, [view, importing, router]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (view === 'preview' || importing) return goBack();
      return false;
    });
    return () => sub.remove();
  }, [view, importing, goBack]);

  const handlePick = async () => {
    setUploadError(null);
    let picked: PickedSnagFile | null = null;
    try {
      picked = await pickSnagFile();
    } catch (e: any) {
      setUploadError(e?.message || 'Could not open the file');
      return;
    }
    if (!picked) return;
    setFile(picked);
    setParsing(true);
    try {
      const data = await previewSnagFile(propertyId, picked);
      setPreview(data);
      setView('preview');
    } catch (e: any) {
      setUploadError(e?.message || 'Upload failed');
    } finally {
      setParsing(false);
    }
  };

  const handleConfirm = async () => {
    if (!file || !preview || importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    try {
      const res = await importSnagFile(propertyId, file);
      setResult(res);
      setTickets(res.tickets);
      setView('dashboard');
      const n = res.ticketsCreated;
      toast.success(
        `Imported ${n} snag${n === 1 ? '' : 's'}`,
        res.assignmentSummary ? `Auto-assigned ${res.assignmentSummary.assigned} to matching technicians.` : undefined,
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.property.reportsSnags(propertyId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.property.tickets(propertyId) });
    } catch (e) {
      toast.fromError(e, 'Import failed');
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };

  const handleImportMore = () => {
    setView('upload');
    setPreview(null);
    setFile(null);
    setUploadError(null);
  };

  const updateTickets = useCallback((updater: (prev: IntakeTicket[]) => IntakeTicket[]) => {
    setTickets((prev) => updater(prev));
  }, []);

  const openReports = () => router.push(`/property/${propertyId}/reports/snags` as any);
  const openReport = (id: string) => router.push(`/property/${propertyId}/reports/snags/${id}` as any);

  let body: React.ReactNode;
  if (cap.isLoading && !cap.data) {
    body = <LoadingState variant="detail" />;
  } else if (cap.error && !cap.data) {
    body = (
      <ErrorState error={cap.error} fallback="We couldn't open snag import. Please try again." onRetry={() => cap.refetch()} retrying={cap.isFetching} />
    );
  } else if (!cap.data?.canImport) {
    body = (
      <View style={styles.center}>
        <EmptyState
          icon="lock-closed-outline"
          title="Snag import is for admins"
          message="Only property and organisation admins can bulk-import snags. Ask your administrator if you need it."
          actionLabel="Go back"
          onAction={() => router.back()}
        />
      </View>
    );
  } else if (view === 'preview' && preview) {
    body = (
      <SnagPreviewTable
        preview={preview}
        fileName={file?.name || ''}
        importing={importing}
        bottomInset={insets.bottom}
        onConfirm={handleConfirm}
        onCancel={() => { setView('upload'); setPreview(null); }}
      />
    );
  } else if (view === 'dashboard') {
    const summary = result?.assignmentSummary;
    const banner = (
      <View style={[styles.banner, { backgroundColor: colors.success + '14', borderColor: colors.success + '33' }]}>
        <Ionicons name="checkmark-circle" size={20} color={colors.success} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.bannerTitle, { color: colors.textPrimary }]}>
            Imported {result?.ticketsCreated ?? tickets.length} snag{(result?.ticketsCreated ?? tickets.length) === 1 ? '' : 's'}
          </Text>
          <Text style={[styles.bannerText, { color: colors.textSecondary }]}>
            {summary
              ? `Auto-assigned ${summary.assigned} to matching technicians${summary.unassigned ? `, ${summary.unassigned} waiting for an MST` : ''}.`
              : 'Tickets are open and waiting for assignment.'}
          </Text>
          <View style={styles.bannerLinks}>
            {!!result?.importBatchId && (
              <PressableScale onPress={() => openReport(result.importBatchId!)} style={styles.linkBtn} accessibilityRole="link">
                <Text style={[styles.link, { color: linkText }]}>View import report</Text>
              </PressableScale>
            )}
            <PressableScale onPress={openReports} style={styles.linkBtn} accessibilityRole="link">
              <Text style={[styles.link, { color: linkText }]}>All snag reports</Text>
            </PressableScale>
          </View>
        </View>
      </View>
    );
    body = (
      <SnagIntakeDashboard
        propertyId={propertyId}
        tickets={tickets}
        onTicketsChange={updateTickets}
        bottomInset={insets.bottom}
        header={banner}
        onImportMore={handleImportMore}
      />
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 24 + insets.bottom }}>
        {!!uploadError && (
          <View style={[styles.errorBox, { backgroundColor: colors.error + '14', borderColor: colors.error + '33' }]}>
            <Ionicons name="warning-outline" size={18} color={colors.error} />
            <Text style={[styles.errorText, { color: colors.error }]}>{uploadError}</Text>
          </View>
        )}
        <SnagUploader busy={parsing} fileName={file?.name ?? null} onPick={handlePick} />
        <PressableScale onPress={openReports} style={[styles.reportsRow, { borderColor: colors.border, backgroundColor: colors.surface }]} accessibilityRole="link">
          <Ionicons name="document-text-outline" size={18} color={colors.textSecondary} />
          <Text style={[styles.reportsText, { color: colors.textPrimary }]}>Import reports</Text>
          <View style={{ flex: 1 }} />
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </PressableScale>
      </ScrollView>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <IconButton icon="chevron-back" accessibilityLabel="Back" onPress={goBack} size={24} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>Snag Intake</Text>
          {!!cap.data?.canImport && (
            <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>{SUBTITLE[view]}</Text>
          )}
        </View>
      </View>
      <View style={{ flex: 1, paddingBottom: view === 'upload' || !cap.data?.canImport ? insets.bottom : 0 }}>{body}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4 },
  title: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 12, fontFamily: 'Urbanist-Regular' },
  center: { flex: 1, justifyContent: 'center' },
  errorBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  errorText: { flex: 1, fontFamily: 'Poppins-Medium', fontSize: 13 },
  banner: { flexDirection: 'row', gap: 10, borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 4, marginBottom: 12 },
  bannerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 14 },
  bannerText: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18, marginTop: 2 },
  bannerLinks: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 2, marginLeft: -8 },
  linkBtn: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  link: { fontFamily: 'Poppins-Medium', fontSize: 13 },
  reportsRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 52, marginTop: 16 },
  reportsText: { fontFamily: 'Poppins-Medium', fontSize: 14 },
});
