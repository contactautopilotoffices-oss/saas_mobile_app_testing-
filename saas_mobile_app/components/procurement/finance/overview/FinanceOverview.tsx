// @ts-nocheck
/**
 * Finance Overview — mobile port of web saas_one frontend/components/accounts/FinanceOverview.tsx.
 *
 *   <FinanceOverview organizationId={orgId} onOpenTab={(tab, focus) => ...} />
 *
 * Same contract as web:
 *  - Mount gate in the OUTER component (no hooks/fetches for an unauthorised viewer):
 *    accountsCaps(...).canSee && getRolePaymentTrackerConfig(...).showFinanceOverview.
 *  - GET /api/accounts/summary?period=&org_id=[&from=&to=] — period TODAY / THIS MONTH /
 *    ALL TIME / CUSTOM (default month); only the newest request may land; a failed load
 *    clears the figures.
 *  - KPI cards (To Align, Aligned, Completed, POs Raised), "Needs your action" queues gated by
 *    the API's own `can` block, Top vendors / Top departments bars, scanned footnote.
 *  - Click-through: web writes ?tab=&focus= and fires the 'accounts:set-tab' window event. On
 *    mobile the host passes `onOpenTab`, and the same 'accounts:set-tab' { tab, focus } is
 *    emitted on DeviceEventEmitter for a host that listens instead.
 *
 * Not ported: the Supabase realtime refresh on po_payments / po_workflow_state (the mobile
 * app does not open realtime channels here) — the refresh button reloads instead.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, DeviceEventEmitter, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context';
import Skeleton from '@/components/ui/Skeleton';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import { friendlyError } from '@/lib/errors';
import * as haptics from '@/lib/haptics';
import { DateField } from '@/components/tasks/pickers';
import { usePalette, toneText } from '@/components/procurement/CatalogUi';
import {
  accountsCaps,
  getRolePaymentTrackerConfig,
  PAY_STATUS_META,
  CRITICAL_META,
  inr,
} from '@/services/accounts/roles';
import {
  fetchFinanceSummary,
  fmtDay,
  fmtNum,
  todayIso,
  type FinanceSummary,
  type Period,
  type TopRow,
  type TrackerTab,
} from '@/services/financeSheetsService';

const PERIODS: { value: Period; label: string }[] = [
  { value: 'today', label: 'TODAY' },
  { value: 'month', label: 'THIS MONTH' },
  { value: 'all', label: 'ALL TIME' },
  { value: 'custom', label: 'CUSTOM' },
];

const INDIGO = '#6366F1';
const ORANGE = '#F97316';

export interface FinanceOverviewProps {
  organizationId: string;
  /** Mobile stand-in for web's ?tab=&focus= deep link + 'accounts:set-tab' event. */
  onOpenTab?: (tab: TrackerTab, focus: string | null) => void;
}

export default function FinanceOverview({ organizationId, onOpenTab }: FinanceOverviewProps) {
  const { membership, user } = useAuth();
  const orgId =
    organizationId ||
    membership?.org_id ||
    (user?.user_metadata?.organization_id as string | undefined);
  const caps = useMemo(() => accountsCaps(membership, orgId, user), [membership, orgId, user]);
  const roleConfig = useMemo(() => getRolePaymentTrackerConfig(membership, user, orgId), [membership, user, orgId]);
  if (!caps.canSee || !roleConfig.showFinanceOverview) return null;
  // What the caller may action comes from the API's own `can` block — the client caps only gate mounting.
  return <FinanceOverviewInner orgId={orgId} onOpenTab={onOpenTab} />;
}

