/**
 * Admin "Overview" tab — mobile subset of web components/pettyCash/ConsolidatedOverview.tsx.
 * Data: GET /api/petty-cash/tracker (pc_report rows). Kept from web: stage pipeline tiles (tap to filter),
 * totals (requested / allocated / approved / disbursed / spent / balance / open proofs), search, property and
 * requester filters, the property / requester groups (web lib/pettyCash/overviewGroups.ts) and the request list.
 * Not on mobile: date range / actor / attention filters, analysis charts, exports.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, TextInput } from 'react-native';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import DropdownPicker from '@/components/ui/DropdownPicker';
import PressableScale from '@/components/ui/PressableScale';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { ChipRow, PcButton, PcCard, PcNotice, StatusPill } from './PcBits';
import { pettyCashService, formatINR, pettyCashDate, type PettyCashTrackerRow } from '@/services/pettyCashService';

const STAGES = [
  { status: 'submitted', label: 'To Allocate', desc: 'Awaiting allocation review', color: '#F59E0B' },
  { status: 'pending_approval', label: 'To Approve', desc: 'Awaiting managerial sign-off', color: '#6366F1' },
  { status: 'approved', label: 'To Pay', desc: 'Ready for treasury payout', color: '#10B981' },
  { status: 'settlement_submitted', label: 'Settlement Review', desc: 'Bills submitted for closure', color: '#A855F7' },
] as const;

/** Web lib/pettyCash/overviewGroups.ts, unchanged. */
function overviewGroups(rows: PettyCashTrackerRow[], dimension: 'property' | 'requester') {
  const groups = new Map<string, { id: string; name: string; requests: number; pending: number; paid: number; spent: number; balance: number; proofs: number }>();
  for (const row of rows) {
    const id = dimension === 'property' ? row.property_id : row.requester_id;
    const group = groups.get(id) || {
      id,
      name: dimension === 'property' ? row.property_name || 'Unnamed property' : row.requester_name || 'Unnamed user',
      requests: 0,
      pending: 0,
      paid: 0,
      spent: 0,
      balance: 0,
      proofs: 0,
    };
    group.requests++;
    if (['draft', 'submitted', 'pending_approval', 'sent_back', 'approved', 'paid', 'settlement_submitted'].includes(row.status)) group.pending++;
    for (const key of ['paid', 'spent', 'balance'] as const) group[key] += Math.round(Number(row[key] || 0) * 100);
    group.proofs += Number(row.unresolved_proofs || 0);
    groups.set(id, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((group) => ({ ...group, paid: group.paid / 100, spent: group.spent / 100, balance: group.balance / 100 }));
}

export default function OverviewTab({ org, countsIssue, onOpen }: { org: string; countsIssue?: string | null; onOpen: (id: string) => void }) {
  const { colors } = useTheme();
  const q = useServerQuery(['petty-cash', 'tracker', org], () => pettyCashService.getTracker(org), { staleTime: 30 * 1000 });
  const rows = useMemo(
    () =>
      (q.data?.rows || []).map((row) => ({
        ...row,
        requester_name: row.requester_name || 'Unnamed user',
        property_name: (row.property_name || 'Unnamed property').replace(/\s*\.\s*$/, ''),
      })),
    [q.data]
  );
  const [search, setSearch] = useState('');
  const [property, setProperty] = useState('');
  const [requester, setRequester] = useState('');
  const [status, setStatus] = useState('');
  const [groupBy, setGroupBy] = useState<'requests' | 'property' | 'requester'>('requests');
  const [limit, setLimit] = useState(30);

  const propertyOptions = useMemo(() => {
    const m = new Map<string, string>();
    rows.forEach((r) => r.property_id && m.set(r.property_id, r.property_name));
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);
  const requesterOptions = useMemo(() => {
    const m = new Map<string, string>();
    rows.forEach((r) => r.requester_id && m.set(r.requester_id, r.requester_name));
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const filtered = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!property || property === r.property_id) &&
          (!requester || requester === r.requester_id) &&
          (!status || status === r.status) &&
          `${r.requester_name} ${r.request_no} ${r.property_name}`.toLowerCase().includes(search.toLowerCase())
      ),
    [rows, property, requester, status, search]
  );
  const totals = useMemo(() => {
    const sum = (key: keyof PettyCashTrackerRow) => filtered.reduce((s, r) => s + Math.round(Number(r[key] || 0) * 100), 0) / 100;
    return {
      requested: sum('requested'),
      allocated: sum('allocated'),
      approved: sum('approved'),
      paid: sum('paid'),
      spent: sum('spent'),
      balance: sum('balance'),
      proofs: filtered.reduce((s, r) => s + Number(r.unresolved_proofs || 0), 0),
    };
  }, [filtered]);
  const groups = useMemo(() => (groupBy === 'requests' ? [] : overviewGroups(filtered, groupBy)), [filtered, groupBy]);

  if (q.isLoading && !q.data) return <LoadingState variant="list" count={4} />;
  if (q.isError && !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const stageRows = (s: string) => rows.filter((r) => r.status === s && (!property || r.property_id === property) && (!requester || r.requester_id === requester));

  return (
    <View>
      {countsIssue ? <PcNotice tone="warning" text={countsIssue} /> : null}
      <View style={styles.grid}>
        {STAGES.map((s, i) => {
          const list = stageRows(s.status);
          const active = status === s.status;
          return (
            <PressableScale
              key={s.status}
              haptic="select"
              onPress={() => setStatus(active ? '' : s.status)}
              accessibilityState={{ selected: active }}
              style={[
                styles.stage,
                { backgroundColor: colors.surface, borderColor: active ? s.color : colors.border, borderWidth: active ? 2 : 1 },
              ]}
            >
              <Text style={[styles.stageStep, { color: s.color }]}>Step {i + 1}</Text>
              <Text style={[styles.stageCount, { color: colors.textPrimary }]}>{list.length}</Text>
              <Text style={[styles.stageLabel, { color: colors.textPrimary }]}>{s.label}</Text>
              <Text style={[styles.stageDesc, { color: colors.textTertiary }]} numberOfLines={2}>
                {s.desc}
              </Text>
            </PressableScale>
          );
        })}
      </View>

      <PcCard>
        <View style={styles.totalsRow}>
          {[
            ['Requested', totals.requested],
            ['Allocated', totals.allocated],
            ['Approved', totals.approved],
          ].map(([l, v]) => (
            <View key={l as string} style={{ flex: 1 }}>
              <Text style={[styles.tLabel, { color: colors.textTertiary }]}>{l}</Text>
              <Text style={[styles.tValue, { color: colors.textPrimary }]}>{formatINR(v as number)}</Text>
            </View>
          ))}
        </View>
        <View style={[styles.totalsRow, { marginTop: 10 }]}>
          {[
            ['Disbursed', totals.paid],
            ['Spent', totals.spent],
            ['Balance', totals.balance],
          ].map(([l, v]) => (
            <View key={l as string} style={{ flex: 1 }}>
              <Text style={[styles.tLabel, { color: colors.textTertiary }]}>{l}</Text>
              <Text style={[styles.tValue, { color: colors.textPrimary }]}>{formatINR(v as number)}</Text>
            </View>
          ))}
        </View>
        <Text style={[styles.tLabel, { color: totals.proofs ? colors.warning : colors.textTertiary, marginTop: 10 }]}>
          {totals.proofs} proofs awaiting review • {filtered.length} requests
        </Text>
      </PcCard>

      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search requester, request no, property"
        placeholderTextColor={colors.textTertiary}
        style={[styles.search, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }]}
      />
      <View style={styles.filters}>
        <DropdownPicker
          compact
          value={property}
          options={propertyOptions}
          onSelect={setProperty}
          placeholder="All properties"
          allOptionLabel="All properties"
          allOptionValue=""
          modalTitle="Property"
          containerStyle={{ flex: 1 }}
        />
        <DropdownPicker
          compact
          value={requester}
          options={requesterOptions}
          onSelect={setRequester}
          placeholder="All requesters"
          allOptionLabel="All requesters"
          allOptionValue=""
          modalTitle="Requester"
          containerStyle={{ flex: 1 }}
        />
      </View>
      {status || property || requester || search ? (
        <PcButton
          compact
          tone="secondary"
          icon="close-circle-outline"
          label="Clear filters"
          onPress={() => {
            setSearch('');
            setProperty('');
            setRequester('');
            setStatus('');
          }}
          style={{ marginBottom: 10, alignSelf: 'flex-start' }}
        />
      ) : null}
      <ChipRow<'requests' | 'property' | 'requester'>
        options={['requests', 'property', 'requester']}
        labels={{ requests: 'Requests', property: 'By property', requester: 'By requester' }}
        value={groupBy}
        onChange={setGroupBy}
      />
      <View style={{ height: 10 }} />

      {groupBy !== 'requests' ? (
        groups.length ? (
          groups.map((g) => (
            <PcCard key={g.id}>
              <Text style={[styles.gName, { color: colors.textPrimary }]}>{g.name}</Text>
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                {g.requests} requests • {g.pending} open • {g.proofs} proofs to review
              </Text>
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                Paid {formatINR(g.paid)} • Spent {formatINR(g.spent)} • Balance {formatINR(g.balance)}
              </Text>
            </PcCard>
          ))
        ) : (
          <EmptyState icon="file-tray-outline" title="No requests match these filters" />
        )
      ) : filtered.length ? (
        <>
          {filtered.slice(0, limit).map((r) => (
            <PressableScale key={r.id} haptic="select" onPress={() => onOpen(r.id)}>
              <PcCard>
                <View style={styles.rowHead}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.reqNo, { color: colors.primary }]}>{r.request_no}</Text>
                    <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
                      {r.property_name} • {r.requester_name} • {pettyCashDate(r.created_at)}
                    </Text>
                  </View>
                  <StatusPill status={r.status} />
                </View>
                <Text style={[styles.meta, { color: colors.textSecondary }]}>
                  Requested {formatINR(r.requested)} • Paid {formatINR(r.paid)} • Spent {formatINR(r.spent)} • Balance {formatINR(r.balance)}
                </Text>
                {r.unresolved_proofs ? (
                  <Text style={[styles.meta, { color: colors.warning }]}>{r.unresolved_proofs} proofs awaiting review</Text>
                ) : null}
                {r.assigned_allocator_name || r.assigned_approver_name ? (
                  <Text style={[styles.meta, { color: colors.textTertiary }]}>
                    Allocator: {r.assigned_allocator_name || '—'} • Approver: {r.assigned_approver_name || '—'}
                  </Text>
                ) : null}
              </PcCard>
            </PressableScale>
          ))}
          {filtered.length > limit ? (
            <PcButton tone="secondary" label={`Show more (${filtered.length - limit} left)`} onPress={() => setLimit((l) => l + 30)} style={{ marginBottom: 24 }} />
          ) : null}
        </>
      ) : (
        <EmptyState icon="file-tray-outline" title="No requests match these filters" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  stage: { width: '48.5%', borderRadius: 16, padding: 12 },
  stageStep: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase' },
  stageCount: { fontFamily: 'Poppins-SemiBold', fontSize: 24, marginTop: 2 },
  stageLabel: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  stageDesc: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 },
  totalsRow: { flexDirection: 'row', gap: 8 },
  tLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase' },
  tValue: { fontFamily: 'Urbanist-Bold', fontSize: 14, marginTop: 2 },
  search: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 14, marginBottom: 10 },
  filters: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  gName: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4 },
  rowHead: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  reqNo: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
