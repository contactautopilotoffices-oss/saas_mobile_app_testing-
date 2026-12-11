// @ts-nocheck
/**
 * Monthly Requisition Feedback — port of web ProcurementFeedbackTab (+ MonthlyFeedbackFormModal
 * via FeedbackFormSheet).
 *
 * Stats cards, search (property / submitter), property + month + "flagged issues only" filters,
 * list, detail sheet, CSV export (shared via the share sheet instead of a browser download).
 * isPropertyAdmin: list is scoped to the current property and "Fill Monthly Feedback" is shown
 * (web shows the button only to property admins). Otherwise (procurement / super admin) the list
 * is org-wide with a property filter.
 *
 * Renders inside a tab body: owns its FlatList with pull-to-refresh.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, FlatList, RefreshControl, StyleSheet } from 'react-native';
import { friendlyError } from '@/lib/errors';
import { LoadingState } from '@/components/ui/StateViews';
import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { keepPreviousData, useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { Chip, Btn, Banner, Sheet, usePalette, ui, ACCENT, SUCCESS, WARN, DANGER, INFO, toneText } from './CatalogUi';
import FeedbackFormSheet from './FeedbackFormSheet';
import DropdownPicker from '@/components/ui/DropdownPicker';
import { fetchFeedback, fetchOrgProperties, type FeedbackItem, type FeedbackStats } from '@/services/procurementCatalogService';

interface Props {
  organizationId: string;
  propertyId: string;
  isPropertyAdmin: boolean;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const EMPTY_STATS: FeedbackStats = { total: 0, negativeCount: 0, hkOkPercent: 100, manpowerOkPercent: 100, amcOkPercent: 100 };

const good = (v: string) => ['Yes', 'High', 'Good'].includes(v);
const toneOf = (v: string) => (good(v) ? SUCCESS : ['Medium', 'Average'].includes(v) ? WARN : DANGER);

export default function FeedbackTab({ organizationId, propertyId, isPropertyAdmin }: Props) {
  const p = usePalette();
  const queryClient = useQueryClient();
  // Export failures (local); load failures come from the query below.
  const [actionError, setActionError] = useState('');
  // The query error object the user closed; a new failure is a new object and shows again.
  const [dismissedError, setDismissedError] = useState<Error | null>(null);

  const [search, setSearch] = useState('');
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(isPropertyAdmin ? propertyId : '');
  const [month, setMonth] = useState('all');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [detail, setDetail] = useState<FeedbackItem | null>(null);
  // Keep showing the last item while the detail sheet slides out.
  const lastDetail = useRef<FeedbackItem | null>(null);
  if (detail) lastDetail.current = detail;
  const shown = detail || lastDetail.current;

  useEffect(() => {
    if (isPropertyAdmin) setSelectedPropertyId(propertyId);
  }, [isPropertyAdmin, propertyId]);

  // Property filter chips. A failure only hides the filter, as before.
  const { data: properties = [] } = useServerQuery(
    ['procurement', organizationId ?? '', 'org-properties'],
    () => fetchOrgProperties(organizationId).catch(() => []),
    { enabled: !!organizationId }
  );

  const feedbackRoot = ['procurement', organizationId ?? '', 'feedback'];
  const feedbackQuery = useServerQuery<{ items: FeedbackItem[]; stats: FeedbackStats }>(
    [...feedbackRoot, selectedPropertyId || 'all', month, String(issuesOnly)],
    async () => {
      const res = await fetchFeedback({
        organizationId,
        propertyId: selectedPropertyId || undefined,
        month,
        hasIssues: issuesOnly,
      });
      if (res.error) throw new Error(res.error);
      return { items: res.data?.data || [], stats: res.data?.stats || EMPTY_STATS };
    },
    { enabled: !!(organizationId || selectedPropertyId), placeholderData: keepPreviousData }
  );
  const items = feedbackQuery.data?.items ?? [];
  const stats = feedbackQuery.data?.stats ?? EMPTY_STATS;
  const loading = feedbackQuery.isLoading;
  const { refreshing, onRefresh } = usePullToRefresh(feedbackQuery.refetch);
  const queryError = feedbackQuery.error && feedbackQuery.error !== dismissedError ? friendlyError(feedbackQuery.error, 'Could not load feedback.') : '';
  const error = actionError || queryError;
  const clearError = () => {
    setActionError('');
    if (feedbackQuery.error) setDismissedError(feedbackQuery.error);
  };

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return items.filter(
      (i) =>
        (i.properties?.name || '').toLowerCase().includes(q) ||
        (i.submitter?.full_name || '').toLowerCase().includes(q) ||
        (i.submitter?.email || '').toLowerCase().includes(q)
    );
  }, [items, search]);

  const formProperties = useMemo(() => {
    if (isPropertyAdmin) {
      const own = properties.find((x) => x.id === propertyId);
      return [own || { id: propertyId, name: 'Assigned Property' }];
    }
    return properties;
  }, [isPropertyAdmin, properties, propertyId]);

  const exportCsv = async () => {
    if (items.length === 0) return;
    const headers = [
      'Property Name', 'Month', 'Year', 'Submitted By Name', 'Submitted By Email',
      'Submission Timestamp', 'HK Received As Approved', 'HK Material Quality',
      'Manpower Quality', 'Manpower Reliever On Time', 'AMC Report On Time',
      'AMC Service On Schedule', 'Issues Flagged', 'Remarks',
    ];
    const q = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = items.map((i) => [
      q(i.properties?.name), q(MONTH_NAMES[i.month - 1] || i.month), q(i.year), q(i.submitter?.full_name), q(i.submitter?.email),
      q(new Date(i.created_at).toLocaleString('en-IN')), q(i.hk_received_as_approved), q(i.hk_material_quality),
      q(i.manpower_quality_satisfaction), q(i.manpower_reliever_on_time), q(i.amc_service_report_on_time),
      q(i.amc_services_on_schedule), q(i.has_negative_issues ? 'Yes' : 'No'), q(i.remarks),
    ].join(','));
    try {
      const file = new File(Paths.cache, `Monthly_Requisition_Feedback_Responses_${new Date().toISOString().slice(0, 10)}.csv`);
      if (file.exists) file.delete();
      file.create();
      file.write([headers.join(','), ...rows].join('\n'));
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: 'Feedback responses', UTI: 'public.comma-separated-values-text' });
      }
    } catch (e: any) {
      setActionError(friendlyError(e, 'Could not export responses.'));
    }
  };

  const StatCard = ({ label, value, sub, color, icon }) => (
    <View style={[styles.stat, { backgroundColor: p.card, borderColor: p.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase', flex: 1 }} numberOfLines={1}>
          {label}
        </Text>
        <Ionicons name={icon} size={14} color={color} />
      </View>
      <Text style={{ color, fontFamily: 'Poppins-SemiBold', fontSize: 22, marginTop: 6 }}>{value}</Text>
      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 10 }} numberOfLines={1}>{sub}</Text>
    </View>
  );

  const header = (
    <View>
      <Text style={{ color: p.text, fontFamily: 'Poppins-SemiBold', fontSize: 20 }}>Monthly Requisition Feedback</Text>
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 12 }}>
        Property admin evaluations for monthly material requisitions, manpower quality & AMC vendor compliance
      </Text>

      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        {isPropertyAdmin && <Btn label="Fill Monthly Feedback" icon="document-text-outline" onPress={() => setFormOpen(true)} style={{ flex: 1.4 }} />}
        <Btn label="Export CSV" icon="download-outline" outline color={SUCCESS} disabled={items.length === 0} onPress={exportCsv} style={{ flex: 1 }} />
      </View>

      <Banner text={error} onClose={clearError} />

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <StatCard label="Total Evaluated" value={stats.total} sub="Monthly Property Reports" color={p.text} icon="document-text-outline" />
        <StatCard label="Issues Flagged" value={stats.negativeCount} sub="Requires Vendor Action" color={DANGER} icon="warning-outline" />
        <StatCard label="Housekeeping" value={`${stats.hkOkPercent}%`} sub="Material & Quantity Match" color={SUCCESS} icon="shield-checkmark-outline" />
        <StatCard label="Manpower" value={`${stats.manpowerOkPercent}%`} sub="Good/Average & Punctual" color={INFO} icon="thumbs-up-outline" />
        <StatCard label="AMC Compliance" value={`${stats.amcOkPercent}%`} sub="On-time Service & Reports" color={WARN} icon="time-outline" />
      </View>

      <View style={[styles.search, { backgroundColor: p.input, borderColor: p.border }]}>
        <Ionicons name="search" size={16} color={p.subtext} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search property, submitter..."
          placeholderTextColor={p.muted}
          style={{ flex: 1, color: p.text, marginLeft: 8, paddingVertical: 0 }}
        />
      </View>

      {!isPropertyAdmin && properties.length > 0 && (
        <DropdownPicker
          label="Property Scope"
          value={selectedPropertyId}
          options={properties.map((pr) => ({ id: pr.id, name: pr.name, icon: 'business-outline' as const }))}
          onSelect={setSelectedPropertyId}
          allOptionLabel="All Properties"
          allOptionValue=""
          placeholder="Filter by Property..."
          modalTitle="Select Feedback Property"
          compact
          accentColor={ACCENT}
          containerStyle={{ marginBottom: 8 }}
        />
      )}

      <Text style={[ui.label, { color: p.subtext }]}>Month</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Chip small label="All Months" active={month === 'all'} onPress={() => setMonth('all')} />
        {MONTH_NAMES.map((m, i) => (
          <Chip key={m} small label={m} active={month === String(i + 1)} onPress={() => setMonth(String(i + 1))} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', marginBottom: 6 }}>
        <Chip small icon="warning-outline" color={DANGER} label="Flagged Issues Only" active={issuesOnly} onPress={() => setIssuesOnly((v) => !v)} />
      </View>
    </View>
  );

  const renderItem = ({ item }: { item: FeedbackItem }) => (
    <TouchableOpacity activeOpacity={0.85} onPress={() => setDetail(item)} style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{item.properties?.name || 'Property'}</Text>
          <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 }}>
            {MONTH_NAMES[item.month - 1]} {item.year} · {item.submitter?.full_name || 'Property Admin'}
          </Text>
          <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 10, marginTop: 2 }}>
            {new Date(item.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}{' '}
            {new Date(item.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
          </Text>
        </View>
        <View style={[styles.pill, { backgroundColor: (item.has_negative_issues ? DANGER : SUCCESS) + '1F' }]}>
          <Ionicons name={item.has_negative_issues ? 'warning' : 'checkmark-circle'} size={11} color={item.has_negative_issues ? DANGER : SUCCESS} />
          <Text style={{ color: item.has_negative_issues ? DANGER : SUCCESS, fontFamily: 'Urbanist-Bold', fontSize: 10, marginLeft: 4 }}>
            {item.has_negative_issues ? 'Issue Flagged' : 'Satisfactory'}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
        <Text style={[styles.metric, { color: toneOf(item.hk_received_as_approved) }]}>HK Approved: {item.hk_received_as_approved}</Text>
        <Text style={[styles.metric, { color: toneOf(item.hk_material_quality) }]}>Quality: {item.hk_material_quality}</Text>
        <Text style={[styles.metric, { color: toneOf(item.manpower_quality_satisfaction) }]}>Manpower: {item.manpower_quality_satisfaction}</Text>
        <Text style={[styles.metric, { color: toneOf(item.manpower_reliever_on_time) }]}>Reliever: {item.manpower_reliever_on_time}</Text>
        <Text style={[styles.metric, { color: toneOf(item.amc_service_report_on_time) }]}>AMC Report: {item.amc_service_report_on_time}</Text>
        <Text style={[styles.metric, { color: toneOf(item.amc_services_on_schedule) }]}>AMC Schedule: {item.amc_services_on_schedule}</Text>
      </View>
    </TouchableOpacity>
  );

  const DetailRow = ({ label, value, remark }) => (
    <View style={{ marginBottom: 10 }}>
      <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>
        {label}: <Text style={{ fontFamily: 'Urbanist-Bold', color: toneOf(value) }}>{value}</Text>
      </Text>
      {remark ? <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, fontStyle: 'italic', marginTop: 2 }}>Remark: "{remark}"</Text> : null}
    </View>
  );

  const cleanRemarks = shown ? String(shown.remarks || '').split('\n\nQuestion Remarks:')[0].split('Question Remarks:')[0].trim() : '';

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={loading && items.length === 0 ? [] : filtered}
        keyExtractor={(i) => i.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={
          loading ? (
            <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 0 }} />
          ) : (
            <Text style={{ color: p.subtext, textAlign: 'center', marginTop: 32 }}>No monthly feedback records found.</Text>
          )
        }
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={ACCENT} colors={[ACCENT]} />}
        keyboardShouldPersistTaps="handled"
      />

      {isPropertyAdmin && (
        <FeedbackFormSheet
          visible={formOpen}
          onClose={() => setFormOpen(false)}
          onSuccess={() => queryClient.invalidateQueries({ queryKey: feedbackRoot })}
          properties={formProperties}
          selectedPropertyId={propertyId}
        />
      )}

      <Sheet
        visible={!!detail}
        onClose={() => setDetail(null)}
        title={shown ? `${shown.properties?.name || 'Property'} · ${MONTH_NAMES[shown.month - 1]} ${shown.year}` : ''}
        subtitle={shown ? `Submitted by ${shown.submitter?.full_name || 'Property Admin'} on ${new Date(shown.created_at).toLocaleString('en-IN')}` : ''}
        footer={<Btn label="Close" outline color={p.subtext} onPress={() => setDetail(null)} style={{ flex: 1 }} />}
      >
        {shown && (
          <View>
            <Text style={[ui.sectionTitle, { color: toneText(ACCENT, p.isDark), marginBottom: 8 }]}>Housekeeping, Beverages & Tissue</Text>
            <DetailRow label="Material Received as Approved" value={shown.hk_received_as_approved} remark={shown.hk_received_remark} />
            <DetailRow label="Material Quality Rating" value={shown.hk_material_quality} remark={shown.hk_quality_remark} />
            <Text style={[ui.sectionTitle, { color: toneText(ACCENT, p.isDark), marginBottom: 8, marginTop: 6 }]}>Manpower</Text>
            <DetailRow label="Quality Satisfaction" value={shown.manpower_quality_satisfaction} remark={shown.manpower_quality_remark} />
            <DetailRow label="Reliever On-Time" value={shown.manpower_reliever_on_time} remark={shown.manpower_reliever_remark} />
            <Text style={[ui.sectionTitle, { color: toneText(ACCENT, p.isDark), marginBottom: 8, marginTop: 6 }]}>AMC (Annual Maintenance Contract)</Text>
            <DetailRow label="Service Report On-Time" value={shown.amc_service_report_on_time} remark={shown.amc_report_remark} />
            <DetailRow label="Services Within Scheduled Time" value={shown.amc_services_on_schedule} remark={shown.amc_schedule_remark} />
            {cleanRemarks ? (
              <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border, marginTop: 6 }]}>
                <Text style={[ui.sectionTitle, { color: p.subtext, marginBottom: 6 }]}>Remarks / Comments</Text>
                <Text style={{ color: p.text, fontStyle: 'italic' }}>"{cleanRemarks}"</Text>
              </View>
            ) : null}
          </View>
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  stat: { width: '48.5%', borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 8 },
  search: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginVertical: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  metric: { fontFamily: 'Urbanist-Bold', fontSize: 11, marginRight: 12, marginBottom: 4 },
});
