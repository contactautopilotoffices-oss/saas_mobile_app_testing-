/**
 * PPM Digital Audit tab — port of the "Digital Audit" view of web
 * AuditDashboard.tsx (GET /api/ppm/audit): month picker, KPIs, searchable /
 * filterable audit checklist, and "Export Audit" as CSV (web builds the same
 * CSV in the browser; here it is written to the cache and shared).
 *
 * Web's AuditDashboard also hosts "Internal Audit" and "Document Bank" views;
 * those are separate modules and are not part of this tab.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, TouchableOpacity, StyleSheet } from 'react-native';
import { toast } from '@/lib/toast';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { ChevronLeft, ChevronRight, Download, ExternalLink, Search, CheckCircle2, AlertCircle } from 'lucide-react-native';
import { ppmService, type PPMAuditData } from '@/services/ppmService';
import { openDocumentUrl } from './pickDocument';
import {
  Card,
  SectionTitle,
  Kpi,
  KpiRow,
  Field,
  Chip,
  Button,
  EmptyState,
  Loading,
  STATUS_PALETTE,
  formatDateIN,
  todayISTStr,
  panelStyles,
  type PPMColors,
} from './ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default function PPMAuditPanel({ propertyId, colors }: { propertyId: string; colors: PPMColors }) {
  const [auditMonth, setAuditMonth] = useState(todayISTStr().slice(0, 7));
  const [data, setData] = useState<PPMAuditData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'compliant' | 'missing'>('all');
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await ppmService.fetchAudit(propertyId, auditMonth);
    setLoading(false);
    if (res.success && res.data) setData(res.data);
    else {
      setData(null);
      setError(String(res.error || 'Failed to load audit'));
    }
  }, [propertyId, auditMonth]);

  useEffect(() => {
    load();
  }, [load]);

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items || []).filter((item) => {
      const matchesSearch = !q || String(item.system_name || '').toLowerCase().includes(q);
      const matchesStatus =
        filter === 'all' || (filter === 'compliant' && item.has_report) || (filter === 'missing' && !item.has_report);
      return matchesSearch && matchesStatus;
    });
  }, [data, search, filter]);

  const handleExport = async () => {
    if (!data?.items.length) return;
    setExporting(true);
    try {
      const headers = ['System Name', 'Scheduled Date', 'Status', 'Report Attached', 'Attachment URL'];
      const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [
        headers.join(','),
        ...data.items.map((i) =>
          [i.system_name, i.scheduled_date, i.status, i.has_report ? 'Yes' : 'No', i.attachment_url || 'N/A'].map(q).join(','),
        ),
      ].join('\n');
      const file = new File(Paths.cache, `PPM_Audit_${auditMonth}.csv`);
      if (file.exists) file.delete();
      file.create();
      file.write(csv);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'text/csv',
          dialogTitle: `PPM Audit ${auditMonth}`,
          UTI: 'public.comma-separated-values-text',
        });
      } else {
        toast.info('Sharing is not available on this device');
      }
    } catch (err: any) {
      toast.fromError(err, "Couldn't export the audit.");
    } finally {
      setExporting(false);
    }
  };

  const [y, m] = auditMonth.split('-').map(Number);
  const s = data?.summary;

  return (
    <ScrollView
      contentContainerStyle={panelStyles.scroll}
      refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={load} tintColor={colors.primary} />}
      keyboardShouldPersistTaps="handled"
    >
      <View style={st.header}>
        <TouchableOpacity onPress={() => setAuditMonth((v) => shiftMonth(v, -1))} style={st.navBtn}>
          <ChevronLeft size={18} color={colors.textSecondary} />
        </TouchableOpacity>
        <Text style={[st.month, { color: colors.text }]}>
          {MONTHS[m - 1]} {y}
        </Text>
        <TouchableOpacity onPress={() => setAuditMonth((v) => shiftMonth(v, 1))} style={st.navBtn}>
          <ChevronRight size={18} color={colors.textSecondary} />
        </TouchableOpacity>
        <Button
          colors={colors}
          label="Export Audit"
          onPress={handleExport}
          loading={exporting}
          disabled={loading || !data?.items.length}
          icon={<Download size={14} color="#FFFFFF" />}
          style={{ marginLeft: 'auto', paddingVertical: 8 }}
        />
      </View>

      {error ? <Text style={{ color: colors.error, fontFamily: 'Urbanist-Medium' }}>{error}</Text> : null}
      {loading && !data ? <Loading colors={colors} /> : null}

      {s ? (
        <>
          <KpiRow>
            <Kpi colors={colors} label="Total Tasks" value={s.total} sub="Scheduled" />
            <Kpi colors={colors} label="Completed" value={s.completed} sub="With Reports" tint={STATUS_PALETTE.done} />
            <Kpi colors={colors} label="Pending" value={s.pending} sub="Missing Reports" tint={STATUS_PALETTE.pending} />
            <Kpi colors={colors} label="Compliance" value={`${s.compliance_pct}%`} sub="Audit Score" tint={colors.info} />
          </KpiRow>

          <Card colors={colors}>
            <SectionTitle colors={colors}>Audit Checklist</SectionTitle>
            <View style={st.searchRow}>
              <Search size={16} color={colors.textTertiary} />
              <Field
                colors={colors}
                value={search}
                onChangeText={setSearch}
                placeholder="Search system..."
                style={{ flex: 1 }}
              />
            </View>
            <View style={st.chips}>
              <Chip colors={colors} label="All Items" active={filter === 'all'} onPress={() => setFilter('all')} />
              <Chip
                colors={colors}
                label="Compliant (Reported)"
                active={filter === 'compliant'}
                onPress={() => setFilter('compliant')}
                tint={STATUS_PALETTE.done}
              />
              <Chip
                colors={colors}
                label="Missing"
                active={filter === 'missing'}
                onPress={() => setFilter('missing')}
                tint={STATUS_PALETTE.postponed}
              />
            </View>

            {items.length === 0 ? (
              <EmptyState colors={colors} title="No audit items match criteria" />
            ) : (
              items.map((item) => (
                <View key={item.id} style={[st.item, { borderBottomColor: colors.border }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[st.itemName, { color: colors.text }]} numberOfLines={2}>
                      {item.system_name}
                    </Text>
                    <Text style={[st.itemMeta, { color: colors.textTertiary }]}>
                      {formatDateIN(item.scheduled_date)} · {String(item.status || '').toUpperCase()}
                    </Text>
                  </View>
                  <View style={st.itemRight}>
                    {item.has_report ? (
                      <CheckCircle2 size={16} color={STATUS_PALETTE.done} />
                    ) : (
                      <AlertCircle size={16} color={STATUS_PALETTE.postponed} />
                    )}
                    <Text
                      style={[st.verify, { color: item.has_report ? STATUS_PALETTE.done : STATUS_PALETTE.postponed }]}
                    >
                      {item.has_report ? 'Report Verified' : 'Missing Report'}
                    </Text>
                    {item.attachment_url ? (
                      <TouchableOpacity onPress={() => openDocumentUrl(item.attachment_url as string)} style={{ padding: 4 }}>
                        <ExternalLink size={16} color={colors.primary} />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              ))
            )}
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  navBtn: { padding: 8 },
  month: { fontSize: 16, fontFamily: 'Poppins-SemiBold', minWidth: 120, textAlign: 'center' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10, marginBottom: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  itemName: { fontSize: 14, fontFamily: 'Urbanist-Bold' },
  itemMeta: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  itemRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  verify: { fontSize: 11, fontFamily: 'Urbanist-Bold' },
});
