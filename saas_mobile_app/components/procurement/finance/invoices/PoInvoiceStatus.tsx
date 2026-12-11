// @ts-nocheck
/**
 * PO invoice status: every PO with its invoice and payment state. Port of web PoInvoiceStatus.tsx:
 * same search, filters, page size 25, Pager, statuses and the expanded row (approval line, WhatsApp
 * status, invoices, link, fast-track, case flow) with its actions: Simulate approval, Send / Resend
 * WhatsApp, Payment plan, Vendor link (create → native share sheet / WhatsApp, earlier links,
 * revoke) and Attach invoice (slot upload + submit with Idempotency-Key, then open the invoice).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, FlatList, RefreshControl, ScrollView, TouchableOpacity, Share, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { Sheet, Field, Btn, Chip, usePalette, toneText } from '@/components/procurement/CatalogUi';
import {
  getPoStatus, listLinks, createLink, revokeLink, uploadToSlot, submitInternalInvoice, newKey, type PoFilter,
} from '@/services/invoiceService';
import { inr, shortDate, label, matchTone } from './invoiceLogic';
import {
  Pill, ErrorLine, Empty, Pager, Card, SmallBtn, LinkText, Loading, SearchBox, DateInput, Note, errText, chooseInvoiceFile, s,
  ACCENT, DANGER, WARN,
} from './invoiceUi';
import PoPaymentPlan from './PoPaymentPlan';
import SimulateApproval from './SimulateApproval';

const FILTERS: [PoFilter, string][] = [
  ['all', 'All POs'], ['attention', 'Needs attention'], ['has_invoice', 'Invoice received'], ['awaiting_invoice', 'Invoice pending (fast-track)'], ['fast_track', 'Any fast-track'],
];

/** A PO awaiting approval cannot take an invoice (the server refuses), unless its approval is simulated. */
const takesInvoice = (po) => !!po.simulated_approval || !['pending_approval', 'submitted', 'draft'].includes(po.status ?? '');

