import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl,
} from 'react-native';
import { AlertTriangle, CheckCircle2, Clock, TrendingDown, Paperclip, Search, X, Link2, ChevronDown, ChevronUp, CalendarDays, ChevronLeft, ChevronRight, Send } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { useTheme, useAuth } from '@/context';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import * as haptics from '@/lib/haptics';
import AppSheet from '@/components/ui/AppSheet';
import { LoadingState, ErrorState, EmptyState } from '@/components/ui/StateViews';
import { useServerQuery } from '@/hooks/useServerQuery';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { shareLocalFile } from '@/components/procurement/finance/tracker/TrackerUi';
import { istToday } from '@/services/electricityService';
import { CycleView, InboxView, ValidationView, DisputesView, ExplainButton } from '@/components/electricity/ElectricityBillPipeline';
import {
  electricityTrackerService, inr, monthLabel, dmy, URGENCY_META, STATUS_META, PAYMENT_STATUSES,
  type TrackerPayload, type BillRow, type AccountLite, type DeadlineBucketRow, type Deadlines,
  type DiscountPerformance, type ReconciliationRow, type PaymentStatus, type Tone, type BillEvent,
  type PaymentRunsPayload, type PaymentScenario, SCENARIO_ROLES,
} from '@/services/electricityTrackerService';

/**
 * Electricity bill tracker — mobile port of the bill tabs of web ElectricityAnalyticsDashboard /
 * procurement ElectricityTrackerTab. Cycle & target, Inbox, Validation, Disputes and the AI explain
 * button live in ElectricityBillPipeline.tsx; the tabs that render from GET /api/electricity/tracker:
 *   Deadlines (ElectricityBillDeadlines), Register (ElectricityBillRegister, incl. the inline
 *   payment-status / paid-on edit and the source-PDF paperclip), Discount
 *   (ElectricityDiscountPerformance) and Reconciliation (ElectricityReconciliation).
 * One payload feeds all four so the figures agree; after a register edit the tracker is
 * refreshed quietly, as web does.
 */

type Tab = 'cycle' | 'deadlines' | 'register' | 'inbox' | 'validation' | 'disputes' | 'payments' | 'discount' | 'reconciliation';
// Web order (the money's path): the clock on the early-payment discount, then bills as they
// arrive, get checked, get argued over, get paid.
const TABS: { key: Tab; label: string }[] = [
  { key: 'cycle', label: 'Cycle & target' },
  { key: 'deadlines', label: 'Deadlines' },
  { key: 'register', label: 'Register' },
  { key: 'inbox', label: 'Inbox' },
  { key: 'validation', label: 'Validation' },
  { key: 'disputes', label: 'Disputes' },
  { key: 'payments', label: 'Payments' },
  { key: 'discount', label: 'Discount' },
  { key: 'reconciliation', label: 'Reconciliation' },
];

const INCOMPLETE_PAYLOAD = 'The tracker responded without this section. Refresh, and if it persists the tracker migrations are only partly applied.';

function useTone() {
  const { theme } = useTheme();
  const colors = Colors[theme];
  return (t: Tone) => (t === 'error' ? colors.error : t === 'warning' ? colors.warning : t === 'success' ? colors.success : colors.textTertiary);
}

export default function ElectricityBillTracker({ orgId }: { orgId: string }) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [tab, setTab] = useState<Tab>('cycle');
  // Pull-to-refresh also remounts the self-fetching tabs (cycle, validation, disputes, payments).
  const [refreshKey, setRefreshKey] = useState(0);
  const { membership } = useAuth();
  // Web canSetTarget: mirrors the server check in POST /api/electricity/targets.
  const canSetTarget = !!membership?.is_master_admin || ['org_super_admin', 'master_admin'].includes(String(membership?.org_role || ''));
  // Through the query cache (owner 2026-11-24: a page opened once shows its data at once next time);
  // it was a useState + useEffect fetch that started blank on every visit.
  const trackerQ = useServerQuery<TrackerPayload>(
    ['electricity', 'bill-tracker', orgId] as any,
    () => electricityTrackerService.fetchTracker(orgId),
    { enabled: !!orgId },
  );
  const tracker = trackerQ.data ?? null;
  const loading = trackerQ.isLoading;
  const error = trackerQ.error ? friendlyError(trackerQ.error, 'Could not load the electricity tracker') : null;
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      await trackerQ.refetch();
    } finally {
      setRefreshing(false);
    }
  }, [trackerQ]);

  const flaggedMonths = tracker?.reconciliation?.rows?.filter((r) => r.flagged).length || 0;

  const renderTab = () => {
    // These fetch their own data and carry their own guards (web renders them the same way).
    if (tab === 'cycle') return <CycleView key={`c${refreshKey}`} orgId={orgId} canSetTarget={canSetTarget} />;
    if (tab === 'validation') return <ValidationView key={`v${refreshKey}`} orgId={orgId} />;
    if (tab === 'disputes') return <DisputesView key={`d${refreshKey}`} orgId={orgId} />;
    if (tab === 'payments') return <PaymentsView key={`p${refreshKey}`} orgId={orgId} />;
    if (loading && !tracker) return <LoadingState />;
    if (error && !tracker) return <ErrorState message={error} onRetry={() => void load()} />;
    if (!tracker?.provisioned) {
      return <Notice title="The electricity bill tracker is not set up yet" detail={tracker?.reason || 'Apply the electricity bill migrations, then import the bill workbook to populate it.'} />;
    }
    // Inbox sits above the empty-bills guard on purpose (web): zero bills is the state it explains.
    if (tab === 'inbox') return <InboxView key={`i${refreshKey}`} orgId={orgId} accounts={tracker.accounts || []} />;
    if (!tracker.months?.length) {
      return <Notice title="No bills imported yet" detail="The tables exist but hold no bills. Import the electricity bill workbook, or let the mailbox pipeline deliver the first PDF." />;
    }
    const registerRows = tracker.register?.rows;
    switch (tab) {
      case 'deadlines':
        return tracker.deadlines ? <DeadlinesView deadlines={tracker.deadlines} /> : <Notice title="Deadlines are unavailable" detail={INCOMPLETE_PAYLOAD} />;
      case 'register':
        return Array.isArray(registerRows)
          ? <RegisterView orgId={orgId} rows={registerRows} accounts={tracker.accounts || []} months={tracker.months} onCommitted={() => void load(true)} />
          : <Notice title="The bill register is unavailable" detail={INCOMPLETE_PAYLOAD} />;
      case 'discount':
        return tracker.discount_performance?.totals
          ? <DiscountView performance={tracker.discount_performance} />
          : <Notice title="Discount performance is unavailable" detail={INCOMPLETE_PAYLOAD} />;
      case 'reconciliation':
        return Array.isArray(tracker.reconciliation?.rows)
          ? <ReconciliationView orgId={orgId} reconciliation={tracker.reconciliation} bills={registerRows || []} />
          : <Notice title="Reconciliation is unavailable" detail={INCOMPLETE_PAYLOAD} />;
      default:
        return null;
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.tabBar}>
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <TouchableOpacity
              key={t.key}
              onPress={() => { haptics.select(); setTab(t.key); }}
              style={[s.tab, active && { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }]}
            >
              <Text style={[s.tabText, active && { color: '#FFFFFF' }]}>{t.label}</Text>
              {t.key === 'reconciliation' && flaggedMonths > 0 ? (
                <View style={s.badge}><Text style={s.badgeText}>{flaggedMonths}</Text></View>
              ) : null}
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshKey((k) => k + 1); void load(true); }} tintColor={colors.primary} />}
        keyboardShouldPersistTaps="handled"
      >
        {renderTab()}
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------------------------

