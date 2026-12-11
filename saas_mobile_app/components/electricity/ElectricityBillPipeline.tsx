import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, ActivityIndicator } from 'react-native';
import {
  AlertTriangle, CheckCircle2, Clock, Target, Timer, TrendingDown, TrendingUp, Check, Inbox, Link2,
  ShieldAlert, ShieldCheck, Eye, FileText, RotateCw, Flag, Paperclip, Send, XCircle, Sparkles, X,
  ChevronLeft, ChevronRight, FileDown,
} from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { useTheme, useAuth } from '@/context';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import * as haptics from '@/lib/haptics';
import AppSheet from '@/components/ui/AppSheet';
import { LoadingState, ErrorState } from '@/components/ui/StateViews';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import { istToday } from '@/services/electricityService';
import { inr, monthLabel, type AccountLite } from '@/services/electricityTrackerService';
import {
  electricityPipelineService as api, applyCycleFilters, summariseCycle, stageDwell, raceOrder,
  CLOCK_META, STAGE_LABELS, OCR_FIELD_LABELS, DISPUTE_CHECK_ROLES,
  type CyclePayload, type CycleRow, type CycleSummary, type StalledBill, type TargetProgress,
  type DocumentsPayload, type BillDocument, type ValidationsPayload, type ValidationQueueRow, type ValidationRun,
  type DisputesPayload, type Dispute, type UploadFile,
} from '@/services/electricityPipelineService';

/**
 * Mobile ports of the remaining web bill-tracker tabs and controls:
 *   CycleView        — ElectricityCycleTracker (target card + form, filters, clock summary, stalled, race list, stage dwell)
 *   InboxView        — ElectricityBillInbox (quarantine release, parse failures / unmatched, match-to-account)
 *   ValidationView   — ElectricityValidationQueue (re-run, approve & verify, flag dispute)
 *   DisputesView     — ElectricityDisputeTracker (thread, respond with files, accept/reject)
 *   ExplainButton    — ElectricityExplainButton (AI explanation for a bill or a reconciliation month)
 *   ReportButton     — the tracker tab bar's monthly PDF report download
 */

type ToneKey = 'error' | 'warning' | 'success' | 'muted' | 'amber';