export default function PoInvoiceStatus({
  orgId, canGenerate, canUploadInternal, canSimulate, canResend, onOpenInvoice, onOpenPo, onChanged, refreshKey = 0, linkExpiryHours = 72, header,
}: {
  orgId: string; canGenerate: boolean; canUploadInternal: boolean; canSimulate: boolean; canResend: boolean; onOpenInvoice: (id: string) => void;
  onOpenPo?: (poId: string) => void; onChanged: () => void; refreshKey?: number; linkExpiryHours?: number; header?: React.ReactElement;
}) {
  const p = usePalette();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<PoFilter>('all');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [linkFor, setLinkFor] = useState<any>(null);
  const [uploadFor, setUploadFor] = useState<any>(null);
  const [planFor, setPlanFor] = useState<any>(null);
  const [simFor, setSimFor] = useState<{ po: any; resend: boolean } | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const d = await getPoStatus({ orgId, page, pageSize: 25, filter, search });
      setRows(d.pos || []); setTotalPages(d.pagination?.total_pages || 1);
    } catch (e) { setError(errText(e)); } finally { setLoading(false); }
  }, [orgId, page, filter, search]);

  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t); }, [load, search, refreshKey]);
  useEffect(() => { setPage(1); }, [filter, search]);
  const pull = usePullToRefresh(load);

  const renderRow = ({ item: po }) => {
    const latest = po.invoices?.[0];
    const isOpen = openRow === po.id;
    const ft = po.fast_track?.[0];
    const approvalWord = po.simulated_approval ? 'Approved (simulated)' : po.status === 'pending_approval' ? 'Awaiting approval' : label(po.status);
    const line = { color: p.subtext, fontSize: 12, marginBottom: 4 };
    return (
      <Card onPress={() => setOpenRow(isOpen ? null : po.id)}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            {onOpenPo
              ? <Text onPress={() => onOpenPo(po.id)} style={{ color: toneText(ACCENT, p.isDark), fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{po.po_number}</Text>
              : <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{po.po_number}</Text>}
            <Text style={{ color: p.muted, fontSize: 11 }} numberOfLines={1}>{po.vendor_name ?? '—'} · {inr(po.po_amount)}</Text>
          </View>
          <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} color={p.muted} />
        </View>
        <View style={[s.row, { marginTop: 8 }]}>
          <Text style={{ color: p.muted, fontSize: 11, marginRight: 6, marginBottom: 4 }}>Invoice</Text>
          {latest ? (['rejected', 'resubmission_required'].includes(latest.review_status)
            ? <Pill tone={latest.review_status === 'rejected' ? 'red' : 'amber'}>{label(latest.review_status)}</Pill>
            : <Pill tone={matchTone(latest.match_status)}>{['pending', 'processing'].includes(latest.extraction_status) ? 'Reading…' : latest.review_status === 'accepted' ? 'Accepted' : label(latest.match_status)}</Pill>)
            : po.active_link ? <Pill tone="blue">Link sent</Pill> : <Pill>None</Pill>}
          <Text style={{ color: p.muted, fontSize: 11, marginLeft: 6, marginRight: 6, marginBottom: 4 }}>Payment</Text>
          {ft ? <Pill tone={ft.doc_overdue ? 'red' : 'amber'}>{ft.doc_overdue ? 'Invoice overdue' : label(ft.status)}</Pill>
            : po.status === 'pending_approval' && !po.simulated_approval ? <Pill tone="amber">Awaiting approval</Pill> : <Text style={{ color: p.muted, fontSize: 12, marginBottom: 4 }}>—</Text>}
        </View>

        {isOpen && (
          <View style={{ borderTopWidth: 1, borderTopColor: p.border, marginTop: 8, paddingTop: 10 }}>
            <Text style={line}>{shortDate(po.po_date)} · {po.project_name ?? 'no site'} · {approvalWord}{po.simulated_approval ? ` · invoice due by ${shortDate(po.simulated_approval.invoice_due_at)}` : ''}</Text>
            {po.last_notification && <Text style={line}>{po.last_notification.status === 'sent' ? `Vendor WhatsApp sent (${po.last_notification.mode === 'live' ? 'vendor' : 'test number'})` : po.last_notification.status === 'no_phone' ? 'Vendor has no WhatsApp number. Add it in Zoho, then Send WhatsApp.' : `WhatsApp failed: ${(po.last_notification.error ?? '').slice(0, 100)}`}</Text>}
            {po.invoices?.length > 0 && (
              <View style={{ marginBottom: 4 }}>
                {po.invoices.slice(0, 4).map((i) => (
                  <Text key={i.id} style={line}>
                    <Text onPress={() => onOpenInvoice(i.id)} style={{ fontFamily: 'Urbanist-Bold', color: toneText(ACCENT, p.isDark) }}>{i.invoice_number ?? 'No number'}</Text>
                    {' '}· {inr(i.invoice_total)} · {label(i.match_status)}{i.review_status !== 'pending' ? ` · ${label(i.review_status).toLowerCase()}` : ''}
                  </Text>
                ))}
                {po.invoices.length > 4 && <Text style={[line, { color: p.muted }]}>+{po.invoices.length - 4} more</Text>}
              </View>
            )}
            {po.active_link && !latest && <Text style={line}>Upload link active until {shortDate(po.active_link.expires_at)}</Text>}
            {ft && <Text style={line}>Urgent payment: {label(ft.status)} · invoice {label(ft.documentation_state).toLowerCase()}</Text>}
            {(po.case?.overrides?.length > 0 || po.case?.notes?.length > 0) && <CaseFlow c={po.case} />}
            <View style={[s.row, { gap: 8, marginTop: 8 }]}>
              {canSimulate && !po.simulated_approval && ['pending_approval', 'submitted'].includes(po.status ?? '') && <SmallBtn label="Simulate approval" onPress={() => setSimFor({ po, resend: false })} />}
              {canResend && (po.simulated_approval || (po.status !== 'pending_approval' && (po.last_notification || po.approval_watch))) && <SmallBtn label={po.last_notification?.status === 'no_phone' ? 'Send WhatsApp' : 'Resend WhatsApp'} onPress={() => setSimFor({ po, resend: true })} />}
              <SmallBtn icon="calendar-outline" label="Payment plan" onPress={() => setPlanFor(po)} />
              {canGenerate && takesInvoice(po) && <SmallBtn icon="link" label="Vendor link" onPress={() => setLinkFor(po)} />}
              {canUploadInternal && takesInvoice(po) && <SmallBtn icon="cloud-upload-outline" label="Attach invoice" onPress={() => setUploadFor(po)} />}
            </View>
          </View>
        )}
      </Card>
    );
  };

  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.id}
        renderItem={renderRow}
        extraData={openRow}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl {...pull} />}
        ListHeaderComponent={
          <View>
            {header}
            <SearchBox value={search} onChangeText={setSearch} placeholder="Search PO number or vendor" onRefresh={load} loading={loading} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 6 }} keyboardShouldPersistTaps="handled">
              {FILTERS.map(([v, l]) => <Chip key={v} label={l} active={filter === v} onPress={() => setFilter(v)} small />)}
            </ScrollView>
            <ErrorLine message={error} />
          </View>
        }
        ListEmptyComponent={!loading ? <Empty>No POs match.</Empty> : null}
        ListFooterComponent={<Pager page={page} totalPages={totalPages} onPage={setPage} />}
      />

      <SimulateApproval orgId={orgId} po={simFor?.po ?? null} resend={!!simFor?.resend} canConfigure={canSimulate} onClose={() => setSimFor(null)} onDone={() => { load(); onChanged(); }} />
      <PoPaymentPlan orgId={orgId} poId={planFor?.id ?? null} poNumber={planFor?.po_number ?? ''} onClose={() => setPlanFor(null)} onChanged={onChanged} />
      <LinkSheet orgId={orgId} po={linkFor} defaultHours={linkExpiryHours} onClose={() => setLinkFor(null)} onChanged={() => { load(); onChanged(); }} />
      <InternalUploadSheet orgId={orgId} po={uploadFor} onClose={() => setUploadFor(null)}
        onDone={(id) => { setUploadFor(null); load(); onChanged(); setTimeout(() => onOpenInvoice(id), 400); }} />
    </>
  );
}

