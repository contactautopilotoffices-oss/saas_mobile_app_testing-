/**
 * Payment Tracker — port of the web Procurement "payment-tracker" body
 * (components/dashboard/ProcurementDashboard.tsx: <FinanceOverview/> then <AccountsDashboard/>).
 *
 * Tabs, buttons and gates come from the same helpers as web (services/accounts/roles.ts):
 *   getRolePaymentTrackerConfig → visible tabs, default tab, Create Payment Sheet, Approvers;
 *   accountsCaps → Align (canAlign), Mark paid (canComplete), critical flag (canAlign || isAdmin),
 *   Zoho / Sync / Add PO (canAlign and not the Accounts desk).
 * Lists: To Align (GET /api/accounts/pos?tab=to_align, critical filter + ranking in SQL), Aligned /
 * Completed (GET /api/accounts/payments?status=), 50 per page, search, department, Critical only.
 * Live sheet, Payment Sheets / Approval Workspace, Electricity and Invoice Control are their own
 * components. Tapping a PO opens the PO detail sheet (web PoDrawer).
 *
 * Realtime as web: po_payments changes refetch (400 ms debounce); po_workflow_state rows merge
 * straight into the critical-flag map. The Finance overview can switch tabs with
 * DeviceEventEmitter.emit('accounts:set-tab', { tab, focus }) (web: the window event of that name).
 *
 *   <PaymentTrackerTab organizationId={orgId} />
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, TextInput, StyleSheet, RefreshControl, ActivityIndicator, TouchableOpacity, DeviceEventEmitter } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/utils/supabase/client';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import PressableScale from '@/components/ui/PressableScale';
import { LoadingState, EmptyState, ErrorState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { openDocumentUrl } from '@/components/ppm/mobile/pickDocument';
import { Btn, Chip, toneText } from '@/components/procurement/CatalogUi';
import {
  accountsCaps, getRolePaymentTrackerConfig, payStatusMeta, CRITICAL_META, inr,
} from '@/services/accounts/roles';
import { FinanceError } from '@/services/financeApi';
import {
  getAccountsSettings, listToAlignPos, listPayments, getPoWorkflow, setPoCritical, syncZohoPos, downloadPoPdf,
} from '@/services/accountsService';
import FinanceOverview from '@/components/procurement/finance/overview/FinanceOverview';
import ApprovalWorkspace from '@/components/procurement/finance/sheets/ApprovalWorkspace';
import PaymentSheetBuilderSheet from '@/components/procurement/finance/sheets/PaymentSheetBuilderSheet';
import ElectricityPaymentQueue from '@/components/procurement/finance/electricity/ElectricityPaymentQueue';
import InvoiceControl from '@/components/procurement/finance/invoices/InvoiceControl';
import PoDetailSheet from '@/components/procurement/finance/po/PoDetailSheet';
import AlignPaymentSheet from './AlignPaymentSheet';
import MarkPaidSheet from './MarkPaidSheet';
import AddPoSheet from './AddPoSheet';
import ZohoConfigSheet from './ZohoConfigSheet';
import TrackerSettingsSheet from './TrackerSettingsSheet';
import LiveSheetList from './LiveSheetList';
import {
  useTrackerTheme, StatusBadge, CriticalBadge, InvoiceAtAlignBadge, PoApprovalLine, fmtDate, shareCsv, shareLocalFile,
} from './TrackerUi';

const PAGE_SIZE = 50;

const ALL_TAB_DEFS: Record<string, { key: string; label: string }> = {
  approvals: { key: 'approvals', label: 'Approval Workspace' },
  aligned: { key: 'aligned', label: 'Aligned & Ready to Pay' },
  to_align: { key: 'to_align', label: 'To Align · Procurement' },
  batches: { key: 'batches', label: 'Payment Sheets' },
  completed: { key: 'completed', label: 'Completed' },
  'electricity-payments': { key: 'electricity-payments', label: 'Electricity' },
  live_sheet: { key: 'live_sheet', label: 'Live Sheet · All POs' },
  invoices: { key: 'invoices', label: 'Invoice Control' },
};

/** Tabs whose list this screen owns (filters, search, paging, CSV export). */
const isListTab = (tab: string) => tab === 'to_align' || tab === 'aligned' || tab === 'completed';