function useStyles() {
  const { theme } = useTheme();
  const colors = Colors[theme];
  return { colors, s: useMemo(() => makeStyles(colors), [colors]) };
}

function Notice({ title, detail }: { title: string; detail?: string }) {
  const { colors, s } = useStyles();
  return (
    <View style={[s.card, { alignItems: 'center', padding: 24 }]}>
      <AlertTriangle size={22} color={colors.warning} />
      <Text style={[s.title, { textAlign: 'center', marginTop: 10 }]}>{title}</Text>
      {detail ? <Text style={[s.sub, { textAlign: 'center', marginTop: 6 }]}>{detail}</Text> : null}
    </View>
  );
}

function Tile({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  const { colors, s } = useStyles();
  return (
    <View style={s.tile}>
      <Text style={s.tileLabel} numberOfLines={1}>{label}</Text>
      <Text style={[s.tileValue, { color: color || colors.text }]}>{value}</Text>
      {sub ? <Text style={s.sub} numberOfLines={1}>{sub}</Text> : null}
    </View>
  );
}

const accountLine = (r: { provider: string; consumer_ref: string | null }) => `${r.provider}${r.consumer_ref ? ` #${r.consumer_ref}` : ''}`;

// ---------------------------------------------------------------------------------------------
// Deadlines — web ElectricityBillDeadlines
// ---------------------------------------------------------------------------------------------

function DeadlinesView({ deadlines }: { deadlines: Deadlines }) {
  const { colors, s } = useStyles();
  const { overdue, due_soon: dueSoon, discount_expiring: discountExpiring, upcoming, money_at_risk: risk, open_value: openValue } = deadlines;
  const totalOpen = overdue.length + dueSoon.length + discountExpiring.length + upcoming.length;
  return (
    <View>
      <View style={s.tiles}>
        <Tile label="Discount at risk" value={inr(risk.discount_at_risk, true)} sub="expires if not paid in time" color={colors.warning} />
        <Tile label="Penalty exposure" value={inr(risk.penalty_exposure, true)} sub="extra owed once overdue" color={colors.error} />
        <Tile label="Open bill value" value={inr(openValue, true)} sub={`${totalOpen} bill${totalOpen === 1 ? '' : 's'} unpaid`} />
        <Tile label="Overdue" value={String(overdue.length)} sub={overdue.length ? 'act on these first' : 'nothing overdue'} color={overdue.length ? colors.error : colors.success} />
      </View>
      {totalOpen === 0 ? (
        <View style={[s.card, { alignItems: 'center', padding: 24 }]}>
          <CheckCircle2 size={22} color={colors.success} />
          <Text style={[s.title, { marginTop: 8 }]}>Every bill is settled.</Text>
        </View>
      ) : (
        <>
          <DeadlineGroup title="Overdue" icon={<AlertTriangle size={16} color={colors.error} />} rows={overdue} tone={colors.error} cutoffLabel="was due" />
          <DeadlineGroup title="Discount expiring within 3 days" icon={<TrendingDown size={16} color={colors.warning} />} rows={discountExpiring} tone={colors.warning} cutoffLabel="pay by" />
          <DeadlineGroup title="Due within 3 days" icon={<Clock size={16} color={colors.warning} />} rows={dueSoon} tone={colors.warning} cutoffLabel="due" />
          {upcoming.length > 0 ? (
            <DeadlineGroup title="Open, nothing urgent yet" icon={<Clock size={16} color={colors.textTertiary} />} rows={upcoming} tone={colors.textTertiary} cutoffLabel="due" collapsedByDefault />
          ) : null}
        </>
      )}
    </View>
  );
}

function DeadlineGroup({ title, icon, rows, tone, cutoffLabel, collapsedByDefault }: {
  title: string; icon: React.ReactNode; rows: DeadlineBucketRow[]; tone: string; cutoffLabel: string; collapsedByDefault?: boolean;
}) {
  const { colors, s } = useStyles();
  const [open, setOpen] = useState(!collapsedByDefault);
  if (!rows.length) return null;
  const total = rows.reduce((sum, r) => sum + (r.money_at_risk || 0), 0);
  return (
    <View style={[s.card, { padding: 0, marginTop: 12 }]}>
      <TouchableOpacity style={s.groupHead} onPress={() => setOpen((v) => !v)}>
        {icon}
        <Text style={[s.title, { flexShrink: 1 }]}>{title}</Text>
        <Text style={s.sub}>({rows.length})</Text>
        <View style={{ flex: 1 }} />
        {total > 0 ? <Text style={[s.amount, { color: tone }]}>{inr(total, true)} at risk</Text> : null}
        {open ? <ChevronUp size={16} color={colors.textTertiary} /> : <ChevronDown size={16} color={colors.textTertiary} />}
      </TouchableOpacity>
      {open ? rows.map((r) => (
        <View key={r.id} style={s.listRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.rowTitle} numberOfLines={1}>{r.site_label}<Text style={s.sub}> · {accountLine(r)}</Text></Text>
            <Text style={s.sub}>{monthLabel(r.billing_month)} · {cutoffLabel} {dmy(r.cutoff_date)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.amount}>{inr(r.amount_due, true)}</Text>
            {r.money_at_risk > 0 ? <Text style={[s.sub, { color: tone, fontFamily: 'Urbanist-Bold' }]}>{inr(r.money_at_risk, true)} at risk</Text> : null}
          </View>
        </View>
      )) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Register — web ElectricityBillRegister
// ---------------------------------------------------------------------------------------------

function RegisterView({ orgId, rows, accounts, months, onCommitted }: {
  orgId: string; rows: BillRow[]; accounts: AccountLite[]; months: string[]; onCommitted: () => void;
}) {
  const { colors, s } = useStyles();
  const toneColor = useTone();
  const [monthFilter, setMonthFilter] = useState('all');
  const [accountFilter, setAccountFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) =>
      (monthFilter === 'all' || r.billing_month.startsWith(monthFilter)) &&
      (accountFilter === 'all' || r.account_id === accountFilter) &&
      (statusFilter === 'all' || r.payment_status === statusFilter) &&
      (!q || r.site_label.toLowerCase().includes(q) || r.provider.toLowerCase().includes(q)),
    );
  }, [rows, monthFilter, accountFilter, statusFilter, query]);

  const selected = rows.find((r) => r.id === openId) || null;

  const chip = (label: string, active: boolean, onPress: () => void, key: string) => (
    <TouchableOpacity key={key} onPress={onPress} style={[s.chip, active && { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }]}>
      <Text style={[s.chipText, active && { color: '#FFFFFF' }]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View>
      <View style={s.searchBox}>
        <Search size={15} color={colors.textTertiary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search site or board"
          placeholderTextColor={colors.textTertiary}
          style={s.searchInput}
        />
        {query ? (
          <TouchableOpacity onPress={() => setQuery('')} accessibilityLabel="Clear search" hitSlop={10}>
            <X size={14} color={colors.textTertiary} />
          </TouchableOpacity>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
        {chip('All months', monthFilter === 'all', () => setMonthFilter('all'), 'm-all')}
        {months.map((m) => chip(monthLabel(m), monthFilter === m.slice(0, 7), () => setMonthFilter(m.slice(0, 7)), `m-${m}`))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
        {chip('All accounts', accountFilter === 'all', () => setAccountFilter('all'), 'a-all')}
        {accounts.map((a) => chip(`${a.site_label}${a.consumer_ref ? ` #${a.consumer_ref}` : ''}`, accountFilter === a.id, () => setAccountFilter(a.id), `a-${a.id}`))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
        {chip('Any status', statusFilter === 'all', () => setStatusFilter('all'), 's-all')}
        {PAYMENT_STATUSES.map((st) => chip(STATUS_META[st].label, statusFilter === st, () => setStatusFilter(st), `s-${st}`))}
      </ScrollView>
      <Text style={[s.sub, { marginBottom: 8 }]}>{filtered.length} of {rows.length}</Text>

      {filtered.length === 0 ? (
        <EmptyState title="No bills match this filter." compact />
      ) : filtered.map((r) => {
        const status = STATUS_META[r.payment_status];
        const urgency = URGENCY_META[r.urgency];
        return (
          <TouchableOpacity key={r.id} style={[s.card, { marginBottom: 8 }]} activeOpacity={0.8} onPress={() => setOpenId(r.id)}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.rowTitle} numberOfLines={1}>{r.site_label}</Text>
                <Text style={s.sub} numberOfLines={1}>{accountLine(r)} · {monthLabel(r.billing_month)}</Text>
              </View>
              {r.document_id ? <Paperclip size={14} color={colors.textTertiary} /> : null}
              <Text style={s.amount}>{inr(r.total_amount)}</Text>
            </View>
            {/* Web column order: L1 first — early → on due → after due. */}
            <View style={s.amountsRow}>
              <MiniCol label="Early pay" value={inr(r.early_payment_amount)} sub={`by ${dmy(r.early_payment_date)}`} />
              <MiniCol label="On due date" value={inr(r.total_amount)} sub={dmy(r.due_date)} />
              <MiniCol label="After due" value={inr(r.after_due_date_amount)} sub={`billed ${dmy(r.bill_date)}`} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}>
              <View style={[s.dot, { backgroundColor: toneColor(status.tone) }]} />
              <Text style={[s.statusText, { color: toneColor(status.tone) }]}>{status.label}</Text>
              {r.payment_status === 'pending' && r.urgency !== 'ok' ? (
                <Text style={[s.statusText, { color: toneColor(urgency.tone), fontFamily: 'Urbanist-SemiBold' }]}>· {urgency.label}</Text>
              ) : null}
              <View style={{ flex: 1 }} />
              {r.payment_status === 'paid' ? <Text style={s.sub}>Paid on {dmy(r.payment_date)}</Text> : null}
            </View>
          </TouchableOpacity>
        );
      })}

      <BillSheet orgId={orgId} bill={selected} onClose={() => setOpenId(null)} onCommitted={onCommitted} />
    </View>
  );
}

function MiniCol({ label, value, sub }: { label: string; value: string; sub: string }) {
  const { s } = useStyles();
  return (
    <View style={{ flex: 1 }}>
      <Text style={s.miniLabel}>{label}</Text>
      <Text style={s.miniValue}>{value}</Text>
      <Text style={s.miniSub}>{sub}</Text>
    </View>
  );
}

/** Web's inline edits (status select, paid-on date), the PDF paperclip, and the bill's audit trail. */
function BillSheet({ orgId, bill, onClose, onCommitted }: {
  orgId: string; bill: BillRow | null; onClose: () => void; onCommitted: () => void;
}) {
  const { colors, s } = useStyles();
  const toneColor = useTone();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [status, setStatus] = useState<PaymentStatus | null>(null);
  const [paidOn, setPaidOn] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [opening, setOpening] = useState(false);
  const [trail, setTrail] = useState<BillEvent[] | null>(null);
  const [trailError, setTrailError] = useState<string | null>(null);
  const [trailLoading, setTrailLoading] = useState(false);

  useEffect(() => {
    if (bill) {
      setStatus(bill.payment_status);
      setPaidOn(bill.payment_date);
      setTrail(null);
      setTrailError(null);
    }
  }, [bill?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = async (patch: { payment_status?: PaymentStatus; payment_date?: string | null }) => {
    if (!bill || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await electricityTrackerService.updateBill(orgId, bill.id, patch);
      setStatus(res.bill?.payment_status ?? patch.payment_status ?? status);
      if (res.bill && 'payment_date' in res.bill) setPaidOn(res.bill.payment_date);
      toast.success('Saved');
      onCommitted();
    } catch (e) {
      toast.error(friendlyError(e, 'Could not save the change'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const openPdf = async () => {
    if (!bill?.document_id || opening) return;
    setOpening(true);
    try {
      const uri = await electricityTrackerService.downloadBillDocument(orgId, bill.document_id);
      await shareLocalFile(uri, 'application/pdf', `${bill.site_label} ${monthLabel(bill.billing_month)}.pdf`);
    } catch (e) {
      toast.error(friendlyError(e, 'Could not open the file'));
    } finally {
      setOpening(false);
    }
  };

  const loadTrail = async () => {
    if (!bill) return;
    setTrailLoading(true);
    setTrailError(null);
    try {
      const res = await electricityTrackerService.fetchTrail(orgId, bill.id);
      setTrail(res.events || []);
    } catch (e) {
      setTrailError(friendlyError(e, 'Could not load the bill trail'));
    } finally {
      setTrailLoading(false);
    }
  };

  return (
    <AppSheet
      visible={!!bill}
      onClose={onClose}
      title={bill?.site_label || 'Bill'}
      subtitle={bill ? `${accountLine(bill)} · ${monthLabel(bill.billing_month)}` : undefined}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
    >
      {bill ? (
        <View>
          <View style={s.detailGrid}>
            <Detail label="Bill date" value={dmy(bill.bill_date)} />
            <Detail label="Due date" value={dmy(bill.due_date)} />
            <Detail label="Early pay by" value={dmy(bill.early_payment_date)} />
            <Detail label="Early pay amt" value={inr(bill.early_payment_amount)} />
            <Detail label="On due date" value={inr(bill.total_amount)} strong />
            <Detail label="After due amt" value={inr(bill.after_due_date_amount)} />
          </View>
          {bill.payment_status === 'pending' && bill.urgency !== 'ok' ? (
            <Text style={[s.sub, { color: toneColor(URGENCY_META[bill.urgency].tone), marginTop: 4 }]}>{URGENCY_META[bill.urgency].label}</Text>
          ) : null}

          <Text style={s.sectionLabel}>Payment status</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {PAYMENT_STATUSES.map((st) => {
              const active = status === st;
              const c = toneColor(STATUS_META[st].tone);
              return (
                <TouchableOpacity
                  key={st}
                  disabled={saving}
                  onPress={() => { if (!active) void update({ payment_status: st }); }}
                  style={[s.chip, { flex: 1, alignItems: 'center' }, active && { backgroundColor: c, borderColor: c }]}
                >
                  <Text style={[s.chipText, active && { color: '#FFFFFF' }]}>{STATUS_META[st].label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {status === 'paid' ? (
            <>
              <Text style={s.sectionLabel}>Paid on</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity style={[s.dateBtn, { flex: 1 }]} disabled={saving} onPress={() => setShowPicker(true)}>
                  <CalendarDays size={15} color={colors.primary} />
                  <Text style={s.rowTitle}>{paidOn ? dmy(paidOn) : 'Pick a date'}</Text>
                </TouchableOpacity>
                {paidOn ? (
                  <TouchableOpacity style={s.dateBtn} disabled={saving} onPress={() => void update({ payment_date: null })}>
                    <Text style={s.sub}>Clear</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </>
          ) : null}
          {saving ? <ActivityIndicator style={{ marginTop: 10 }} color={colors.primary} /> : null}

          {bill.document_id ? (
            <TouchableOpacity style={[s.dateBtn, { marginTop: 16 }]} onPress={openPdf} disabled={opening}>
              {opening ? <ActivityIndicator size="small" color={colors.primary} /> : <Paperclip size={15} color={colors.primary} />}
              <Text style={s.rowTitle}>View the source bill PDF</Text>
            </TouchableOpacity>
          ) : null}

          <View style={{ marginTop: 12 }}>
            <ExplainButton orgId={orgId} billId={bill.id} label="Explain this bill" />
          </View>

          <Text style={s.sectionLabel}>History</Text>
          {trail === null && !trailLoading && !trailError ? (
            <TouchableOpacity style={s.dateBtn} onPress={loadTrail}><Text style={s.rowTitle}>Show who checked and approved</Text></TouchableOpacity>
          ) : trailLoading ? (
            <ActivityIndicator color={colors.primary} />
          ) : trailError ? (
            <TouchableOpacity onPress={loadTrail}><Text style={[s.sub, { color: colors.error }]}>{trailError} · Tap to retry</Text></TouchableOpacity>
          ) : (trail || []).length === 0 ? (
            <Text style={s.sub}>No recorded transitions for this bill yet.</Text>
          ) : (trail || []).map((e) => (
            <View key={e.id} style={s.trailRow}>
              <Text style={s.rowTitle}>
                {e.event_type}{e.from_status || e.to_status ? ` · ${e.from_status || '—'} → ${e.to_status || '—'}` : ''}
              </Text>
              <Text style={s.sub}>
                {new Date(e.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                {' · '}{e.actor_name || e.actor_label || 'system'}
              </Text>
              {e.note ? <Text style={s.sub}>{e.note}</Text> : null}
            </View>
          ))}

          <CustomDatePicker
            visible={showPicker}
            selectedDate={paidOn || istToday()}
            onSelect={(d) => { setShowPicker(false); if (d !== paidOn) void update({ payment_date: d }); }}
            onClose={() => setShowPicker(false)}
            colors={colors}
          />
        </View>
      ) : null}
    </AppSheet>
  );
}

function Detail({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const { s } = useStyles();
  return (
    <View style={{ width: '50%', paddingVertical: 6 }}>
      <Text style={s.miniLabel}>{label}</Text>
      <Text style={[s.miniValue, strong && { fontSize: 15 }]}>{value}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Discount — web ElectricityDiscountPerformance (stacked bars drawn with Views; no chart lib)
// ---------------------------------------------------------------------------------------------

function DiscountView({ performance }: { performance: DiscountPerformance }) {
  const { colors, s } = useStyles();
  const { totals, by_month: byMonth, by_account: byAccount } = performance;
  const captureRate = totals.available > 0 ? Math.round((totals.captured / totals.available) * 1000) / 10 : null;
  const worst = byAccount.filter((a) => a.missed + a.unverifiable > 0).slice(0, 5);
  const months = [...byMonth].reverse();
  const max = Math.max(1, ...months.map((m) => m.captured + m.missed + m.unverifiable));
  const C = { captured: colors.success, missed: colors.error, unverifiable: colors.textTertiary };

  return (
    <View>
      <View style={s.tiles}>
        <Tile label="Discount available" value={inr(totals.available, true)} />
        <Tile label="Captured" value={inr(totals.captured, true)} color={C.captured} sub={captureRate === null ? undefined : `${captureRate}% of available`} />
        <Tile label="Missed" value={inr(totals.missed, true)} color={C.missed} />
        <Tile label="Unverifiable" value={inr(totals.unverifiable, true)} color={C.unverifiable} sub="paid with no date logged" />
      </View>

      <View style={[s.card, { marginTop: 12 }]}>
        <Text style={s.sectionLabelTop}>Discount outcome by month</Text>
        {months.length === 0 ? (
          <Text style={[s.sub, { textAlign: 'center', paddingVertical: 20 }]}>No history yet.</Text>
        ) : months.map((m) => {
          const total = m.captured + m.missed + m.unverifiable;
          return (
            <View key={m.month} style={{ marginBottom: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={s.miniLabel}>{monthLabel(m.month)}</Text>
                <Text style={s.miniLabel}>{inr(total, true)}</Text>
              </View>
              <View style={[s.barTrack]}>
                <View style={{ flexDirection: 'row', width: `${(total / max) * 100}%`, height: '100%' }}>
                  {m.captured > 0 ? <View style={{ flex: m.captured, backgroundColor: C.captured }} /> : null}
                  {m.missed > 0 ? <View style={{ flex: m.missed, backgroundColor: C.missed }} /> : null}
                  {m.unverifiable > 0 ? <View style={{ flex: m.unverifiable, backgroundColor: C.unverifiable }} /> : null}
                </View>
              </View>
            </View>
          );
        })}
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 4 }}>
          {(['captured', 'missed', 'unverifiable'] as const).map((k) => (
            <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <View style={[s.dot, { backgroundColor: C[k] }]} />
              <Text style={s.miniLabel}>{k === 'captured' ? 'Captured' : k === 'missed' ? 'Missed' : 'Unverifiable'}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={[s.card, { marginTop: 12, padding: 0 }]}>
        <Text style={[s.sectionLabelTop, { padding: 14, paddingBottom: 0 }]}>Worst offenders — missed + unverifiable discount</Text>
        {worst.length === 0 ? (
          <Text style={[s.sub, { textAlign: 'center', paddingVertical: 20 }]}>No missed or unverifiable discount on record.</Text>
        ) : worst.map((a) => (
          <View key={a.account_id} style={s.listRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.rowTitle} numberOfLines={1}>{a.site_label}</Text>
              <Text style={s.sub} numberOfLines={1}>{accountLine(a)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              {a.missed > 0 ? <Text style={[s.miniValue, { color: C.missed }]}>{inr(a.missed, true)} missed</Text> : null}
              {a.unverifiable > 0 ? <Text style={[s.miniValue, { color: C.unverifiable }]}>{inr(a.unverifiable, true)} unverifiable</Text> : null}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Reconciliation — web ElectricityReconciliation
// ---------------------------------------------------------------------------------------------

function ReconciliationView({ orgId, reconciliation, bills }: {
  orgId: string;
  reconciliation: { rows: ReconciliationRow[]; aop_provisioned: boolean; aop_line_item_found: boolean };
  bills: BillRow[];
}) {
  const { colors, s } = useStyles();
  const { rows, aop_provisioned: aopProvisioned, aop_line_item_found: lineItemFound } = reconciliation;
  const flaggedCount = rows.filter((r) => r.flagged).length;
  const aopLinked = bills.filter((b) => b.workflow_status === 'aop_linked');

  if (!aopProvisioned) {
    return <Notice title="The AOP tracker is not set up yet" detail="Reconciliation compares this tracker’s bill totals against the AOP Budget-vs-Actual Electricity line. Apply the AOP tracker migration and import AOP-BudgetVsActual.xlsx to enable it." />;
  }
  if (!lineItemFound) {
    return <Notice title="No “Electricity” line item found in the AOP tracker for this org" detail="Bill totals are ready to reconcile as soon as the AOP import runs for this organization." />;
  }

  return (
    <View>
      {flaggedCount > 0 ? (
        <View style={[s.card, { flexDirection: 'row', gap: 8, alignItems: 'center', borderColor: colors.error, backgroundColor: colors.errorBg, marginBottom: 12 }]}>
          <AlertTriangle size={16} color={colors.error} />
          <Text style={[s.rowTitle, { flex: 1 }]}>
            {flaggedCount} month{flaggedCount === 1 ? '' : 's'} where the bill tracker and the AOP sheet disagree by more than 5%.
          </Text>
        </View>
      ) : null}

      <View style={[s.card, { padding: 0 }]}>
        {rows.length === 0 ? (
          <Text style={[s.sub, { textAlign: 'center', paddingVertical: 24 }]}>No months to reconcile yet.</Text>
        ) : rows.map((r) => (
          <View key={r.month} style={[s.listRow, r.flagged && { backgroundColor: colors.errorBg }]}>
            <View style={{ width: 72 }}>
              <Text style={s.rowTitle}>{monthLabel(r.month)}</Text>
              {r.flagged ? <AlertTriangle size={13} color={colors.error} />
                : (r.billed_total !== null && r.aop_actual !== null) ? <CheckCircle2 size={13} color={colors.success} /> : null}
              {(r.billed_total !== null || r.aop_actual !== null) ? <ExplainButton orgId={orgId} reconciliationMonth={r.month.slice(0, 7)} label="" /> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.miniLabel}>Billed</Text>
              <Text style={s.miniValue}>{r.billed_total === null ? 'not billed yet' : inr(r.billed_total)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.miniLabel}>AOP actual</Text>
              <Text style={s.miniValue}>{r.aop_actual === null ? 'not in AOP' : inr(r.aop_actual)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={s.miniLabel}>Delta</Text>
              <Text style={[s.miniValue, { color: r.delta === null ? colors.textTertiary : r.flagged ? colors.error : colors.text }]}>
                {r.delta === null ? '—' : inr(Math.abs(r.delta))}
              </Text>
              <Text style={[s.miniSub, { color: r.flagged ? colors.error : colors.textTertiary }]}>
                {r.delta_pct === null ? '—' : `${r.delta_pct > 0 ? '+' : ''}${r.delta_pct}%`}
              </Text>
            </View>
          </View>
        ))}
      </View>
      <Text style={[s.sub, { marginTop: 10 }]}>
        Delta is the AOP booked actual minus this tracker’s billed total. A positive delta means AOP recorded more spend than there is a bill on file for — check for a bill missing from this tracker. A negative delta means the reverse — check for a duplicate bill here or an unbooked AOP entry. Delta % is measured against the billed total, since that is the side this tracker can verify bill by bill.
      </Text>

      {aopLinked.length > 0 ? (
        <View style={[s.card, { marginTop: 12, padding: 0 }]}>
          <View style={[s.groupHead]}>
            <Link2 size={14} color={colors.success} />
            <Text style={s.sectionLabelTop}>Closed loop — paid & booked into AOP actuals ({aopLinked.length})</Text>
          </View>
          {aopLinked.map((b) => (
            <View key={b.id} style={s.listRow}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.rowTitle} numberOfLines={1}>{b.site_label}</Text>
                <Text style={s.sub} numberOfLines={1}>{accountLine(b)} · {monthLabel(b.billing_month)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.amount}>{inr(b.total_amount)}</Text>
                <Text style={[s.sub, { color: colors.success }]}>paid {dmy(b.payment_date)} · AOP linked</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Payments — web ElectricityPaymentScenarioForm (3-scenario pick per verified bill → run → Accounts)
// ---------------------------------------------------------------------------------------------

const SCENARIOS: { key: PaymentScenario; label: string }[] = [
  { key: 'early', label: 'Early' },
  { key: 'due', label: 'Due' },
  { key: 'late', label: 'Late' },
];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

/** Web dfmt: "14 Aug". */
const dShort = (d: string | null) => {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return y && m && day ? `${day} ${SHORT_MONTHS[m - 1]}` : '—';
};

function PaymentsView({ orgId }: { orgId: string }) {
  const { colors, s } = useStyles();
  const { membership } = useAuth();
  // Web: selecting and submitting are org-super-admin-only; the API enforces it.
  const isSuperAdmin = SCENARIO_ROLES.includes(String(membership?.org_role || ''));
  const [month, setMonth] = useState(istToday().slice(0, 7));
  const [data, setData] = useState<PaymentRunsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyBill, setBusyBill] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const busyRef = useRef(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setData(await electricityTrackerService.fetchPaymentForm(orgId, month));
    } catch (e) {
      setError(friendlyError(e, 'Could not load the payment form'));
    } finally {
      setLoading(false);
    }
  }, [orgId, month]);

  useEffect(() => { void load(); }, [load]);

  const draft = data?.draft_run ?? null;
  const form = data?.form ?? [];
  const totals = useMemo(() => {
    const t = { early: 0, due: 0, late: 0, selected: 0 };
    for (const row of form) {
      if (row.selection) {
        t[row.selection.scenario] += Number(row.selection.scenario_amount) || 0;
        t.selected += Number(row.selection.scenario_amount) || 0;
      }
    }
    return t;
  }, [form]);

  const select = async (billId: string, scenario: PaymentScenario) => {
    if (!draft || !isSuperAdmin || busyRef.current) return;
    busyRef.current = true;
    setBusyBill(billId);
    try {
      const res = await electricityTrackerService.selectScenario(orgId, draft.id, billId, scenario);
      // Local echo, as web — no refetch per pick.
      setData((prev) => prev && ({ ...prev, form: (prev.form || []).map((r) => (r.bill_id === billId ? { ...r, selection: res.selection } : r)) }));
    } catch (e) {
      toast.error(friendlyError(e, 'Could not save the selection'));
    } finally {
      busyRef.current = false;
      setBusyBill(null);
    }
  };

  const openRun = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    try {
      await electricityTrackerService.openPaymentRun(orgId, month);
      await load(true);
    } catch (e) {
      toast.error(friendlyError(e, 'Could not open the payment run'));
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const submit = async () => {
    if (!draft || busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    try {
      await electricityTrackerService.submitPaymentRun(orgId, draft.id);
      toast.success('Submitted to Accounts', `${inr(totals.selected)} across ${form.filter((r) => r.selection).length} bills.`);
      await load(true);
    } catch (e) {
      toast.error(friendlyError(e, 'Could not submit the run'));
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const monthBar = (
    <View style={[s.dateBtn, { justifyContent: 'space-between', marginBottom: 10 }]}>
      <TouchableOpacity accessibilityLabel="Previous month" onPress={() => setMonth((m) => shiftMonth(m, -1))} hitSlop={10}>
        <ChevronLeft size={18} color={colors.text} />
      </TouchableOpacity>
      <Text style={s.title}>{monthLabel(`${month}-01`)}</Text>
      <TouchableOpacity accessibilityLabel="Next month" onPress={() => setMonth((m) => shiftMonth(m, 1))} hitSlop={10}>
        <ChevronRight size={18} color={colors.text} />
      </TouchableOpacity>
    </View>
  );

  if (loading && !data) return <View>{monthBar}<LoadingState /></View>;
  if (error) return <View>{monthBar}<ErrorState message={error} onRetry={() => void load()} /></View>;
  if (!data?.provisioned) {
    return <Notice title="Payment runs are not set up yet" detail="Apply the electricity payment-runs migration to enable the payment workflow." />;
  }

  const allSelected = form.length > 0 && form.every((r) => r.selection);
  const submittedRun = data.runs.find((r) => r.period_month.startsWith(month) && r.status !== 'draft');

  return (
    <View>
      {monthBar}
      {!isSuperAdmin ? <Text style={[s.sub, { marginBottom: 8 }]}>Scenario selection is reserved for org super admins.</Text> : null}
      {submittedRun ? (
        <Text style={[s.sub, { marginBottom: 8 }]}>
          This month’s run was submitted{submittedRun.submitted_at ? ` on ${dShort(submittedRun.submitted_at)}` : ''} — status {submittedRun.status}. Track it in Accounts → Electricity payments.
        </Text>
      ) : null}

      {form.length === 0 ? (
        <View style={[s.card, { alignItems: 'center', padding: 24 }]}>
          <Text style={s.title}>No verified bills for {monthLabel(`${month}-01`)}</Text>
          <Text style={[s.sub, { textAlign: 'center', marginTop: 6 }]}>Bills appear here once the checker signs them off in the Validation queue.</Text>
        </View>
      ) : (
        <>
          {form.map((row) => (
            <View key={row.bill_id} style={[s.card, { marginBottom: 8 }]}>
              <Text style={s.rowTitle} numberOfLines={1}>{row.site_label}</Text>
              <Text style={s.sub} numberOfLines={1}>{accountLine(row)}</Text>
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }}>
                {SCENARIOS.map((sc) => {
                  const amount = sc.key === 'early' ? row.early_payment_amount : sc.key === 'due' ? row.total_amount : row.after_due_date_amount;
                  const disabled = !isSuperAdmin || !draft || amount === null || busyBill === row.bill_id;
                  const active = row.selection?.scenario === sc.key;
                  const sub = sc.key === 'early' ? dShort(row.early_payment_date) : sc.key === 'due' ? dShort(row.due_date) : 'after due';
                  return (
                    <TouchableOpacity
                      key={sc.key}
                      disabled={disabled}
                      onPress={() => void select(row.bill_id, sc.key)}
                      style={[s.scenario, active && { borderColor: colors.primaryFill, backgroundColor: colors.primaryFill }, disabled && !active && { opacity: 0.55 }]}
                    >
                      <Text style={[s.miniLabel, active && { color: '#FFFFFF' }]}>{sc.label}</Text>
                      <Text style={[s.miniValue, active && { color: '#FFFFFF' }, sc.key === 'late' && !active && { color: colors.error }]}>{inr(amount)}</Text>
                      <Text style={[s.miniSub, active && { color: '#FFFFFF' }]}>{sub}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
                <Text style={s.sub}>Pay by {row.selection?.pay_by_date ? dShort(row.selection.pay_by_date) : '—'}</Text>
                {busyBill === row.bill_id ? <ActivityIndicator size="small" color={colors.primary} /> : null}
              </View>
            </View>
          ))}
          <View style={[s.card, { marginTop: 4 }]}>
            <Text style={s.miniLabel}>Selected total · {form.filter((r) => r.selection).length}/{form.length} bills</Text>
            <Text style={[s.tileValue, { color: colors.text }]}>{inr(totals.selected)}</Text>
            <Text style={s.sub}>Early {inr(totals.early)} · Due {inr(totals.due)} · Late {inr(totals.late)}</Text>
          </View>
          {isSuperAdmin && !submittedRun ? (
            !draft ? (
              <TouchableOpacity style={[s.primaryBtn, submitting && { opacity: 0.6 }]} disabled={submitting} onPress={openRun}>
                {submitting ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Open payment run for {monthLabel(`${month}-01`)}</Text>}
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={[s.primaryBtn, (submitting || !allSelected) && { opacity: 0.5 }]} disabled={submitting || !allSelected} onPress={submit}>
                {submitting ? <ActivityIndicator color="#fff" /> : (
                  <>
                    <Send size={15} color="#fff" />
                    <Text style={s.primaryText}>Submit to Accounts</Text>
                  </>
                )}
              </TouchableOpacity>
            )
          ) : null}
          {isSuperAdmin && draft && !allSelected && !submittedRun ? (
            <Text style={[s.sub, { textAlign: 'center', marginTop: 6 }]}>Pick a scenario for every bill first.</Text>
          ) : null}
        </>
      )}
    </View>
  );
}

function makeStyles(colors: typeof Colors.light) {
  return StyleSheet.create({
    tabBar: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
    tab: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    tabText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text },
    badge: { minWidth: 18, paddingHorizontal: 5, height: 18, borderRadius: 9, backgroundColor: colors.error, alignItems: 'center', justifyContent: 'center' },
    badgeText: { color: '#FFFFFF', fontSize: 10, fontFamily: 'Urbanist-Bold' },
    card: { padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    tile: { width: '48.5%', padding: 12, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    tileLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.8 },
    tileValue: { fontSize: 20, fontFamily: 'Poppins-SemiBold', marginTop: 4 },
    title: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    sub: { fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary, marginTop: 2 },
    amount: { fontSize: 13, fontFamily: 'Poppins-SemiBold', color: colors.text },
    groupHead: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 14 },
    listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border },
    rowTitle: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text },
    searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginBottom: 10 },
    searchInput: { flex: 1, paddingVertical: 10, color: colors.text, fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
    chipRow: { gap: 6, paddingBottom: 8 },
    chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, maxWidth: 220 },
    chipText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.text },
    amountsRow: { flexDirection: 'row', gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
    miniLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary },
    miniValue: { fontSize: 13, fontFamily: 'Poppins-SemiBold', color: colors.text, marginTop: 1 },
    miniSub: { fontSize: 10, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary },
    dot: { width: 7, height: 7, borderRadius: 4 },
    statusText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
    detailGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 },
    sectionLabel: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 18, marginBottom: 8 },
    sectionLabelTop: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 10, flexShrink: 1 },
    dateBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    trailRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
    scenario: { flex: 1, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
    primaryBtn: { flexDirection: 'row', gap: 8, marginTop: 12, backgroundColor: colors.primaryFill, borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
    primaryText: { color: '#fff', fontSize: 14, fontFamily: 'Poppins-SemiBold' },
    barTrack: { height: 10, borderRadius: 5, backgroundColor: colors.border, overflow: 'hidden', marginTop: 4 },
  });
}