const EVENT_WORDS: Record<string, string> = {
  issue_resolved: 'resolved a check', invoice_corrected: 'corrected the invoice values', invoice_rejected: 'rejected the invoice', resubmission_requested: 'asked the vendor to resubmit',
  invoice_accepted: 'accepted the invoice', invoice_withdrawn: 'withdrew the invoice', fast_track_requested: 'asked for an urgent payment', fast_track_approved: 'approved the urgent payment',
  fast_track_rejected: 'rejected the urgent payment', fast_track_needs_information: 'asked for more information', documentation_waived: 'waived the invoice by policy',
};

/** What people said and did on this PO, as one short flow, newest first. The reasons are the point. */
function CaseFlow({ c }) {
  const p = usePalette();
  return (
    <View style={{ marginTop: 6, marginLeft: 2, borderLeftWidth: 2, borderLeftColor: WARN + '99' }}>
      {c.overrides.map((o) => (
        <View key={`o${o.tranche_no}`} style={{ paddingLeft: 10, marginBottom: 8 }}>
          <Text style={{ color: toneText(WARN, p.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12 }}>{o.aligned_by_name ?? 'Purchase'} aligned {inr(o.requested_amount)}{o.percent_of_po != null ? ` (${o.percent_of_po}%)` : ''} although the invoice was {label(o.invoice_match_at_align ?? 'missing').toLowerCase()}</Text>
          <Text style={{ color: p.text, fontSize: 12 }}>“{o.invoice_override_reason}”</Text>
        </View>
      ))}
      {c.notes.map((n, i) => (
        <View key={i} style={{ paddingLeft: 10, marginBottom: 8 }}>
          <Text style={{ color: p.subtext, fontSize: 12 }}><Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{n.actor_name ?? 'Someone'}</Text> {EVENT_WORDS[n.event_type] ?? label(n.event_type).toLowerCase()}{n.rule_code ? ` (${label(n.rule_code).toLowerCase()})` : ''}</Text>
          {n.text ? <Text style={{ color: p.text, fontSize: 12 }}>“{n.text}”</Text> : null}
        </View>
      ))}
    </View>
  );
}

// --- link generation ----------------------------------------------------------

function LinkSheet({ orgId, po, onClose, onChanged, defaultHours }) {
  const p = usePalette();
  const last = useRef(null);
  if (po) last.current = po;
  const cur = po || last.current;

  const [hours, setHours] = useState(String(defaultHours));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ upload_url: string; expires_at: string } | null>(null);
  const [history, setHistory] = useState<any[]>([]);

  const loadHistory = useCallback(async () => {
    if (!cur) return;
    try { const d = await listLinks(orgId, cur.id); setHistory(d.links || []); } catch { /* the list is a convenience */ }
  }, [orgId, cur?.id]);
  useEffect(() => {
    if (!po) return;
    setHours(String(defaultHours)); setMade(null); setError(null); setHistory([]);
    loadHistory();
  }, [po?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try { const d = await createLink(orgId, cur.id, Number(hours)); setMade(d); onChanged(); loadHistory(); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  const revoke = async (id: string) => {
    try { await revokeLink(orgId, id); loadHistory(); onChanged(); } catch (e) { setError(errText(e)); }
  };
  const message = made && cur ? `Please upload your invoice for PO ${cur.po_number} here (one-time link, expires ${shortDate(made.expires_at)}): ${made.upload_url}` : '';
  const share = () => { if (made) Share.share({ message: made.upload_url }).catch(() => {}); };
  const whatsapp = () => { if (made) Linking.openURL(`https://wa.me/?text=${encodeURIComponent(message)}`).catch(() => setError('Could not open WhatsApp.')); };

  return (
    <Sheet visible={!!po} title={cur ? `Invoice link · ${cur.po_number}` : 'Invoice link'} onClose={onClose}>
      {cur && (
        <View>
          <Text style={{ color: p.subtext, fontSize: 13, marginBottom: 12 }}>One link, one invoice, for <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{cur.vendor_name}</Text>. The vendor needs no account. Once they submit, the link stops working.</Text>
          {!made ? (
            <>
              <Field label="Expires in (hours)" hint="Default comes from the policy. Maximum 720 (30 days)." keyboardType="number-pad" value={hours} onChangeText={setHours} />
              <ErrorLine message={error} />
              <Btn label={busy ? 'Creating…' : 'Create link'} onPress={create} disabled={busy} loading={busy} />
            </>
          ) : (
            <View>
              <Note tone="amber">Copy it now. For security the link is shown only once and cannot be recovered; if lost, revoke it and make a new one.</Note>
              <View style={{ borderWidth: 1, borderColor: p.border, backgroundColor: p.input, borderRadius: 12, padding: 10, marginBottom: 10 }}>
                <Text selectable style={{ color: p.text, fontSize: 12, fontFamily: 'monospace' }}>{made.upload_url}</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Btn icon="share-outline" label="Share / copy link" onPress={share} style={{ flex: 1 }} />
                <SmallBtn icon="logo-whatsapp" label="WhatsApp" onPress={whatsapp} />
              </View>
              <Text style={{ color: p.muted, fontSize: 12, marginTop: 8 }}>Expires {shortDate(made.expires_at)}.</Text>
              <ErrorLine message={error} />
            </View>
          )}
          {history.length > 0 && (
            <View style={{ marginTop: 14 }}>
              <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 6 }}>Earlier links</Text>
              <View style={{ borderWidth: 1, borderColor: p.border, borderRadius: 12 }}>
                {history.map((l, i) => (
                  <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 10, borderTopWidth: i ? 1 : 0, borderTopColor: p.border }}>
                    <Text style={{ color: p.subtext, fontSize: 12, flex: 1 }}>{shortDate(l.created_at)} → {shortDate(l.expires_at)}</Text>
                    <Pill tone={l.status === 'used' ? 'green' : l.status === 'active' ? 'blue' : 'grey'}>{label(l.status)}</Pill>
                    {l.status === 'active' && <LinkText label="Revoke" color={DANGER} onPress={() => revoke(l.id)} style={{ marginLeft: 6 }} />}
                  </View>
                ))}
              </View>
            </View>
          )}
        </View>
      )}
    </Sheet>
  );
}

