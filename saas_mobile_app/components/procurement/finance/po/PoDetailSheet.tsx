// @ts-nocheck
/**
 * PoDetailSheet — the PO page as a full-height sheet (web components/accounts/PoDrawer.tsx hosting
 * PoDetailWorkspace.tsx). One sheet for every login and every place a PO number is tapped.
 *
 *   <PoDetailSheet orgId={orgId} poId={openPoId} onClose={() => setOpenPoId(null)} />
 *
 * Same as web:
 *  - GET /api/accounts/po/[id] (404 → "not found"), and on open POST .../refresh asks Zoho for the
 *    status right now (refetch when `changed`).
 *  - Realtime: one channel, po_payments / po_documents / po_activity_log for this PO, debounced 300 ms.
 *  - Never gates a button on a role string: every action checks `can.align` / `can.complete` from the API.
 *    Align payment ▸ (header): can.align && pending > 0.5 && no tranche already requested.
 *    + Align another tranche (Payments): can.align && pending > 0.   Mark paid ▸: can.complete && status 'aligned'.
 *  - Tabs Overview · Payments · Documents · Vendor · Activity; Documents/Vendor/Activity show the
 *    setup notice when `provisioned === false`.
 *  - Documents: upload / replace (the earlier file is then removed; the server may refuse) / remove,
 *    "N of M acquired", older files listed under the row, invoice live status under Tax invoice.
 *  - PO PDF (not for manual POs): downloads GET .../pdf and opens the share / open-with sheet.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Alert, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { createClient } from '@/utils/supabase/client';
import { Btn, toneText, WARN } from '@/components/procurement/CatalogUi';
import { shareFile } from '@/components/procurement/RequisitionUi';
import AlignPaymentSheet from '@/components/procurement/finance/tracker/AlignPaymentSheet';
import MarkPaidSheet from '@/components/procurement/finance/tracker/MarkPaidSheet';
import { inr, derivePoPaymentStatus } from '@/services/accounts/roles';
import { PO_DOC_TYPES, VENDOR_DOC_TYPES } from '@/services/accounts/trackerTypes';
import {
  getPoDetail,
  refreshPoFromZoho,
  downloadPoPdf,
  uploadAccountsFile,
  addPoDocument,
  deletePoDocument,
} from '@/services/poService';
import PoOrderedItems from './PoOrderedItems';
import InvoiceLiveStatus from './InvoiceLiveStatus';
import { PoCard, PoRow, PoApprovalLine, StatusDot, liveStatus, fmtDate, fmtDateTime, choosePoFile, openDocumentUrl } from './poUi';

type Section = 'overview' | 'payments' | 'documents' | 'vendor' | 'activity';

const ACTION_LABEL: Record<string, string> = {
  po_synced: 'PO synced from Zoho',
  payment_requested: 'Payment requested',
  aligned: 'Aligned for payment',
  completed: 'Payment completed',
  cancelled: 'Payment cancelled',
  utr_recorded: 'UTR recorded',
  document_uploaded: 'Document uploaded',
  document_verified: 'Document verified',
  vendor_updated: 'Vendor profile updated',
  critical_raised: 'Marked critical',
  critical_cleared: 'Critical cleared',
  comment: 'Commented',
  email_sent: 'Email sent',
  email_action: 'Actioned via email',
};

const COMPLIANCE_META: Record<string, { label: string; tone: 'success' | 'info' | 'warning' | 'error' }> = {
  verified: { label: 'Verified', tone: 'success' },
  in_review: { label: 'In review', tone: 'info' },
  unverified: { label: 'Unverified', tone: 'warning' },
  rejected: { label: 'Rejected', tone: 'error' },
  expired: { label: 'Expired', tone: 'error' },
};

const TABS: { key: Section; label: string; icon: string }[] = [
  { key: 'overview', label: 'Overview', icon: 'clipboard-outline' },
  { key: 'payments', label: 'Payments', icon: 'cash-outline' },
  { key: 'documents', label: 'Documents', icon: 'document-text-outline' },
  { key: 'vendor', label: 'Vendor', icon: 'business-outline' },
  { key: 'activity', label: 'Activity', icon: 'time-outline' },
];

interface Props {
  orgId: string;
  poId: string | null;
  onClose(): void;
}

export default function PoDetailSheet({ orgId, poId, onClose }: Props) {
  const { colors, isDark } = useTheme();
  // Keep the last PO on screen while the sheet slides out.
  const lastIdRef = useRef<string | null>(poId);
  if (poId) lastIdRef.current = poId;
  const shownId = poId || lastIdRef.current;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [section, setSection] = useState<Section>('overview');
  const [alignOpen, setAlignOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  const fetchDetail = useCallback(async () => {
    if (!shownId || !orgId) return;
    try {
      const d = await getPoDetail(orgId, shownId);
      if (!d || !d.po) {
        setNotFound(true);
        setData(null);
        return;
      }
      setNotFound(false);
      setFetchError(null);
      setData(d);
    } catch (e) {
      setFetchError(friendlyError(e, 'Could not load this purchase order.'));
    } finally {
      setLoading(false);
    }
  }, [shownId, orgId]);

  // Every open (a new PO, or the same one again) starts from a clean slate.
  useEffect(() => {
    if (!poId) return;
    setData(null);
    setLoading(true);
    setNotFound(false);
    setFetchError(null);
    setSection('overview');
    setAlignOpen(false);
    setPayOpen(null);
    fetchDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poId, orgId]);

  // Opening a PO asks Zoho for its status right now, so a change made there a moment ago is already true here.
  useEffect(() => {
    if (!poId || !orgId) return;
    let alive = true;
    refreshPoFromZoho(orgId, poId)
      .then((d) => {
        if (alive && d?.changed) fetchDetail();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [poId, orgId, fetchDetail]);

  // Realtime: one channel, a scoped .on() per table filtered to this PO, one shared debounce timer.
  const fetchRef = useRef(fetchDetail);
  useEffect(() => {
    fetchRef.current = fetchDetail;
  });
  const [supabase] = useState(() => {
    try {
      return createClient();
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!poId || !supabase) return;
    const timer = { current: null };
    const bump = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => fetchRef.current(), 300);
    };
    let channel = null;
    try {
      channel = supabase
        .channel(`po_detail_${poId}_${Date.now()}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'po_payments', filter: `po_id=eq.${poId}` }, bump)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'po_documents', filter: `po_id=eq.${poId}` }, bump)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'po_activity_log', filter: `po_id=eq.${poId}` }, bump)
        .subscribe();
    } catch {
      channel = null;
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (channel) supabase.removeChannel(channel);
    };
  }, [poId, supabase]);

  const pull = usePullToRefresh(fetchDetail);

  const po = data?.po;
  const provisioned = data?.provisioned !== false;
  const can = data?.can || { align: false, complete: false };
  const payments = data?.payments || [];
  const paymentStatus = po ? po.payment_status || derivePoPaymentStatus(payments) : 'to_align';
  // A PO with some tranches paid and value still unaligned is part-paid, not completed.
  const partlyPaid = po?.payment_state === 'partially_paid';
  const meta = partlyPaid ? { ...liveStatus('aligned'), label: 'Part paid' } : liveStatus(paymentStatus);
  const hasRequested = payments.some((p) => p.status === 'to_align');
  const pending = po ? po.pending_amount ?? po.po_amount : 0;

  const openPdf = async () => {
    if (!po || pdfBusy) return;
    setPdfBusy(true);
    try {
      const uri = await downloadPoPdf(orgId, shownId, po.po_number);
      await shareFile(uri, 'application/pdf', `${po.po_number}.pdf`);
    } catch (e) {
      toast.fromError(e, 'The PO PDF could not be opened');
    } finally {
      setPdfBusy(false);
    }
  };

  let body = null;
  if (loading && !data) {
    body = (
      <View style={st.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  } else if (notFound) {
    body = <EmptyShell icon="alert-circle-outline" title="Purchase order not found" text="It may have been removed, or belongs to a different organisation." onBack={onClose} />;
  } else if (fetchError) {
    body = (
      <EmptyShell icon="alert-circle-outline" title="Could not load this PO" text={fetchError} onBack={onClose}>
        <Btn
          label="Retry"
          icon="refresh"
          color={colors.primaryFill}
          style={{ marginTop: 12 }}
          onPress={() => {
            setLoading(true);
            fetchDetail();
          }}
        />
      </EmptyShell>
    );
  } else if (!po) {
    body = (
      <EmptyShell
        icon="construct-outline"
        title="This PO's detail page isn't wired up yet"
        text="GET /api/accounts/po/[id] hasn't responded with a purchase order. Once the accounts API is live this page will populate automatically."
        onBack={onClose}
      />
    );
  } else {
    body = (
      <View>
        {/* Header */}
        <View style={{ marginBottom: 12 }}>
          <View style={st.headTop}>
            <Text style={[st.poNumber, { color: colors.textPrimary }]} selectable>
              {po.po_number}
            </Text>
            <StatusDot label={meta.label} color={meta.color} />
          </View>
          <PoApprovalLine status={po.status} />
          <Text style={[st.headSub, { color: colors.textSecondary }]}>
            {po.vendor_name || 'Unknown vendor'} · <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textPrimary }}>{inr(po.po_amount)}</Text>
            {po.department ? ` · ${po.department}` : ''}
          </Text>
          <View style={st.headActions}>
            {po.source !== 'manual' ? (
              <Btn
                label="PO PDF"
                icon="document-text-outline"
                outline
                color={colors.textSecondary}
                loading={pdfBusy}
                onPress={openPdf}
                style={{ flex: 1 }}
              />
            ) : null}
            {/* Same rule as the Payments tab: anything left to align can be aligned from here too. */}
            {can.align && pending > 0.5 && !hasRequested ? (
              <Btn label="Align payment ▸" color={colors.primaryFill} onPress={() => setAlignOpen(true)} style={{ flex: 1 }} />
            ) : null}
          </View>
        </View>

        {!provisioned ? (
          <View style={[st.notice, { borderColor: `${WARN}4D`, backgroundColor: `${WARN}1A` }]}>
            <Ionicons name="construct-outline" size={16} color={toneText(WARN, isDark)} />
            <Text style={[st.noticeText, { color: toneText(WARN, isDark) }]}>
              Compliance tracking (documents, vendor profile, activity timeline) isn’t set up for this organisation yet. Overview and Payments
              below reflect live data; the other tabs will populate once the migration is applied.
            </Text>
          </View>
        ) : null}

        {/* Tabs */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.tabs}>
          {TABS.map((t) => {
            const active = section === t.key;
            return (
              <PressableScale
                key={t.key}
                haptic="select"
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setSection(t.key)}
                style={[
                  st.tab,
                  active ? { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill } : { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <Ionicons name={t.icon} size={14} color={active ? '#FFFFFF' : colors.textSecondary} />
                <Text style={[st.tabText, { color: active ? '#FFFFFF' : colors.textPrimary }]}>{t.label}</Text>
              </PressableScale>
            );
          })}
        </ScrollView>

        {section === 'overview' ? <OverviewSection po={po} pending={pending} payments={payments} orgId={orgId} poId={shownId} /> : null}
        {section === 'payments' ? (
          <PaymentsSection payments={payments} can={can} pending={pending} onAlign={() => setAlignOpen(true)} onMarkPaid={(p) => setPayOpen(p)} />
        ) : null}
        {section === 'documents' ? (
          provisioned ? (
            <DocumentsSection
              poId={shownId}
              orgId={orgId}
              documents={data.documents || []}
              onChanged={fetchDetail}
              proofOnPayment={payments.some((p) => !!p.payment_proof_url)}
            />
          ) : (
            <SectionSetupNotice label="document checklist" />
          )
        ) : null}
        {section === 'vendor' ? (
          provisioned ? <VendorSection vendor={data.vendor} vendorDocuments={data.vendor_documents || []} /> : <SectionSetupNotice label="vendor profile" />
        ) : null}
        {section === 'activity' ? (provisioned ? <ActivitySection activity={data.activity || []} /> : <SectionSetupNotice label="activity timeline" />) : null}
      </View>
    );
  }

  return (
    <AppSheet
      visible={!!poId}
      onClose={onClose}
      title="Purchase order"
      height="95%"
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
      scrollProps={{ refreshControl: <ThemedRefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} /> }}
    >
      {body}
      {/* Rendered inside the sheet so they present on top of it. */}
      <AlignPaymentSheet
        visible={alignOpen && !!po}
        po={po || null}
        orgId={orgId}
        onClose={() => setAlignOpen(false)}
        onDone={() => {
          setAlignOpen(false);
          fetchDetail();
        }}
      />
      <MarkPaidSheet
        visible={!!payOpen}
        payment={payOpen}
        orgId={orgId}
        onClose={() => setPayOpen(null)}
        onDone={() => {
          setPayOpen(null);
          fetchDetail();
        }}
      />
    </AppSheet>
  );
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------
function OverviewSection({ po, pending, payments, orgId, poId }) {
  const { colors, isDark } = useTheme();
  if (!po) return null;
  const alignedTotal = po.aligned_total || 0;
  const completedTotal = po.completed_total || 0;
  return (
    <View>
      <PoCard title="PO particulars">
        <PoRow label="PO number" value={po.po_number} />
        <PoRow label="PO date" value={fmtDate(po.po_date)} />
        <PoRow label="Department" value={po.department || '—'} />
        <PoRow label="Site / project" value={po.project_name || '—'} />
        <PoRow label="Category" value={po.category || '—'} />
        <PoRow label="Source" value={po.source || '—'} />
      </PoCard>
      <PoCard title="GST & value breakdown">
        {po.taxable_value != null ? <PoRow label="Taxable value" value={inr(po.taxable_value)} /> : null}
        {po.gst_amount != null ? <PoRow label="GST amount" value={inr(po.gst_amount)} /> : null}
        <PoRow label="PO amount (total)" value={inr(po.po_amount)} bold />
        <PoRow label="Aligned so far" value={inr(alignedTotal)} />
        <PoRow label="Paid so far" value={inr(completedTotal)} />
        <PoRow label="Pending" value={inr(pending)} bold accent={toneText(WARN, isDark)} />
      </PoCard>
      <PoCard title="Tranches at a glance">
        {payments.length === 0 ? (
          <Text style={[st.body, { color: colors.textSecondary }]}>No payment tranches have been requested yet.</Text>
        ) : (
          <View style={st.wrap}>
            {payments.map((p) => {
              const m = liveStatus(p.status);
              return (
                <View key={p.id} style={[st.trancheChip, { borderColor: colors.border }]}>
                  <StatusDot
                    label={`#${p.tranche_no} · ${p.percent_of_po ? `${p.percent_of_po}% · ` : ''}${inr(p.requested_amount)}`}
                    color={m.color}
                  />
                </View>
              );
            })}
          </View>
        )}
      </PoCard>
      <PoOrderedItems orgId={orgId} poId={poId} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Payments — every tranche, and where the UTR gets captured on "payment done".
// ---------------------------------------------------------------------------
function PaymentsSection({ payments, can, pending, onAlign, onMarkPaid }) {
  const { colors } = useTheme();
  return (
    <PoCard
      title="Payment tranches"
      right={can.align && pending > 0 ? <Btn label="+ Align another tranche" color={colors.primaryFill} onPress={onAlign} style={st.smallBtn} /> : null}
    >
      {payments.length === 0 ? (
        <View style={st.emptyBox}>
          <Ionicons name="cash-outline" size={32} color={colors.textTertiary} />
          <Text style={[st.body, { color: colors.textSecondary, textAlign: 'center' }]}>No tranches yet — procurement hasn’t sent this PO to accounts.</Text>
        </View>
      ) : (
        payments.map((p, idx) => {
          const m = liveStatus(p.status);
          return (
            <View key={p.id} style={[st.tranche, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
              <View style={st.trancheTop}>
                <Text style={[st.trancheNo, { color: colors.textPrimary }]}>
                  #{p.tranche_no}
                  <Text style={{ fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary }}>{p.percent_of_po ? ` · ${p.percent_of_po}%` : ''}</Text>
                </Text>
                <StatusDot label={m.label} color={m.color} />
              </View>
              <PoRow label="Requested" value={inr(p.requested_amount)} bold />
              <PoRow label="GST hold" value={inr(p.gst_hold)} />
              <PoRow label="TDS" value={inr(p.tds)} />
              <PoRow label="UTR" value={p.utr_no || '—'} />
              <View style={st.row}>
                <Text style={[st.rowLabel, { color: colors.textTertiary }]}>Proof</Text>
                {p.payment_proof_url ? (
                  <TouchableOpacity onPress={() => openDocumentUrl(p.payment_proof_url)} hitSlop={8} accessibilityRole="link">
                    <Text style={[st.link, { color: colors.primary }]}>View</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={{ color: colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>—</Text>
                )}
              </View>
              {can.complete && p.status === 'aligned' ? (
                <Btn label="Mark paid ▸" color={colors.primaryFill} onPress={() => onMarkPaid(p)} style={{ marginTop: 8 }} />
              ) : null}
            </View>
          );
        })
      )}
    </PoCard>
  );
}

// ---------------------------------------------------------------------------
// Documents — tax invoice, proforma, delivery challan, GRN, work completion.
// ---------------------------------------------------------------------------
function DocumentsSection({ poId, orgId, documents, onChanged, proofOnPayment = false }) {
  const { colors, isDark } = useTheme();
  const [uploadingType, setUploadingType] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const busyRef = useRef(false);

  // One row per type, showing the NEWEST upload: the API lists newest first, so keep the first of each type.
  const byType = new Map();
  // Older files of the same type stay listed under the row, so nothing on the PO is invisible.
  const olderByType = new Map();
  for (const d of documents) {
    if (!byType.has(d.doc_type)) byType.set(d.doc_type, d);
    else olderByType.set(d.doc_type, [...(olderByType.get(d.doc_type) ?? []), d]);
  }
  // A payment proof attached when marking a tranche paid counts here too; "Other" is optional.
  const has = (key: string) => {
    const d = byType.get(key);
    return (!!d && (d.status === 'uploaded' || d.status === 'verified')) || (key === 'payment_proof' && proofOnPayment);
  };
  const expected = PO_DOC_TYPES.filter((t) => t.key !== 'other');
  const acquired = expected.filter((t) => has(t.key)).length;

  const upload = async (docType: string) => {
    if (busyRef.current) return;
    let file = null;
    try {
      file = await choosePoFile();
    } catch (e) {
      setErr(friendlyError(e, 'Upload failed'));
      return;
    }
    if (!file) return;
    busyRef.current = true;
    setUploadingType(docType);
    setErr(null);
    const previous = byType.get(docType) ?? null;
    try {
      const uploaded = await uploadAccountsFile(orgId, file);
      await addPoDocument(poId, { organization_id: orgId, doc_type: docType, file_url: uploaded.url, file_name: uploaded.file_name });
      // A replacement retires the earlier file, and with it the invoice check made from it. The server refuses
      // when the earlier invoice was already accepted; both then stay, and the message says so.
      if (previous) {
        try {
          await deletePoDocument(orgId, poId, previous.id);
        } catch (e) {
          setErr(`New file saved. The earlier one was kept: ${friendlyError(e, 'it could not be removed')}`);
        }
      }
      onChanged();
    } catch (e) {
      setErr(friendlyError(e, 'Upload failed'));
    } finally {
      busyRef.current = false;
      setUploadingType(null);
    }
  };

  // Cancel an upload: the wrong file, a dummy file, or one that was replaced. The server decides what may be removed.
  const remove = (doc, label: string) => {
    const extra = doc.doc_type === 'tax_invoice' ? '\n\nThe invoice check made from it will be withdrawn too.' : '';
    Alert.alert('Remove document', `Remove this ${label.toLowerCase()}${doc.file_name ? ` (${doc.file_name})` : ''}?${extra}`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setDeletingId(doc.id);
          setErr(null);
          try {
            await deletePoDocument(orgId, poId, doc.id);
            onChanged();
          } catch (e) {
            setErr(friendlyError(e, 'Could not remove the document'));
          } finally {
            setDeletingId(null);
          }
        },
      },
    ]);
  };

  const okColor = isDark ? '#34D399' : '#047857';
  const warnColor = toneText(WARN, isDark);

  return (
    <PoCard title="Document checklist" right={<Text style={[st.meta, { color: colors.textSecondary }]}>{acquired} of {expected.length} acquired</Text>}>
      {err ? <Text style={[st.small, { color: colors.error, marginBottom: 6 }]}>{err}</Text> : null}
      {PO_DOC_TYPES.map((t, idx) => {
        const doc = byType.get(t.key);
        const ok = has(t.key);
        return (
          <View key={t.key} style={[st.docRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
            <View style={st.docHead}>
              <Ionicons name={ok ? 'checkmark-circle' : 'alert-circle'} size={16} color={ok ? okColor : warnColor} />
              <Text style={[st.docLabel, { color: colors.textPrimary }]} numberOfLines={2}>
                {t.label}
              </Text>
              {doc?.status === 'verified' ? <Text style={[st.pill, { color: okColor, backgroundColor: `${okColor}1A` }]}>Verified</Text> : null}
            </View>
            {doc?.invoice_no ? (
              <Text style={[st.small, { color: colors.textTertiary }]}>
                Invoice {doc.invoice_no} · {fmtDate(doc.invoice_date)} · {doc.invoice_amount != null ? inr(doc.invoice_amount) : ''}
              </Text>
            ) : null}
            {t.key === 'tax_invoice' && doc ? (
              uploadingType === 'tax_invoice' ? (
                // While a replacement is on its way up, the old verdict is no longer true: say so instead of showing it.
                <View style={st.inline}>
                  <ActivityIndicator size="small" color={colors.primary} style={{ transform: [{ scale: 0.7 }] }} />
                  <Text style={[st.small, { color: colors.textSecondary }]}>Uploading the new invoice…</Text>
                </View>
              ) : (
                <View style={{ marginTop: 6 }}>
                  <InvoiceLiveStatus key={doc.id} orgId={orgId} poId={poId} uploadedAt={doc.uploaded_at} />
                </View>
              )
            ) : null}
            {(olderByType.get(t.key) ?? []).map((o) => (
              <View key={o.id} style={st.older}>
                <Text style={[st.small, { color: colors.textTertiary, flexShrink: 1 }]} numberOfLines={2}>
                  Earlier file: {o.file_name || 'unnamed'}
                  {t.key === 'tax_invoice' ? ' · still counts against this PO' : ''}
                </Text>
                {o.file_url ? (
                  <TouchableOpacity onPress={() => openDocumentUrl(o.file_url)} hitSlop={8}>
                    <Text style={[st.link, { color: colors.primary }]}>View</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity onPress={() => remove(o, t.label)} disabled={deletingId === o.id} hitSlop={8}>
                  <Text style={[st.link, { color: colors.error, opacity: deletingId === o.id ? 0.5 : 1 }]}>
                    {deletingId === o.id ? 'Removing…' : 'Remove'}
                  </Text>
                </TouchableOpacity>
              </View>
            ))}
            <View style={st.docActions}>
              {doc?.file_url ? (
                <TouchableOpacity onPress={() => openDocumentUrl(doc.file_url)} style={st.docBtn} hitSlop={6} accessibilityLabel={`View ${t.label}`}>
                  <Ionicons name="document-text-outline" size={14} color={colors.primary} />
                  <Text style={[st.link, { color: colors.primary }]}>View</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                onPress={() => upload(t.key)}
                disabled={!!uploadingType}
                style={[st.docBtn, st.dashed, { borderColor: colors.border, opacity: uploadingType && uploadingType !== t.key ? 0.5 : 1 }]}
                accessibilityLabel={`${doc ? 'Replace' : 'Upload'} ${t.label}`}
              >
                {uploadingType === t.key ? (
                  <ActivityIndicator size="small" color={colors.textSecondary} style={{ transform: [{ scale: 0.7 }] }} />
                ) : (
                  <Ionicons name="cloud-upload-outline" size={14} color={colors.textSecondary} />
                )}
                <Text style={[st.link, { color: colors.textSecondary }]}>{doc ? 'Replace' : 'Upload'}</Text>
              </TouchableOpacity>
              {doc ? (
                <TouchableOpacity
                  onPress={() => remove(doc, t.label)}
                  disabled={deletingId === doc.id}
                  style={[st.docBtn, { borderWidth: 1, borderColor: colors.border, opacity: deletingId === doc.id ? 0.5 : 1 }]}
                  accessibilityLabel={`Remove ${t.label}`}
                >
                  {deletingId === doc.id ? (
                    <ActivityIndicator size="small" color={colors.textTertiary} style={{ transform: [{ scale: 0.7 }] }} />
                  ) : (
                    <Ionicons name="trash-outline" size={14} color={colors.textTertiary} />
                  )}
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        );
      })}
    </PoCard>
  );
}

// ---------------------------------------------------------------------------
// Vendor — statutory identity + that vendor's own document checklist.
// ---------------------------------------------------------------------------
function VendorSection({ vendor, vendorDocuments }) {
  const { colors, isDark } = useTheme();
  if (!vendor) {
    return (
      <PoCard>
        <View style={st.emptyBox}>
          <Ionicons name="business-outline" size={32} color={colors.textTertiary} />
          <Text style={[st.emptyTitle, { color: colors.textPrimary }]}>No vendor profile linked yet</Text>
          <Text style={[st.body, { color: colors.textSecondary, textAlign: 'center' }]}>
            GSTIN, PAN, Udyam and bank details will appear here once this vendor is onboarded into the compliance layer.
          </Text>
        </View>
      </PoCard>
    );
  }
  const cmeta = COMPLIANCE_META[vendor.compliance_status] || COMPLIANCE_META.unverified;
  const toneColor = { success: colors.success, info: colors.info, warning: colors.warning, error: colors.error }[cmeta.tone];
  const okColor = isDark ? '#34D399' : '#047857';
  const warnColor = toneText(WARN, isDark);
  const byType = new Map(vendorDocuments.map((d) => [d.doc_type, d]));
  return (
    <View>
      <PoCard
        title="Statutory identity"
        right={<Text style={[st.pill, { color: toneText(toneColor, isDark), backgroundColor: `${toneColor}1A` }]}>{cmeta.label}</Text>}
      >
        <PoRow label="Vendor" value={vendor.vendor_name} />
        <PoRow label="GSTIN" value={vendor.gstin || '—'} />
        <PoRow label="PAN" value={vendor.pan || '—'} />
        <PoRow label="Udyam number" value={vendor.udyam_number || '—'} />
        <PoRow label="MSME category" value={vendor.msme_category ? vendor.msme_category.replace(/_/g, ' ') : '—'} />
        <PoRow label="CIN" value={vendor.cin || '—'} />
      </PoCard>
      <PoCard title="Banking & contact">
        <PoRow label="Account name" value={vendor.bank_account_name || '—'} />
        <PoRow label="Account number" value={vendor.bank_account_number || '—'} />
        <PoRow label="IFSC" value={vendor.bank_ifsc || '—'} />
        <PoRow label="Contact" value={vendor.contact_name || '—'} />
        <PoRow label="Email" value={vendor.contact_email || '—'} />
        <PoRow label="Phone" value={vendor.contact_phone || '—'} />
      </PoCard>
      <PoCard title="Vendor document checklist">
        {VENDOR_DOC_TYPES.map((t, idx) => {
          const doc = byType.get(t.key);
          const expired = !!doc?.is_expired;
          const ok = doc && !expired && (doc.status === 'uploaded' || doc.status === 'verified');
          return (
            <View key={t.key} style={[st.vdocRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
              <Ionicons name={ok ? 'checkmark-circle' : 'alert-circle'} size={16} color={ok ? okColor : warnColor} />
              <Text style={[st.docLabel, { color: colors.textPrimary }]} numberOfLines={1}>
                {t.label}
              </Text>
              {expired ? (
                <Text style={[st.pill, { color: colors.error, backgroundColor: `${colors.error}1A` }]}>Expired</Text>
              ) : doc?.status === 'verified' ? (
                <Text style={[st.pill, { color: okColor, backgroundColor: `${okColor}1A` }]}>Verified</Text>
              ) : null}
              {doc?.expires_on ? <Text style={[st.small, { color: colors.textTertiary }]}>exp. {fmtDate(doc.expires_on)}</Text> : null}
              {doc?.file_url ? (
                <TouchableOpacity onPress={() => openDocumentUrl(doc.file_url)} hitSlop={8}>
                  <Text style={[st.link, { color: colors.primary }]}>View</Text>
                </TouchableOpacity>
              ) : (
                <Text style={[st.small, { color: colors.textTertiary }]}>Missing</Text>
              )}
            </View>
          );
        })}
      </PoCard>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Activity — the ticket-style timeline. Emailed actions render distinctly from in-app ones.
// ---------------------------------------------------------------------------
function ActivitySection({ activity }) {
  const { colors } = useTheme();
  const sorted = [...activity].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  if (sorted.length === 0) {
    return (
      <PoCard>
        <View style={st.emptyBox}>
          <Ionicons name="time-outline" size={32} color={colors.textTertiary} />
          <Text style={[st.body, { color: colors.textSecondary }]}>No activity recorded for this PO yet.</Text>
        </View>
      </PoCard>
    );
  }
  return (
    <PoCard>
      {sorted.map((a) => {
        const isEmail = a.actor_channel === 'email';
        const isAutomated = a.actor_channel === 'system' || a.actor_channel === 'cron';
        const tint = isEmail ? colors.info : isAutomated ? colors.textTertiary : colors.primary;
        return (
          <View key={a.id} style={st.act}>
            <View style={[st.actIcon, { backgroundColor: `${tint}1A` }]}>
              <Ionicons name={isEmail ? 'mail-outline' : isAutomated ? 'hardware-chip-outline' : 'person-outline'} size={14} color={tint} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[st.body, { color: colors.textSecondary, paddingVertical: 0 }]}>
                <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textPrimary }}>{a.actor_name || (isAutomated ? 'System' : 'Someone')}</Text>{' '}
                {ACTION_LABEL[a.action] || a.action.replace(/_/g, ' ')}
              </Text>
              {isEmail ? <Text style={[st.viaEmail, { color: colors.info, backgroundColor: `${colors.info}1A` }]}>VIA EMAIL</Text> : null}
              {a.note ? <Text style={[st.small, { color: colors.textSecondary, marginTop: 2 }]}>{a.note}</Text> : null}
              <Text style={[st.small, { color: colors.textTertiary, marginTop: 2 }]}>{fmtDateTime(a.created_at)}</Text>
            </View>
          </View>
        );
      })}
    </PoCard>
  );
}

// ---------------------------------------------------------------------------
// Shared shells
// ---------------------------------------------------------------------------
function SectionSetupNotice({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <PoCard>
      <View style={st.emptyBox}>
        <Ionicons name="construct-outline" size={32} color={colors.textTertiary} />
        <Text style={[st.emptyTitle, { color: colors.textPrimary }]}>The {label} isn’t set up yet</Text>
        <Text style={[st.body, { color: colors.textSecondary, textAlign: 'center' }]}>
          This appears once the payment-tracker compliance migration is applied to this organisation.
        </Text>
      </View>
    </PoCard>
  );
}

function EmptyShell({ icon, title, text, onBack, children }: any) {
  const { colors } = useTheme();
  return (
    <View style={st.shell}>
      <TouchableOpacity onPress={onBack} style={st.shellBack} hitSlop={8} accessibilityRole="button">
        <Ionicons name="arrow-back" size={16} color={colors.textSecondary} />
        <Text style={[st.link, { color: colors.textSecondary }]}>Back to Payment Tracker</Text>
      </TouchableOpacity>
      <Ionicons name={icon} size={40} color={colors.textTertiary} />
      <Text style={[st.emptyTitle, { color: colors.textPrimary }]}>{title}</Text>
      <Text style={[st.body, { color: colors.textSecondary, textAlign: 'center' }]}>{text}</Text>
      {children}
    </View>
  );
}

const st = StyleSheet.create({
  center: { paddingVertical: 60, alignItems: 'center' },
  headTop: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  poNumber: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  headSub: { fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 4 },
  headActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  notice: { flexDirection: 'row', gap: 8, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  noticeText: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 12, lineHeight: 17 },
  tabs: { gap: 8, paddingBottom: 12 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, borderWidth: 1, minHeight: 36 },
  tabText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  body: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18, paddingVertical: 4 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  meta: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  trancheChip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  smallBtn: { paddingVertical: 7, paddingHorizontal: 10, borderRadius: 10 },
  emptyBox: { alignItems: 'center', paddingVertical: 24, gap: 6 },
  emptyTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14, textAlign: 'center' },
  tranche: { paddingVertical: 10 },
  trancheTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  trancheNo: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  rowLabel: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  docRow: { paddingVertical: 10 },
  docHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  docLabel: { fontFamily: 'Urbanist-Bold', fontSize: 13, flex: 1 },
  pill: { fontFamily: 'Urbanist-Bold', fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  older: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  docActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 8 },
  docBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, minHeight: 34 },
  dashed: { borderWidth: 1, borderStyle: 'dashed' },
  vdocRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9 },
  act: { flexDirection: 'row', gap: 10, paddingVertical: 8 },
  actIcon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  viaEmail: { alignSelf: 'flex-start', fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 0.5, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, overflow: 'hidden', marginTop: 2 },
  shell: { alignItems: 'center', paddingVertical: 24, gap: 6 },
  shellBack: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginBottom: 20 },
});
