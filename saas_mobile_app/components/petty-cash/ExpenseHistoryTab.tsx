/**
 * "My Expenses" tab — web components/pettyCash/ExpenseHistory.tsx (GET /api/petty-cash/expenses, 50 per page,
 * Operation / Client filter, totals of the visible rows). CSV/Excel export is web-only.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { ChipRow, PcButton, PcCard } from './PcBits';
import ExpenseCard from './ExpenseCard';
import { pettyCashService, formatINR } from '@/services/pettyCashService';

type Mode = 'all' | 'Operation' | 'Client';

export default function ExpenseHistoryTab({ org, onOpen }: { org: string; onOpen: (requestId: string) => void }) {
  const { colors } = useTheme();
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<Mode>('all');
  const q = useServerQuery(['petty-cash', 'expenses', org, String(page), mode], () =>
    pettyCashService.getMyExpenses(org, page, mode === 'all' ? undefined : mode)
  );
  const rows = q.data?.expenses || [];
  const pages = Math.max(1, q.data?.total_pages || 1);
  const stats = useMemo(() => {
    let total = 0;
    let operation = 0;
    let client = 0;
    for (const row of rows) {
      const amt = Number(row.amount || 0);
      total += amt;
      if (row.spend_mode === 'Client') client += amt;
      else operation += amt;
    }
    return { total, operation, client };
  }, [rows]);

  return (
    <View>
      <View style={styles.kpis}>
        {[
          { label: 'Total Spent', value: stats.total, sub: 'Across visible records' },
          { label: 'Operation', value: stats.operation, sub: 'Maintenance, travel & assets' },
          { label: 'Client', value: stats.client, sub: 'Client hospitality & meetings' },
        ].map((k) => (
          <PcCard key={k.label} style={styles.kpi}>
            <Text style={[styles.kpiLabel, { color: colors.textTertiary }]}>{k.label}</Text>
            <Text style={[styles.kpiValue, { color: colors.textPrimary }]}>{formatINR(k.value)}</Text>
            <Text style={[styles.kpiSub, { color: colors.textTertiary }]} numberOfLines={2}>
              {k.sub}
            </Text>
          </PcCard>
        ))}
      </View>
      <ChipRow<Mode>
        options={['all', 'Operation', 'Client']}
        labels={{ all: 'All Modes', Operation: 'Operation', Client: 'Client' }}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setPage(1);
        }}
      />
      <View style={{ height: 12 }} />
      {q.isLoading && !q.data ? (
        <LoadingState variant="list" count={4} />
      ) : q.isError && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <EmptyState icon="receipt-outline" title="No expenses recorded" message="Record any amount up to the remaining cash. Add bills or receipts if available." />
      ) : (
        rows.map((e) => <ExpenseCard key={e.id} expense={e} org={org} showRequest onOpen={onOpen} />)
      )}
      <View style={styles.pager}>
        <PcButton compact tone="secondary" icon="chevron-back" label="Previous" disabled={q.isFetching || page <= 1} onPress={() => setPage((p) => p - 1)} />
        <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>
          Page {page} of {pages}
        </Text>
        <PcButton compact tone="secondary" icon="chevron-forward" label="Next" disabled={q.isFetching || page >= pages} onPress={() => setPage((p) => p + 1)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  kpis: { flexDirection: 'row', gap: 8 },
  kpi: { flex: 1, padding: 10 },
  kpiLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase' },
  kpiValue: { fontFamily: 'Urbanist-Bold', fontSize: 15, marginTop: 4 },
  kpiSub: { fontFamily: 'Urbanist-Regular', fontSize: 10, marginTop: 2 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, marginBottom: 24 },
});