export default function PaymentTrackerTab({ organizationId }: { organizationId: string }) {
  const t = useTrackerTheme();
  const { membership, user } = useAuth();
  const orgId = organizationId || membership?.org_id || user?.user_metadata?.organization_id || undefined;

  // Mobile membership rows don't carry organization_id per property; they all belong to
  // membership.org_id (the org the app resolved for this user), so tag them with it before
  // handing the membership to the web helpers, which drop property roles of other orgs.
  const membershipLike = useMemo(() => (membership ? {
    ...membership,
    properties: (membership.properties || []).map((p) => ({ ...p, organization_id: (p as any).organization_id ?? membership.org_id })),
  } : membership), [membership]);
  const caps = useMemo(() => accountsCaps(membershipLike, orgId, user), [membershipLike, orgId, user]);

  const [isDesignatedApprover, setIsDesignatedApprover] = useState(false);
  useEffect(() => {
    if (!orgId || !user?.id) return;
    let alive = true;
    getAccountsSettings(orgId)
      .then((data) => {
        const approverIds = data?.settings?.approver_user_ids || [];
        if (alive) setIsDesignatedApprover(approverIds.includes(user.id));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [orgId, user?.id]);

  const roleConfig = useMemo(
    () => getRolePaymentTrackerConfig(membershipLike, user, orgId, isDesignatedApprover),
    [membershipLike, user, orgId, isDesignatedApprover],
  );

  const [tab, setTab] = useState<string>(() => roleConfig.defaultTab);
  // Keep the active tab valid if the role config resolves after mount.
  useEffect(() => {
    if (!roleConfig.visibleTabs.includes(tab as any)) setTab(roleConfig.defaultTab);
  }, [roleConfig, tab]);

  const [pos, setPos] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dept, setDept] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [flagMsg, setFlagMsg] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [listError, setListError] = useState<string | null>(null);
  const [loadedTab, setLoadedTab] = useState<string | null>(null);

  // Per-PO workflow state (critical flag / SPOC), keyed by po_id.
  const [workflow, setWorkflow] = useState<Record<string, any>>({});
  const [flagBusy, setFlagBusy] = useState<Record<string, boolean>>({});

  const [alignPo, setAlignPo] = useState<any | null>(null);
  const [payPayment, setPayPayment] = useState<any | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showZoho, setShowZoho] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showCreateSheet, setShowCreateSheet] = useState(false);
  const [openPoId, setOpenPoId] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  /** Bumped by pull-to-refresh: re-reads the overview, the live sheet and the embedded workspaces. */
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const h = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(h);
  }, [search]);

  const reqId = useRef(0);
  const fetchData = useCallback(async () => {
    // The electricity queue, live sheet, batches, approvals and invoices each own their own fetch cycle.
    if (!isListTab(tab)) { setLoading(false); return; }
    const id = ++reqId.current;
    setLoading(true);
    try {
      if (tab === 'to_align') {
        // Criticality is filtered and ranked in SQL, so a critical PO deep in the queue is reachable.
        const d = await listToAlignPos({ orgId, page, pageSize: PAGE_SIZE, search: debouncedSearch || undefined, department: dept || undefined, criticalOnly });
        if (id !== reqId.current) return;
        setListError(null);
        setPos(d.pos || []);
        setTotal(d.pagination?.total || 0);
      } else {
        const d = await listPayments({ orgId, status: tab, page, pageSize: PAGE_SIZE, search: debouncedSearch || undefined });
        if (id !== reqId.current) return;
        setListError(null);
        setPayments(d.payments || []);
        setTotal(d.pagination?.total || 0);
      }
      setLoadedTab(tab);
    } catch (e) {
      if (id !== reqId.current) return;
      setPos([]); setPayments([]); setTotal(0);
      setListError(e instanceof FinanceError && e.status ? (e.message || `Could not load (HTTP ${e.status})`) : 'Could not load: the connection failed.');
      setLoadedTab(tab);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [tab, debouncedSearch, dept, criticalOnly, page, orgId]);

  useEffect(() => { fetchData(); }, [fetchData]);
  // Any filter change invalidates the current page number.
  useEffect(() => { setPage(1); }, [tab, debouncedSearch, dept, criticalOnly]);

  // Workflow flags come from the service-role API, not a direct table read.
  const loadWorkflow = useCallback(async () => {
    try {
      const d = await getPoWorkflow(orgId);
      setWorkflow(Object.fromEntries((d.workflow || []).map((r) => [r.po_id, r])));
      setFlagMsg(null);
    } catch {
      setFlagMsg('Could not load critical flags for this organisation.');
    }
  }, [orgId]);
  useEffect(() => { loadWorkflow(); }, [loadWorkflow]);

  // The Finance overview deep-links into a tab (web: the 'accounts:set-tab' window event).
  const visibleTabsRef = useRef(roleConfig.visibleTabs);
  visibleTabsRef.current = roleConfig.visibleTabs;
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('accounts:set-tab', (detail) => {
      const next = detail?.tab;
      if (next && visibleTabsRef.current.includes(next)) setTab(next);
      if (detail?.focus) setSearch(String(detail.focus));
    });
    return () => sub.remove();
  }, []);

  // Realtime — refetch on any payment change in this org; workflow rows merge from the payload.
  const fetchRef = useRef(fetchData);
  useEffect(() => { fetchRef.current = fetchData; });
  useEffect(() => {
    if (!orgId) return;
    const supabase = createClient();
    let channel = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bump = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => fetchRef.current(), 400); };
    const mergeWorkflow = (payload) => {
      const row = payload.eventType === 'DELETE' ? payload.old : payload.new;
      if (!row?.po_id) return;
      setWorkflow((w) => {
        const next = { ...w };
        if (payload.eventType === 'DELETE') delete next[row.po_id];
        else next[row.po_id] = row;
        return next;
      });
    };
    // Deliberately NOT subscribed to zoho_purchase_orders (the 2-hourly sync upserts ~5k rows).
    try {
      channel = supabase
        .channel(`accounts_${orgId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'po_payments', filter: `organization_id=eq.${orgId}` }, bump)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'po_workflow_state', filter: `organization_id=eq.${orgId}` }, mergeWorkflow)
        .subscribe();
    } catch {
      // Pull-to-refresh and the refresh button still work without realtime.
    }
    return () => { if (timer) clearTimeout(timer); if (channel) supabase.removeChannel(channel); };
  }, [orgId]);

  const canFlag = caps.canAlign || caps.isAdmin;

  // Optimistic flip, then reconcile with the row the API returns (it owns raised_by/at).
  const toggleCritical = async (poId: string, next: boolean) => {
    if (flagBusy[poId]) return;
    const prev = workflow[poId];
    setFlagBusy((b) => ({ ...b, [poId]: true }));
    setWorkflow((w) => ({ ...w, [poId]: { ...(prev || { po_id: poId }), po_id: poId, is_critical: next } }));
    try {
      const d = await setPoCritical(poId, next, orgId);
      setWorkflow((w) => ({ ...w, [poId]: d.workflow }));
      setFlagMsg(null);
    } catch (e) {
      setWorkflow((w) => {
        const revert = { ...w };
        if (prev) revert[poId] = prev; else delete revert[poId];
        return revert;
      });
      setFlagMsg(e instanceof Error ? e.message : 'Could not update the critical flag');
    } finally {
      setFlagBusy((b) => ({ ...b, [poId]: false }));
    }
  };

  // The workflow map is the live source; the row's own is_critical covers the window before it loads.
  const isCritical = (poId?: string | null, row?: { is_critical?: boolean }) =>
    poId && workflow[poId] ? !!workflow[poId].is_critical : !!row?.is_critical;

  const runSync = async () => {
    setSyncing(true); setSyncMsg(null);
    try {
      const d = await syncZohoPos(orgId);
      setSyncMsg(d?.error ? `Sync: ${d.error}` : `Synced ${d?.synced} POs from Zoho.`);
      fetchData();
    } catch (e) {
      const bodyErr = e instanceof FinanceError ? e.body?.error : null;
      setSyncMsg(bodyErr ? `Sync: ${bodyErr}` : 'Sync failed');
      if (bodyErr) fetchData();
    } finally {
      setSyncing(false);
    }
  };

  const handleExportTableCsv = async () => {
    const escapeVal = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const today = new Date().toISOString().split('T')[0];
    try {
      if (tab === 'to_align') {
        if (pos.length === 0) return;
        const headers = ['PO Number', 'PO Date', 'Vendor Name', 'Site', 'Department', 'PO Amount', 'Pending Amount', 'Status'];
        const lines = [
          headers.join(','),
          ...pos.map((p) => [
            escapeVal(p.po_number), escapeVal(p.po_date), escapeVal(p.vendor_name), escapeVal(p.project_name), escapeVal(p.department),
            p.po_amount || 0, p.pending_amount || 0, 'To Align',
          ].join(',')),
        ];
        await shareCsv(lines.join('\n'), `To_Align_POs_${today}.csv`);
      } else if (tab === 'aligned' || tab === 'completed') {
        if (payments.length === 0) return;
        const headers = ['PO Number', 'Vendor Name', 'Tranche', 'Requested Amount', 'Paid Amount', 'GST Hold', 'Payment Date', 'UTR Number', 'Status'];
        const lines = [
          headers.join(','),
          ...payments.map((p) => [
            escapeVal(p.po_number), escapeVal(p.vendor_name), p.tranche_no || 1, p.requested_amount || 0, p.paid_amount || 0, p.gst_hold || 0,
            escapeVal(p.payment_date || ''), escapeVal(p.utr_no || ''), escapeVal(p.status),
          ].join(',')),
        ];
        await shareCsv(lines.join('\n'), `${tab === 'aligned' ? 'Aligned_Payments' : 'Completed_Payments'}_${today}.csv`);
      }
    } catch (e) {
      toast.fromError(e, 'Could not export the CSV.');
    }
  };

  const openPdf = async (p) => {
    if (pdfBusy) return;
    setPdfBusy(p.id);
    try {
      const uri = await downloadPoPdf(p.po_id, orgId, p.po_number);
      await shareLocalFile(uri, 'application/pdf', `${p.po_number || 'PO'}.pdf`);
    } catch (e) {
      toast.fromError(e, 'Could not open the PO PDF.');
    } finally {
      setPdfBusy(null);
    }
  };

  const scrollRef = useRef<any>(null);
  const trackerY = useRef(0);

  const pull = usePullToRefresh(async () => {
    setRefreshKey((k) => k + 1);
    await Promise.all([fetchData(), loadWorkflow()]);
  });

  if (!caps.canSee) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text style={{ color: t.subtext, textAlign: 'center' }}>The Payment Tracker isn’t available for your role.</Text>
      </View>
    );
  }

  const tabs = roleConfig.visibleTabs.map((key) => ALL_TAB_DEFS[key]).filter(Boolean);
  const listShown = isListTab(tab) && loadedTab === tab;
  const critColor = CRITICAL_META.color;
  const critText = toneText(critColor, t.isDark);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const renderToAlign = (po) => {
    const crit = isCritical(po.id, po);
    return (
      <PressableScale key={po.id} onPress={() => setOpenPoId(po.id)} accessibilityRole="button" accessibilityLabel={`Open ${po.po_number}`}
        style={[styles.card, { borderColor: t.border, backgroundColor: t.card }, crit && { borderLeftWidth: 3, borderLeftColor: critColor }]}>
        <View style={styles.rowBetween}>
          <Text style={[styles.poNo, { color: t.text }]} numberOfLines={1}>{po.po_number}</Text>
          <Text style={{ color: t.subtext, fontSize: 12 }}>{fmtDate(po.po_date)}</Text>
        </View>
        <Text style={{ color: t.text, fontSize: 13, marginTop: 2 }} numberOfLines={1}>{po.vendor_name || '—'}</Text>
        <Text style={{ color: t.subtext, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
          {po.project_name || '—'} · {po.department || '—'}
        </Text>
        <View style={[styles.grid, { borderTopColor: t.border }]}>
          <Cell label="PO Amount" value={inr(po.po_amount)} />
          <Cell label="Pending" value={inr(po.pending_amount)} color={toneText('#D97706', t.isDark)} bold />
        </View>
        <View style={[styles.rowBetween, { marginTop: 8 }]}>
          <View style={styles.badges}>
            <StatusBadge status="to_align" />
            {crit ? <CriticalBadge /> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {canFlag ? (
              <TouchableOpacity
                onPress={() => toggleCritical(po.id, !crit)}
                disabled={!!flagBusy[po.id]}
                accessibilityRole="button"
                accessibilityState={{ selected: crit }}
                accessibilityLabel={crit ? `Critical${workflow[po.id]?.critical_reason ? ` — ${workflow[po.id].critical_reason}` : ''} · tap to clear` : 'Mark critical — needs alignment ASAP'}
                style={[styles.flagBtn, crit ? { backgroundColor: critColor + '1A', borderColor: critColor + '40' } : { borderColor: t.border }, flagBusy[po.id] && { opacity: 0.4 }]}
              >
                <Ionicons name="warning-outline" size={15} color={crit ? critText : t.muted} />
              </TouchableOpacity>
            ) : null}
            {caps.canAlign ? <Btn label="Align ▸" color={t.primaryFill} onPress={() => setAlignPo(po)} style={styles.rowBtn} /> : null}
          </View>
        </View>
        {crit && workflow[po.id]?.critical_reason ? (
          <Text style={{ color: critText, fontSize: 11, marginTop: 6 }}>Critical — {workflow[po.id].critical_reason}</Text>
        ) : null}
      </PressableScale>
    );
  };

  const poHead = (p) => (
    <View style={{ flex: 1, marginRight: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[styles.poNo, { color: t.text, flexShrink: 1 }]} numberOfLines={1}>{p.po_number}</Text>
        {p.po?.zoho_po_id ? (
          <TouchableOpacity onPress={() => openPdf(p)} hitSlop={10} accessibilityLabel="Open the PO PDF from Zoho" style={{ marginLeft: 6 }}>
            {pdfBusy === p.id ? <ActivityIndicator size="small" color={t.muted} /> : <Ionicons name="download-outline" size={15} color={t.muted} />}
          </TouchableOpacity>
        ) : null}
      </View>
      <PoApprovalLine status={p.po?.status} />
    </View>
  );

  const renderAligned = (p) => {
    const crit = isCritical(p.po_id);
    return (
      <PressableScale key={p.id} onPress={() => setOpenPoId(p.po_id)} accessibilityRole="button" accessibilityLabel={`Open ${p.po_number}`}
        style={[styles.card, { borderColor: t.border, backgroundColor: t.card }, crit && { borderLeftWidth: 3, borderLeftColor: critColor }]}>
        <View style={styles.rowBetween}>
          {poHead(p)}
          <Text style={{ color: t.subtext, fontSize: 12 }}>#{p.tranche_no}</Text>
        </View>
        <Text style={{ color: t.text, fontSize: 13, marginTop: 2 }} numberOfLines={1}>{p.vendor_name || '—'}</Text>
        <View style={[styles.grid, { borderTopColor: t.border }]}>
          <Cell label="Req. Amount" value={inr(p.requested_amount)} bold />
          <Cell label="GST Hold" value={inr(p.gst_hold)} />
          <Cell label="Term" value={p.payment_term || '—'} />
          <Cell label="Aligned by" value={p.aligner?.full_name || '—'} />
        </View>
        <View style={[styles.rowBetween, { marginTop: 8 }]}>
          <View style={styles.badges}>
            <StatusBadge status={p.status} />
            <InvoiceAtAlignBadge p={p} />
            {crit ? <CriticalBadge /> : null}
          </View>
          {caps.canComplete ? <Btn label="Mark paid ▸" color={t.primaryFill} onPress={() => setPayPayment(p)} style={styles.rowBtn} /> : null}
        </View>
        {p.invoice_override_reason ? (
          <Text style={{ color: t.subtext, fontSize: 11, marginTop: 6 }}>Reason given: {p.invoice_override_reason}</Text>
        ) : null}
      </PressableScale>
    );
  };

  const renderCompleted = (p) => (
    <PressableScale key={p.id} onPress={() => setOpenPoId(p.po_id)} accessibilityRole="button" accessibilityLabel={`Open ${p.po_number}`}
      style={[styles.card, { borderColor: t.border, backgroundColor: t.card }]}>
      <View style={styles.rowBetween}>
        {poHead(p)}
        <Text style={{ color: t.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{inr(p.paid_amount)}</Text>
      </View>
      <Text style={{ color: t.text, fontSize: 13, marginTop: 2 }} numberOfLines={1}>{p.vendor_name || '—'}</Text>
      <View style={[styles.grid, { borderTopColor: t.border }]}>
        <Cell label="Payment Date" value={fmtDate(p.payment_date)} />
        <Cell label="UTR" value={p.utr_no || '—'} mono />
      </View>
      <View style={[styles.rowBetween, { marginTop: 8 }]}>
        <View style={styles.badges}>
          <StatusBadge status={p.status} />
          <InvoiceAtAlignBadge p={p} />
        </View>
        {p.payment_proof_url ? (
          <TouchableOpacity onPress={() => openDocumentUrl(p.payment_proof_url)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Ionicons name="document-text-outline" size={14} color={t.primary} />
            <Text style={{ color: t.primary, fontFamily: 'Urbanist-Bold', fontSize: 12, marginLeft: 4 }}>View proof</Text>
          </TouchableOpacity>
        ) : (
          <Text style={{ color: t.muted, fontSize: 12 }}>—</Text>
        )}
      </View>
    </PressableScale>
  );

  const emptyMsg = listError ?? (tab === 'to_align'
    ? (criticalOnly ? 'No critical POs right now.' : 'No POs pending alignment.')
    : tab === 'aligned' ? 'Nothing awaiting payment.' : 'No completed payments yet.');
  const items = tab === 'to_align' ? pos : payments;

  // Tabs
  const tabBar = (
    <View style={[styles.tabBar, { borderBottomColor: t.border }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
        {tabs.map((x) => {
          const active = tab === x.key;
          return (
            <PressableScale key={x.key} haptic="select" onPress={() => setTab(x.key)} accessibilityRole="tab" accessibilityState={{ selected: active }}
              style={[styles.tab, { borderBottomColor: active ? t.primary : 'transparent' }]}>
              <View style={[styles.tabDot, { backgroundColor: payStatusMeta(x.key).color }]} />
              <Text style={{ color: active ? toneText(t.primary, t.isDark) : t.subtext, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{x.label}</Text>
            </PressableScale>
          );
        })}
      </ScrollView>
      <TouchableOpacity onPress={() => (tab === 'live_sheet' ? setRefreshKey((k) => k + 1) : fetchData())} accessibilityLabel="Refresh" hitSlop={8} style={{ paddingHorizontal: 8 }}>
        {loading && isListTab(tab) ? <ActivityIndicator size="small" color={t.muted} /> : <Ionicons name="refresh" size={17} color={t.muted} />}
      </TouchableOpacity>
    </View>
  );

  // Invoice Control owns its lists (each section scrolls with its own pull-to-refresh), so it gets
  // the full height under the tab row instead of sitting inside this screen's ScrollView.
  if (tab === 'invoices') {
    return (
      <View style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>{tabBar}</View>
        <View style={{ flex: 1 }}>{orgId ? <InvoiceControl key={`ic-${refreshKey}`} orgId={orgId} /> : null}</View>
        {orgId ? <PoDetailSheet orgId={orgId} poId={openPoId} onClose={() => setOpenPoId(null)} /> : null}
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl {...pull} />}
      >
        <FinanceOverview
          key={`ov-${refreshKey}`}
          organizationId={orgId || ''}
          // The tab switch itself arrives on the 'accounts:set-tab' event; this scrolls the tracker into view (web scrollIntoView).
          onOpenTab={() => scrollRef.current?.scrollTo({ y: Math.max(0, trackerY.current - 8), animated: true })}
        />

        {/* Header */}
        <View style={{ marginTop: 16 }} onLayout={(e) => { trackerY.current = e.nativeEvent.layout.y; }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
            <Ionicons name="cash-outline" size={20} color={t.primary} style={{ marginRight: 6 }} />
            <Text style={{ color: t.text, fontFamily: 'Poppins-SemiBold', fontSize: 18, marginRight: 8 }}>Payment Tracker</Text>
            <View style={[styles.rolePill, { backgroundColor: t.input }]}>
              <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>{roleConfig.roleName}</Text>
            </View>
          </View>
          <Text style={{ color: t.subtext, fontSize: 12, marginTop: 2 }}>Align PO payments, disburse, and track UTRs — live.</Text>
        </View>

        <View style={styles.actions}>
          {roleConfig.canManageApprovers ? (
            <Btn label="Approvers" outline icon="options-outline" color={t.subtext} onPress={() => setShowSettings(true)} style={styles.headBtn} />
          ) : null}
          {isListTab(tab) ? (
            <Btn label="Export CSV" outline icon="download-outline" color={t.subtext} onPress={handleExportTableCsv} style={styles.headBtn} />
          ) : null}
          {roleConfig.canCreateSheet ? (
            <Btn label="Create Payment Sheet" icon="add" color={t.primaryFill} onPress={() => setShowCreateSheet(true)} style={styles.headBtn} />
          ) : null}
          {caps.canAlign && roleConfig.roleName !== 'Accounts' ? (
            <>
              <Btn label="Zoho" outline icon="settings-outline" color={t.subtext} onPress={() => setShowZoho(true)} style={styles.headBtn} />
              <Btn label="Sync Zoho" outline icon="sync-outline" color={t.subtext} onPress={runSync} loading={syncing} style={styles.headBtn} />
              <Btn label="Add / Import PO" icon="add" color={t.primaryFill} onPress={() => setShowAdd(true)} style={styles.headBtn} />
            </>
          ) : null}
        </View>
        {syncMsg ? <Text style={{ color: t.muted, fontSize: 12, marginBottom: 6 }}>{syncMsg}</Text> : null}
        {flagMsg ? <Text style={{ color: critText, fontSize: 12, marginBottom: 6 }}>{flagMsg}</Text> : null}

        {tabBar}

        {/* Filters — the live sheet, batches, approvals and invoices have their own interfaces. */}
        {isListTab(tab) ? (
          <View style={{ marginBottom: 10 }}>
            <View style={[styles.search, { backgroundColor: t.input, borderColor: t.border }]}>
              <Ionicons name="search" size={16} color={t.subtext} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search PO# / vendor / UTR…"
                placeholderTextColor={t.muted}
                autoCorrect={false}
                style={{ flex: 1, marginLeft: 8, color: t.text, padding: 0, fontSize: 14 }}
              />
              {search ? (
                <TouchableOpacity onPress={() => setSearch('')} hitSlop={10} accessibilityLabel="Clear search">
                  <Ionicons name="close-circle" size={16} color={t.muted} />
                </TouchableOpacity>
              ) : null}
            </View>
            {tab === 'to_align' ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}>
                <Chip label="All departments" active={dept === ''} color={t.primaryFill} onPress={() => setDept('')} />
                <Chip label="Capex" active={dept === 'Capex'} color={t.primaryFill} onPress={() => setDept('Capex')} />
                <Chip label="Opex" active={dept === 'Opex'} color={t.primaryFill} onPress={() => setDept('Opex')} />
                <Chip label="Critical only" icon="warning-outline" active={criticalOnly} color={critColor} onPress={() => setCriticalOnly((v) => !v)} />
              </ScrollView>
            ) : null}
            <Text style={{ color: t.muted, fontSize: 12, marginTop: tab === 'to_align' ? 0 : 8 }}>
              {total > 0
                ? `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}${criticalOnly && tab === 'to_align' ? ' critical' : ''}`
                : '0 rows'}
            </Text>
          </View>
        ) : null}

        {/* Payment Sheets & Approval Workspace (one instance for both tabs, as web). */}
        {(tab === 'batches' || tab === 'approvals') && orgId ? (
          <ApprovalWorkspace key={`aw-${refreshKey}`} orgId={orgId} onBatchUpdated={fetchData} />
        ) : null}

        {/* The live shared sheet. */}
        {tab === 'live_sheet' ? <LiveSheetList orgId={orgId} onOpenPo={setOpenPoId} refreshKey={refreshKey} /> : null}

        {/* Electricity payment queue. */}
        {tab === 'electricity-payments' && orgId ? (
          <ElectricityPaymentQueue key={`el-${refreshKey}`} orgId={orgId} canMarkPaid={caps.canComplete} />
        ) : null}

        {/* Lists */}
        {isListTab(tab) ? (
          !listShown && loading ? (
            <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />
          ) : listError && items.length === 0 ? (
            <ErrorState message={listError} onRetry={fetchData} compact />
          ) : items.length === 0 ? (
            <EmptyState icon="cash-outline" title={emptyMsg} compact />
          ) : (
            <View style={loading ? { opacity: 0.6 } : null}>
              {tab === 'to_align' ? pos.map(renderToAlign) : tab === 'aligned' ? payments.map(renderAligned) : payments.map(renderCompleted)}
            </View>
          )
        ) : null}

        {/* A 5k-row queue needs real paging. */}
        {isListTab(tab) && listShown && total > PAGE_SIZE ? (
          <View style={[styles.rowBetween, { marginTop: 4 }]}>
            <Text style={{ color: t.muted, fontSize: 12 }}>Page {page} of {pages}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn label="Prev" outline icon="chevron-back" color={t.subtext} disabled={page <= 1 || loading} onPress={() => setPage((p) => Math.max(1, p - 1))} style={styles.pageBtn} />
              <Btn label="Next" outline color={t.subtext} disabled={page >= pages || loading} onPress={() => setPage((p) => p + 1)} style={styles.pageBtn} />
            </View>
          </View>
        ) : null}
      </ScrollView>

      {/* PO workspace (web PoDrawer, shared with Invoice Control). */}
      {orgId ? <PoDetailSheet orgId={orgId} poId={openPoId} onClose={() => setOpenPoId(null)} /> : null}

      <AlignPaymentSheet visible={!!alignPo} po={alignPo} orgId={orgId} onClose={() => setAlignPo(null)} onDone={() => { setAlignPo(null); fetchData(); }} />
      <MarkPaidSheet visible={!!payPayment} payment={payPayment} orgId={orgId} onClose={() => setPayPayment(null)} onDone={() => { setPayPayment(null); fetchData(); }} />
      <AddPoSheet visible={showAdd} orgId={orgId} onClose={() => setShowAdd(false)} onDone={() => { setShowAdd(false); fetchData(); }} />
      <ZohoConfigSheet visible={showZoho} orgId={orgId} onClose={() => setShowZoho(false)} onSynced={fetchData} />
      <TrackerSettingsSheet visible={showSettings} orgId={orgId} onClose={() => setShowSettings(false)} />
      <PaymentSheetBuilderSheet
        visible={showCreateSheet}
        onClose={() => setShowCreateSheet(false)}
        orgId={orgId || ''}
        onCreated={() => { setTab('batches'); fetchData(); }}
      />
    </View>
  );
}

function Cell({ label, value, color, bold, mono }: { label: string; value: string; color?: string; bold?: boolean; mono?: boolean }) {
  const t = useTrackerTheme();
  return (
    <View style={{ width: '50%', paddingVertical: 4, paddingRight: 6 }}>
      <Text style={{ color: t.muted, fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</Text>
      <Text style={{ color: color || t.text, fontSize: mono ? 12 : 13, fontWeight: bold ? '800' : '600', fontFamily: mono ? 'monospace' : undefined }} numberOfLines={1}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  poNo: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: StyleSheet.hairlineWidth, marginTop: 10, paddingTop: 6 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1, marginRight: 8 },
  flagBtn: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  rowBtn: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  rolePill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12, marginBottom: 8 },
  headBtn: { paddingVertical: 9, paddingHorizontal: 12 },
  tabBar: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, marginBottom: 12 },
  tab: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 2 },
  tabDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  search: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  pageBtn: { paddingVertical: 7, paddingHorizontal: 12 },
});
