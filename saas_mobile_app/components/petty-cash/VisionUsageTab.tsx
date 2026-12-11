/**
 * "Vision AI Usage" tab — web components/pettyCash/VisionUsageAudit.tsx (GET /api/petty-cash/vision-usage):
 * totals, estimated cost, model breakdown, usage per request (tap to open) and the latest scans.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import PressableScale from '@/components/ui/PressableScale';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { PcCard, StatusPill } from './PcBits';
import { pettyCashService, formatINR } from '@/services/pettyCashService';

export default function VisionUsageTab({ org, onOpenRequest }: { org: string; onOpenRequest: (id: string) => void }) {
  const { colors } = useTheme();
  const q = useServerQuery(['petty-cash', 'vision-usage', org], () => pettyCashService.getVisionUsage(org));
  if (q.isLoading && !q.data) return <LoadingState variant="list" count={3} />;
  if (q.isError && !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const data = q.data!;
  const s = data.summary;
  if (!s.total_scans) {
    return <EmptyState icon="sparkles-outline" title="No Vision AI scans yet" message="Receipt scans made while recording expenses will appear here." />;
  }
  return (
    <View>
      <View style={styles.kpis}>
        {[
          ['Scans', s.total_scans.toLocaleString('en-IN')],
          ['Tokens', s.total_tokens.toLocaleString('en-IN')],
          ['Est. cost', `₹${s.estimated_cost_inr.toFixed(2)}`],
        ].map(([l, v]) => (
          <PcCard key={l} style={styles.kpi}>
            <Text style={[styles.label, { color: colors.textTertiary }]}>{l}</Text>
            <Text style={[styles.value, { color: colors.textPrimary }]}>{v}</Text>
          </PcCard>
        ))}
      </View>
      <PcCard>
        <Text style={[styles.section, { color: colors.textSecondary }]}>MODELS</Text>
        {(Object.entries(s.model_breakdown || {}) as [string, { count: number; tokens: number }][]).map(([model, m]) => (
          <Text key={model} style={[styles.meta, { color: colors.textPrimary }]}>
            {model}: {m.count} scans • {m.tokens.toLocaleString('en-IN')} tokens
          </Text>
        ))}
        <Text style={[styles.meta, { color: colors.textTertiary }]}>
          Prompt {s.prompt_tokens.toLocaleString('en-IN')} • Completion {s.completion_tokens.toLocaleString('en-IN')}
        </Text>
      </PcCard>
      <Text style={[styles.section, { color: colors.textSecondary }]}>USAGE PER REQUEST</Text>
      {data.per_request.map((r) => (
        <PressableScale key={r.requestId} haptic="select" disabled={r.requestId === 'unlinked'} onPress={() => onOpenRequest(r.requestId)}>
          <PcCard>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.reqNo, { color: colors.primary }]}>{r.requestNo}</Text>
                <Text style={[styles.meta, { color: colors.textSecondary }]}>
                  {r.requesterName} • {formatINR(r.amountRequested)}
                </Text>
              </View>
              {r.status !== 'unknown' ? <StatusPill status={r.status} /> : null}
            </View>
            <Text style={[styles.meta, { color: colors.textSecondary }]}>
              {r.scanCount} scans • {r.totalTokens.toLocaleString('en-IN')} tokens • {r.models.join(', ')}
            </Text>
          </PcCard>
        </PressableScale>
      ))}
      <Text style={[styles.section, { color: colors.textSecondary }]}>RECENT SCANS</Text>
      {data.recent_scans.map((scan) => (
        <PcCard key={scan.id}>
          <Text style={[styles.meta, { color: colors.textPrimary }]} numberOfLines={1}>
            {scan.fileName || 'Receipt Image'} — {scan.requestNo}
          </Text>
          <Text style={[styles.meta, { color: colors.textSecondary }]}>
            {scan.actorName} • {new Date(scan.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
          </Text>
          <Text style={[styles.meta, { color: colors.textTertiary }]}>
            {scan.tokens} tokens • {scan.confidence ?? 80}% conf
            {scan.extractedAmount ? ` • ₹${scan.extractedAmount}` : ''}
          </Text>
        </PcCard>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  kpis: { flexDirection: 'row', gap: 8 },
  kpi: { flex: 1, padding: 10 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase' },
  value: { fontFamily: 'Urbanist-Bold', fontSize: 16, marginTop: 4 },
  section: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, marginBottom: 8, marginTop: 4 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 3 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  reqNo: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