function usePalette() {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const s = useMemo(() => makeStyles(colors), [colors]);
  const tone = (t: ToneKey) => (t === 'error' ? colors.error : t === 'warning' ? colors.warning : t === 'success' ? colors.success
    : t === 'amber' ? (isDark ? '#F59E0B' : '#B45309') : colors.textTertiary);
  return { colors, s, tone, isDark };
}

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dShort = (d: string | null | undefined) => {
  if (!d) return null;
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return y && m && day ? `${day} ${SHORT[m - 1]}` : null;
};
const tsfmt = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function Notice({ title, detail, icon }: { title: string; detail?: string; icon?: React.ReactNode }) {
  const { colors, s } = usePalette();
  return (
    <View style={[s.card, { alignItems: 'center', padding: 24 }]}>
      {icon || <AlertTriangle size={22} color={colors.warning} />}
      <Text style={[s.title, { textAlign: 'center', marginTop: 10 }]}>{title}</Text>
      {detail ? <Text style={[s.sub, { textAlign: 'center', marginTop: 6 }]}>{detail}</Text> : null}
    </View>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const { colors, s } = usePalette();
  return (
    <TouchableOpacity onPress={onPress} style={[s.chip, active && { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }]}>
      <Text style={[s.chipText, active && { color: '#FFFFFF' }]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

function Stat({ label, value, hint, color, big }: { label: string; value: string; hint?: string; color?: string; big?: boolean }) {
  const { colors, s } = usePalette();
  return (
    <View style={{ width: '50%', paddingVertical: 6, paddingRight: 8 }}>
      <Text style={s.miniLabel}>{label}</Text>
      <Text style={[big ? s.statBig : s.miniValue, { color: color || colors.text }]}>{value}</Text>
      {hint ? <Text style={s.miniSub}>{hint}</Text> : null}
    </View>
  );
}

// =============================================================================================
// Cycle & target — web ElectricityCycleTracker
// =============================================================================================

export function CycleView({ orgId, canSetTarget }: { orgId: string; canSetTarget: boolean }) {
  const { s } = usePalette();
  const [data, setData] = useState<CyclePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fMonth, setFMonth] = useState('all');
  const [fSite, setFSite] = useState('all');
  const [fStatus, setFStatus] = useState('open');

  const load = useCallback(async (quiet = false) => {
    if (!orgId) return;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setData(await api.fetchCycle(orgId));
    } catch (e) {
      setError(friendlyError(e, 'Could not load the cycle clock'));
    } finally {
      setLoading(false);
    }
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  if (loading && !data) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!data?.provisioned) {
    return <Notice title="The cycle clock is not set up yet" detail={data?.reason || 'Apply the electricity cycle/targets/audit migration.'} />;
  }

  // The target is annual and period-scoped: it deliberately ignores the filters (web).
  const rows = applyCycleFilters(data.rows, fMonth, fSite, fStatus);
  const summary = summariseCycle(rows);
  const stalledIds = new Set(rows.map((r) => r.id));
  const stalled = data.stalled.filter((x) => stalledIds.has(x.id));
  const dwell = stageDwell(rows);
  const months = [...new Set(data.rows.map((r) => r.billing_month))].sort().reverse();
  const sites = [...new Set(data.rows.map((r) => r.site_label))].sort();
  const dirty = fMonth !== 'all' || fSite !== 'all' || fStatus !== 'open';
  const STATUSES: [string, string][] = [
    ['open', 'Open only'], ['all', 'All bills'], ['critical', 'Critical'], ['tight', 'Tight'],
    ['discount_lost', 'Discount lost'], ['overdue', 'Overdue'], ['settled', 'Settled'],
  ];

  return (
    <View>
      <TargetCard target={data.target} provisioned={data.target_provisioned} canSet={canSetTarget} orgId={orgId} onSaved={() => void load(true)} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
        {STATUSES.map(([k, l]) => <Chip key={k} label={l} active={fStatus === k} onPress={() => setFStatus(k)} />)}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
        <Chip label="All months" active={fMonth === 'all'} onPress={() => setFMonth('all')} />
        {months.map((m) => <Chip key={m} label={monthLabel(m)} active={fMonth === m} onPress={() => setFMonth(m)} />)}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
        <Chip label="All sites" active={fSite === 'all'} onPress={() => setFSite('all')} />
        {sites.map((x) => <Chip key={x} label={x} active={fSite === x} onPress={() => setFSite(x)} />)}
      </ScrollView>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <Text style={[s.sub, { flex: 1 }]}>{rows.length === data.rows.length ? `${data.rows.length} bills` : `${rows.length} of ${data.rows.length} bills`}</Text>
        {dirty ? (
          <TouchableOpacity onPress={() => { setFMonth('all'); setFSite('all'); setFStatus('open'); }}>
            <Text style={[s.sub, { fontFamily: 'Urbanist-Bold' }]}>Reset</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <ClockSummary summary={summary} filtered={rows.length !== data.rows.length} />
      {stalled.length > 0 ? <StalledList stalled={stalled} /> : null}
      <RaceList rows={rows} />
      <StageDwell dwell={dwell} median={summary.median_cycle_days} />
    </View>
  );
}

function TargetCard({ target, provisioned, canSet, orgId, onSaved }: {
  target: TargetProgress | null; provisioned: boolean; canSet: boolean; orgId: string; onSaved: () => void;
}) {
  const { colors, s } = usePalette();
  const [editing, setEditing] = useState(false);
  if (!provisioned) return null;
  if (!target) {
    return (
      <View style={[s.card, { alignItems: 'center', marginBottom: 12 }]}>
        <Target size={20} color={colors.textTertiary} />
        <Text style={[s.title, { marginTop: 8 }]}>No savings target set</Text>
        <Text style={[s.sub, { textAlign: 'center' }]}>Set the annual early-payment saving the electricity council member is running against.</Text>
        {canSet && !editing ? (
          <TouchableOpacity style={[s.primaryBtn, { alignSelf: 'stretch' }]} onPress={() => setEditing(true)}>
            <Text style={s.primaryText}>Set a target</Text>
          </TouchableOpacity>
        ) : null}
        {editing ? <TargetForm orgId={orgId} onDone={() => { setEditing(false); onSaved(); }} /> : null}
      </View>
    );
  }
  const t = target.target;
  const pct = Math.max(0, Math.min(100, target.attainment_pct));
  const pace = target.on_pace ? colors.success : colors.error;
  return (
    <View style={[s.card, { marginBottom: 12 }]}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={s.miniLabel}>Savings target · {t.label || 'Current period'}</Text>
          <Text style={s.statBig}>{inr(target.captured)} <Text style={s.sub}>of {inr(t.target_amount)}</Text></Text>
          <Text style={s.sub}>
            Owned by {t.owner_name || t.owner_label || 'the electricity council member'} · {target.days_remaining} day{target.days_remaining === 1 ? '' : 's'} left in the period
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[s.statBig, { color: pace }]}>{pct.toFixed(1)}%</Text>
          <Text style={[s.miniLabel, { color: pace }]}>{target.on_pace ? 'On pace' : 'Behind pace'}</Text>
        </View>
      </View>
      <View style={[s.barTrack, { height: 10, marginTop: 10 }]}>
        <View style={{ width: `${pct}%`, height: '100%', backgroundColor: pace }} />
        <View style={{ position: 'absolute', left: `${Math.min(100, target.period_elapsed_pct)}%`, top: 0, bottom: 0, width: 2, backgroundColor: colors.text }} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
        <Text style={s.miniSub}>Captured {inr(target.captured, true)}</Text>
        <Text style={s.miniSub}>Pace expects {inr(target.pace_expected, true)} by today</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
        <Stat label="Vs pace" value={`${target.pace_delta >= 0 ? '+' : ''}${inr(target.pace_delta, true)}`} color={pace} />
        <Stat label="Projected at this rate" value={inr(target.projected, true)}
          hint={target.projected_shortfall > 0 ? `${inr(target.projected_shortfall, true)} short` : 'Target met'}
          color={target.projected_shortfall > 0 ? colors.warning : colors.success} />
        <Stat label="Needed per month" value={inr(target.required_run_rate_monthly, true)} />
        <Stat label="Provably missed" value={inr(target.missed, true)} color={colors.error}
          hint={target.unverifiable > 0 ? `${inr(target.unverifiable, true)} unverifiable` : undefined} />
      </View>
      {target.unverifiable > 0 ? (
        <Text style={[s.sub, { marginTop: 6 }]}>
          {inr(target.unverifiable)} of discount sits on bills marked paid with no payment date recorded — it counts toward neither captured nor missed. Some of the target may already be won and simply not evidenced.
        </Text>
      ) : null}
    </View>
  );
}

function TargetForm({ orgId, onDone }: { orgId: string; onDone: () => void }) {
  const { colors, s } = usePalette();
  const [amount, setAmount] = useState('1500000');
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await api.saveTarget(orgId, Number(amount));
      onDone();
    } catch (e) {
      toast.error(friendlyError(e, 'Could not save the target'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <View style={{ alignSelf: 'stretch', marginTop: 12 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Text style={s.title}>₹</Text>
        <TextInput style={[s.input, { flex: 1 }]} keyboardType="number-pad" value={amount} onChangeText={setAmount}
          accessibilityLabel="Annual savings target in rupees" placeholderTextColor={colors.textTertiary} />
        <TouchableOpacity style={[s.smallBtn, { backgroundColor: colors.primaryFill }]} disabled={saving} onPress={submit}>
          <Text style={s.primaryText}>{saving ? 'Saving…' : 'Save'}</Text>
        </TouchableOpacity>
      </View>
      <Text style={[s.miniSub, { marginTop: 6 }]}>Defaults to the current Indian financial year (1 Apr – 31 Mar).</Text>
    </View>
  );
}

function ClockSummary({ summary, filtered }: { summary: CycleSummary; filtered: boolean }) {
  const { colors, s, tone } = usePalette();
  return (
    <View style={[s.card, { marginBottom: 12 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Timer size={14} color={colors.textTertiary} />
        <Text style={s.miniLabel}>The clock{filtered ? ' · filtered' : ''}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
        <Stat big label="Winnable today" value={inr(summary.winnable_now, true)} color={colors.success}
          hint={`${summary.open} bill${summary.open === 1 ? '' : 's'} still open`} />
        <Stat big label="Critical" value={String(summary.critical)} color={colors.error}
          hint={summary.tight > 0 ? `${summary.tight} more tight` : undefined} />
        <Stat big label="Already forfeited" value={inr(summary.forfeited_open, true)} color={tone('amber')}
          hint={`${summary.discount_lost} past the early date`} />
        <Stat big label="Median cycle" value={summary.median_cycle_days === null ? '—' : `${summary.median_cycle_days}d`}
          hint={summary.median_cycle_days === null ? 'No bill has a recorded arrival time yet' : 'Received → paid'} />
      </View>
      {summary.unmeasurable > 0 ? (
        <Text style={[s.sub, { marginTop: 6 }]}>
          {summary.unmeasurable} paid bill{summary.unmeasurable === 1 ? '' : 's'} cannot be timed — they were imported rather than received through the mailbox, so no arrival time exists.
        </Text>
      ) : null}
    </View>
  );
}

function StalledList({ stalled }: { stalled: StalledBill[] }) {
  const { colors, s } = usePalette();
  return (
    <View style={[s.card, { marginBottom: 12, borderColor: colors.errorBorder, backgroundColor: colors.errorBg }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
        <AlertTriangle size={14} color={colors.error} />
        <Text style={[s.miniLabel, { color: colors.error }]}>Losing the race · {stalled.length}</Text>
      </View>
      {stalled.slice(0, 8).map((x) => (
        <View key={x.id} style={{ flexDirection: 'row', gap: 8, paddingVertical: 6 }}>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>{x.site_label}<Text style={s.sub}> · {monthLabel(x.billing_month)}</Text></Text>
            <Text style={s.sub}>{x.why}</Text>
          </View>
          {x.discount_still_winnable > 0 ? <Text style={[s.amount, { color: colors.error }]}>{inr(x.discount_still_winnable, true)}</Text> : null}
        </View>
      ))}
      {stalled.length > 8 ? <Text style={s.sub}>+{stalled.length - 8} more below the top 8 by money at risk.</Text> : null}
    </View>
  );
}

function RaceList({ rows }: { rows: CycleRow[] }) {
  const { colors, s, tone } = usePalette();
  const ordered = useMemo(() => raceOrder(rows), [rows]);
  const [limit, setLimit] = useState(30);
  return (
    <View style={[s.card, { padding: 0, marginBottom: 12 }]}>
      <View style={s.groupHead}>
        <Clock size={14} color={colors.textTertiary} />
        <Text style={s.miniLabel}>Every bill against its clock</Text>
      </View>
      {ordered.slice(0, limit).map((r) => {
        const meta = CLOCK_META[r.clock_status];
        const c = tone(meta.tone);
        const toEarly = r.clock_status === 'settled' ? '—' : r.days_to_early === null ? '—' : r.days_to_early < 0 ? 'gone' : `${r.days_to_early}d`;
        return (
          <View key={r.id} style={s.listRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.rowTitle} numberOfLines={1}>{r.site_label}{r.consumer_ref ? <Text style={s.sub}> ·{r.consumer_ref}</Text> : null}</Text>
              <Text style={s.sub} numberOfLines={1}>
                {monthLabel(r.billing_month)} · {STAGE_LABELS[r.workflow_status] || r.workflow_status} · {r.days_in_stage === null ? '—' : `${r.days_in_stage}d`} in stage
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <View style={[s.pill, { backgroundColor: `${c}22` }]}><Text style={[s.pillText, { color: c }]}>{meta.label}</Text></View>
              <Text style={[s.miniSub, { color: (r.days_to_early ?? 99) <= 2 ? colors.error : colors.textSecondary }]}>
                early {toEarly} · {r.discount_still_winnable ? inr(r.discount_still_winnable) : '—'}
              </Text>
            </View>
          </View>
        );
      })}
      {ordered.length > limit ? (
        <TouchableOpacity style={s.listRow} onPress={() => setLimit((l) => l + 30)}>
          <Text style={[s.rowTitle, { color: colors.primary }]}>Show more ({ordered.length - limit})</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

function StageDwell({ dwell, median }: { dwell: CyclePayload['stage_dwell']; median: number | null }) {
  const { colors, s } = usePalette();
  const max = Math.max(1, ...dwell.map((d) => d.avg_days));
  return (
    <View style={[s.card, { marginBottom: 12 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <TrendingDown size={14} color={colors.textTertiary} />
        <Text style={s.miniLabel}>Where the time goes</Text>
      </View>
      <Text style={[s.sub, { marginBottom: 8 }]}>Average days an open bill is holding in each stage. The top row is the queue to fix.</Text>
      {dwell.length === 0 ? (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <Check size={14} color={colors.success} />
          <Text style={s.sub}>No bills are open — nothing is holding.</Text>
        </View>
      ) : dwell.map((d) => (
        <View key={d.stage} style={{ marginBottom: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={s.rowTitle}>{STAGE_LABELS[d.stage] || d.stage}</Text>
            <Text style={s.rowTitle}>{d.avg_days}d<Text style={s.sub}> · {d.bills}</Text></Text>
          </View>
          <View style={s.barTrack}>
            <View style={{ width: `${(d.avg_days / max) * 100}%`, height: '100%', backgroundColor: d.avg_days >= 7 ? colors.error : colors.primary }} />
          </View>
        </View>
      ))}
      {median !== null ? (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 6 }}>
          <TrendingUp size={14} color={colors.textTertiary} />
          <Text style={s.sub}>Median completed cycle: <Text style={s.rowTitle}>{median} days</Text> from mailbox arrival to paid.</Text>
        </View>
      ) : null}
    </View>
  );
}

// =============================================================================================
// Inbox — web ElectricityBillInbox
// =============================================================================================

export function InboxView({ orgId, accounts }: { orgId: string; accounts: AccountLite[] }) {
  const { colors, s } = usePalette();
  const [data, setData] = useState<DocumentsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [matching, setMatching] = useState<BillDocument | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setData(await api.fetchDocuments(orgId));
    } catch (e) {
      setError(friendlyError(e, 'Could not load the bill inbox'));
    } finally {
      setLoading(false);
    }
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  const openFile = async (d: BillDocument) => {
    if (!d.storage_path) return;
    try {
      await api.openStoredFile(orgId, d.storage_path, d.file_name || 'bill.pdf', d.mime_type || 'application/pdf');
    } catch (e) {
      toast.error(friendlyError(e, 'Could not open the file'));
    }
  };

  const release = async (d: BillDocument, trust: boolean) => {
    if (busyId) return;
    setBusyId(d.id);
    try {
      await api.releaseDocument(orgId, d.id, trust);
      await load(true);
    } catch (e) {
      toast.error(friendlyError(e, 'Could not release this document'));
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!data?.provisioned) return <Notice title="The bill inbox is not set up yet" detail="Apply the electricity bill ingestion migration to enable mailbox ingestion." />;

  const quarantined = data.documents.filter((d) => d.sender_status === 'quarantined');
  const docs = data.documents.filter((d) => d.sender_status !== 'quarantined');

  return (
    <View>
      {quarantined.length > 0 ? (
        <View style={[s.card, { marginBottom: 12, borderColor: colors.errorBorder, backgroundColor: colors.errorBg }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <ShieldAlert size={14} color={colors.error} />
            <Text style={[s.miniLabel, { color: colors.error }]}>Quarantined · {quarantined.length}</Text>
          </View>
          <Text style={[s.sub, { marginVertical: 6 }]}>
            These arrived from an address that is not on the electricity allow-list. They have not been read, parsed, or forwarded to any site. Open the PDF to check it is a genuine bill before releasing it.
          </Text>
          {quarantined.map((d) => (
            <View key={d.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
              <Text style={s.rowTitle}>{d.subject || '(no subject)'}</Text>
              <Text style={s.sub}>From {d.from_address || 'unknown'} · {dShort(d.received_at) || '—'}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {d.storage_path ? (
                  <TouchableOpacity style={s.outlineBtn} onPress={() => openFile(d)}>
                    <Eye size={13} color={colors.text} /><Text style={s.outlineText}>Inspect {d.file_name || 'PDF'}</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity style={s.outlineBtn} disabled={busyId === d.id} onPress={() => release(d, false)}>
                  {busyId === d.id ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={s.outlineText}>Release once</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={s.outlineBtn} disabled={busyId === d.id} onPress={() => release(d, true)}>
                  <ShieldCheck size={13} color={colors.text} /><Text style={s.outlineText}>Release & trust sender</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      <Text style={[s.sub, { marginBottom: 8 }]}>
        {docs.length === 0
          ? 'Nothing needs review — every received bill is parsed and matched.'
          : `${docs.length} document${docs.length === 1 ? '' : 's'} need a human: parse failures, low-confidence fields, and PDFs that matched no billing account.`}
      </Text>

      {docs.length === 0 ? (
        <Notice title="Inbox zero" icon={<Inbox size={22} color={colors.textTertiary} />} />
      ) : docs.map((d) => {
        const rawMonth = (d.ocr_payload?.raw?.billing_month as string | undefined) ?? null;
        const failed = d.ocr_status === 'failed';
        return (
          <View key={d.id} style={[s.card, { marginBottom: 8 }]}>
            <Text style={s.rowTitle} numberOfLines={2}>{d.subject || '—'}</Text>
            <Text style={s.sub} numberOfLines={1}>{d.from_address || '—'} · {dShort(d.received_at) || '—'}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8, alignItems: 'center' }}>
              {d.needs_field_review && d.lowest_confidence_field ? (
                <View style={[s.pill, { backgroundColor: colors.errorBg }]}>
                  <Text style={[s.pillText, { color: colors.error }]}>
                    {OCR_FIELD_LABELS[d.lowest_confidence_field] || d.lowest_confidence_field} {d.lowest_confidence ?? 0}%
                  </Text>
                </View>
              ) : null}
              <View style={[s.pill, { backgroundColor: failed ? colors.errorBg : colors.warningBg }]}>
                <Text style={[s.pillText, { color: failed ? colors.error : colors.warning }]}>{failed ? 'Parse failed' : 'No account match'}</Text>
              </View>
              <Text style={s.sub}>Parsed month {rawMonth ? monthLabel(rawMonth) : '—'}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
              {d.storage_path ? (
                <TouchableOpacity style={s.outlineBtn} onPress={() => openFile(d)}>
                  <FileText size={13} color={colors.text} /><Text style={s.outlineText} numberOfLines={1}>{d.file_name || 'View PDF'}</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity style={s.outlineBtn} onPress={() => setMatching(d)}>
                <Link2 size={13} color={colors.text} /><Text style={s.outlineText}>Match account</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      })}

      <MatchSheet orgId={orgId} doc={matching} accounts={accounts} onClose={() => setMatching(null)} onDone={() => { setMatching(null); void load(true); }} />
    </View>
  );
}

function MatchSheet({ orgId, doc, accounts, onClose, onDone }: {
  orgId: string; doc: BillDocument | null; accounts: AccountLite[]; onClose: () => void; onDone: () => void;
}) {
  const { colors, s } = usePalette();
  const [accountId, setAccountId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setAccountId(''); setError(null); }, [doc?.id]);

  const submit = async () => {
    if (!doc) return;
    if (!accountId) { setError('Pick a billing account'); return; }
    setSaving(true);
    setError(null);
    try {
      await api.linkDocument(orgId, doc.id, accountId);
      toast.success('Document linked');
      onDone();
    } catch (e) {
      setError(friendlyError(e, 'Could not link the document'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppSheet
      visible={!!doc}
      onClose={onClose}
      title="Match to a billing account"
      subtitle={doc ? `${doc.from_address || '—'} · ${doc.file_name || '—'}` : undefined}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
      footer={
        <TouchableOpacity style={[s.primaryBtn, { marginTop: 0 }, saving && { opacity: 0.6 }]} disabled={saving} onPress={submit}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Link account</Text>}
        </TouchableOpacity>
      }
    >
      <Text style={s.miniLabel}>Billing account *</Text>
      {accounts.map((a) => {
        const active = accountId === a.id;
        return (
          <TouchableOpacity key={a.id} onPress={() => setAccountId(a.id)} style={[s.option, active && { borderColor: colors.primary, backgroundColor: colors.infoBg }]}>
            <Text style={s.rowTitle}>{a.site_label}</Text>
            <Text style={s.sub}>{a.provider}{a.consumer_ref ? ` #${a.consumer_ref}` : ''}</Text>
          </TouchableOpacity>
        );
      })}
      <Text style={[s.sub, { marginTop: 8 }]}>
        Where the parse produced a billing month, the bill row is created (or updated) from the stored OCR data. Otherwise the link is recorded so the original PDF stays reachable.
      </Text>
      {error ? <Text style={[s.sub, { color: colors.error, marginTop: 6 }]}>{error}</Text> : null}
    </AppSheet>
  );
}

// =============================================================================================
// Validation — web ElectricityValidationQueue
// =============================================================================================

const RESULT_META: Record<ValidationRun['result'], { label: string; tone: ToneKey }> = {
  pass: { label: 'Pass', tone: 'success' },
  variance: { label: 'Variance', tone: 'error' },
  incomplete_data: { label: 'Incomplete data', tone: 'warning' },
  no_meter_link: { label: 'No meter link', tone: 'muted' },
};

export function ValidationView({ orgId }: { orgId: string }) {
  const { colors, s, tone } = usePalette();
  const [data, setData] = useState<ValidationsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [disputing, setDisputing] = useState<ValidationQueueRow | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setData(await api.fetchValidations(orgId));
    } catch (e) {
      setError(friendlyError(e, 'Could not load the validation queue'));
    } finally {
      setLoading(false);
    }
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  const act = async (billId: string, fn: () => Promise<unknown>, fallback: string) => {
    if (busyId) return;
    setBusyId(billId);
    try {
      await fn();
      await load(true);
    } catch (e) {
      toast.error(friendlyError(e, fallback));
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!data?.provisioned) return <Notice title="Validation is not set up yet" detail="Apply the electricity validation migration to enable the validation engine." />;

  const queue = data.queue;
  const canCheck = data.can_check;
  return (
    <View>
      <Text style={[s.sub, { marginBottom: 8 }]}>
        {queue.length === 0
          ? 'No bills awaiting review.'
          : `${queue.length} bill${queue.length === 1 ? '' : 's'} awaiting review · billed units vs meter-logged units, latest run wins.`}
        {!canCheck ? ' Sign-off is reserved for checkers (ops super admin).' : ''}
      </Text>
      {queue.length === 0 ? (
        <Notice title="Queue clear" icon={<CheckCircle2 size={22} color={colors.success} />} />
      ) : queue.map((b) => {
        const v = b.latest_validation;
        const meta = v ? RESULT_META[v.result] : null;
        const billed = v?.billed_units ?? b.billed_units;
        const unit = b.billed_units_unit || 'kWh';
        const busy = busyId === b.id;
        const over = v && v.variance_pct !== null && Math.abs(v.variance_pct) > v.tolerance_pct;
        return (
          <View key={b.id} style={[s.card, { marginBottom: 8 }]}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={s.rowTitle}>{b.electricity_billing_accounts?.site_label || 'Unknown account'}</Text>
                <Text style={s.sub}>
                  {b.electricity_billing_accounts?.provider}{b.electricity_billing_accounts?.consumer_ref ? ` #${b.electricity_billing_accounts.consumer_ref}` : ''} · {monthLabel(b.billing_month)}
                </Text>
                <Text style={s.sub}>{inr(b.total_amount)} · due {dShort(b.due_date) || '—'} · {b.workflow_status}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                {meta ? <View style={[s.pill, { backgroundColor: `${tone(meta.tone)}22` }]}><Text style={[s.pillText, { color: tone(meta.tone) }]}>{meta.label}</Text></View> : null}
                {v?.variance_pct !== null && v?.variance_pct !== undefined ? (
                  <View style={[s.pill, { backgroundColor: over ? colors.errorBg : colors.successBg }]}>
                    <Text style={[s.pillText, { color: over ? colors.error : colors.success }]}>{v.variance_pct > 0 ? '+' : ''}{v.variance_pct}%</Text>
                  </View>
                ) : null}
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <View style={[s.box, { flex: 1 }]}>
                <Text style={s.miniLabel}>Billed (board)</Text>
                <Text style={s.miniValue}>{billed === null || billed === undefined ? '—' : Number(billed).toLocaleString('en-IN')} <Text style={s.miniSub}>{unit}</Text></Text>
              </View>
              <View style={[s.box, { flex: 1 }]}>
                <Text style={s.miniLabel}>Logged (meters)</Text>
                <Text style={s.miniValue}>
                  {v?.logged_units === null || v?.logged_units === undefined ? '—' : Number(v.logged_units).toLocaleString('en-IN')} <Text style={s.miniSub}>{v ? `${v.readings_counted ?? 0} readings` : ''}</Text>
                </Text>
              </View>
            </View>
            {v?.missing_dates && v.missing_dates.length > 0 ? (
              <View style={{ marginTop: 8 }}>
                <Text style={s.miniLabel}>Missing readings ({v.missing_dates.length})</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                  {v.missing_dates.slice(0, 14).map((d) => <View key={d} style={[s.pill, { backgroundColor: colors.warningBg }]}><Text style={[s.pillText, { color: colors.warning }]}>{dShort(d)}</Text></View>)}
                  {v.missing_dates.length > 14 ? <Text style={s.miniSub}>+{v.missing_dates.length - 14} more</Text> : null}
                </View>
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
              <TouchableOpacity style={s.outlineBtn} disabled={busy} onPress={() => act(b.id, () => api.rerunValidation(orgId, b.id), 'Validation re-run failed')}>
                <RotateCw size={13} color={colors.text} /><Text style={s.outlineText}>Re-run</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.outlineBtn} disabled={busy} onPress={() => setDisputing(b)}>
                <Flag size={13} color={colors.text} /><Text style={s.outlineText}>Flag dispute</Text>
              </TouchableOpacity>
              {canCheck ? (
                <TouchableOpacity style={[s.smallBtn, { backgroundColor: colors.success }]} disabled={busy} onPress={() => act(b.id, () => api.approveValidation(orgId, b.id), 'Sign-off failed')}>
                  {busy ? <ActivityIndicator size="small" color="#fff" /> : <CheckCircle2 size={13} color="#fff" />}
                  <Text style={s.primaryText}>Approve & verify</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        );
      })}
      <DisputeSheet orgId={orgId} bill={disputing} onClose={() => setDisputing(null)} onDone={() => { setDisputing(null); void load(true); }} />
    </View>
  );
}

function DisputeSheet({ orgId, bill, onClose, onDone }: {
  orgId: string; bill: ValidationQueueRow | null; onClose: () => void; onDone: () => void;
}) {
  const { colors, s } = usePalette();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setReason(''); setError(null); }, [bill?.id]);

  const submit = async () => {
    if (!bill) return;
    if (!reason.trim()) { setError('A reason is required'); return; }
    setSaving(true);
    setError(null);
    try {
      await api.openDispute(orgId, bill.id, bill.latest_validation?.id ?? null, reason.trim());
      toast.success('Dispute opened');
      onDone();
    } catch (e) {
      setError(friendlyError(e, 'Could not open the dispute'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppSheet
      visible={!!bill}
      onClose={onClose}
      title="Flag dispute"
      subtitle={bill ? `${bill.electricity_billing_accounts?.site_label || ''} ${monthLabel(bill.billing_month)}` : undefined}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
      footer={
        <TouchableOpacity style={[s.primaryBtn, { marginTop: 0, backgroundColor: colors.error }, saving && { opacity: 0.6 }]} disabled={saving} onPress={submit}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Open dispute</Text>}
        </TouchableOpacity>
      }
    >
      <Text style={s.miniLabel}>Reason *</Text>
      <TextInput
        style={[s.input, { minHeight: 96, textAlignVertical: 'top', marginTop: 6 }]}
        multiline
        value={reason}
        onChangeText={setReason}
        placeholder="What is wrong with this bill — variance, wrong units, missing readings…"
        placeholderTextColor={colors.textTertiary}
      />
      <Text style={[s.sub, { marginTop: 8 }]}>The bill moves to ‘disputed’ and the property admin gets a pending action to respond.</Text>
      {error ? <Text style={[s.sub, { color: colors.error, marginTop: 6 }]}>{error}</Text> : null}
    </AppSheet>
  );
}

// =============================================================================================
// Disputes — web ElectricityDisputeTracker
// =============================================================================================

const DISPUTE_META: Record<Dispute['status'], { label: string; tone: ToneKey }> = {
  open: { label: 'Open', tone: 'error' },
  responded: { label: 'Responded', tone: 'warning' },
  accepted: { label: 'Accepted', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'muted' },
  withdrawn: { label: 'Withdrawn', tone: 'muted' },
};

export function DisputesView({ orgId }: { orgId: string }) {
  const { colors, s } = usePalette();
  const { membership } = useAuth();
  const canCheck = DISPUTE_CHECK_ROLES.includes(String(membership?.org_role || ''));
  const [data, setData] = useState<DisputesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setData(await api.fetchDisputes(orgId));
    } catch (e) {
      setError(friendlyError(e, 'Could not load disputes'));
    } finally {
      setLoading(false);
    }
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  if (loading && !data) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!data?.provisioned) return <Notice title="Disputes are not set up yet" detail="Apply the electricity disputes migration to enable the dispute tracker." />;

  const active = data.disputes.filter((d) => d.status === 'open' || d.status === 'responded');
  const resolved = data.disputes.filter((d) => d.status !== 'open' && d.status !== 'responded');
  const visible = showResolved ? data.disputes : active;

  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <Text style={[s.sub, { flex: 1 }]}>{active.length} active{resolved.length > 0 ? ` · ${resolved.length} resolved` : ''}</Text>
        {resolved.length > 0 ? (
          <TouchableOpacity onPress={() => setShowResolved((v) => !v)}>
            <Text style={[s.sub, { fontFamily: 'Urbanist-Bold' }]}>{showResolved ? 'Hide resolved' : 'Show resolved'}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {visible.length === 0 ? (
        <Notice title="No active disputes" icon={<CheckCircle2 size={22} color={colors.success} />} />
      ) : visible.map((d) => <DisputeCard key={d.id} orgId={orgId} dispute={d} canCheck={canCheck} onChanged={() => void load(true)} />)}
    </View>
  );
}

function DisputeCard({ orgId, dispute, canCheck, onChanged }: { orgId: string; dispute: Dispute; canCheck: boolean; onChanged: () => void }) {
  const { colors, s, tone } = usePalette();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const meta = DISPUTE_META[dispute.status] ?? DISPUTE_META.open;
  const responses = [...(dispute.electricity_dispute_responses || [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const isActive = dispute.status === 'open' || dispute.status === 'responded';
  const busyRef = useRef(false);

  const attach = async () => {
    try {
      const f = await pickDocument({ extensions: ['pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx', 'xls', 'xlsx'] });
      if (f) setFiles((prev) => [...prev, { uri: f.uri, name: f.name, mimeType: f.mimeType }]);
    } catch (e) {
      toast.error(friendlyError(e, 'Could not attach the file'));
    }
  };

  const respond = async () => {
    if (!body.trim()) { toast.error('Write a response first'); return; }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy('respond');
    try {
      await api.respondToDispute(dispute.id, body.trim(), files);
      setBody('');
      setFiles([]);
      onChanged();
    } catch (e) {
      toast.error(friendlyError(e, 'Could not send the response'));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const resolve = async (resolution: 'accepted' | 'rejected') => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(resolution);
    try {
      await api.resolveDispute(orgId, dispute.id, resolution);
      onChanged();
    } catch (e) {
      toast.error(friendlyError(e, 'Could not resolve the dispute'));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const openAttachment = async (path: string, name: string, mime: string) => {
    try {
      await api.openStoredFile(orgId, path, name, mime);
    } catch (e) {
      toast.error(friendlyError(e, 'Could not open the file'));
    }
  };

  return (
    <View style={[s.card, { marginBottom: 8 }]}>
      <View style={[s.pill, { alignSelf: 'flex-start', backgroundColor: `${tone(meta.tone)}22` }]}>
        <Text style={[s.pillText, { color: tone(meta.tone) }]}>{meta.label}</Text>
      </View>
      <Text style={[s.rowTitle, { marginTop: 6 }]}>{dispute.reason}</Text>
      <Text style={s.sub}>Raised {tsfmt(dispute.raised_at)}{dispute.resolved_at ? ` · resolved ${tsfmt(dispute.resolved_at)}` : ''}</Text>
      {canCheck && isActive ? (
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
          <TouchableOpacity style={[s.smallBtn, { backgroundColor: colors.success }]} disabled={busy !== null} onPress={() => resolve('accepted')}>
            {busy === 'accepted' ? <ActivityIndicator size="small" color="#fff" /> : <CheckCircle2 size={13} color="#fff" />}
            <Text style={s.primaryText}>Accept</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.outlineBtn} disabled={busy !== null} onPress={() => resolve('rejected')}>
            <XCircle size={13} color={colors.text} /><Text style={s.outlineText}>Reject</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {dispute.resolution_note ? <Text style={[s.sub, { marginTop: 6 }]}>Resolution note: {dispute.resolution_note}</Text> : null}

      {responses.map((r) => (
        <View key={r.id} style={[s.box, { marginTop: 8 }]}>
          <Text style={s.rowTitle}>{r.body}</Text>
          {(r.attachments || []).length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              {(r.attachments || []).map((a, i) => (
                <TouchableOpacity key={i} style={s.outlineBtn} onPress={() => openAttachment(a.storage_path, a.file_name, a.mime_type)}>
                  <Paperclip size={12} color={colors.text} /><Text style={s.outlineText} numberOfLines={1}>{a.file_name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          <Text style={s.miniSub}>{tsfmt(r.created_at)}</Text>
        </View>
      ))}

      {isActive ? (
        <View style={{ marginTop: 10 }}>
          <TextInput
            style={[s.input, { minHeight: 64, textAlignVertical: 'top' }]}
            multiline
            value={body}
            onChangeText={setBody}
            placeholder="Add a response — context, explanation, evidence…"
            placeholderTextColor={colors.textTertiary}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6, alignItems: 'center' }}>
            <TouchableOpacity style={s.outlineBtn} onPress={attach}>
              <Paperclip size={13} color={colors.text} />
              <Text style={s.outlineText}>{files.length > 0 ? `${files.length} file${files.length === 1 ? '' : 's'}` : 'Attach'}</Text>
            </TouchableOpacity>
            {files.map((f, i) => (
              <TouchableOpacity key={i} style={s.outlineBtn} onPress={() => setFiles((prev) => prev.filter((_, j) => j !== i))}>
                <Text style={s.outlineText} numberOfLines={1}>{f.name}</Text><X size={12} color={colors.textTertiary} />
              </TouchableOpacity>
            ))}
            <View style={{ flex: 1 }} />
            <TouchableOpacity style={[s.smallBtn, { backgroundColor: colors.primaryFill }]} disabled={busy !== null} onPress={respond}>
              {busy === 'respond' ? <ActivityIndicator size="small" color="#fff" /> : <Send size={13} color="#fff" />}
              <Text style={s.primaryText}>Send</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
}

// =============================================================================================
// AI explain — web ElectricityExplainButton
// =============================================================================================

export function ExplainButton({ orgId, billId, reconciliationMonth, label = 'Explain' }: {
  orgId: string; billId?: string; reconciliationMonth?: string; label?: string;
}) {
  const { colors, s } = usePalette();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [notProvisioned, setNotProvisioned] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const run = async () => {
    setOpen(true);
    if (text || notProvisioned) return; // already fetched this mount (web)
    setLoading(true);
    setErrorMsg(null);
    try {
      const payload = await api.explain(orgId, { billId, reconciliationMonth });
      if (payload.provisioned === false) { setNotProvisioned(true); return; }
      if (!payload.explanation) { setErrorMsg(payload.error || 'No explanation available'); return; }
      setText(payload.explanation);
    } catch (e) {
      setErrorMsg(friendlyError(e, 'Could not fetch the explanation'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <View>
      <TouchableOpacity style={s.outlineBtn} onPress={run} accessibilityLabel="Explain with AI">
        {loading ? <ActivityIndicator size="small" color={colors.primary} /> : <Sparkles size={13} color={colors.primary} />}
        {label ? <Text style={[s.outlineText, { color: colors.primary }]}>{label}</Text> : null}
      </TouchableOpacity>
      {open && (loading || text || notProvisioned || errorMsg) ? (
        <View style={[s.box, { marginTop: 6 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Sparkles size={12} color={colors.primary} />
            <Text style={[s.miniLabel, { flex: 1 }]}>AI assist</Text>
            <TouchableOpacity onPress={() => setOpen(false)} accessibilityLabel="Close" hitSlop={10}><X size={14} color={colors.textTertiary} /></TouchableOpacity>
          </View>
          {loading ? <Text style={s.sub}>Thinking…</Text> : null}
          {!loading && notProvisioned ? <Text style={s.sub}>AI assist is not configured for this deployment.</Text> : null}
          {!loading && errorMsg ? <Text style={[s.sub, { color: colors.error }]}>{errorMsg}</Text> : null}
          {!loading && text ? <Text style={[s.rowTitle, { fontFamily: 'Urbanist-SemiBold' }]}>{text}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

// =============================================================================================
// Monthly report — web tab-bar "Report <month> · Download"
// =============================================================================================

const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

export function ReportSheet({ orgId, visible, onClose }: { orgId: string; visible: boolean; onClose: () => void }) {
  const { colors, s } = usePalette();
  const [month, setMonth] = useState(istToday().slice(0, 7));
  const [busy, setBusy] = useState(false);

  const download = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const kind = await api.downloadMonthlyReport(orgId, month);
      haptics.success();
      if (kind === 'html') toast.info('Shared as HTML', 'PDF export needs the full app build.');
    } catch (e) {
      toast.error(friendlyError(e, 'Could not build the report'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title="Monthly electricity report"
      subtitle="Register, validation, disputes and discount for one month"
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
      footer={
        <TouchableOpacity style={[s.primaryBtn, { marginTop: 0 }, busy && { opacity: 0.6 }]} disabled={busy} onPress={download}>
          {busy ? <ActivityIndicator color="#fff" /> : (<><FileDown size={15} color="#fff" /><Text style={s.primaryText}>Download PDF</Text></>)}
        </TouchableOpacity>
      }
    >
      <View style={[s.box, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
        <TouchableOpacity accessibilityLabel="Previous month" onPress={() => setMonth((m) => shiftMonth(m, -1))} hitSlop={10}><ChevronLeft size={18} color={colors.text} /></TouchableOpacity>
        <Text style={s.title}>{monthLabel(`${month}-01`)}</Text>
        <TouchableOpacity accessibilityLabel="Next month" onPress={() => setMonth((m) => shiftMonth(m, 1))} hitSlop={10}><ChevronRight size={18} color={colors.text} /></TouchableOpacity>
      </View>
    </AppSheet>
  );
}

function makeStyles(colors: typeof Colors.light) {
  return StyleSheet.create({
    card: { padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    box: { padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
    title: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    sub: { fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary, marginTop: 2 },
    rowTitle: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text },
    amount: { fontSize: 13, fontFamily: 'Poppins-SemiBold', color: colors.text },
    miniLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.6 },
    miniValue: { fontSize: 13, fontFamily: 'Poppins-SemiBold', color: colors.text, marginTop: 1 },
    miniSub: { fontSize: 10, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary, marginTop: 2 },
    statBig: { fontSize: 20, fontFamily: 'Poppins-SemiBold', color: colors.text, marginTop: 2 },
    chipRow: { gap: 6, paddingBottom: 8 },
    chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, maxWidth: 220 },
    chipText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.text },
    groupHead: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 14 },
    listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border },
    pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
    pillText: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
    barTrack: { height: 8, borderRadius: 5, backgroundColor: colors.border, overflow: 'hidden', marginTop: 4 },
    input: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, color: colors.text, fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
    primaryBtn: { flexDirection: 'row', gap: 8, marginTop: 12, backgroundColor: colors.primaryFill, borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
    primaryText: { color: '#fff', fontSize: 13, fontFamily: 'Poppins-SemiBold' },
    smallBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
    outlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, maxWidth: 240 },
    outlineText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.text },
    option: { padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginTop: 8 },
  });
}