// --- invoice received another way ---------------------------------------------

function InternalUploadSheet({ orgId, po, onClose, onDone }) {
  const p = usePalette();
  const last = useRef(null);
  if (po) last.current = po;
  const cur = po || last.current;

  const [file, setFile] = useState<any>(null);
  const [number, setNumber] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());

  useEffect(() => {
    if (!po) return;
    setFile(null); setNumber(''); setDate(''); setError(null); key.current = newKey();
  }, [po?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async () => {
    try { const f = await chooseInvoiceFile('Invoice file'); if (f) setFile(f); } catch (e) { setError(errText(e)); }
  };

  const submit = async () => {
    if (!file) { setError('Choose the invoice file.'); return; }
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const uploadId = await uploadToSlot(orgId, 'invoice', file, cur.id);
      const d = await submitInternalInvoice({ org_id: orgId, po_id: cur.id, upload_id: uploadId, filename: file.name, invoice_number: number || undefined, invoice_date: date || undefined }, key.current);
      onDone(d.invoice_id);
    } catch (e) { setError(errText(e)); } finally { busyRef.current = false; setBusy(false); }
  };

  return (
    <Sheet
      visible={!!po}
      title={cur ? `Attach invoice · ${cur.po_number}` : 'Attach invoice'}
      onClose={onClose}
      footer={<Btn label={busy ? 'Uploading…' : 'Upload and check'} onPress={submit} disabled={busy} loading={busy} style={{ flex: 1 }} />}
    >
      <Text style={{ color: p.subtext, fontSize: 13, marginBottom: 12 }}>For an invoice that reached you by mail or WhatsApp. It is stored and checked exactly like a vendor upload, and recorded as an internal upload by you.</Text>
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>Invoice file (PDF, JPEG or PNG)</Text>
      <TouchableOpacity onPress={pick} activeOpacity={0.8} style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: p.border, backgroundColor: p.input, borderRadius: 12, padding: 12, marginBottom: 12 }}>
        <Ionicons name={file ? 'document-text-outline' : 'attach'} size={16} color={p.subtext} />
        <Text style={{ color: file ? p.text : p.muted, marginLeft: 8, flex: 1 }} numberOfLines={1}>{file ? file.name : 'Choose a file'}</Text>
      </TouchableOpacity>
      <Field label="Invoice number (optional)" value={number} onChangeText={setNumber} />
      <DateInput label="Invoice date (optional)" value={date} onChange={setDate} optional />
      <ErrorLine message={error} />
    </Sheet>
  );
}