function FinanceOverviewInner({ orgId, onOpenTab }: { orgId?: string; onOpenTab?: FinanceOverviewProps['onOpenTab'] }) {
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';

  const [period, setPeriod] = useState<Period>('month');
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [data, setData] = useState<FinanceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Only the newest request may land, or a slow "all time" overwrites the "today" asked for.
  const reqId = useRef(0);

  const fetchSummary = useCallback(async () => {
    const id = ++reqId.current;
    setError(null);
    try {
      const d = await fetchFinanceSummary(orgId, period, from, to);
      if (id !== reqId.current) return;
      setData(d);
    } catch (e: any) {
      if (id !== reqId.current) return;
      // Clear the payload too: stale figures under a newly-highlighted period pill mislead.
      setData(null);
      setError(friendlyError(e, 'Could not load the finance overview.'));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [period, from, to, orgId]);

  useEffect(() => {
    setLoading(true);
    fetchSummary();
  }, [fetchSummary]);

  const reload = () => {
    setLoading(true);
    fetchSummary();
  };

  const openTab = useCallback(
    (tab: TrackerTab, focus?: string | null) => {
      haptics.select();
      DeviceEventEmitter.emit('accounts:set-tab', { tab, focus: focus || null });
      onOpenTab?.(tab, focus || null);
    },
    [onOpenTab]
  );

  const windowLabel = !data
    ? ''
    : data.period === 'all'
      ? 'All time'
      : data.period === 'today'
        ? `Today · ${fmtDay(data.window.from)}`
        : `${fmtDay(data.window.from)} → ${fmtDay(data.window.to)}`;

  return (
    <View style={{ marginBottom: 20 }}>
      {/* Header + period switcher */}
      <View style={s.headerRow}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={s.titleRow}>
            <Ionicons name="grid-outline" size={20} color={primary} />
            <Text style={[s.title, { color: p.text }]}>Finance Overview</Text>
          </View>
          <Text style={[s.subtitle, { color: p.subtext }]}>
            Where the money stands{windowLabel ? <Text style={{ color: p.muted }}> · {windowLabel}</Text> : null}
          </Text>
        </View>
        <IconButton
          icon="refresh"
          size={18}
          color={p.subtext}
          accessibilityLabel="Refresh overview"
          onPress={reload}
        />
      </View>

      <View style={[s.periodBar, { backgroundColor: p.input, borderColor: p.border }]}>
        {PERIODS.map((opt) => {
          const active = period === opt.value;
          return (
            <TouchableOpacity
              key={opt.value}
              onPress={() => {
                haptics.select();
                setPeriod(opt.value);
              }}
              style={[s.periodBtn, active && { backgroundColor: primary }]}
              activeOpacity={0.85}
            >
              <Text style={[s.periodText, { color: active ? '#FFF' : p.subtext }]} numberOfLines={1}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {period === 'custom' && (
        <View style={[s.card, s.customRow, { backgroundColor: p.card, borderColor: p.border }]}>
          <DateField label="FROM" value={from} max={to} onChange={setFrom} />
          <DateField label="TO" value={to} min={from} onChange={setTo} />
        </View>
      )}

      {error ? (
        <View style={[s.card, { backgroundColor: p.card, borderColor: p.border, flexDirection: 'row', gap: 10 }]}>
          <Ionicons name="alert-circle" size={20} color={toneText(ORANGE, p.isDark)} />
          <View style={{ flex: 1 }}>
            <Text style={[s.bold, { color: p.text }]}>Couldn’t load the overview</Text>
            <Text style={[s.small, { color: p.subtext, marginTop: 2 }]}>{error}</Text>
            <TouchableOpacity onPress={reload} style={[s.retryBtn, { backgroundColor: primary }]}>
              <Text style={s.retryText}>Try again</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {loading && !data ? (
        <CardsSkeleton />
      ) : data ? (
        <>
          {loading ? <ActivityIndicator size="small" color={primary} style={{ marginBottom: 8 }} /> : null}
          {/* Summary cards */}
          <View style={s.grid}>
            <StatCard
              label="To Align"
              caption="PO value awaiting a payment tranche"
              color={PAY_STATUS_META.to_align.color}
              icon="clipboard-outline"
              count={data.buckets.to_align.count}
              value={data.buckets.to_align.value}
              unit="POs"
              onPress={() => openTab('to_align')}
            />
            {/* Flow, not stock: tranches aligned DURING this window. */}
            <StatCard
              label="Aligned"
              caption="Tranches aligned in this window"
              color={PAY_STATUS_META.aligned.color}
              icon="timer-outline"
              count={data.buckets.aligned.count}
              value={data.buckets.aligned.value}
              unit="tranches"
              onPress={() => openTab('aligned')}
            />
            <StatCard
              label="Completed"
              caption="Paid and UTR recorded"
              color={PAY_STATUS_META.completed.color}
              icon="checkmark-circle-outline"
              count={data.buckets.completed.count}
              value={data.buckets.completed.value}
              unit="payments"
              onPress={() => openTab('completed')}
            />
            <StatCard
              label="POs Raised"
              caption="Total purchase order value in this window"
              color={INDIGO}
              icon="trending-up-outline"
              count={data.totals.po_count}
              value={data.totals.po_value}
              unit="POs"
            />
          </View>

          <ActionPanel data={data} onOpen={openTab} />

          <TopList title="Top vendors" subtitle="By PO value in this window" icon="business-outline" rows={data.top_vendors} />
          <TopList title="Top departments" subtitle="By PO value in this window" icon="grid-outline" rows={data.top_departments} />

          {/* Proof the totals are whole-ledger, not a truncated first page. */}
          <Text style={[s.tiny, { color: p.muted }]}>
            Aggregated across {fmtNum(data.scanned.pos)} purchase orders and {fmtNum(data.scanned.payments)} payment tranches.
          </Text>
        </>
      ) : null}
    </View>
  );
}

function StatCard({ label, caption, color, icon, count, value, unit, onPress }: any) {
  const p = usePalette();
  const fg = toneText(color, p.isDark);
  const body = (
    <>
      <View style={s.statTop}>
        <View style={[s.pill, { backgroundColor: color + '1A' }]}>
          <Ionicons name={icon} size={13} color={fg} />
          <Text style={[s.pillText, { color: fg }]} numberOfLines={1}>
            {label}
          </Text>
        </View>
        {onPress ? <Ionicons name="arrow-forward" size={14} color={p.muted} /> : null}
      </View>
      <Text style={[s.statValue, { color: p.text }]} numberOfLines={2} adjustsFontSizeToFit>
        {inr(value)}
      </Text>
      <Text style={[s.statCount, { color: p.subtext }]}>
        {fmtNum(count)} {unit}
      </Text>
      <Text style={[s.tiny, { color: p.muted, marginTop: 6 }]}>{caption}</Text>
    </>
  );
  const style = [s.card, s.statCard, { backgroundColor: p.card, borderColor: p.border }];
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <PressableScale haptic={false} onPress={onPress} style={style} accessibilityRole="button" accessibilityLabel={`${label}: open tab`}>
      {body}
    </PressableScale>
  );
}

function ActionPanel({ data, onOpen }: { data: FinanceSummary; onOpen: (t: TrackerTab, focus?: string | null) => void }) {
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';
  const showAlign = data.can.align;
  const showComplete = data.can.complete;
  if (!showAlign && !showComplete) return null;

  const nothing =
    (!showAlign || data.queue.align.total_count === 0) && (!showComplete || data.queue.complete.total_count === 0);

  return (
    <View style={[s.card, { backgroundColor: p.card, borderColor: p.border, padding: 0, overflow: 'hidden' }]}>
      <View style={[s.panelHead, { borderColor: p.border, backgroundColor: p.input }]}>
        <Ionicons name="file-tray-outline" size={15} color={primary} />
        <Text style={[s.panelTitle, { color: p.text }]}>NEEDS YOUR ACTION</Text>
      </View>
      <Text style={[s.tiny, { color: p.muted, paddingHorizontal: 14, paddingTop: 8 }]}>
        Whole backlog, oldest / largest first
      </Text>

      {nothing ? (
        <View style={{ paddingVertical: 36, alignItems: 'center' }}>
          <Ionicons name="checkmark-circle-outline" size={36} color={p.muted} />
          <Text style={[s.bold, { color: p.text, marginTop: 8 }]}>You’re all caught up</Text>
          <Text style={[s.small, { color: p.subtext, marginTop: 2 }]}>Nothing is waiting on you right now.</Text>
        </View>
      ) : (
        <View>
          {showAlign && (
            <QueueBlock
              title="POs awaiting alignment"
              color={PAY_STATUS_META.to_align.color}
              total={data.queue.align.total_count}
              totalValue={data.queue.align.total_value}
              shown={data.queue.align.items.length}
              critical={data.queue.align.critical_count}
              emptyMsg="Every PO has its payments aligned."
              onSeeAll={() => onOpen('to_align')}
            >
              {data.queue.align.items.map((po) => (
                <QueueRow
                  key={po.id}
                  onPress={() => onOpen('to_align', po.po_number)}
                  title={po.po_number}
                  critical={po.is_critical}
                  sub={[po.vendor_name, po.project_name || po.department].filter(Boolean).join(' · ') || '—'}
                  meta={po.po_date ? `Raised ${fmtDay(po.po_date)}` : 'No PO date'}
                  age={po.age_days}
                  amount={po.pending_amount}
                  amountLabel="pending"
                  color={PAY_STATUS_META.to_align.color}
                />
              ))}
            </QueueBlock>
          )}
          {showAlign && showComplete ? <View style={{ height: 1, backgroundColor: p.border }} /> : null}
          {showComplete && (
            <QueueBlock
              title="Payments awaiting UTR"
              color={PAY_STATUS_META.aligned.color}
              total={data.queue.complete.total_count}
              totalValue={data.queue.complete.total_value}
              shown={data.queue.complete.items.length}
              emptyMsg="No aligned tranche is waiting to be paid."
              onSeeAll={() => onOpen('aligned')}
            >
              {data.queue.complete.items.map((pm) => (
                <QueueRow
                  key={pm.id}
                  onPress={() => onOpen('aligned', pm.po_number)}
                  title={`${pm.po_number || '—'} · #${pm.tranche_no}`}
                  critical={pm.is_critical}
                  sub={[pm.vendor_name, pm.payment_term].filter(Boolean).join(' · ') || '—'}
                  meta={pm.aligned_by_name ? `Aligned by ${pm.aligned_by_name}` : `Aligned ${fmtDay(pm.aligned_at)}`}
                  age={pm.age_days}
                  amount={pm.requested_amount}
                  amountLabel="to pay"
                  color={PAY_STATUS_META.aligned.color}
                />
              ))}
            </QueueBlock>
          )}
        </View>
      )}
    </View>
  );
}

function QueueBlock({ title, color, total, totalValue, shown, critical, emptyMsg, onSeeAll, children }: any) {
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';
  const fg = toneText(color, p.isDark);
  const critFg = toneText(CRITICAL_META.color, p.isDark);
  return (
    <View style={{ padding: 14 }}>
      <View style={s.queueHead}>
        <View style={[s.dot, { backgroundColor: color }]} />
        <Text style={[s.bold, { color: p.text, flexShrink: 1 }]} numberOfLines={1}>
          {title}
        </Text>
        <View style={[s.countPill, { backgroundColor: color + '1A' }]}>
          <Text style={[s.countText, { color: fg }]}>{fmtNum(total)}</Text>
        </View>
        {critical ? (
          <View
            style={[s.countPill, { backgroundColor: CRITICAL_META.color + '1A', flexDirection: 'row', gap: 3 }]}
            accessibilityLabel="Flagged critical — needs alignment ASAP"
          >
            <Ionicons name="warning" size={11} color={critFg} />
            <Text style={[s.countText, { color: critFg }]}>{fmtNum(critical)}</Text>
          </View>
        ) : null}
      </View>
      <Text style={[s.small, { color: p.muted, marginBottom: 8 }]}>{inr(totalValue)}</Text>

      {total === 0 ? (
        <Text style={[s.small, { color: p.subtext, textAlign: 'center', paddingVertical: 24 }]}>{emptyMsg}</Text>
      ) : (
        <>
          <View style={{ gap: 6 }}>{children}</View>
          {total > shown && (
            <TouchableOpacity onPress={onSeeAll} style={s.seeAll} activeOpacity={0.8}>
              <Text style={[s.seeAllText, { color: toneText(primary, p.isDark) }]}>See all {fmtNum(total)}</Text>
              <Ionicons name="arrow-forward" size={13} color={toneText(primary, p.isDark)} />
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
}

function QueueRow({ title, sub, meta, age, amount, amountLabel, color, critical, onPress }: any) {
  const p = usePalette();
  // Anything sitting more than a fortnight is the thing finance actually needs to chase.
  const stale = age != null && age >= 14;
  const critFg = toneText(CRITICAL_META.color, p.isDark);
  return (
    <PressableScale
      haptic={false}
      onPress={onPress}
      style={[
        s.queueRow,
        { backgroundColor: p.input, borderColor: p.border },
        critical && { borderLeftWidth: 3, borderLeftColor: CRITICAL_META.color },
      ]}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {critical ? <Ionicons name="warning" size={13} color={critFg} /> : null}
          <Text style={[s.bold, { color: p.text, flexShrink: 1 }]} numberOfLines={1}>
            {title}
          </Text>
        </View>
        <Text style={[s.small, { color: p.subtext }]} numberOfLines={1}>
          {sub}
        </Text>
        <Text style={[s.tiny, { color: p.muted, marginTop: 2 }]} numberOfLines={1}>
          {meta}
          {age != null ? (
            <Text style={{ fontFamily: 'Urbanist-Bold', color: stale ? toneText(ORANGE, p.isDark) : p.muted }}> · {fmtNum(age)}d</Text>
          ) : null}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', maxWidth: '45%' }}>
        <Text style={[s.amount, { color: toneText(color, p.isDark) }]} numberOfLines={2}>
          {inr(amount)}
        </Text>
        <Text style={[s.tiny, { color: p.muted }]}>{amountLabel}</Text>
      </View>
    </PressableScale>
  );
}

function TopList({ title, subtitle, icon, rows }: { title: string; subtitle: string; icon: string; rows: TopRow[] }) {
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';
  const max = Math.max(1, ...rows.map((r) => r.po_value));
  return (
    <View style={[s.card, { backgroundColor: p.card, borderColor: p.border }]}>
      <View style={s.titleRow}>
        <Ionicons name={icon} size={15} color={p.text} />
        <Text style={[s.bold, { color: p.text }]}>{title}</Text>
      </View>
      <Text style={[s.tiny, { color: p.muted, marginBottom: 10 }]}>{subtitle}</Text>
      {rows.length === 0 ? (
        <Text style={[s.small, { color: p.subtext, textAlign: 'center', paddingVertical: 24 }]}>
          No purchase orders in this window.
        </Text>
      ) : (
        <View style={{ gap: 12 }}>
          {rows.map((r) => (
            <View key={r.name}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
                <Text style={[s.small, { color: p.text, flex: 1, fontSize: 13 }]} numberOfLines={1}>
                  {r.name}
                </Text>
                <Text style={[s.bold, { color: p.text }]}>{inr(r.po_value)}</Text>
              </View>
              <View style={[s.barTrack, { backgroundColor: p.input }]}>
                <View style={[s.barFill, { backgroundColor: primary, width: `${(r.po_value / max) * 100}%` }]} />
              </View>
              <Text style={[s.tiny, { color: p.muted, marginTop: 3 }]}>
                {fmtNum(r.po_count)} PO{r.po_count === 1 ? '' : 's'} · {inr(r.pending_value)} pending
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function CardsSkeleton() {
  const p = usePalette();
  return (
    <View>
      <View style={s.grid}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={[s.card, s.statCard, { backgroundColor: p.card, borderColor: p.border }]}>
            <Skeleton width={90} height={20} borderRadius={10} />
            <Skeleton width={120} height={24} style={{ marginTop: 10 }} />
            <Skeleton width={60} height={12} style={{ marginTop: 8 }} />
          </View>
        ))}
      </View>
      <View style={[s.card, { backgroundColor: p.card, borderColor: p.border }]}>
        <Skeleton width={150} height={14} />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} width="100%" height={44} borderRadius={10} style={{ marginTop: 10 }} />
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  subtitle: { fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 2 },
  periodBar: { flexDirection: 'row', borderWidth: 1, borderRadius: 999, padding: 3, marginBottom: 12 },
  periodBtn: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 999 },
  periodText: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1 },
  customRow: { flexDirection: 'row', gap: 10 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  statCard: { width: '48.5%', marginBottom: 10, padding: 12 },
  statTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, flexShrink: 1 },
  pillText: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.4 },
  statValue: { fontFamily: 'Poppins-SemiBold', fontSize: 18, marginTop: 10 },
  statCount: { fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 2 },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: 1 },
  panelTitle: { fontFamily: 'Urbanist-Bold', fontSize: 12, letterSpacing: 0.6 },
  queueHead: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  countPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, alignItems: 'center' },
  countText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  queueRow: { flexDirection: 'row', gap: 10, padding: 10, borderRadius: 10, borderWidth: 1 },
  amount: { fontFamily: 'Urbanist-Bold', fontSize: 13, textAlign: 'right' },
  seeAll: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, marginTop: 6 },
  seeAllText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  barTrack: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 4 },
  barFill: { height: '100%', borderRadius: 3 },
  bold: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  tiny: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  retryBtn: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  retryText: { color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 12 },
});
